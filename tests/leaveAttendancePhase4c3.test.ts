import 'dotenv/config';
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  attendance,
  automationExecutions,
  employees,
  holidays,
  leaveApplications,
  leaveTypes,
  notifications,
  organizationMemberships,
  organizations,
  shifts,
  users,
} from '../src/db/schema.ts';
import { createOrganizationForUser } from '../src/db/repository.ts';
import {
  attendanceCheckIn,
  attendanceCheckOut,
  decideLeaveApplicationWorkflow,
  submitLeaveApplicationWorkflow,
} from '../src/db/phase4Workflows.ts';
import {
  computeAttendanceOverviewMetrics,
  computeLeaveTypeEntitlements,
  enrichAttendanceRecords,
} from '../src/lib/attendanceModule.ts';
import { and, asc, eq } from 'drizzle-orm';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-owner-c3': {
    uid: 'phase4c3-owner-uid',
    email: 'owner.c3@nexora-phase4c3.test',
    name: 'Carlos Owner C3',
  },
  'token-emp-c3': {
    uid: 'phase4c3-emp-uid',
    email: 'emp.c3@nexora-phase4c3.test',
    name: 'Emma Employee C3',
  },
  'token-emp2-c3': {
    uid: 'phase4c3-emp2-uid',
    email: 'emp2.c3@nexora-phase4c3.test',
    name: 'Ethan Employee C3',
  },
  'token-owner-b-c3': {
    uid: 'phase4c3-owner-b-uid',
    email: 'owner.b.c3@nexora-phase4c3.test',
    name: 'Bella Owner OrgB C3',
  },
};

let orgId = 0;
let orgBId = 0;
let ownerUserId = 0;
let empUserId = 0;
let emp2UserId = 0;
let ownerBUserId = 0;
let empRecordId = 0;
let emp2RecordId = 0;
let empBRecordId = 0;
let leaveTypeId = 0;

async function apiJson(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

before(async () => {
  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid Firebase ID token');
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  // Seed users
  const [oUser] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-c3'].uid,
      email: TEST_TOKENS['token-owner-c3'].email,
      fullName: TEST_TOKENS['token-owner-c3'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-owner-c3'].name } })
    .returning();
  ownerUserId = oUser.id;

  const [eUser] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-emp-c3'].uid,
      email: TEST_TOKENS['token-emp-c3'].email,
      fullName: TEST_TOKENS['token-emp-c3'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-emp-c3'].name } })
    .returning();
  empUserId = eUser.id;

  const [e2User] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-emp2-c3'].uid,
      email: TEST_TOKENS['token-emp2-c3'].email,
      fullName: TEST_TOKENS['token-emp2-c3'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-emp2-c3'].name } })
    .returning();
  emp2UserId = e2User.id;

  const [oBUser] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-b-c3'].uid,
      email: TEST_TOKENS['token-owner-b-c3'].email,
      fullName: TEST_TOKENS['token-owner-b-c3'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-owner-b-c3'].name } })
    .returning();
  ownerBUserId = oBUser.id;

  // Create Org A and Org B
  const org = await createOrganizationForUser(ownerUserId, TEST_TOKENS['token-owner-c3'].email, {
    name: `Org Phase 4C3 ${Date.now()}`,
    currency: 'INR',
    industry: 'Technology',
    timezone: 'Asia/Kolkata',
  });
  orgId = org.id;

  const orgB = await createOrganizationForUser(ownerBUserId, TEST_TOKENS['token-owner-b-c3'].email, {
    name: `Org B Phase 4C3 ${Date.now()}`,
    currency: 'USD',
    industry: 'Services',
    timezone: 'America/Los_Angeles',
  });
  orgBId = orgB.id;

  // Add employee memberships in Org A
  await db.insert(organizationMemberships).values([
    {
      organizationId: orgId,
      userId: empUserId,
      role: 'employee',
      status: 'active',
    },
    {
      organizationId: orgId,
      userId: emp2UserId,
      role: 'employee',
      status: 'active',
    },
  ]);

  // Seed employees
  const [empRec] = await db
    .insert(employees)
    .values({
      organizationId: orgId,
      userId: empUserId,
      employeeCode: 'EMP-C3',
      fullName: 'Emma Employee C3',
      email: TEST_TOKENS['token-emp-c3'].email,
      designation: 'Engineer',
      joiningDate: '2026-01-01',
      status: 'active',
    })
    .returning();
  empRecordId = empRec.id;

  const [emp2Rec] = await db
    .insert(employees)
    .values({
      organizationId: orgId,
      userId: emp2UserId,
      employeeCode: 'EMP-C3-2',
      fullName: 'Ethan Employee C3',
      email: TEST_TOKENS['token-emp2-c3'].email,
      designation: 'Analyst',
      joiningDate: '2026-01-01',
      status: 'active',
    })
    .returning();
  emp2RecordId = emp2Rec.id;

  const [empBRec] = await db
    .insert(employees)
    .values({
      organizationId: orgBId,
      userId: ownerBUserId,
      employeeCode: 'EMP-B-C3',
      fullName: 'Bella Employee OrgB',
      email: TEST_TOKENS['token-owner-b-c3'].email,
      designation: 'Director',
      joiningDate: '2026-01-01',
      status: 'active',
    })
    .returning();
  empBRecordId = empBRec.id;

  // Seed leave type in Org A
  const [lt] = await db
    .insert(leaveTypes)
    .values({
      organizationId: orgId,
      name: 'Paid Casual Leave',
      annualLimit: 24,
      isPaid: true,
    })
    .returning();
  leaveTypeId = lt.id;
});

test('Phase 4C-3 - 1: Rejects invalid date ranges and malformed dates', async () => {
  const res = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-06-10',
    endDate: '2026-06-05',
    totalDays: 5,
    reason: 'Invalid range',
  });
  assert.equal(res.status, 400);

  // Calendar overflow dates like Feb 30 or non-leap Feb 29 must be rejected strictly
  const febOverflow = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-02-30',
    endDate: '2026-03-01',
    reason: 'Impossible February date',
  });
  assert.equal(febOverflow.status, 400);
  assert.equal(febOverflow.data.code, 'INVALID_DATE');

  const nonLeapFeb29 = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2025-02-29',
    endDate: '2025-02-29',
    reason: 'Non-leap year date',
  });
  assert.equal(nonLeapFeb29.status, 400);
  assert.equal(nonLeapFeb29.data.code, 'INVALID_DATE');
});

