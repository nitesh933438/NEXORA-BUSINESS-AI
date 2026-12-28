import crypto from 'crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendance,
  attendanceBreaks,
  auditLogs,
  departments,
  employees,
  holidays,
  leaveApplications,
  leaveTypes,
  notifications,
  organizationInvitations,
  organizationMemberships,
  organizations,
  projects,
  projectMembers,
  shifts,
  tasks,
  users,
} from './schema.ts';
import {
  ALLOWED_INVITATION_ROLES,
  AppSecurityError,
  isValidEmail,
  normalizeEmail,
  sanitizeText,
  validateTaskStatusInput,
} from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import {
  checkFeatureEntitlementAndQuota,
  ensureDefaultSaaSPlansSeeded,
} from './phase8BillingWorkflows.ts';
import { publishBusinessEvent } from './phase7AutomationEngine.ts';
import {
  computeEffectiveInvitationStatus,
  isValidAssignableTeamRole,
  isValidTeamInvitationStatus,
  isValidTeamMemberStatus,
  isValidTeamRole,
} from '../lib/teamModule.ts';
import {
  buildLeaveAttendanceReasonTag,
  extractLeaveIdFromCorrectionReason,
  inspectAttendanceProtection,
  isUniqueConstraintViolation,
  parseAndValidateLeaveDatesStrict,
  resolveEligibleLeaveDates,
  resolveOrgTodayIso,
} from './leaveAttendanceHelpers.ts';

export async function assignEmployeeShiftWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  employeeId: number,
  shiftId: number | null
) {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw new AppSecurityError(400, 'INVALID_EMPLOYEE_ID', 'Invalid employee ID.');
  }
  if (shiftId !== null && (!Number.isInteger(shiftId) || shiftId <= 0)) {
    throw new AppSecurityError(400, 'INVALID_SHIFT_ID', 'Shift ID must be a positive integer or null.');
  }

  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM employees WHERE id = ${employeeId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const [emp] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.organizationId, organizationId)));

    if (!emp) {
      throw new AppSecurityError(
        404,
        'EMPLOYEE_NOT_FOUND',
        'Employee does not belong to this organization.'
      );
    }

    let resolvedShift: typeof shifts.$inferSelect | null = null;
    if (shiftId !== null) {
      const [shiftRow] = await tx
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, shiftId), eq(shifts.organizationId, organizationId)));

      if (!shiftRow) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked shift assignment of shift #${shiftId} to employee #${employeeId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Cross-tenant reference blocked: Referenced shift does not belong to this organization.'
        );
      }
      resolvedShift = shiftRow;
    }

    const [updated] = await tx
      .update(employees)
      .set({
        shiftId: resolvedShift ? resolvedShift.id : null,
        updatedAt: new Date(),
      })
      .where(and(eq(employees.id, employeeId), eq(employees.organizationId, organizationId)))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'EMPLOYEE_SHIFT_ASSIGNED',
      entityType: 'employee',
      entityId: String(updated.id),
      metadataJson: JSON.stringify({
        employeeId: updated.id,
        fullName: updated.fullName,
        previousShiftId: emp.shiftId ?? null,
        shiftId: updated.shiftId ?? null,
        shiftName: resolvedShift?.name ?? null,
      }),
    });

    return {
      employee: updated,
      shift: resolvedShift,
    };
  });
}

