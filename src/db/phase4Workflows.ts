import { and, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendance,
  attendanceBreaks,
  auditLogs,
  employees,
  leaveApplications,
  leaveTypes,
  notifications,
  organizationInvitations,
  organizationMemberships,
  projects,
  projectMembers,
  tasks,
  users,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';

export async function attendanceCheckIn(
  organizationId: number,
  employeeId: number,
  actorEmail: string,
  checkInLoc?: string
) {
  try {
    return await db.transaction(async (tx) => {
      // 1. Verify employee belongs to org
      const [emp] = await tx
        .select()
        .from(employees)
        .where(and(eq(employees.id, employeeId), eq(employees.organizationId, organizationId)));

      if (!emp) {
        throw new AppSecurityError(403, 'EMPLOYEE_NOT_FOUND', 'Employee record not found in this organization.');
      }

      // 2. Check if already checked in today
      const today = new Date().toISOString().split('T')[0];
      const existing = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.organizationId, organizationId),
            eq(attendance.employeeId, employeeId),
            eq(attendance.date, today)
          )
        );

      if (existing.length > 0 && existing[0].checkIn) {
        throw new AppSecurityError(400, 'ALREADY_CHECKED_IN', 'Employee is already checked in for today.');
      }

      let row;
      if (existing.length > 0) {
        [row] = await tx
          .update(attendance)
          .set({
            status: 'present',
            checkIn: new Date(),
            checkInLoc,
          })
          .where(eq(attendance.id, existing[0].id))
          .returning();
      } else {
        [row] = await tx
          .insert(attendance)
          .values({
            organizationId,
            employeeId,
            date: today,
            status: 'present',
            checkIn: new Date(),
            checkInLoc,
          })
          .returning();
      }

      await tx.insert(auditLogs).values({
        organizationId,
        actorEmail,
        action: 'ATTENDANCE_CHECK_IN',
        entityType: 'attendance',
        entityId: String(row.id),
        metadataJson: JSON.stringify({ employeeId, checkInLoc }),
      });

      return row;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Attendance check-in failed:', error);
    throw new Error('Failed to record attendance check-in.');
  }
}

export async function attendanceCheckOut(
  organizationId: number,
  employeeId: number,
  actorEmail: string,
  checkOutLoc?: string
) {
  try {
    return await db.transaction(async (tx) => {
      const today = new Date().toISOString().split('T')[0];
      const [record] = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.organizationId, organizationId),
            eq(attendance.employeeId, employeeId),
            eq(attendance.date, today)
          )
        );

      if (!record || !record.checkIn) {
        throw new AppSecurityError(400, 'NO_CHECK_IN', 'No active check-in record found for today.');
      }

      if (record.checkOut) {
        throw new AppSecurityError(400, 'ALREADY_CHECKED_OUT', 'Employee is already checked out for today.');
      }

      const checkOutTime = new Date();
      const workingMinutes = Math.floor((checkOutTime.getTime() - record.checkIn.getTime()) / 60000);

      const [updated] = await tx
        .update(attendance)
        .set({
          checkOut: checkOutTime,
          checkOutLoc,
          totalWorkingMinutes: workingMinutes,
        })
        .where(eq(attendance.id, record.id))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorEmail,
        action: 'ATTENDANCE_CHECK_OUT',
        entityType: 'attendance',
        entityId: String(updated.id),
        metadataJson: JSON.stringify({ employeeId, workingMinutes }),
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Attendance check-out failed:', error);
    throw new Error('Failed to record attendance check-out.');
  }
}

export async function updateKanbanTask(
  organizationId: number,
  taskId: number,
  newStatus: string,
  newSequence: number,
  actorEmail: string
) {
  try {
    return await db.transaction(async (tx) => {
      const [task] = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)));

      if (!task) {
        throw new AppSecurityError(404, 'TASK_NOT_FOUND', 'Task not found in this organization.');
      }

      const [updated] = await tx
        .update(tasks)
        .set({
          status: newStatus,
          sequence: newSequence,
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, taskId))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorEmail,
        action: 'TASK_KANBAN_MOVE',
        entityType: 'task',
        entityId: String(taskId),
        metadataJson: JSON.stringify({ oldStatus: task.status, newStatus, newSequence }),
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Kanban update failed:', error);
    throw new Error('Failed to update task status.');
  }
}