test('Phase 4C-3 - 2: Submitting multi-day leave spanning month boundary succeeds', async () => {
  const res = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-05-29',
    endDate: '2026-06-02',
    totalDays: 5,
    reason: 'Month spanning leave',
  });
  assert.equal(res.status, 201);
  assert.ok(res.data.leaveApplication);
  assert.equal(res.data.leaveApplication.status, 'pending');

  // Pending leave should not create attendance records yet
  const atts = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, orgId), eq(attendance.employeeId, empRecordId)));
  assert.equal(atts.length, 0);

  // Approve leave
  const decisionRes = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${res.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(decisionRes.status, 200);
  assert.equal(decisionRes.data.leaveApplication.status, 'approved');
  assert.ok(Array.isArray(decisionRes.data.attendanceRecords));
  assert.equal(decisionRes.data.attendanceRecords.length, 5); // May 29, 30, 31, Jun 1, Jun 2

  // Verify attendance records in DB
  const updatedAtts = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, orgId), eq(attendance.employeeId, empRecordId)));
  assert.equal(updatedAtts.length, 5);
  for (const a of updatedAtts) {
    assert.equal(a.status, 'on_leave');
  }
});

test('Phase 4C-3 - 3: Overlapping leave application is rejected', async () => {
  const res = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-06-01',
    endDate: '2026-06-03',
    totalDays: 3,
    reason: 'Overlapping leave',
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.code, 'LEAVE_OVERLAP');
});