export async function attendanceCheckIn(
  organizationId: number,
  employeeId: number,
  actorEmail: string,
  checkInLoc?: string,
  options?: { nowMs?: number }
) {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw new AppSecurityError(400, 'INVALID_EMPLOYEE_ID', 'Invalid employee ID.');
  }

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM employees WHERE id = ${employeeId} AND organization_id = ${organizationId} FOR UPDATE`
      );

      // 1. Verify employee belongs to org & resolve organization timezone
      const [emp] = await tx
        .select()
        .from(employees)
        .where(and(eq(employees.id, employeeId), eq(employees.organizationId, organizationId)));

      if (!emp) {
        throw new AppSecurityError(403, 'EMPLOYEE_NOT_FOUND', 'Employee record not found in this organization.');
      }

      const [org] = await tx
        .select({ timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, organizationId));

      const nowMs = typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
        ? options.nowMs
        : Date.now();
      const today = resolveOrgTodayIso(org?.timezone, nowMs);

      // 2. Prevent check-in if employee has an approved leave covering today
      const approvedLeavesToday = await tx
        .select({ id: leaveApplications.id })
        .from(leaveApplications)
        .where(
          and(
            eq(leaveApplications.organizationId, organizationId),
            eq(leaveApplications.employeeId, employeeId),
            eq(leaveApplications.status, 'approved'),
            sql`${leaveApplications.startDate} <= ${today} AND ${leaveApplications.endDate} >= ${today}`
          )
        );

      if (approvedLeavesToday.length > 0) {
        throw new AppSecurityError(
          400,
          'ON_APPROVED_LEAVE',
          'Employee has an approved leave covering today and cannot check in.'
        );
      }

      // 3. Check if already checked in today or marked on leave
      const existing = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.organizationId, organizationId),
            eq(attendance.employeeId, employeeId),
            eq(attendance.date, today)
          )
        )
        .orderBy(asc(attendance.id));

      if (existing.length > 0 && existing[0].checkIn) {
        throw new AppSecurityError(400, 'ALREADY_CHECKED_IN', 'Employee is already checked in for today.');
      }

      if (existing.length > 0 && String(existing[0].status || '').toLowerCase() === 'on_leave') {
        throw new AppSecurityError(
          400,
          'ON_APPROVED_LEAVE',
          'Employee is marked on leave for today and cannot check in.'
        );
      }

      const checkInAt = new Date(nowMs);
      const resolvedShiftId = existing[0]?.shiftId ?? emp.shiftId ?? null;
      let row;
      if (existing.length > 0) {
        [row] = await tx
          .update(attendance)
          .set({
            status: 'present',
            shiftId: resolvedShiftId,
            checkIn: checkInAt,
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
            shiftId: emp.shiftId ?? null,
            date: today,
            status: 'present',
            checkIn: checkInAt,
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
        metadataJson: JSON.stringify({ employeeId, checkInLoc, date: today, shiftId: resolvedShiftId, timezone: org?.timezone ?? 'UTC' }),
      });

      await publishBusinessEvent({
        organizationId,
        eventType: 'employee.attendance_event',
        sourceId: `att:${row.id}`,
        idempotencySalt: `check_in:${row.date}`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'attendance',
          id: row.id,
          attendanceId: row.id,
          employeeId: row.employeeId,
          employeeName: emp.fullName,
          date: row.date,
          action: 'check_in',
          status: row.status,
          checkInTime: row.checkIn ? row.checkIn.toISOString() : null,
        },
      });

      return row;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    if (isUniqueConstraintViolation(error, 'attendance_org_emp_date_uidx')) {
      throw new AppSecurityError(
        409,
        'ATTENDANCE_DUPLICATE_CONFLICT',
        'Attendance record already exists for this employee on today’s date.'
      );
    }
    console.error('Attendance check-in failed:', error);
    throw new Error('Failed to record attendance check-in.');
  }
}

export async function attendanceCheckOut(
  organizationId: number,
  employeeId: number,
  actorEmail: string,
  checkOutLoc?: string,
  options?: { nowMs?: number }
) {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw new AppSecurityError(400, 'INVALID_EMPLOYEE_ID', 'Invalid employee ID.');
  }

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM employees WHERE id = ${employeeId} AND organization_id = ${organizationId} FOR UPDATE`
      );

      const [emp] = await tx
        .select({ id: employees.id, fullName: employees.fullName })
        .from(employees)
        .where(and(eq(employees.id, employeeId), eq(employees.organizationId, organizationId)));

      if (!emp) {
        throw new AppSecurityError(403, 'EMPLOYEE_NOT_FOUND', 'Employee record not found in this organization.');
      }

      const [org] = await tx
        .select({ timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, organizationId));

      const nowMs = typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
        ? options.nowMs
        : Date.now();
      const today = resolveOrgTodayIso(org?.timezone, nowMs);

      const [record] = await tx
        .select()
        .from(attendance)
        .where(
          and(
            eq(attendance.organizationId, organizationId),
            eq(attendance.employeeId, employeeId),
            eq(attendance.date, today)
          )
        )
        .orderBy(asc(attendance.id));

      if (!record || !record.checkIn) {
        throw new AppSecurityError(400, 'NO_CHECK_IN', 'No active check-in record found for today.');
      }

      if (record.checkOut) {
        throw new AppSecurityError(400, 'ALREADY_CHECKED_OUT', 'Employee is already checked out for today.');
      }

      const checkOutTime = new Date(nowMs);
      const workingMinutes = Math.max(0, Math.floor((checkOutTime.getTime() - record.checkIn.getTime()) / 60000));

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
        metadataJson: JSON.stringify({ employeeId, workingMinutes, date: today, timezone: org?.timezone ?? 'UTC' }),
      });

      await publishBusinessEvent({
        organizationId,
        eventType: 'employee.attendance_event',
        sourceId: `att:${updated.id}`,
        idempotencySalt: `check_out:${updated.date}`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'attendance',
          id: updated.id,
          attendanceId: updated.id,
          employeeId: updated.employeeId,
          employeeName: emp.fullName,
          date: updated.date,
          action: 'check_out',
          status: updated.status,
          checkInTime: updated.checkIn ? updated.checkIn.toISOString() : null,
          checkOutTime: updated.checkOut ? updated.checkOut.toISOString() : null,
          totalWorkingMinutes: Number(updated.totalWorkingMinutes ?? 0),
        },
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
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  if (!Number.isInteger(taskId) || taskId <= 0) {
    throw new AppSecurityError(400, 'INVALID_TASK_ID', 'Invalid task ID.');
  }

  const validatedStatus = validateTaskStatusInput(newStatus);

  if (
    typeof newSequence !== 'number' ||
    !Number.isInteger(newSequence) ||
    newSequence < 0 ||
    newSequence > 1_000_000
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_TASK_SEQUENCE',
      'Task sequence must be a non-negative integer.'
    );
  }

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM tasks WHERE id = ${taskId} AND organization_id = ${organizationId} FOR UPDATE`
      );

      const [task] = await tx
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)));

      if (!task) {
        throw new AppSecurityError(404, 'TASK_NOT_FOUND', 'Task not found in this organization.');
      }

      let projectName: string | null = null;
      if (task.projectId !== null && task.projectId !== undefined) {
        const [project] = await tx
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(and(eq(projects.id, task.projectId), eq(projects.organizationId, organizationId)));
        if (!project) {
          throw new AppSecurityError(
            403,
            'CROSS_TENANT_REFERENCE',
            'Linked project does not belong to this organization.'
          );
        }
        projectName = project.name;
      }

      const [updated] = await tx
        .update(tasks)
        .set({
          status: validatedStatus,
          sequence: newSequence,
          updatedAt: new Date(),
        })
        .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorEmail,
        action: 'TASK_KANBAN_MOVE',
        entityType: 'task',
        entityId: String(taskId),
        metadataJson: JSON.stringify({
          oldStatus: task.status,
          newStatus: validatedStatus,
          newSequence,
        }),
      });

      if (task.status !== 'done' && updated.status === 'done') {
        let resolvedAssigneeName: string | null = updated.assigneeName ?? null;
        if (!resolvedAssigneeName && updated.assigneeId !== null && updated.assigneeId !== undefined) {
          const [emp] = await tx
            .select({ fullName: employees.fullName })
            .from(employees)
            .where(
              and(
                eq(employees.id, updated.assigneeId),
                eq(employees.organizationId, organizationId)
              )
            );
          resolvedAssigneeName = emp?.fullName ?? null;
        }

        await publishBusinessEvent({
          organizationId,
          eventType: 'task.completed',
          sourceId: String(updated.id),
          idempotencySalt: 'completed',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'task',
            id: updated.id,
            taskId: updated.id,
            title: updated.title,
            projectId: updated.projectId ?? null,
            projectName,
            status: updated.status,
            previousStatus: task.status,
            priority: updated.priority,
            assigneeId: updated.assigneeId ?? null,
            assigneeName: resolvedAssigneeName,
            dueDate: updated.dueDate ?? null,
          },
        });
      }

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
  userEmail: string,
  emailVerified: boolean,
  actorUid?: string
) {
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  if (!cleanToken || cleanToken.length < 16 || cleanToken.length > 256) {
    throw new AppSecurityError(
      400,
      'INVALID_INVITATION_TOKEN',
      'A valid invitation token is required.'
    );
  }

  const normalizedUserEmail = normalizeEmail(userEmail);
  if (!normalizedUserEmail || !isValidEmail(normalizedUserEmail)) {
    logSecurityEvent({
      event: 'INVITATION_IDENTITY_REJECTED',
      actorUid,
      actorEmail: normalizedUserEmail || 'missing',
      details: 'Rejected invitation acceptance: authenticated user has no valid email address.',
    });
    throw new AppSecurityError(
      403,
      'INVITATION_EMAIL_REQUIRED',
      'A valid authenticated email address is required to accept an invitation.'
    );
  }

  if (emailVerified !== true) {
    logSecurityEvent({
      event: 'INVITATION_IDENTITY_REJECTED',
      actorUid,
      actorEmail: normalizedUserEmail,
      details: 'Rejected invitation acceptance: authenticated email is not verified.',
    });
    throw new AppSecurityError(
      403,
      'INVITATION_EMAIL_UNVERIFIED',
      'Your email address must be verified before accepting a workspace invitation.'
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const [invitation] = await tx
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.token, cleanToken));

      if (!invitation) {
        throw new AppSecurityError(
          404,
          'INVITATION_NOT_FOUND',
          'Invitation not found or invalid.'
        );
      }

      if (invitation.status !== 'pending') {
        throw new AppSecurityError(
          409,
          'INVITATION_ALREADY_PROCESSED',
          'This invitation has already been used, expired, or revoked.'
        );
      }

      if (new Date() > invitation.expiresAt) {
        throw new AppSecurityError(
          400,
          'INVITATION_EXPIRED',
          'This invitation has expired.'
        );
      }

      // F-002 Security Enforcement: Verify invited email matches authenticated verified email
      // BEFORE modifying invitation status or touching memberships.
      const normalizedInvitedEmail = normalizeEmail(invitation.email);
      if (!normalizedInvitedEmail || normalizedUserEmail !== normalizedInvitedEmail) {
        logSecurityEvent({
          event: 'INVITATION_EMAIL_MISMATCH',
          actorUid,
          actorEmail: normalizedUserEmail,
          organizationId: invitation.organizationId,
          details: `Blocked invitation #${invitation.id} acceptance due to email identity mismatch.`,
        });
        throw new AppSecurityError(
          403,
          'INVITATION_EMAIL_MISMATCH',
          'This invitation was issued to a different email address. Sign in with the invited email to accept.'
        );
      }

      // Defense-in-depth: Ensure stored invitation role is strictly within allowed invitation roles
      const normalizedRole =
        typeof invitation.role === 'string' ? invitation.role.trim().toLowerCase() : '';
      if (!ALLOWED_INVITATION_ROLES.includes(normalizedRole as any)) {
        logSecurityEvent({
          event: 'INVITATION_PRIVILEGE_BLOCKED',
          actorUid,
          actorEmail: normalizedUserEmail,
          organizationId: invitation.organizationId,
          details: `Blocked acceptance of invitation #${invitation.id} with unauthorized role '${invitation.role}'.`,
        });
        throw new AppSecurityError(
          403,
          'INVALID_INVITATION_ROLE',
          'This invitation specifies an unauthorized role and cannot be accepted.'
        );
      }

      // Verify accepting user and target organization are active and not suspended
      const [userRow] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId));

      if (!userRow || userRow.isSuspended) {
        throw new AppSecurityError(
          403,
          'USER_SUSPENDED',
          'Your account is suspended and cannot accept workspace invitations.'
        );
      }

      const [orgRow] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, invitation.organizationId));

      if (!orgRow) {
        throw new AppSecurityError(
          404,
          'ORGANIZATION_NOT_FOUND',
          'Target workspace no longer exists.'
        );
      }

      if (orgRow.isSuspended) {
        throw new AppSecurityError(
          403,
          'ORGANIZATION_SUSPENDED',
          'This workspace is currently suspended and cannot accept new members.'
        );
      }

      // Check if user is already a member of this workspace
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
        if (existing[0].status !== 'active') {
          throw new AppSecurityError(
            403,
            'MEMBERSHIP_INACTIVE',
            'Your existing membership in this workspace is inactive. Contact a workspace administrator.'
          );
        }

        // Atomically consume invitation without changing or elevating the existing member's role
        const [consumedExisting] = await tx
          .update(organizationInvitations)
          .set({ status: 'accepted' })
          .where(
            and(
              eq(organizationInvitations.id, invitation.id),
              eq(organizationInvitations.status, 'pending')
            )
          )
          .returning({ id: organizationInvitations.id });

        if (!consumedExisting) {
          throw new AppSecurityError(
            409,
            'INVITATION_ALREADY_PROCESSED',
            'This invitation has already been used, expired, or revoked.'
          );
        }

        await tx.insert(auditLogs).values({
          organizationId: invitation.organizationId,
          actorUserId: userId,
          actorEmail: normalizedUserEmail,
          action: 'INVITATION_ACCEPTED_ALREADY_MEMBER',
          entityType: 'organization',
          entityId: String(invitation.organizationId),
          metadataJson: JSON.stringify({
            invitationId: invitation.id,
            existingRole: existing[0].role,
            invitedRole: normalizedRole,
            roleChanged: false,
          }),
        });

        return {
          alreadyMember: true,
          organizationId: invitation.organizationId,
          role: existing[0].role,
        };
      }

      // Atomically consume pending invitation token (single-use enforcement)
      const [consumed] = await tx
        .update(organizationInvitations)
        .set({ status: 'accepted' })
        .where(
          and(
            eq(organizationInvitations.id, invitation.id),
            eq(organizationInvitations.status, 'pending')
          )
        )
        .returning({ id: organizationInvitations.id });

      if (!consumed) {
        throw new AppSecurityError(
          409,
          'INVITATION_ALREADY_PROCESSED',
          'This invitation has already been used, expired, or revoked.'
        );
      }

      // Add membership strictly scoped to the invitation's organization and authorized role
      await tx.insert(organizationMemberships).values({
        organizationId: invitation.organizationId,
        userId,
        role: normalizedRole,
        status: 'active',
      });

      await tx.insert(auditLogs).values({
        organizationId: invitation.organizationId,
        actorUserId: userId,
        actorEmail: normalizedUserEmail,
        action: 'INVITATION_ACCEPTED',
        entityType: 'organization',
        entityId: String(invitation.organizationId),
        metadataJson: JSON.stringify({
          invitationId: invitation.id,
          invitedEmail: normalizedInvitedEmail,
          role: normalizedRole,
        }),
      });

      return {
        success: true,
        organizationId: invitation.organizationId,
        role: normalizedRole,
      };
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Accept invitation failed:', error);
    throw new Error('Failed to accept organization invitation.');
  }
}

export interface LeaveAttendanceTransitionRecord {
  attendanceId: number;
  date: string;
  mode: 'inserted' | 'updated_absent';
  priorStatus: string | null;
  priorIsCorrection?: boolean;
  priorCorrectionReason?: string | null;
  priorCorrectionApprovedBy?: string | null;
}