export async function acceptOrgInvitation(
  token: string,
  userId: number,
  userEmail: string
) {
  try {
    return await db.transaction(async (tx) => {
      const [invitation] = await tx
        .select()
        .from(organizationInvitations)
        .where(and(eq(organizationInvitations.token, token), eq(organizationInvitations.status, 'pending')));

      if (!invitation) {
        throw new AppSecurityError(404, 'INVITATION_NOT_FOUND', 'Invitation not found or already processed.');
      }

      if (new Date() > invitation.expiresAt) {
        await tx
          .update(organizationInvitations)
          .set({ status: 'expired' })
          .where(eq(organizationInvitations.id, invitation.id));
        throw new AppSecurityError(400, 'INVITATION_EXPIRED', 'This invitation has expired.');
      }

      // Check if user is already a member
      const existing = await tx
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, invitation.organizationId),
            eq(organizationMemberships.userId, userId)
          )
        );

      if (existing.length > 0) {
        await tx
          .update(organizationInvitations)
          .set({ status: 'accepted' })
          .where(eq(organizationInvitations.id, invitation.id));
        return { alreadyMember: true, organizationId: invitation.organizationId };
      }

      // Add membership
      await tx.insert(organizationMemberships).values({
        organizationId: invitation.organizationId,
        userId,
        role: invitation.role,
        status: 'active',
      });

      // Update invitation status
      await tx
        .update(organizationInvitations)
        .set({ status: 'accepted' })
        .where(eq(organizationInvitations.id, invitation.id));

      await tx.insert(auditLogs).values({
        organizationId: invitation.organizationId,
        actorUserId: userId,
        actorEmail: userEmail,
        action: 'INVITATION_ACCEPTED',
        entityType: 'organization',
        entityId: String(invitation.organizationId),
        metadataJson: JSON.stringify({ invitationId: invitation.id, role: invitation.role }),
      });

      return { success: true, organizationId: invitation.organizationId };
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Accept invitation failed:', error);
    throw new Error('Failed to accept organization invitation.');
  }
}

export async function submitLeaveApplicationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: {
    employeeId: number;
    leaveTypeId?: number;
    startDate: string;
    endDate: string;
    totalDays?: number;
    reason: string;
  }
) {
  return await db.transaction(async (tx) => {
    const empId = Number(payload.employeeId);
    const [emp] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.id, empId), eq(employees.organizationId, organizationId)));

    if (!emp) {
      throw new AppSecurityError(403, 'EMPLOYEE_NOT_FOUND', 'Employee does not belong to this organization.');
    }

    let leaveTypeId = payload.leaveTypeId ? Number(payload.leaveTypeId) : 0;
    if (leaveTypeId) {
      const [lt] = await tx
        .select()
        .from(leaveTypes)
        .where(and(eq(leaveTypes.id, leaveTypeId), eq(leaveTypes.organizationId, organizationId)));
      if (!lt) {
        throw new AppSecurityError(403, 'LEAVE_TYPE_NOT_FOUND', 'Leave type does not belong to this organization.');
      }
    } else {
      const existingTypes = await tx
        .select()
        .from(leaveTypes)
        .where(eq(leaveTypes.organizationId, organizationId));
      if (existingTypes.length > 0) {
        leaveTypeId = existingTypes[0].id;
      } else {
        const [createdType] = await tx
          .insert(leaveTypes)
          .values({
            organizationId,
            name: 'Annual Paid Leave',
            description: 'Standard paid annual leave',
            annualLimit: 18,
            isPaid: true,
          })
          .returning();
        leaveTypeId = createdType.id;
      }
    }

    const startDate = sanitizeText(payload.startDate || new Date().toISOString().split('T')[0], 20);
    const endDate = sanitizeText(payload.endDate || startDate, 20);
    const reason = sanitizeText(payload.reason || 'Personal leave request', 500);
    const totalDays = Math.max(1, Number(payload.totalDays) || 1);

    const [leaveApp] = await tx
      .insert(leaveApplications)
      .values({
        organizationId,
        employeeId: emp.id,
        leaveTypeId,
        startDate,
        endDate,
        totalDays,
        reason,
        status: 'pending',
      })
      .returning();

    await tx.insert(notifications).values({
      organizationId,
      userId: actorUserId,
      title: 'Leave Request Submitted',
      message: `${emp.fullName} requested ${totalDays} day(s) leave (${startDate} to ${endDate}). Pending manager approval.`,
      isRead: false,
    });

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'LEAVE_APPLICATION_SUBMITTED',
      entityType: 'leave_application',
      entityId: String(leaveApp.id),
      metadataJson: JSON.stringify({ employeeId: emp.id, startDate, endDate, totalDays }),
    });

    return leaveApp;
  });
}