test('Phase 4C-3 - 4: Rejection does not create on_leave attendance records', async () => {
  const res = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-07-10',
    endDate: '2026-07-11',
    totalDays: 2,
    reason: 'Rejected leave test',
  });
  assert.equal(res.status, 201);

  const decisionRes = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${res.data.leaveApplication.id}/decision`,
    { decision: 'rejected', rejectionReason: 'Insufficient staffing' }
  );
  assert.equal(decisionRes.status, 200);
  assert.equal(decisionRes.data.leaveApplication.status, 'rejected');

  const atts = await db
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, orgId),
        eq(attendance.employeeId, empRecordId),
        eq(attendance.date, '2026-07-10')
      )
    );
  assert.equal(atts.length, 0);

  // A rejected leave must allow applying again for the same dates
  const reApply = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-07-10',
    endDate: '2026-07-10',
    reason: 'Single day leave retry after prior rejection',
  });
  assert.equal(reApply.status, 201);
  assert.equal(reApply.data.leaveApplication.totalDays, 1);

  const singleApprove = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${reApply.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(singleApprove.status, 200);
  assert.equal(singleApprove.data.attendanceRecords.length, 1);
  assert.equal(singleApprove.data.attendanceRecords[0].date, '2026-07-10');
  assert.equal(singleApprove.data.attendanceRecords[0].status, 'on_leave');
});

test('Phase 4C-3 - 5: Leave spanning configured shift weekly offs skips weekly offs and rejects weekly-off-only range', async () => {
  // Configure standard Mon-Fri shift for Org A
  await db.insert(shifts).values({
    organizationId: orgId,
    name: 'Standard Weekday Shift',
    startTime: '09:00',
    endTime: '18:00',
    gracePeriodMinutes: 15,
    workDaysJson: JSON.stringify(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
  });

  // 2026-08-08 (Sat) and 2026-08-09 (Sun) only -> rejected as non-working days
  const weekendOnly = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-08-08',
    endDate: '2026-08-09',
    reason: 'Weekend only request',
  });
  assert.equal(weekendOnly.status, 400);
  assert.equal(weekendOnly.data.code, 'NO_ELIGIBLE_LEAVE_DAYS');

  // 2026-08-07 (Fri) through 2026-08-10 (Mon) -> only Fri & Mon are eligible (2 days)
  const submit = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-08-07',
    endDate: '2026-08-10',
    totalDays: 4, // Client inflated count; server must compute 2 eligible days
    reason: 'Long weekend leave',
  });
  assert.equal(submit.status, 201);
  assert.equal(submit.data.leaveApplication.totalDays, 2);

  const approve = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${submit.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(approve.status, 200);
  assert.deepEqual(
    approve.data.attendanceRecords.map((r: any) => r.date),
    ['2026-08-07', '2026-08-10']
  );
  assert.deepEqual(approve.data.skippedWeeklyOffDates, ['2026-08-08', '2026-08-09']);
});

test('Phase 4C-3 - 6: Leave spanning holidays skips mandatory holidays while counting optional holidays', async () => {
  // 2026-09-08 Tue, 2026-09-09 Wed (mandatory holiday), 2026-09-10 Thu (optional holiday), 2026-09-11 Fri
  await db.insert(holidays).values([
    {
      organizationId: orgId,
      name: 'Foundation Day',
      date: '2026-09-09',
      isOptional: false,
    },
    {
      organizationId: orgId,
      name: 'Regional Observance',
      date: '2026-09-10',
      isOptional: true,
    },
  ]);

  // Mandatory holiday only -> rejected
  const holidayOnly = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-09-09',
    endDate: '2026-09-09',
    reason: 'Applying on mandatory holiday',
  });
  assert.equal(holidayOnly.status, 400);
  assert.equal(holidayOnly.data.code, 'NO_ELIGIBLE_LEAVE_DAYS');

  const submit = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-09-08',
    endDate: '2026-09-11',
    reason: 'Leave across mandatory and optional holiday',
  });
  assert.equal(submit.status, 201);
  assert.equal(submit.data.leaveApplication.totalDays, 3); // Sep 8, 10, 11

  const approve = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${submit.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(approve.status, 200);
  assert.deepEqual(
    approve.data.attendanceRecords.map((r: any) => r.date),
    ['2026-09-08', '2026-09-10', '2026-09-11']
  );
  assert.deepEqual(approve.data.skippedHolidayDates, ['2026-09-09']);
});

test('Phase 4C-3 - 7: Preserves existing present, half_day, and check-in/out records while upgrading absent rows', async () => {
  // 2026-10-12 Mon: existing present with checkIn/checkOut
  // 2026-10-13 Tue: existing half_day with checkIn
  // 2026-10-14 Wed: existing absent
  // 2026-10-15 Thu: no attendance row
  const checkInAt = new Date('2026-10-12T04:00:00Z');
  const checkOutAt = new Date('2026-10-12T12:00:00Z');
  const [presentRow] = await db
    .insert(attendance)
    .values({
      organizationId: orgId,
      employeeId: empRecordId,
      date: '2026-10-12',
      status: 'present',
      checkIn: checkInAt,
      checkOut: checkOutAt,
      totalWorkingMinutes: 480,
    })
    .returning();

  const [halfDayRow] = await db
    .insert(attendance)
    .values({
      organizationId: orgId,
      employeeId: empRecordId,
      date: '2026-10-13',
      status: 'half_day',
      checkIn: new Date('2026-10-13T04:00:00Z'),
      totalWorkingMinutes: 240,
    })
    .returning();

  const [absentRow] = await db
    .insert(attendance)
    .values({
      organizationId: orgId,
      employeeId: empRecordId,
      date: '2026-10-14',
      status: 'absent',
    })
    .returning();

  const submit = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-10-12',
    endDate: '2026-10-15',
    reason: 'Mixed existing attendance leave check',
  });
  assert.equal(submit.status, 201);

  const approve = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${submit.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(approve.status, 200);
  assert.equal(approve.data.preservedAttendanceRecords.length, 2);
  assert.equal(approve.data.attendanceRecords.length, 2); // Oct 14 upgraded + Oct 15 inserted

  const rangeRows = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, orgId), eq(attendance.employeeId, empRecordId)))
    .orderBy(asc(attendance.date));

  const byDate = new Map(rangeRows.map((r) => [r.date, r]));
  assert.equal(byDate.get('2026-10-12')!.id, presentRow.id);
  assert.equal(byDate.get('2026-10-12')!.status, 'present');
  assert.equal(byDate.get('2026-10-12')!.totalWorkingMinutes, 480);

  assert.equal(byDate.get('2026-10-13')!.id, halfDayRow.id);
  assert.equal(byDate.get('2026-10-13')!.status, 'half_day');
  assert.equal(byDate.get('2026-10-13')!.totalWorkingMinutes, 240);

  assert.equal(byDate.get('2026-10-14')!.id, absentRow.id);
  assert.equal(byDate.get('2026-10-14')!.status, 'on_leave');

  assert.equal(byDate.get('2026-10-15')!.status, 'on_leave');

  // Overview metrics must count Oct 13 as half_day/presentToday without double-counting on_leave
  const enriched = enrichAttendanceRecords({
    employees: [{ id: empRecordId, status: 'active', fullName: 'Emma Employee C3', departmentId: null }],
    departments: [],
    attendance: rangeRows,
    attendanceBreaks: [],
    leaveApplications: [approve.data.leaveApplication],
    leaveTypes: [],
    shifts: [],
    holidays: [],
    auditLogs: [],
  });
  const halfDayMetrics = computeAttendanceOverviewMetrics({
    data: {
      employees: [{ id: empRecordId, status: 'active', fullName: 'Emma Employee C3', departmentId: null }],
      departments: [],
      attendance: rangeRows,
      attendanceBreaks: [],
      leaveApplications: [approve.data.leaveApplication],
      leaveTypes: [],
      shifts: [],
      holidays: [],
      auditLogs: [],
    },
    enrichedRecords: enriched,
    selectedDate: '2026-10-13',
    period: 'today',
    todayIso: '2026-10-13',
  });
  assert.equal(halfDayMetrics.halfDayToday, 1);
  assert.equal(halfDayMetrics.presentToday, 1);
  assert.equal(halfDayMetrics.onLeaveToday, 0);
});

test('Phase 4C-3 - 8: Leave cancellation restores absent, deletes leave-created on_leave, preserves present/half_day, and checks RBAC', async () => {
  const targetLeaves = await db
    .select()
    .from(leaveApplications)
    .where(
      and(
        eq(leaveApplications.organizationId, orgId),
        eq(leaveApplications.employeeId, empRecordId),
        eq(leaveApplications.startDate, '2026-10-12')
      )
    );
  assert.equal(targetLeaves.length, 1);
  const mixedLeaveId = targetLeaves[0].id;

  // Another employee cannot cancel Emma's leave (403 Forbidden)
  const otherEmpCancel = await apiJson(
    'token-emp2-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${mixedLeaveId}/cancel`,
    { reason: 'Unauthorized attempt' }
  );
  assert.equal(otherEmpCancel.status, 403);

  // Employee CAN cancel their own approved leave (reverts Oct 14 -> absent, deletes Oct 15, preserves Oct 12/13)
  const cancelRes = await apiJson(
    'token-emp-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${mixedLeaveId}/cancel`,
    { reason: 'Plans changed' }
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.leaveApplication.status, 'cancelled');
  assert.equal(cancelRes.data.revertedCount, 1);
  assert.equal(cancelRes.data.deletedCount, 1);
  assert.equal(cancelRes.data.idempotent, false);

  const afterCancelRows = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, orgId), eq(attendance.employeeId, empRecordId)));
  const afterByDate = new Map(afterCancelRows.map((r) => [r.date, r]));
  assert.equal(afterByDate.get('2026-10-12')!.status, 'present');
  assert.equal(afterByDate.get('2026-10-13')!.status, 'half_day');
  assert.equal(afterByDate.get('2026-10-14')!.status, 'absent');
  assert.equal(afterByDate.has('2026-10-15'), false);

  // Repeated cancellation is idempotent
  const repeatCancel = await apiJson(
    'token-emp-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${mixedLeaveId}/cancel`,
    { reason: 'Repeated cancel' }
  );
  assert.equal(repeatCancel.status, 200);
  assert.equal(repeatCancel.data.idempotent, true);

  // Pending leave cancellation touches 0 attendance rows and allows re-applying
  const pendingSub = await apiJson('token-emp-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: empRecordId,
    leaveTypeId,
    startDate: '2026-11-02',
    endDate: '2026-11-03',
    reason: 'Pending then cancelled',
  });
  assert.equal(pendingSub.status, 201);
  const pendingCancel = await apiJson(
    'token-emp-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${pendingSub.data.leaveApplication.id}/cancel`,
    { reason: 'Withdrawn before decision' }
  );
  assert.equal(pendingCancel.status, 200);
  assert.equal(pendingCancel.data.leaveApplication.status, 'cancelled');

  // Cancelled leave cannot be approved afterwards
  const approveCancelled = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${pendingSub.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(approveCancelled.status, 400);
  assert.equal(approveCancelled.data.code, 'LEAVE_ALREADY_DECIDED');
});