export interface LeaveAttendanceInteraction {
  date: string;
  action: 'inserted_on_leave' | 'upgraded_absent' | 'kept_on_leave' | 'preserved_existing' | 'skipped_holiday' | 'skipped_weekly_off';
  existingStatus?: string | null;
  reason?: string | null;
  attendanceId?: number | null;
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
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  const empId = Number(payload.employeeId);
  if (!Number.isInteger(empId) || empId <= 0) {
    throw new AppSecurityError(400, 'INVALID_EMPLOYEE_ID', 'Valid Employee ID is required.');
  }

  return await db.transaction(async (tx) => {
    // Lock employee row to serialize concurrent leave submissions/approvals for this employee
    await tx.execute(
      sql`SELECT id FROM employees WHERE id = ${empId} AND organization_id = ${organizationId} FOR UPDATE`
    );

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
        .where(eq(leaveTypes.organizationId, organizationId))
        .orderBy(asc(leaveTypes.id));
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

    const validatedDates = parseAndValidateLeaveDatesStrict(payload.startDate, payload.endDate);
    const startDate = validatedDates.startDate;
    const endDate = validatedDates.endDate;

    const orgShifts = await tx
      .select({ id: shifts.id, name: shifts.name, workDaysJson: shifts.workDaysJson })
      .from(shifts)
      .where(eq(shifts.organizationId, organizationId));
    const assignedShift = emp.shiftId
      ? orgShifts.find((s) => s.id === emp.shiftId) || null
      : null;
    const orgHolidays = await tx
      .select({ id: holidays.id, name: holidays.name, date: holidays.date, isOptional: holidays.isOptional })
      .from(holidays)
      .where(eq(holidays.organizationId, organizationId));

    const eligibility = resolveEligibleLeaveDates({
      startDate,
      endDate,
      shifts: orgShifts,
      holidays: orgHolidays,
      assignedShift,
    });

    if (eligibility.eligibleDates.length === 0) {
      throw new AppSecurityError(
        400,
        'NO_ELIGIBLE_LEAVE_DAYS',
        'Requested leave range contains only holidays or weekly off days.'
      );
    }

    const totalDays = eligibility.eligibleDates.length;
    const reason = sanitizeText(payload.reason || 'Personal leave request', 500) || 'Personal leave request';

    // Validate overlapping pending or approved leaves
    const overlapping = await tx
      .select()
      .from(leaveApplications)
      .where(
        and(
          eq(leaveApplications.organizationId, organizationId),
          eq(leaveApplications.employeeId, emp.id),
          inArray(leaveApplications.status, ['pending', 'approved']),
          sql`${leaveApplications.startDate} <= ${endDate} AND ${leaveApplications.endDate} >= ${startDate}`
        )
      );

    if (overlapping.length > 0) {
      throw new AppSecurityError(400, 'LEAVE_OVERLAP', 'Leave application overlaps with an existing pending or approved leave request.');
    }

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
      metadataJson: JSON.stringify({
        employeeId: emp.id,
        startDate,
        endDate,
        totalDays,
        assignedShiftId: assignedShift?.id ?? null,
        shiftSource: eligibility.shiftSource,
        eligibleDates: eligibility.eligibleDates,
        skippedHolidayDates: eligibility.skippedHolidayDates,
        skippedWeeklyOffDates: eligibility.skippedWeeklyOffDates,
      }),
    });

    if (leaveApp.id) {
      await publishBusinessEvent({
        organizationId,
        eventType: 'leave.submitted',
        sourceId: String(leaveApp.id),
        idempotencySalt: 'submitted',
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'leave_application',
          id: leaveApp.id,
          leaveId: leaveApp.id,
          employeeId: emp.id,
          employeeName: emp.fullName,
          startDate,
          endDate,
          totalDays,
          status: 'pending',
        },
      });
    }

    return leaveApp;
  });
}

async function reconcileApprovedLeaveAttendance(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    organizationId: number;
    leaveApp: typeof leaveApplications.$inferSelect;
    actorEmail: string;
  }
): Promise<{
  attendanceRecords: (typeof attendance.$inferSelect)[];
  preservedAttendanceRecords: (typeof attendance.$inferSelect)[];
  transitions: LeaveAttendanceTransitionRecord[];
  interactions: LeaveAttendanceInteraction[];
  eligibleDates: string[];
  skippedHolidayDates: string[];
  skippedWeeklyOffDates: string[];
}> {
  const { organizationId, leaveApp, actorEmail } = params;
  const [empShiftRow] = await tx
    .select({ shiftId: employees.shiftId })
    .from(employees)
    .where(and(eq(employees.id, leaveApp.employeeId), eq(employees.organizationId, organizationId)));
  const orgShifts = await tx
    .select({ id: shifts.id, name: shifts.name, workDaysJson: shifts.workDaysJson })
    .from(shifts)
    .where(eq(shifts.organizationId, organizationId));
  const assignedShift = empShiftRow?.shiftId
    ? orgShifts.find((s) => s.id === empShiftRow.shiftId) || null
    : null;
  const orgHolidays = await tx
    .select({ id: holidays.id, name: holidays.name, date: holidays.date, isOptional: holidays.isOptional })
    .from(holidays)
    .where(eq(holidays.organizationId, organizationId));

  const eligibility = resolveEligibleLeaveDates({
    startDate: leaveApp.startDate,
    endDate: leaveApp.endDate,
    shifts: orgShifts,
    holidays: orgHolidays,
    assignedShift,
  });

  const interactions: LeaveAttendanceInteraction[] = [];
  for (const hDate of eligibility.skippedHolidayDates) {
    interactions.push({ date: hDate, action: 'skipped_holiday', reason: 'mandatory_holiday' });
  }
  for (const wDate of eligibility.skippedWeeklyOffDates) {
    interactions.push({ date: wDate, action: 'skipped_weekly_off', reason: 'shift_weekly_off' });
  }

  const attendanceRecords: (typeof attendance.$inferSelect)[] = [];
  const preservedAttendanceRecords: (typeof attendance.$inferSelect)[] = [];
  const transitions: LeaveAttendanceTransitionRecord[] = [];

  if (eligibility.eligibleDates.length === 0) {
    return {
      attendanceRecords,
      preservedAttendanceRecords,
      transitions,
      interactions,
      eligibleDates: eligibility.eligibleDates,
      skippedHolidayDates: eligibility.skippedHolidayDates,
      skippedWeeklyOffDates: eligibility.skippedWeeklyOffDates,
    };
  }

  const existingRows = await tx
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, organizationId),
        eq(attendance.employeeId, leaveApp.employeeId),
        inArray(attendance.date, eligibility.eligibleDates)
      )
    )
    .orderBy(asc(attendance.id));

  const rowsByDate = new Map<string, (typeof attendance.$inferSelect)[]>();
  for (const r of existingRows) {
    const list = rowsByDate.get(r.date) || [];
    list.push(r);
    rowsByDate.set(r.date, list);
  }

  const tagReason = buildLeaveAttendanceReasonTag(leaveApp.id, leaveApp.reason);

  for (const dt of eligibility.eligibleDates) {
    const dayRows = rowsByDate.get(dt) || [];
    if (dayRows.length > 0) {
      // Check all rows on this date so any worked/protected record prevents overwrite
      let protectedRow: typeof attendance.$inferSelect | null = null;
      let protectionReason: string | null = null;
      for (const candidate of dayRows) {
        const prot = inspectAttendanceProtection(candidate, leaveApp.id);
        if (prot.isProtected) {
          protectedRow = candidate;
          protectionReason = prot.reason;
          break;
        }
      }

      if (protectedRow) {
        preservedAttendanceRecords.push(protectedRow);
        interactions.push({
          date: dt,
          action: 'preserved_existing',
          existingStatus: protectedRow.status,
          reason: protectionReason,
          attendanceId: protectedRow.id,
        });
        continue;
      }

      const primary = dayRows[0];
      const normStatus = String(primary.status || '').trim().toLowerCase();

      if (normStatus === 'absent') {
        const [updatedAtt] = await tx
          .update(attendance)
          .set({
            status: 'on_leave',
            isCorrection: true,
            correctionApprovedBy: actorEmail,
            correctionReason: tagReason,
          })
          .where(eq(attendance.id, primary.id))
          .returning();

        attendanceRecords.push(updatedAtt);
        transitions.push({
          attendanceId: updatedAtt.id,
          date: dt,
          mode: 'updated_absent',
          priorStatus: primary.status,
          priorIsCorrection: primary.isCorrection,
          priorCorrectionReason: primary.correctionReason,
          priorCorrectionApprovedBy: primary.correctionApprovedBy,
        });
        interactions.push({
          date: dt,
          action: 'upgraded_absent',
          existingStatus: primary.status,
          attendanceId: updatedAtt.id,
        });
      } else {
        // Already 'on_leave' for this leave (or unowned 'on_leave'): keep single row idempotently
        let keptRow = primary;
        if (extractLeaveIdFromCorrectionReason(primary.correctionReason) === null) {
          const [tagged] = await tx
            .update(attendance)
            .set({ correctionReason: tagReason })
            .where(eq(attendance.id, primary.id))
            .returning();
          keptRow = tagged;
        }
        attendanceRecords.push(keptRow);
        interactions.push({
          date: dt,
          action: 'kept_on_leave',
          existingStatus: keptRow.status,
          attendanceId: keptRow.id,
        });
      }
    } else {
      const [insertedAtt] = await tx
        .insert(attendance)
        .values({
          organizationId,
          employeeId: leaveApp.employeeId,
          shiftId: assignedShift?.id ?? null,
          date: dt,
          status: 'on_leave',
          correctionReason: tagReason,
        })
        .returning();

      attendanceRecords.push(insertedAtt);
      transitions.push({
        attendanceId: insertedAtt.id,
        date: dt,
        mode: 'inserted',
        priorStatus: null,
      });
      interactions.push({
        date: dt,
        action: 'inserted_on_leave',
        attendanceId: insertedAtt.id,
      });
    }
  }

  return {
    attendanceRecords,
    preservedAttendanceRecords,
    transitions,
    interactions,
    eligibleDates: eligibility.eligibleDates,
    skippedHolidayDates: eligibility.skippedHolidayDates,
    skippedWeeklyOffDates: eligibility.skippedWeeklyOffDates,
  };
}