export async function decideLeaveApplicationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  leaveId: number,
  decision: 'approved' | 'rejected',
  rejectionReason?: string
) {
  return await db.transaction(async (tx) => {
    const [leaveApp] = await tx
      .select()
      .from(leaveApplications)
      .where(
        and(
          eq(leaveApplications.id, leaveId),
          eq(leaveApplications.organizationId, organizationId)
        )
      );

    if (!leaveApp) {
      throw new AppSecurityError(404, 'LEAVE_NOT_FOUND', 'Leave application not found in this organization.');
    }

    if (leaveApp.status !== 'pending') {
      throw new AppSecurityError(400, 'LEAVE_ALREADY_DECIDED', `Leave application is already ${leaveApp.status}.`);
    }

    const [emp] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.id, leaveApp.employeeId), eq(employees.organizationId, organizationId)));

    const cleanRejection = rejectionReason ? sanitizeText(rejectionReason, 300) : null;

    const [updated] = await tx
      .update(leaveApplications)
      .set({
        status: decision,
        approvedByEmail: actorEmail,
        rejectionReason: decision === 'rejected' ? cleanRejection : null,
      })
      .where(eq(leaveApplications.id, leaveId))
      .returning();

    let attendanceRecord = null;
    if (decision === 'approved') {
      const existingAtt = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.organizationId, organizationId),
            eq(attendance.employeeId, leaveApp.employeeId),
            eq(attendance.date, leaveApp.startDate)
          )
        );

      if (existingAtt.length > 0) {
        [attendanceRecord] = await tx
          .update(attendance)
          .set({
            status: 'on_leave',
            correctionReason: `Approved leave (#${leaveApp.id}): ${leaveApp.reason}`,
          })
          .where(eq(attendance.id, existingAtt[0].id))
          .returning();
      } else {
        [attendanceRecord] = await tx
          .insert(attendance)
          .values({
            organizationId,
            employeeId: leaveApp.employeeId,
            date: leaveApp.startDate,
            status: 'on_leave',
            correctionReason: `Approved leave (#${leaveApp.id}): ${leaveApp.reason}`,
          })
          .returning();
      }
    }

    await tx.insert(notifications).values({
      organizationId,
      userId: emp?.userId || actorUserId,
      title: decision === 'approved' ? 'Leave Request Approved' : 'Leave Request Rejected',
      message: `${emp?.fullName || 'Employee'}'s leave request (${leaveApp.startDate} to ${leaveApp.endDate}) was ${decision} by ${actorEmail}.`,
      isRead: false,
    });

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: decision === 'approved' ? 'LEAVE_APPLICATION_APPROVED' : 'LEAVE_APPLICATION_REJECTED',
      entityType: 'leave_application',
      entityId: String(leaveId),
      metadataJson: JSON.stringify({
        employeeId: leaveApp.employeeId,
        decision,
        approvedByEmail: actorEmail,
        rejectionReason: cleanRejection,
      }),
    });

    return { leaveApplication: updated, attendanceRecord };
  });
}