test('Phase 4C-3 - 9: Repeated approval is idempotent, prevents conflicting re-decision, and updates entitlement balance accurately', async () => {
  const sub = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgId}/leave-applications`, {
    employeeId: emp2RecordId,
    leaveTypeId,
    startDate: '2026-11-16',
    endDate: '2026-11-18',
    reason: 'Idempotent approval test',
  });
  assert.equal(sub.status, 201);
  const targetLeaveId = sub.data.leaveApplication.id;

  const firstApprove = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${targetLeaveId}/decision`,
    { decision: 'approved' }
  );
  assert.equal(firstApprove.status, 200);
  assert.equal(firstApprove.data.idempotent, false);
  assert.equal(firstApprove.data.attendanceRecords.length, 3);

  const notifsBefore = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.organizationId, orgId), eq(notifications.userId, emp2UserId)));

  // Second approval replay -> idempotent=true, zero duplicate rows, zero extra notifications
  const secondApprove = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${targetLeaveId}/decision`,
    { decision: 'approved' }
  );
  assert.equal(secondApprove.status, 200);
  assert.equal(secondApprove.data.idempotent, true);
  assert.equal(secondApprove.data.attendanceRecords.length, 3);

  const attCount = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, orgId), eq(attendance.employeeId, emp2RecordId)));
  assert.equal(attCount.length, 3);

  const notifsAfter = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.organizationId, orgId), eq(notifications.userId, emp2UserId)));
  assert.equal(notifsAfter.length, notifsBefore.length);

  // Conflicting rejection after approval -> 400 LEAVE_ALREADY_DECIDED
  const conflictingReject = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${targetLeaveId}/decision`,
    { decision: 'rejected', rejectionReason: 'Late rejection attempt' }
  );
  assert.equal(conflictingReject.status, 400);
  assert.equal(conflictingReject.data.code, 'LEAVE_ALREADY_DECIDED');

  // Verify entitlement balance excludes cancelled/rejected leaves
  const allEmp2Leaves = await db
    .select()
    .from(leaveApplications)
    .where(and(eq(leaveApplications.organizationId, orgId), eq(leaveApplications.employeeId, emp2RecordId)));
  const ltRows = await db.select().from(leaveTypes).where(eq(leaveTypes.id, leaveTypeId));
  const ent = computeLeaveTypeEntitlements({
    leaveTypes: ltRows,
    leaveApplications: allEmp2Leaves,
    employeeId: emp2RecordId,
  });
  assert.equal(ent[0].approvedDaysUsed, 3);
  assert.equal(ent[0].remainingDays, 21);
});