async function cleanupLeaveAttendanceRows(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    organizationId: number;
    leaveApp: typeof leaveApplications.$inferSelect;
  }
): Promise<{
  revertedCount: number;
  deletedCount: number;
  preservedCount: number;
}> {
  const { organizationId, leaveApp } = params;

  // Read recorded transitions from LEAVE_APPLICATION_APPROVED audit log if available
  const approvalLogs = await tx
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, organizationId),
        eq(auditLogs.action, 'LEAVE_APPLICATION_APPROVED'),
        eq(auditLogs.entityType, 'leave_application'),
        eq(auditLogs.entityId, String(leaveApp.id))
      )
    )
    .orderBy(desc(auditLogs.id))
    .limit(1);

  const transitionByAttId = new Map<number, LeaveAttendanceTransitionRecord>();
  if (approvalLogs.length > 0 && approvalLogs[0].metadataJson) {
    try {
      const parsed = JSON.parse(approvalLogs[0].metadataJson);
      if (Array.isArray(parsed?.attendanceTransitions)) {
        for (const t of parsed.attendanceTransitions) {
          const idNum = Number(t?.attendanceId);
          if (Number.isInteger(idNum) && idNum > 0) {
            transitionByAttId.set(idNum, t);
          }
        }
      }
    } catch {
      // Fall back to tag-prefix cleanup
    }
  }

  const candidateRows = await tx
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, organizationId),
        eq(attendance.employeeId, leaveApp.employeeId),
        sql`${attendance.date} >= ${leaveApp.startDate} AND ${attendance.date} <= ${leaveApp.endDate}`
      )
    )
    .orderBy(asc(attendance.id));

  let revertedCount = 0;
  let deletedCount = 0;
  let preservedCount = 0;

  for (const row of candidateRows) {
    const taggedLeaveId = extractLeaveIdFromCorrectionReason(row.correctionReason);
    const transition = transitionByAttId.get(row.id);

    const ownedByThisLeave = taggedLeaveId === leaveApp.id || Boolean(transition);
    if (!ownedByThisLeave) continue;

    // Never touch worked or non-on_leave attendance (e.g. if manager corrected to present/checkIn later)
    const normStatus = String(row.status || '').trim().toLowerCase();
    if (
      normStatus !== 'on_leave' ||
      row.checkIn !== null ||
      row.checkOut !== null ||
      Number(row.totalWorkingMinutes || 0) > 0
    ) {
      preservedCount += 1;
      continue;
    }

    if (transition && transition.mode === 'updated_absent') {
      await tx
        .update(attendance)
        .set({
          status: transition.priorStatus || 'absent',
          isCorrection: Boolean(transition.priorIsCorrection),
          correctionReason: transition.priorCorrectionReason ?? null,
          correctionApprovedBy: transition.priorCorrectionApprovedBy ?? null,
        })
        .where(eq(attendance.id, row.id));
      revertedCount += 1;
    } else {
      await tx.delete(attendance).where(eq(attendance.id, row.id));
      deletedCount += 1;
    }
  }

  return { revertedCount, deletedCount, preservedCount };
}

export async function decideLeaveApplicationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  leaveId: number,
  decision: 'approved' | 'rejected',
  rejectionReason?: string
) {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  if (!Number.isInteger(leaveId) || leaveId <= 0) {
    throw new AppSecurityError(400, 'INVALID_LEAVE_ID', 'Invalid leave application ID.');
  }
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new AppSecurityError(400, 'INVALID_DECISION', 'Decision must be approved or rejected.');
  }

  try {
    return await db.transaction(async (tx) => {
      const [preRead] = await tx
        .select({ id: leaveApplications.id, employeeId: leaveApplications.employeeId })
        .from(leaveApplications)
        .where(
          and(
            eq(leaveApplications.id, leaveId),
            eq(leaveApplications.organizationId, organizationId)
          )
        );

      if (!preRead) {
        throw new AppSecurityError(404, 'LEAVE_NOT_FOUND', 'Leave application not found in this organization.');
      }

      // Lock employees row BEFORE leave_applications to guarantee uniform lock order
      await tx.execute(
        sql`SELECT id FROM employees WHERE id = ${preRead.employeeId} AND organization_id = ${organizationId} FOR UPDATE`
      );
      await tx.execute(
        sql`SELECT id FROM leave_applications WHERE id = ${leaveId} AND organization_id = ${organizationId} FOR UPDATE`
      );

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

      const [emp] = await tx
        .select()
        .from(employees)
        .where(and(eq(employees.id, leaveApp.employeeId), eq(employees.organizationId, organizationId)));

      // Same-decision replay is idempotent (reconciles attendance without duplicate events/notifications)
      if (leaveApp.status === decision) {
        if (decision === 'approved') {
          const reconciled = await reconcileApprovedLeaveAttendance(tx, {
            organizationId,
            leaveApp,
            actorEmail: leaveApp.approvedByEmail || actorEmail,
          });
          return {
            leaveApplication: leaveApp,
            attendanceRecord: reconciled.attendanceRecords[0] || null,
            attendanceRecords: reconciled.attendanceRecords,
            preservedAttendanceRecords: reconciled.preservedAttendanceRecords,
            skippedHolidayDates: reconciled.skippedHolidayDates,
            skippedWeeklyOffDates: reconciled.skippedWeeklyOffDates,
            attendanceInteractions: reconciled.interactions,
            idempotent: true,
          };
        }

        await cleanupLeaveAttendanceRows(tx, { organizationId, leaveApp });
        return {
          leaveApplication: leaveApp,
          attendanceRecord: null,
          attendanceRecords: [],
          preservedAttendanceRecords: [],
          skippedHolidayDates: [],
          skippedWeeklyOffDates: [],
          attendanceInteractions: [],
          idempotent: true,
        };
      }

      if (leaveApp.status !== 'pending') {
        throw new AppSecurityError(400, 'LEAVE_ALREADY_DECIDED', `Leave application is already ${leaveApp.status}.`);
      }

      const cleanRejection = rejectionReason ? sanitizeText(rejectionReason, 300) : null;

      let attendanceRecord: typeof attendance.$inferSelect | null = null;
      let attendanceRecords: (typeof attendance.$inferSelect)[] = [];
      let preservedAttendanceRecords: (typeof attendance.$inferSelect)[] = [];
      let skippedHolidayDates: string[] = [];
      let skippedWeeklyOffDates: string[] = [];
      let attendanceInteractions: LeaveAttendanceInteraction[] = [];
      let transitions: LeaveAttendanceTransitionRecord[] = [];
      let eligibleDates: string[] = [];

      let updated: typeof leaveApplications.$inferSelect;

      if (decision === 'approved') {
        // Ensure no other approved leave already covers an overlapping range for this employee
        const approvedOverlaps = await tx
          .select({ id: leaveApplications.id })
          .from(leaveApplications)
          .where(
            and(
              eq(leaveApplications.organizationId, organizationId),
              eq(leaveApplications.employeeId, leaveApp.employeeId),
              eq(leaveApplications.status, 'approved'),
              sql`${leaveApplications.id} <> ${leaveId}`,
              sql`${leaveApplications.startDate} <= ${leaveApp.endDate} AND ${leaveApplications.endDate} >= ${leaveApp.startDate}`
            )
          );

        if (approvedOverlaps.length > 0) {
          throw new AppSecurityError(
            400,
            'LEAVE_OVERLAP',
            'Cannot approve leave because another approved leave overlaps this date range.'
          );
        }

        const reconciled = await reconcileApprovedLeaveAttendance(tx, {
          organizationId,
          leaveApp,
          actorEmail,
        });

        if (reconciled.eligibleDates.length === 0) {
          throw new AppSecurityError(
            400,
            'NO_ELIGIBLE_LEAVE_DAYS',
            'Cannot approve leave because all dates in this range are holidays or weekly off days.'
          );
        }

        [updated] = await tx
          .update(leaveApplications)
          .set({
            status: 'approved',
            approvedByEmail: actorEmail,
            rejectionReason: null,
            totalDays: reconciled.eligibleDates.length,
          })
          .where(eq(leaveApplications.id, leaveId))
          .returning();

        attendanceRecords = reconciled.attendanceRecords;
        attendanceRecord = attendanceRecords[0] || null;
        preservedAttendanceRecords = reconciled.preservedAttendanceRecords;
        skippedHolidayDates = reconciled.skippedHolidayDates;
        skippedWeeklyOffDates = reconciled.skippedWeeklyOffDates;
        attendanceInteractions = reconciled.interactions;
        transitions = reconciled.transitions;
        eligibleDates = reconciled.eligibleDates;
      } else {
        [updated] = await tx
          .update(leaveApplications)
          .set({
            status: 'rejected',
            approvedByEmail: actorEmail,
            rejectionReason: cleanRejection,
          })
          .where(eq(leaveApplications.id, leaveId))
          .returning();

        await cleanupLeaveAttendanceRows(tx, { organizationId, leaveApp: updated });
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
          assignedShiftId: emp?.shiftId ?? null,
          decision,
          approvedByEmail: actorEmail,
          rejectionReason: cleanRejection,
          eligibleDates,
          skippedHolidayDates,
          skippedWeeklyOffDates,
          preservedDates: preservedAttendanceRecords.map((r) => r.date),
          attendanceTransitions: transitions,
        }),
      });

      await publishBusinessEvent({
        organizationId,
        eventType: 'leave.decided',
        sourceId: String(updated.id),
        idempotencySalt: `from:pending:to:${decision}`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'leave_application',
          id: updated.id,
          leaveId: updated.id,
          employeeId: leaveApp.employeeId,
          employeeName: emp?.fullName ?? null,
          status: updated.status,
          previousStatus: leaveApp.status,
          decision,
          approvedByEmail: actorEmail,
          rejectionReason: cleanRejection,
          startDate: leaveApp.startDate,
          endDate: leaveApp.endDate,
        },
      });

      return {
        leaveApplication: updated,
        attendanceRecord,
        attendanceRecords,
        preservedAttendanceRecords,
        skippedHolidayDates,
        skippedWeeklyOffDates,
        attendanceInteractions,
        idempotent: false,
      };
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    if (isUniqueConstraintViolation(error, 'attendance_org_emp_date_uidx')) {
      throw new AppSecurityError(
        409,
        'ATTENDANCE_DUPLICATE_CONFLICT',
        'Attendance duplicate conflict prevented while processing leave approval.'
      );
    }
    throw error;
  }
}

export async function cancelLeaveApplicationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  leaveId: number,
  cancelReason?: string,
  options?: { enforceSelfOnly?: boolean }
) {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  if (!Number.isInteger(leaveId) || leaveId <= 0) {
    throw new AppSecurityError(400, 'INVALID_LEAVE_ID', 'Invalid leave application ID.');
  }

  return await db.transaction(async (tx) => {
    const [preRead] = await tx
      .select({ id: leaveApplications.id, employeeId: leaveApplications.employeeId })
      .from(leaveApplications)
      .where(
        and(
          eq(leaveApplications.id, leaveId),
          eq(leaveApplications.organizationId, organizationId)
        )
      );

    if (!preRead) {
      throw new AppSecurityError(404, 'LEAVE_NOT_FOUND', 'Leave application not found in this organization.');
    }

    await tx.execute(
      sql`SELECT id FROM employees WHERE id = ${preRead.employeeId} AND organization_id = ${organizationId} FOR UPDATE`
    );
    await tx.execute(
      sql`SELECT id FROM leave_applications WHERE id = ${leaveId} AND organization_id = ${organizationId} FOR UPDATE`
    );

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

    const [emp] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.id, leaveApp.employeeId), eq(employees.organizationId, organizationId)));

    if (options?.enforceSelfOnly) {
      const normalizedActorEmail = String(actorEmail || '').trim().toLowerCase();
      const matchesUser = emp?.userId !== null && emp?.userId !== undefined && Number(emp.userId) === actorUserId;
      const matchesEmail = Boolean(emp?.email && normalizedActorEmail && emp.email.trim().toLowerCase() === normalizedActorEmail);
      if (!matchesUser && !matchesEmail) {
        throw new AppSecurityError(
          403,
          'FORBIDDEN',
          'Employees may only cancel their own leave applications.'
        );
      }
    }

    if (leaveApp.status === 'rejected') {
      throw new AppSecurityError(
        400,
        'LEAVE_CANNOT_CANCEL',
        'Rejected leave applications cannot be cancelled.'
      );
    }

    if (leaveApp.status === 'cancelled') {
      const cleanup = await cleanupLeaveAttendanceRows(tx, { organizationId, leaveApp });
      return {
        leaveApplication: leaveApp,
        ...cleanup,
        idempotent: true,
      };
    }

    const previousStatus = leaveApp.status;
    const cleanReason = cancelReason ? sanitizeText(cancelReason, 300) : null;

    const [updated] = await tx
      .update(leaveApplications)
      .set({
        status: 'cancelled',
        rejectionReason: cleanReason || leaveApp.rejectionReason || null,
      })
      .where(eq(leaveApplications.id, leaveId))
      .returning();

    const cleanup =
      previousStatus === 'approved'
        ? await cleanupLeaveAttendanceRows(tx, { organizationId, leaveApp: updated })
        : { revertedCount: 0, deletedCount: 0, preservedCount: 0 };

    await tx.insert(notifications).values({
      organizationId,
      userId: emp?.userId || actorUserId,
      title: 'Leave Request Cancelled',
      message: `${emp?.fullName || 'Employee'}'s leave request (${leaveApp.startDate} to ${leaveApp.endDate}) was cancelled by ${actorEmail}.`,
      isRead: false,
    });

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'LEAVE_APPLICATION_CANCELLED',
      entityType: 'leave_application',
      entityId: String(leaveId),
      metadataJson: JSON.stringify({
        employeeId: leaveApp.employeeId,
        previousStatus,
        cancelReason: cleanReason,
        ...cleanup,
      }),
    });

    return {
      leaveApplication: updated,
      ...cleanup,
      idempotent: false,
    };
  });
}

// ============================================================================
// PHASE 4D-1 (F-012): TEAM MODULE & API COMPLETION WORKFLOWS
// ============================================================================

const TEAM_FORBIDDEN_BODY_FIELDS = [
  'organizationId',
  'organization_id',
  'orgId',
  'org_id',
  'permissions',
  'isSuperAdmin',
  'is_super_admin',
  'ownerId',
  'owner_id',
  'createdBy',
  'created_by',
  'token',
  'invitedByEmail',
  'invited_by_email',
  'userId',
  'user_id',
  'expiresAt',
  'expires_at',
] as const;

export function assertNoForbiddenTeamPayloadFields(
  payload: Record<string, any>,
  extraForbiddenFields: string[] = []
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Request body must be a valid JSON object.');
  }

  const allForbidden = [...TEAM_FORBIDDEN_BODY_FIELDS, ...extraForbiddenFields];
  for (const field of allForbidden) {
    if (Object.prototype.hasOwnProperty.call(payload, field) && payload[field] !== undefined) {
      throw new AppSecurityError(
        400,
        'FORBIDDEN_PAYLOAD_FIELD',
        `Client payload must not include protected or server-controlled field '${field}'.`
      );
    }
  }
}

export function parseSafeTeamPagination(query: Record<string, any> = {}) {
  let page = 1;
  let limit = 25;

  if (query.page !== undefined && query.page !== '') {
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 10000) {
      throw new AppSecurityError(
        400,
        'INVALID_PAGINATION',
        'Pagination parameter "page" must be an integer between 1 and 10000.'
      );
    }
    page = parsedPage;
  }

  if (query.limit !== undefined && query.limit !== '') {
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      throw new AppSecurityError(
        400,
        'INVALID_PAGINATION',
        'Pagination parameter "limit" must be an integer between 1 and 100.'
      );
    }
    limit = parsedLimit;
  }

  return { page, limit };
}

function assertPrivilegedTeamActor(actorRole: string) {
  const normalized = String(actorRole || '').trim().toLowerCase();
  if (normalized !== 'owner' && normalized !== 'admin') {
    throw new AppSecurityError(
      403,
      'TEAM_ADMIN_REQUIRED',
      'Only workspace owners and administrators are authorized to perform this team management action.'
    );
  }
  return normalized as 'owner' | 'admin';
}

export interface ListTeamMembersQuery {
  page?: unknown;
  limit?: unknown;
  role?: unknown;
  status?: unknown;
  departmentId?: unknown;
  search?: unknown;
}