test('Phase 4C-3 - 10: Concurrent overlapping leave submissions & concurrent approvals serialize cleanly without duplicates', async () => {
  // Concurrent overlapping submissions for emp2RecordId -> strictly 1 succeeds, 1 rejects with LEAVE_OVERLAP
  const [subA, subB] = await Promise.allSettled([
    submitLeaveApplicationWorkflow(orgId, ownerUserId, TEST_TOKENS['token-owner-c3'].email, {
      employeeId: emp2RecordId,
      leaveTypeId,
      startDate: '2026-12-01',
      endDate: '2026-12-02',
      reason: 'Concurrent submit A',
    }),
    submitLeaveApplicationWorkflow(orgId, ownerUserId, TEST_TOKENS['token-owner-c3'].email, {
      employeeId: emp2RecordId,
      leaveTypeId,
      startDate: '2026-12-02',
      endDate: '2026-12-03',
      reason: 'Concurrent submit B',
    }),
  ]);
  const fulfilledSubs = [subA, subB].filter((r) => r.status === 'fulfilled');
  const rejectedSubs = [subA, subB].filter((r) => r.status === 'rejected');
  assert.equal(fulfilledSubs.length, 1);
  assert.equal(rejectedSubs.length, 1);

  const winningLeaveId = (fulfilledSubs[0] as PromiseFulfilledResult<any>).value.id;

  // Concurrent identical approvals of the same pending leave -> 0 duplicate attendance rows
  const [decA, decB] = await Promise.allSettled([
    decideLeaveApplicationWorkflow(orgId, ownerUserId, TEST_TOKENS['token-owner-c3'].email, winningLeaveId, 'approved'),
    decideLeaveApplicationWorkflow(orgId, ownerUserId, TEST_TOKENS['token-owner-c3'].email, winningLeaveId, 'approved'),
  ]);
  assert.equal(decA.status, 'fulfilled');
  assert.equal(decB.status, 'fulfilled');

  const decRows = await db
    .select()
    .from(attendance)
    .where(and(eq(attendance.organizationId, orgId), eq(attendance.employeeId, emp2RecordId)));
  const dec01Rows = decRows.filter((r) => r.date === '2026-12-01' || r.date === '2026-12-02' || r.date === '2026-12-03');
  assert.equal(dec01Rows.length, 2); // Only the 2 days of the winning leave
});