export async function listTeamMembersWorkflow(
  organizationId: number,
  query: ListTeamMembersQuery = {}
) {
  const { page, limit } = parseSafeTeamPagination(query as Record<string, any>);

  let roleFilter: string | null = null;
  if (query.role !== undefined && query.role !== '' && query.role !== 'all') {
    if (!isValidTeamRole(query.role)) {
      throw new AppSecurityError(
        400,
        'INVALID_ROLE_FILTER',
        `Invalid role filter. Must be one of: owner, admin, manager, employee.`
      );
    }
    roleFilter = query.role;
  }

  let statusFilter: string | null = null;
  if (query.status !== undefined && query.status !== '' && query.status !== 'all') {
    if (!isValidTeamMemberStatus(query.status)) {
      throw new AppSecurityError(
        400,
        'INVALID_STATUS_FILTER',
        `Invalid status filter. Must be one of: active, inactive, suspended.`
      );
    }
    statusFilter = query.status;
  }

  let departmentIdFilter: number | null = null;
  if (query.departmentId !== undefined && query.departmentId !== '' && query.departmentId !== 'all') {
    const parsedDept = Number(query.departmentId);
    if (!Number.isInteger(parsedDept) || parsedDept <= 0) {
      throw new AppSecurityError(400, 'INVALID_DEPARTMENT_FILTER', 'Invalid departmentId filter.');
    }
    departmentIdFilter = parsedDept;
  }

  const searchFilter =
    typeof query.search === 'string' && query.search.trim().length > 0
      ? sanitizeText(query.search.trim().toLowerCase(), 120)
      : null;

  const membershipRows = await db
    .select({
      id: organizationMemberships.id,
      organizationId: organizationMemberships.organizationId,
      userId: organizationMemberships.userId,
      role: organizationMemberships.role,
      status: organizationMemberships.status,
      joinedAt: organizationMemberships.joinedAt,
      fullName: users.fullName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      isSuperAdmin: users.isSuperAdmin,
    })
    .from(organizationMemberships)
    .innerJoin(users, eq(organizationMemberships.userId, users.id))
    .where(eq(organizationMemberships.organizationId, organizationId));

  // Load tenant-scoped employee profiles & departments (explicitly omit salary and emergencyContactJson)
  const [tenantEmployees, tenantDepartments] = await Promise.all([
    db
      .select({
        id: employees.id,
        userId: employees.userId,
        email: employees.email,
        phone: employees.phone,
        employeeCode: employees.employeeCode,
        designation: employees.designation,
        departmentId: employees.departmentId,
        employmentType: employees.employmentType,
        workLocation: employees.workLocation,
        status: employees.status,
      })
      .from(employees)
      .where(eq(employees.organizationId, organizationId)),
    db
      .select({
        id: departments.id,
        name: departments.name,
      })
      .from(departments)
      .where(eq(departments.organizationId, organizationId)),
  ]);

  const deptNameById = new Map<number, string>();
  for (const d of tenantDepartments) {
    deptNameById.set(d.id, d.name);
  }

  const empByUserId = new Map<number, (typeof tenantEmployees)[number]>();
  const empByEmail = new Map<string, (typeof tenantEmployees)[number]>();
  for (const emp of tenantEmployees) {
    if (emp.userId) empByUserId.set(emp.userId, emp);
    if (emp.email) empByEmail.set(emp.email.trim().toLowerCase(), emp);
  }

  const roleOrder: Record<string, number> = { owner: 0, admin: 1, manager: 2, employee: 3 };

  const enrichedMembers = membershipRows
    .map((m) => {
      const linkedEmp =
        empByUserId.get(m.userId) ||
        (m.email ? empByEmail.get(m.email.trim().toLowerCase()) : undefined);

      return {
        id: String(m.id),
        organizationId: String(m.organizationId),
        userId: String(m.userId),
        role: m.role,
        status: m.status,
        joinedAt: m.joinedAt instanceof Date ? m.joinedAt.toISOString() : String(m.joinedAt),
        fullName: m.fullName,
        email: m.email,
        phone: linkedEmp?.phone || null,
        avatarUrl: m.avatarUrl || null,
        isSuperAdmin: Boolean(m.isSuperAdmin),
        employeeProfile: linkedEmp
          ? {
              id: String(linkedEmp.id),
              employeeCode: linkedEmp.employeeCode,
              designation: linkedEmp.designation,
              departmentId: linkedEmp.departmentId ? String(linkedEmp.departmentId) : null,
              departmentName: linkedEmp.departmentId
                ? deptNameById.get(linkedEmp.departmentId) || null
                : null,
              employmentType: linkedEmp.employmentType,
              workLocation: linkedEmp.workLocation || null,
              status: linkedEmp.status,
            }
          : null,
      };
    })
    .sort((a, b) => {
      const rankDiff = (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
      if (rankDiff !== 0) return rankDiff;
      return a.fullName.localeCompare(b.fullName);
    });

  // Compute summary metrics across all tenant memberships
  const summary = {
    totalMembers: enrichedMembers.length,
    activeMembers: enrichedMembers.filter((m) => m.status === 'active').length,
    suspendedMembers: enrichedMembers.filter((m) => m.status === 'suspended').length,
    inactiveMembers: enrichedMembers.filter((m) => m.status === 'inactive').length,
    ownersAndAdmins: enrichedMembers.filter((m) => m.role === 'owner' || m.role === 'admin').length,
    managers: enrichedMembers.filter((m) => m.role === 'manager').length,
    employees: enrichedMembers.filter((m) => m.role === 'employee').length,
  };

  // Apply query filters
  const filtered = enrichedMembers.filter((m) => {
    if (roleFilter && m.role !== roleFilter) return false;
    if (statusFilter && m.status !== statusFilter) return false;
    if (departmentIdFilter !== null) {
      const memberDeptId = m.employeeProfile?.departmentId
        ? Number(m.employeeProfile.departmentId)
        : null;
      if (memberDeptId !== departmentIdFilter) return false;
    }
    if (searchFilter) {
      const haystack = [
        m.fullName,
        m.email,
        m.role,
        m.status,
        m.employeeProfile?.designation || '',
        m.employeeProfile?.departmentName || '',
        m.employeeProfile?.employeeCode || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchFilter)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const paginatedMembers = filtered.slice(offset, offset + limit);

  return {
    members: paginatedMembers,
    total,
    page,
    limit,
    totalPages,
    summary,
  };
}

export async function getTeamMemberDetailWorkflow(organizationId: number, memberId: number) {
  if (!Number.isInteger(memberId) || memberId <= 0) {
    throw new AppSecurityError(400, 'INVALID_MEMBER_ID', 'Invalid team member ID.');
  }

  const [memberRow] = await db
    .select({
      id: organizationMemberships.id,
      organizationId: organizationMemberships.organizationId,
      userId: organizationMemberships.userId,
      role: organizationMemberships.role,
      status: organizationMemberships.status,
      joinedAt: organizationMemberships.joinedAt,
      fullName: users.fullName,
      email: users.email,
      avatarUrl: users.avatarUrl,
      isSuperAdmin: users.isSuperAdmin,
    })
    .from(organizationMemberships)
    .innerJoin(users, eq(organizationMemberships.userId, users.id))
    .where(
      and(
        eq(organizationMemberships.id, memberId),
        eq(organizationMemberships.organizationId, organizationId)
      )
    );

  if (!memberRow) {
    throw new AppSecurityError(
      404,
      'TEAM_MEMBER_NOT_FOUND',
      'Team member not found in this organization.'
    );
  }

  // Find linked employee within the SAME organization (explicitly omit salary and emergencyContactJson)
  const tenantEmployees = await db
    .select({
      id: employees.id,
      userId: employees.userId,
      email: employees.email,
      phone: employees.phone,
      employeeCode: employees.employeeCode,
      designation: employees.designation,
      departmentId: employees.departmentId,
      employmentType: employees.employmentType,
      workLocation: employees.workLocation,
      joiningDate: employees.joiningDate,
      status: employees.status,
    })
    .from(employees)
    .where(eq(employees.organizationId, organizationId));

  const linkedEmp =
    tenantEmployees.find((e) => e.userId === memberRow.userId) ||
    tenantEmployees.find(
      (e) => e.email && e.email.trim().toLowerCase() === memberRow.email.trim().toLowerCase()
    ) ||
    null;

  let departmentName: string | null = null;
  if (linkedEmp?.departmentId) {
    const [dept] = await db
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(
        and(
          eq(departments.id, linkedEmp.departmentId),
          eq(departments.organizationId, organizationId)
        )
      );
    departmentName = dept?.name || null;
  }

  // Fetch recent tenant-scoped audit logs involving this member
  const recentAuditRows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      actorEmail: auditLogs.actorEmail,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, organizationId),
        eq(auditLogs.entityId, String(memberRow.id))
      )
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(10);

  return {
    member: {
      id: String(memberRow.id),
      organizationId: String(memberRow.organizationId),
      userId: String(memberRow.userId),
      role: memberRow.role,
      status: memberRow.status,
      joinedAt:
        memberRow.joinedAt instanceof Date
          ? memberRow.joinedAt.toISOString()
          : String(memberRow.joinedAt),
      fullName: memberRow.fullName,
      email: memberRow.email,
      phone: linkedEmp?.phone || null,
      avatarUrl: memberRow.avatarUrl || null,
      isSuperAdmin: Boolean(memberRow.isSuperAdmin),
      employeeProfile: linkedEmp
        ? {
            id: String(linkedEmp.id),
            employeeCode: linkedEmp.employeeCode,
            designation: linkedEmp.designation,
            departmentId: linkedEmp.departmentId ? String(linkedEmp.departmentId) : null,
            departmentName,
            employmentType: linkedEmp.employmentType,
            workLocation: linkedEmp.workLocation || null,
            joiningDate: linkedEmp.joiningDate,
            status: linkedEmp.status,
          }
        : null,
      recentActivity: recentAuditRows.map((a) => ({
        id: String(a.id),
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        actorEmail: a.actorEmail,
        createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt),
      })),
    },
  };
}

export interface ListTeamInvitationsQuery {
  page?: unknown;
  limit?: unknown;
  status?: unknown;
  role?: unknown;
  search?: unknown;
}

export async function listTeamInvitationsWorkflow(
  organizationId: number,
  query: ListTeamInvitationsQuery = {}
) {
  const { page, limit } = parseSafeTeamPagination(query as Record<string, any>);

  let statusFilter: string | null = null;
  if (query.status !== undefined && query.status !== '' && query.status !== 'all') {
    if (!isValidTeamInvitationStatus(query.status)) {
      throw new AppSecurityError(
        400,
        'INVALID_INVITATION_STATUS_FILTER',
        'Invalid invitation status filter. Must be one of: pending, accepted, expired, revoked.'
      );
    }
    statusFilter = query.status;
  }

  let roleFilter: string | null = null;
  if (query.role !== undefined && query.role !== '' && query.role !== 'all') {
    if (!isValidAssignableTeamRole(query.role)) {
      throw new AppSecurityError(
        400,
        'INVALID_INVITATION_ROLE_FILTER',
        'Invalid invitation role filter. Must be one of: admin, manager, employee.'
      );
    }
    roleFilter = query.role;
  }

  const searchFilter =
    typeof query.search === 'string' && query.search.trim().length > 0
      ? sanitizeText(query.search.trim().toLowerCase(), 120)
      : null;

  // Explicitly select columns WITHOUT token so secret tokens are never exposed
  const invitationRows = await db
    .select({
      id: organizationInvitations.id,
      organizationId: organizationInvitations.organizationId,
      email: organizationInvitations.email,
      role: organizationInvitations.role,
      status: organizationInvitations.status,
      invitedByEmail: organizationInvitations.invitedByEmail,
      expiresAt: organizationInvitations.expiresAt,
      createdAt: organizationInvitations.createdAt,
    })
    .from(organizationInvitations)
    .where(eq(organizationInvitations.organizationId, organizationId))
    .orderBy(desc(organizationInvitations.createdAt));

  const now = new Date();
  const mappedInvitations = invitationRows.map((inv) => {
    const effectiveStatus = computeEffectiveInvitationStatus(inv, now);
    return {
      id: String(inv.id),
      organizationId: String(inv.organizationId),
      email: inv.email,
      role: inv.role,
      status: inv.status,
      effectiveStatus,
      invitedByEmail: inv.invitedByEmail || null,
      expiresAt: inv.expiresAt instanceof Date ? inv.expiresAt.toISOString() : String(inv.expiresAt),
      createdAt: inv.createdAt instanceof Date ? inv.createdAt.toISOString() : String(inv.createdAt),
    };
  });

  const filtered = mappedInvitations.filter((inv) => {
    if (statusFilter && inv.effectiveStatus !== statusFilter) return false;
    if (roleFilter && inv.role !== roleFilter) return false;
    if (searchFilter) {
      const haystack = `${inv.email} ${inv.role} ${inv.effectiveStatus} ${inv.invitedByEmail || ''}`.toLowerCase();
      if (!haystack.includes(searchFilter)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;

  return {
    invitations: filtered.slice(offset, offset + limit),
    total,
    page,
    limit,
    totalPages,
  };
}

export async function createTeamInvitationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  actorRole: string,
  payload: Record<string, any>
) {
  assertNoForbiddenTeamPayloadFields(payload, ['status']);
  const verifiedActorRole = assertPrivilegedTeamActor(actorRole);

  const normalizedEmail = normalizeEmail(payload.email);
  if (!normalizedEmail || !isValidEmail(normalizedEmail)) {
    throw new AppSecurityError(
      400,
      'INVALID_INVITATION_EMAIL',
      'A valid email address is required to send a team invitation.'
    );
  }

  const requestedRole = String(payload.role || '').trim();
  if (!(ALLOWED_INVITATION_ROLES as readonly string[]).includes(requestedRole)) {
    logSecurityEvent({
      event: 'INVITATION_PRIVILEGE_BLOCKED',
      actorEmail,
      organizationId,
      details: `Blocked team invitation creation with invalid or disallowed role '${requestedRole}'.`,
    });
    throw new AppSecurityError(
      400,
      'INVALID_INVITATION_ROLE',
      `Invalid invitation role. Allowed roles: ${ALLOWED_INVITATION_ROLES.join(', ')}.`
    );
  }

  // Enforce role hierarchy: an Admin cannot invite another Admin if only Owners can promote to Admin,
  // or keep consistent with repository.ts where Owner/Admin can invite allowed roles; however prevent escalating above actor's authority.
  if (verifiedActorRole === 'admin' && requestedRole === 'owner') {
    throw new AppSecurityError(403, 'ROLE_ESCALATION_FORBIDDEN', 'Cannot invite an owner.');
  }

  // Ensure default SaaS plan catalog is seeded before opening locked transaction
  await ensureDefaultSaaSPlansSeeded();

  return await db.transaction(async (tx) => {
    // Lock parent organization row to serialize concurrent team seat allocations per tenant
    const lockRes: any = await tx.execute(
      sql`SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE`
    );
    const lockedRows = Array.isArray(lockRes?.rows) ? lockRes.rows : [];
    if (lockedRows.length === 0) {
      throw new AppSecurityError(
        404,
        'ORGANIZATION_NOT_FOUND',
        'Workspace organization was not found.'
      );
    }

    // 0. Enforce active workspace/subscription status BEFORE duplicate/quota checks
    const subscriptionStatusCheck = await checkFeatureEntitlementAndQuota(
      organizationId,
      'basic',
      undefined,
      { executor: tx, skipSeed: true }
    );
    if (!subscriptionStatusCheck.allowed) {
      throw new AppSecurityError(
        403,
        subscriptionStatusCheck.code || 'SUBSCRIPTION_SUSPENDED',
        subscriptionStatusCheck.message ||
          'Subscription status does not allow creating team invitations.'
      );
    }

    // 1. Check if email already belongs to an active member of this organization
    const existingMemberRows = await tx
      .select({
        membershipId: organizationMemberships.id,
        status: organizationMemberships.status,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          sql`lower(${users.email}) = ${normalizedEmail}`
        )
      );

    if (existingMemberRows.some((m) => m.status === 'active')) {
      throw new AppSecurityError(
        409,
        'MEMBER_ALREADY_ACTIVE',
        'A team member with this email address is already active in this workspace.'
      );
    }

    // 2. Check if there is already an unexpired pending invitation for this email in this organization
    const existingInvitations = await tx
      .select()
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.organizationId, organizationId),
          sql`lower(${organizationInvitations.email}) = ${normalizedEmail}`,
          eq(organizationInvitations.status, 'pending')
        )
      );

    const now = new Date();
    const activePending = existingInvitations.find(
      (inv) => inv.expiresAt && new Date(inv.expiresAt).getTime() > now.getTime()
    );
    if (activePending) {
      throw new AppSecurityError(
        409,
        'INVITATION_ALREADY_PENDING',
        'An active pending invitation already exists for this email address in this workspace.'
      );
    }

    // 3. Enforce team seat quota (active members + unexpired pending invitations) under lock
    const seatQuotaCheck = await checkFeatureEntitlementAndQuota(
      organizationId,
      'basic',
      'team_members',
      { executor: tx, skipSeed: true }
    );
    if (!seatQuotaCheck.allowed) {
      throw new AppSecurityError(
        403,
        seatQuotaCheck.code || 'QUOTA_EXCEEDED',
        seatQuotaCheck.message ||
          'Team seat quota exceeded for the current subscription plan.'
      );
    }

    const token = `inv_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [created] = await tx
      .insert(organizationInvitations)
      .values({
        organizationId,
        email: normalizedEmail,
        role: requestedRole,
        token,
        status: 'pending',
        invitedByEmail: actorEmail,
        expiresAt,
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'TEAM_INVITATION_CREATED',
      entityType: 'invitation',
      entityId: String(created.id),
      metadataJson: JSON.stringify({
        email: normalizedEmail,
        role: requestedRole,
        expiresAt: expiresAt.toISOString(),
      }),
    });

    return {
      id: String(created.id),
      organizationId: String(created.organizationId),
      email: created.email,
      role: created.role,
      status: created.status,
      effectiveStatus: 'pending' as const,
      invitedByEmail: created.invitedByEmail,
      expiresAt: created.expiresAt.toISOString(),
      createdAt: created.createdAt.toISOString(),
    };
  });
}

export async function revokeTeamInvitationWorkflow(
  organizationId: number,
  invitationId: number,
  actorUserId: number,
  actorEmail: string,
  actorRole: string
) {
  assertPrivilegedTeamActor(actorRole);

  if (!Number.isInteger(invitationId) || invitationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_INVITATION_ID', 'Invalid invitation ID.');
  }

  return await db.transaction(async (tx) => {
    const [invitation] = await tx
      .select()
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.id, invitationId),
          eq(organizationInvitations.organizationId, organizationId)
        )
      );

    if (!invitation) {
      throw new AppSecurityError(
        404,
        'INVITATION_NOT_FOUND',
        'Invitation not found in this organization.'
      );
    }

    if (invitation.status === 'accepted') {
      throw new AppSecurityError(
        409,
        'INVITATION_ALREADY_ACCEPTED',
        'Cannot revoke an invitation that has already been accepted.'
      );
    }

    if (invitation.status === 'revoked') {
      throw new AppSecurityError(
        409,
        'INVITATION_ALREADY_REVOKED',
        'This invitation has already been revoked.'
      );
    }

    const [updated] = await tx
      .update(organizationInvitations)
      .set({ status: 'revoked' })
      .where(
        and(
          eq(organizationInvitations.id, invitationId),
          eq(organizationInvitations.organizationId, organizationId)
        )
      )
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'TEAM_INVITATION_REVOKED',
      entityType: 'invitation',
      entityId: String(invitationId),
      metadataJson: JSON.stringify({
        email: invitation.email,
        previousStatus: invitation.status,
      }),
    });

    return {
      id: String(updated.id),
      organizationId: String(updated.organizationId),
      email: updated.email,
      role: updated.role,
      status: updated.status,
      effectiveStatus: 'revoked' as const,
      invitedByEmail: updated.invitedByEmail,
      expiresAt: updated.expiresAt.toISOString(),
      createdAt: updated.createdAt.toISOString(),
    };
  });
}

export async function updateTeamMemberRoleWorkflow(
  organizationId: number,
  memberId: number,
  newRoleInput: unknown,
  actorUserId: number,
  actorEmail: string,
  actorRole: string
) {
  const verifiedActorRole = assertPrivilegedTeamActor(actorRole);

  if (!Number.isInteger(memberId) || memberId <= 0) {
    throw new AppSecurityError(400, 'INVALID_MEMBER_ID', 'Invalid team member ID.');
  }

  const newRole = typeof newRoleInput === 'string' ? newRoleInput.trim() : '';
  if (!newRole) {
    throw new AppSecurityError(400, 'INVALID_MEMBER_ROLE', 'A valid role is required.');
  }

  if (newRole === 'owner') {
    logSecurityEvent({
      event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
      actorEmail,
      organizationId,
      details: `Blocked attempt to assign 'owner' role to membership #${memberId}.`,
    });
    throw new AppSecurityError(
      403,
      'OWNER_ROLE_ASSIGNMENT_FORBIDDEN',
      'The workspace owner role cannot be assigned via team role updates.'
    );
  }

  if (!isValidAssignableTeamRole(newRole)) {
    throw new AppSecurityError(
      400,
      'INVALID_MEMBER_ROLE',
      'Invalid team role. Allowed assignable roles are: admin, manager, employee.'
    );
  }

  return await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: organizationMemberships.id,
        organizationId: organizationMemberships.organizationId,
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        joinedAt: organizationMemberships.joinedAt,
        fullName: users.fullName,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      );

    if (!target) {
      throw new AppSecurityError(
        404,
        'TEAM_MEMBER_NOT_FOUND',
        'Team member not found in this organization.'
      );
    }

    if (target.userId === actorUserId) {
      logSecurityEvent({
        event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
        actorEmail,
        organizationId,
        details: `Actor attempted to modify their own role on membership #${memberId}.`,
      });
      throw new AppSecurityError(
        403,
        'SELF_ROLE_MODIFICATION_FORBIDDEN',
        'You cannot modify your own workspace role.'
      );
    }

    if (target.role === 'owner') {
      logSecurityEvent({
        event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
        actorEmail,
        organizationId,
        details: `Blocked attempt to modify workspace owner role (membership #${memberId}).`,
      });
      throw new AppSecurityError(
        403,
        'OWNER_ACCOUNT_PROTECTED',
        'The workspace owner role is protected and cannot be modified.'
      );
    }

    if (target.isSuperAdmin) {
      throw new AppSecurityError(
        403,
        'SUPER_ADMIN_ACCOUNT_PROTECTED',
        'Platform super-admin memberships cannot be modified.'
      );
    }

    // Admin hierarchy enforcement: an admin cannot modify another admin OR promote someone to admin
    if (verifiedActorRole === 'admin') {
      if (target.role === 'admin') {
        throw new AppSecurityError(
          403,
          'INSUFFICIENT_ROLE_HIERARCHY',
          'Only the workspace owner can change the role of an administrator.'
        );
      }
      if (newRole === 'admin') {
        logSecurityEvent({
          event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
          actorEmail,
          organizationId,
          details: `Admin attempted to promote membership #${memberId} to 'admin'.`,
        });
        throw new AppSecurityError(
          403,
          'ROLE_ESCALATION_FORBIDDEN',
          'Only the workspace owner can promote a team member to administrator.'
        );
      }
    }

    const [updated] = await tx
      .update(organizationMemberships)
      .set({ role: newRole })
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      )
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'TEAM_MEMBER_ROLE_UPDATED',
      entityType: 'organization_membership',
      entityId: String(memberId),
      metadataJson: JSON.stringify({
        targetUserId: target.userId,
        targetEmail: target.email,
        previousRole: target.role,
        newRole,
      }),
    });

    return {
      id: String(updated.id),
      organizationId: String(updated.organizationId),
      userId: String(updated.userId),
      role: updated.role,
      status: updated.status,
      joinedAt: updated.joinedAt.toISOString(),
      fullName: target.fullName,
      email: target.email,
    };
  });
}

export async function updateTeamMemberStatusWorkflow(
  organizationId: number,
  memberId: number,
  newStatusInput: unknown,
  actorUserId: number,
  actorEmail: string,
  actorRole: string
) {
  const verifiedActorRole = assertPrivilegedTeamActor(actorRole);

  if (!Number.isInteger(memberId) || memberId <= 0) {
    throw new AppSecurityError(400, 'INVALID_MEMBER_ID', 'Invalid team member ID.');
  }

  const newStatus = typeof newStatusInput === 'string' ? newStatusInput.trim() : '';
  if (!isValidTeamMemberStatus(newStatus)) {
    throw new AppSecurityError(
      400,
      'INVALID_MEMBER_STATUS',
      'Invalid member status. Allowed values are: active, inactive, suspended.'
    );
  }

  return await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: organizationMemberships.id,
        organizationId: organizationMemberships.organizationId,
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        joinedAt: organizationMemberships.joinedAt,
        fullName: users.fullName,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      );

    if (!target) {
      throw new AppSecurityError(
        404,
        'TEAM_MEMBER_NOT_FOUND',
        'Team member not found in this organization.'
      );
    }

    if (target.userId === actorUserId) {
      throw new AppSecurityError(
        403,
        'SELF_STATUS_MODIFICATION_FORBIDDEN',
        'You cannot suspend or deactivate your own workspace membership.'
      );
    }

    if (target.role === 'owner') {
      throw new AppSecurityError(
        403,
        'OWNER_ACCOUNT_PROTECTED',
        'The workspace owner account cannot be suspended or deactivated.'
      );
    }

    if (target.isSuperAdmin) {
      throw new AppSecurityError(
        403,
        'SUPER_ADMIN_ACCOUNT_PROTECTED',
        'Platform super-admin memberships cannot be suspended or deactivated.'
      );
    }

    if (verifiedActorRole === 'admin' && target.role === 'admin') {
      throw new AppSecurityError(
        403,
        'INSUFFICIENT_ROLE_HIERARCHY',
        'Only the workspace owner can change the status of an administrator.'
      );
    }

    const [updated] = await tx
      .update(organizationMemberships)
      .set({ status: newStatus })
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      )
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'TEAM_MEMBER_STATUS_UPDATED',
      entityType: 'organization_membership',
      entityId: String(memberId),
      metadataJson: JSON.stringify({
        targetUserId: target.userId,
        targetEmail: target.email,
        previousStatus: target.status,
        newStatus,
      }),
    });

    return {
      id: String(updated.id),
      organizationId: String(updated.organizationId),
      userId: String(updated.userId),
      role: updated.role,
      status: updated.status,
      joinedAt: updated.joinedAt.toISOString(),
      fullName: target.fullName,
      email: target.email,
    };
  });
}