test('Phase 4C-3 - 11: Cross-organization isolation blocks leave submission, approval, and cancellation across tenants', async () => {
  // Org B owner cannot submit leave for Org A employee
  const crossSubmit = await apiJson('token-owner-b-c3', 'POST', `/api/organizations/${orgBId}/leave-applications`, {
    employeeId: empRecordId,
    startDate: '2026-12-15',
    endDate: '2026-12-15',
    reason: 'Cross org submit probe',
  });
  assert.equal(crossSubmit.status, 403);

  // Org A owner cannot access/submit inside Org B
  const crossOrgApi = await apiJson('token-owner-c3', 'POST', `/api/organizations/${orgBId}/leave-applications`, {
    employeeId: empBRecordId,
    startDate: '2026-12-15',
    endDate: '2026-12-15',
    reason: 'Cross org access probe',
  });
  assert.equal(crossOrgApi.status, 403);

  // Create valid leave in Org B, verify Org A cannot decide or cancel it via Org A or Org B endpoint
  const orgBSub = await apiJson('token-owner-b-c3', 'POST', `/api/organizations/${orgBId}/leave-applications`, {
    employeeId: empBRecordId,
    startDate: '2026-12-28',
    endDate: '2027-01-02', // Year-boundary multi-day leave in Org B (no shifts configured)
    reason: 'Year boundary leave in Org B',
  });
  assert.equal(orgBSub.status, 201);
  assert.equal(orgBSub.data.leaveApplication.totalDays, 6); // Dec 28..31 + Jan 1..2
  const orgBLeaveId = orgBSub.data.leaveApplication.id;

  const wrongOrgDecide = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${orgBLeaveId}/decision`,
    { decision: 'approved' }
  );
  assert.equal(wrongOrgDecide.status, 404);

  const wrongOrgCancel = await apiJson(
    'token-owner-c3',
    'POST',
    `/api/organizations/${orgId}/leave-applications/${orgBLeaveId}/cancel`,
    { reason: 'Cross tenant cancel attempt' }
  );
  assert.equal(wrongOrgCancel.status, 404);

  // Approve Org B year-boundary leave and verify 6 consecutive dates Dec 28..Jan 2
  const orgBApprove = await apiJson(
    'token-owner-b-c3',
    'POST',
    `/api/organizations/${orgBId}/leave-applications/${orgBLeaveId}/decision`,
    { decision: 'approved' }
  );
  assert.equal(orgBApprove.status, 200);
  assert.deepEqual(
    orgBApprove.data.attendanceRecords.map((r: any) => r.date),
    ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']
  );
});

test('Phase 4C-3 - 12: Timezone-aware check-in/out date boundaries and approved-leave check-in guard', async () => {
  // Timestamp 2026-06-15T20:30:00.000Z:
  // - In Org A (Asia/Kolkata, UTC+5:30) => 2026-06-16 02:00 IST => local date is '2026-06-16'
  // - In Org B (America/Los_Angeles, UTC-7:00) => 2026-06-15 13:30 PDT => local date is '2026-06-15'
  const boundaryMs = Date.parse('2026-06-15T20:30:00.000Z');

  // Grant emp2RecordId approved leave on 2026-06-16 in Org A
  const leaveA = await submitLeaveApplicationWorkflow(orgId, ownerUserId, TEST_TOKENS['token-owner-c3'].email, {
    employeeId: emp2RecordId,
    leaveTypeId,
    startDate: '2026-06-16',
    endDate: '2026-06-16',
    reason: 'IST timezone leave guard test',
  });
  await decideLeaveApplicationWorkflow(orgId, ownerUserId, TEST_TOKENS['token-owner-c3'].email, leaveA.id, 'approved');

  // Check-in at 2026-06-15T20:30:00Z resolves to 2026-06-16 in Asia/Kolkata -> blocked because employee is on approved leave!
  await assert.rejects(
    () =>
      attendanceCheckIn(orgId, emp2RecordId, TEST_TOKENS['token-emp2-c3'].email, 'Office Gate', {
        nowMs: boundaryMs,
      }),
    (err: any) => err?.code === 'ON_APPROVED_LEAVE'
  );

  // Whereas empRecordId (not on leave on 2026-06-16) checks in at boundaryMs -> attendance.date === '2026-06-16'
  const checkInIst = await attendanceCheckIn(
    orgId,
    empRecordId,
    TEST_TOKENS['token-emp-c3'].email,
    'IST Office',
    { nowMs: boundaryMs }
  );
  assert.equal(checkInIst.date, '2026-06-16');

  const checkOutIst = await attendanceCheckOut(
    orgId,
    empRecordId,
    TEST_TOKENS['token-emp-c3'].email,
    'IST Exit',
    { nowMs: boundaryMs + 60 * 60 * 1000 } // +60 mins
  );
  assert.equal(checkOutIst.date, '2026-06-16');
  assert.equal(checkOutIst.totalWorkingMinutes, 60);

  // Same UTC instant in Org B (America/Los_Angeles) resolves to 2026-06-15
  const checkInPdt = await attendanceCheckIn(
    orgBId,
    empBRecordId,
    TEST_TOKENS['token-owner-b-c3'].email,
    'LA HQ',
    { nowMs: boundaryMs }
  );
  assert.equal(checkInPdt.date, '2026-06-15');
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