export async function removeTeamMemberWorkflow(
  organizationId: number,
  memberId: number,
  actorUserId: number,
  actorEmail: string,
  actorRole: string
) {
  const verifiedActorRole = assertPrivilegedTeamActor(actorRole);

  if (!Number.isInteger(memberId) || memberId <= 0) {
    throw new AppSecurityError(400, 'INVALID_MEMBER_ID', 'Invalid team member ID.');
  }

  return await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: organizationMemberships.id,
        organizationId: organizationMemberships.organizationId,
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        fullName: users.fullName,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      );

    if (!target) {
      throw new AppSecurityError(
        404,
        'TEAM_MEMBER_NOT_FOUND',
        'Team member not found in this organization.'
      );
    }

    if (target.userId === actorUserId) {
      throw new AppSecurityError(
        403,
        'SELF_REMOVAL_FORBIDDEN',
        'You cannot remove your own workspace membership.'
      );
    }

    if (target.role === 'owner') {
      throw new AppSecurityError(
        403,
        'OWNER_ACCOUNT_PROTECTED',
        'The workspace owner cannot be removed from the organization.'
      );
    }

    if (target.isSuperAdmin) {
      throw new AppSecurityError(
        403,
        'SUPER_ADMIN_ACCOUNT_PROTECTED',
        'Platform super-admin memberships cannot be removed.'
      );
    }

    if (verifiedActorRole === 'admin' && target.role === 'admin') {
      throw new AppSecurityError(
        403,
        'INSUFFICIENT_ROLE_HIERARCHY',
        'Only the workspace owner can remove an administrator.'
      );
    }

    // Safely unlink any same-tenant employee record referencing this userId without deleting historical HR records
    await tx
      .update(employees)
      .set({ userId: null })
      .where(
        and(
          eq(employees.organizationId, organizationId),
          eq(employees.userId, target.userId)
        )
      );

    await tx
      .delete(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      );

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'TEAM_MEMBER_REMOVED',
      entityType: 'organization_membership',
      entityId: String(memberId),
      metadataJson: JSON.stringify({
        removedUserId: target.userId,
        removedEmail: target.email,
        removedRole: target.role,
      }),
    });

    return {
      removedMemberId: String(memberId),
      userId: String(target.userId),
      email: target.email,
    };
  });
}

export async function assignTeamMemberDepartmentWorkflow(
  organizationId: number,
  memberId: number,
  departmentIdInput: unknown,
  actorUserId: number,
  actorEmail: string,
  actorRole: string
) {
  assertPrivilegedTeamActor(actorRole);

  if (!Number.isInteger(memberId) || memberId <= 0) {
    throw new AppSecurityError(400, 'INVALID_MEMBER_ID', 'Invalid team member ID.');
  }

  let parsedDepartmentId: number | null = null;
  if (departmentIdInput !== null && departmentIdInput !== '' && departmentIdInput !== undefined) {
    const num = Number(departmentIdInput);
    if (!Number.isInteger(num) || num <= 0) {
      throw new AppSecurityError(400, 'INVALID_DEPARTMENT_ID', 'Invalid department ID.');
    }
    parsedDepartmentId = num;
  }

  return await db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: organizationMemberships.id,
        organizationId: organizationMemberships.organizationId,
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        email: users.email,
        fullName: users.fullName,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.id, memberId),
          eq(organizationMemberships.organizationId, organizationId)
        )
      );

    if (!target) {
      throw new AppSecurityError(
        404,
        'TEAM_MEMBER_NOT_FOUND',
        'Team member not found in this organization.'
      );
    }

    let departmentName: string | null = null;
    if (parsedDepartmentId !== null) {
      const [dept] = await tx
        .select()
        .from(departments)
        .where(
          and(
            eq(departments.id, parsedDepartmentId),
            eq(departments.organizationId, organizationId)
          )
        );
      if (!dept) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Target department does not exist in this organization.'
        );
      }
      departmentName = dept.name;
    }

    // Locate same-tenant employee record by userId or matching email
    const tenantEmps = await tx
      .select()
      .from(employees)
      .where(eq(employees.organizationId, organizationId));

    const linkedEmp =
      tenantEmps.find((e) => e.userId === target.userId) ||
      tenantEmps.find(
        (e) => e.email && e.email.trim().toLowerCase() === target.email.trim().toLowerCase()
      );

    if (!linkedEmp) {
      throw new AppSecurityError(
        400,
        'EMPLOYEE_PROFILE_NOT_LINKED',
        'This team member does not have a linked HR employee record in this workspace.'
      );
    }

    await tx
      .update(employees)
      .set({
        departmentId: parsedDepartmentId,
        userId: linkedEmp.userId || target.userId,
      })
      .where(
        and(
          eq(employees.id, linkedEmp.id),
          eq(employees.organizationId, organizationId)
        )
      );

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'TEAM_MEMBER_DEPARTMENT_UPDATED',
      entityType: 'organization_membership',
      entityId: String(memberId),
      metadataJson: JSON.stringify({
        employeeId: linkedEmp.id,
        departmentId: parsedDepartmentId,
        departmentName,
      }),
    });

    return {
      memberId: String(memberId),
      employeeId: String(linkedEmp.id),
      departmentId: parsedDepartmentId ? String(parsedDepartmentId) : null,
      departmentName,
    };
  });
}


