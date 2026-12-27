import 'dotenv/config';
process.env.NODE_ENV = 'test';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, asc, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsAsyncForTesting } from '../src/middleware/rateLimit.ts';
import { db } from '../src/db/index.ts';
import {
  attendance,
  attendanceBreaks,
  auditLogs,
  employees,
  holidays,
  leaveApplications,
  leaveTypes,
  shifts,
  users,
} from '../src/db/schema.ts';
import { createOrganizationForUser, createWorkspaceRecord } from '../src/db/repository.ts';
import {
  assignEmployeeShiftWorkflow,
  attendanceCheckIn,
  attendanceCheckOut,
  cancelLeaveApplicationWorkflow,
  decideLeaveApplicationWorkflow,
  submitLeaveApplicationWorkflow,
} from '../src/db/phase4Workflows.ts';
import {
  isUniqueConstraintViolation,
  reconcileDuplicateAttendanceRows,
  resolveEligibleLeaveDates,
} from '../src/db/leaveAttendanceHelpers.ts';
import {
  buildMonthlyCalendarGrid,
  parseShiftSummaries,
  resolveEmployeeWorkingDays,
} from '../src/lib/attendanceModule.ts';
import { buildEmployee360Profile, resolveHrPermissions } from '../src/lib/hrModule.ts';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-owner-c31': {
    uid: 'phase4c31-owner-uid',
    email: 'owner.c31@nexora-phase4c31.test',
    name: 'Nadia Owner C31',
  },
  'token-emp-c31': {
    uid: 'phase4c31-emp-uid',
    email: 'emp.c31@nexora-phase4c31.test',
    name: 'Rohan ShiftA C31',
  },
  'token-emp2-c31': {
    uid: 'phase4c31-emp2-uid',
    email: 'emp2.c31@nexora-phase4c31.test',
    name: 'Maya ShiftB C31',
  },
  'token-owner-b-c31': {
    uid: 'phase4c31-owner-b-uid',
    email: 'owner.b.c31@nexora-phase4c31.test',
    name: 'Vikram Owner OrgB C31',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAUserId = 0;
let empAUserId = 0;
let ownerBUserId = 0;
let shiftWeekdayId = 0; // Mon-Fri
let shiftWeekendWorkerId = 0; // Tue-Sat (offs Sun, Mon)
let shiftOrgBId = 0; // Org B shift
let empShiftAId = 0;
let empShiftBId = 0;
let empNoShiftId = 0;
let empOrgBId = 0;
let leaveTypeAId = 0;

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
  await resetRateLimitBucketsAsyncForTesting();
  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid test Firebase ID token');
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

  const [oUser] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-c31'].uid,
      email: TEST_TOKENS['token-owner-c31'].email,
      fullName: TEST_TOKENS['token-owner-c31'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-owner-c31'].name } })
    .returning();
  ownerAUserId = oUser.id;

  const [eUser] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-emp-c31'].uid,
      email: TEST_TOKENS['token-emp-c31'].email,
      fullName: TEST_TOKENS['token-emp-c31'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-emp-c31'].name } })
    .returning();
  empAUserId = eUser.id;

  await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-emp2-c31'].uid,
      email: TEST_TOKENS['token-emp2-c31'].email,
      fullName: TEST_TOKENS['token-emp2-c31'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-emp2-c31'].name } })
    .returning();

  const [obUser] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-b-c31'].uid,
      email: TEST_TOKENS['token-owner-b-c31'].email,
      fullName: TEST_TOKENS['token-owner-b-c31'].name,
    })
    .onConflictDoUpdate({ target: users.uid, set: { fullName: TEST_TOKENS['token-owner-b-c31'].name } })
    .returning();
  ownerBUserId = obUser.id;

  const orgA = await createOrganizationForUser(
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    {
      name: `Phase4C31 Org Alpha ${Date.now()}`,
      industry: 'Operations',
      currency: 'USD',
      timezone: 'UTC',
    }
  );
  orgAId = orgA.id;

  const orgB = await createOrganizationForUser(
    ownerBUserId,
    TEST_TOKENS['token-owner-b-c31'].email,
    {
      name: `Phase4C31 Org Beta ${Date.now()}`,
      industry: 'Retail',
      currency: 'USD',
      timezone: 'UTC',
    }
  );
  orgBId = orgB.id;

  // Add non-admin employee membership to Org A
  await db.insert(
    (await import('../src/db/schema.ts')).organizationMemberships
  ).values({
    organizationId: orgAId,
    userId: empAUserId,
    role: 'employee',
    status: 'active',
  });

  // Create two distinct shifts in Org A:
  // Shift A: Mon-Fri (Sat, Sun off)
  // Shift B: Tue-Sat (Sun, Mon off)
  const [sA] = await db
    .insert(shifts)
    .values({
      organizationId: orgAId,
      name: 'Standard Mon-Fri',
      startTime: '09:00',
      endTime: '18:00',
      gracePeriodMinutes: 15,
      workDaysJson: JSON.stringify(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    })
    .returning();
  shiftWeekdayId = sA.id;

  const [sB] = await db
    .insert(shifts)
    .values({
      organizationId: orgAId,
      name: 'Support Tue-Sat',
      startTime: '10:00',
      endTime: '19:00',
      gracePeriodMinutes: 10,
      workDaysJson: JSON.stringify(['Tue', 'Wed', 'Thu', 'Fri', 'Sat']),
    })
    .returning();
  shiftWeekendWorkerId = sB.id;

  // Create shift in Org B
  const [sOrgB] = await db
    .insert(shifts)
    .values({
      organizationId: orgBId,
      name: 'Org B Shift',
      startTime: '08:00',
      endTime: '17:00',
      gracePeriodMinutes: 15,
      workDaysJson: JSON.stringify(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    })
    .returning();
  shiftOrgBId = sOrgB.id;

  // Create employees: one with Shift A, one with Shift B, one without shiftId (null fallback)
  const createdEmpA = await createWorkspaceRecord(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    'employee',
    {
      employeeCode: 'C31-001',
      fullName: 'Rohan ShiftA C31',
      email: TEST_TOKENS['token-emp-c31'].email,
      designation: 'Backend Engineer',
      shiftId: shiftWeekdayId,
      joiningDate: '2026-01-01',
    }
  );
  empShiftAId = createdEmpA.id;
  await db.update(employees).set({ userId: empAUserId }).where(eq(employees.id, empShiftAId));

  const createdEmpB = await createWorkspaceRecord(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    'employee',
    {
      employeeCode: 'C31-002',
      fullName: 'Maya ShiftB C31',
      email: TEST_TOKENS['token-emp2-c31'].email,
      designation: 'Customer Support Lead',
      shiftId: shiftWeekendWorkerId,
      joiningDate: '2026-01-01',
    }
  );
  empShiftBId = createdEmpB.id;

  const createdEmpNoShift = await createWorkspaceRecord(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    'employee',
    {
      employeeCode: 'C31-003',
      fullName: 'Kabir Fallback C31',
      email: 'kabir.c31@nexora-phase4c31.test',
      designation: 'Field Specialist',
      joiningDate: '2026-01-01',
    }
  );
  empNoShiftId = createdEmpNoShift.id;

  const [eB] = await db
    .insert(employees)
    .values({
      organizationId: orgBId,
      employeeCode: 'C31-B01',
      fullName: 'Org B Employee',
      designation: 'Operations',
      shiftId: shiftOrgBId,
      joiningDate: '2026-01-01',
    })
    .returning();
  empOrgBId = eB.id;

  const [lt] = await db
    .insert(leaveTypes)
    .values({
      organizationId: orgAId,
      name: 'Annual Leave C31',
      annualLimit: 24,
      isPaid: true,
    })
    .returning();
  leaveTypeAId = lt.id;
});

after(async () => {
  await resetRateLimitBucketsAsyncForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Two employees with different shifts resolve different weekly offs for identical Mon-Sun leave range', async () => {
  // Week: 2027-02-01 (Mon) through 2027-02-07 (Sun)
  const leaveResA = await apiJson('token-owner-c31', 'POST', `/api/organizations/${orgAId}/leave-applications`, {
    employeeId: empShiftAId,
    leaveTypeId: leaveTypeAId,
    startDate: '2027-02-01',
    endDate: '2027-02-07',
    reason: 'Week off verification for Shift A',
  });
  assert.equal(leaveResA.status, 201);
  assert.equal(leaveResA.data.leaveApplication.totalDays, 5);

  const decResA = await apiJson(
    'token-owner-c31',
    'POST',
    `/api/organizations/${orgAId}/leave-applications/${leaveResA.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(decResA.status, 200);
  // Shift A offs: Sat (2027-02-06) & Sun (2027-02-07)
  assert.deepEqual(decResA.data.skippedWeeklyOffDates, ['2027-02-06', '2027-02-07']);
  assert.deepEqual(
    decResA.data.attendanceRecords.map((r: any) => r.date),
    ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05']
  );
  assert.ok(decResA.data.attendanceRecords.every((r: any) => r.shiftId === shiftWeekdayId));

  // Employee B (Tue-Sat shift): Mon (2027-02-01) & Sun (2027-02-07) are weekly offs; Sat (2027-02-06) IS working
  const leaveResB = await apiJson('token-owner-c31', 'POST', `/api/organizations/${orgAId}/leave-applications`, {
    employeeId: empShiftBId,
    leaveTypeId: leaveTypeAId,
    startDate: '2027-02-01',
    endDate: '2027-02-07',
    reason: 'Week off verification for Shift B',
  });
  assert.equal(leaveResB.status, 201);
  assert.equal(leaveResB.data.leaveApplication.totalDays, 5);

  const decResB = await apiJson(
    'token-owner-c31',
    'POST',
    `/api/organizations/${orgAId}/leave-applications/${leaveResB.data.leaveApplication.id}/decision`,
    { decision: 'approved' }
  );
  assert.equal(decResB.status, 200);
  assert.deepEqual(decResB.data.skippedWeeklyOffDates, ['2027-02-01', '2027-02-07']);
  assert.deepEqual(
    decResB.data.attendanceRecords.map((r: any) => r.date),
    ['2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06']
  );
  assert.ok(decResB.data.attendanceRecords.every((r: any) => r.shiftId === shiftWeekendWorkerId));
});

test('2. Reassigning employee shift via API updates leave weekly offs, audit trail, calendar, and 360 profile', async () => {
  // Reassign empShiftAId from Standard Mon-Fri to Support Tue-Sat
  const assignRes = await apiJson(
    'token-owner-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empShiftAId}/shift`,
    { shiftId: shiftWeekendWorkerId }
  );
  assert.equal(assignRes.status, 200);
  assert.equal(assignRes.data.employee.shiftId, shiftWeekendWorkerId);
  assert.equal(assignRes.data.shift.name, 'Support Tue-Sat');

  // Verify audit log recorded EMPLOYEE_SHIFT_ASSIGNED
  const shiftAudits = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgAId),
        eq(auditLogs.action, 'EMPLOYEE_SHIFT_ASSIGNED'),
        eq(auditLogs.entityId, String(empShiftAId))
      )
    );
  assert.ok(shiftAudits.length >= 1);

  // Subsequent Monday-Tuesday leave (2027-02-08 Mon, 2027-02-09 Tue) now treats Monday as weekly off!
  const submitted = await submitLeaveApplicationWorkflow(orgAId, ownerAUserId, TEST_TOKENS['token-owner-c31'].email, {
    employeeId: empShiftAId,
    leaveTypeId: leaveTypeAId,
    startDate: '2027-02-08',
    endDate: '2027-02-09',
    reason: 'Post-reassignment shift leave test',
  });
  assert.equal(submitted.totalDays, 1);

  const decided = await decideLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    submitted.id,
    'approved'
  );
  assert.deepEqual(decided.skippedWeeklyOffDates, ['2027-02-08']);
  assert.deepEqual(decided.attendanceRecords.map((r) => r.date), ['2027-02-09']);

  // Verify Employee360Profile & Attendance calendar reflect the reassigned shift
  const allShifts = await db.select().from(shifts).where(eq(shifts.organizationId, orgAId));
  const [updatedEmp] = await db.select().from(employees).where(eq(employees.id, empShiftAId));
  const ownerPerms = resolveHrPermissions({ permissions: [] }, 'owner');
  const profile = buildEmployee360Profile({
    employee: updatedEmp,
    bundle: { employees: [updatedEmp], departments: [], shifts: allShifts },
    permissions: ownerPerms,
  });
  assert.equal(profile.assignedShift?.id, shiftWeekendWorkerId);

  const calCells = buildMonthlyCalendarGrid({
    monthIso: '2027-02',
    data: {
      employees: [updatedEmp],
      departments: [],
      attendance: [],
      attendanceBreaks: [],
      leaveApplications: [],
      leaveTypes: [],
      shifts: allShifts,
      holidays: [],
      auditLogs: [],
    },
    enrichedRecords: [],
    employeeId: String(empShiftAId),
    todayIso: '2027-02-01',
  });
  const monCell = calCells.find((c) => c.date === '2027-02-08')!;
  const satCell = calCells.find((c) => c.date === '2027-02-06')!;
  assert.equal(monCell.isWeeklyOff, true);
  assert.equal(satCell.isWeeklyOff, false);

  const shiftSummaries = parseShiftSummaries(allShifts, [], [updatedEmp]);
  assert.equal(
    shiftSummaries.find((s) => s.id === shiftWeekendWorkerId)?.assignedEmployeesCount,
    1
  );

  // Restore empShiftAId back to Standard Mon-Fri for subsequent tests
  await assignEmployeeShiftWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    empShiftAId,
    shiftWeekdayId
  );
});

test('3. Missing employee shift assignment (shiftId = null) falls back safely to org shifts and unconfigured baseline', async () => {
  // Org A has shifts Mon-Fri + Tue-Sat -> union covers Mon..Sat (only Sun is off)
  const allOrgShifts = await db.select().from(shifts).where(eq(shifts.organizationId, orgAId));
  const [empNull] = await db.select().from(employees).where(eq(employees.id, empNoShiftId));
  assert.equal(empNull.shiftId, null);

  const fallbackRes = resolveEmployeeWorkingDays({ employee: empNull, shifts: allOrgShifts });
  assert.equal(fallbackRes.source, 'organization_fallback');
  assert.equal(fallbackRes.workingDays.has('Sat'), true);
  assert.equal(fallbackRes.workingDays.has('Sun'), false);

  // Leave across Mon-Sun for unassigned employee skips only Sunday (6 eligible working days)
  const leaveNull = await submitLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    {
      employeeId: empNoShiftId,
      leaveTypeId: leaveTypeAId,
      startDate: '2027-02-15',
      endDate: '2027-02-21',
      reason: 'Fallback org schedule test',
    }
  );
  assert.equal(leaveNull.totalDays, 6);

  // Pure helper fallback when org has zero configured shifts: preserves all calendar days (except mandatory holidays)
  const zeroShiftEligibility = resolveEligibleLeaveDates({
    startDate: '2027-02-15',
    endDate: '2027-02-21',
    shifts: [],
    holidays: [{ date: '2027-02-17', name: 'Org Holiday', isOptional: false }],
    assignedShift: null,
  });
  assert.equal(zeroShiftEligibility.shiftSource, 'unconfigured');
  assert.equal(zeroShiftEligibility.eligibleDates.length, 6);
  assert.deepEqual(zeroShiftEligibility.skippedHolidayDates, ['2027-02-17']);
  assert.deepEqual(zeroShiftEligibility.skippedWeeklyOffDates, []);
});

test('4. Cross-organization shift assignment is rejected via PATCH /shift and employee creation', async () => {
  // Attempt to assign Org B's shift to Org A's employee via PATCH /shift
  const crossAssign = await apiJson(
    'token-owner-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empShiftAId}/shift`,
    { shiftId: shiftOrgBId }
  );
  assert.equal(crossAssign.status, 403);
  assert.match(String(crossAssign.data?.error || ''), /another organization|this organization/i);

  // Attempt to create employee in Org A referencing Org B's shiftId via workflow/POST /records
  await assert.rejects(
    async () => {
      await createWorkspaceRecord(
        orgAId,
        ownerAUserId,
        TEST_TOKENS['token-owner-c31'].email,
        'employee',
        {
          employeeCode: 'C31-CROSS-1',
          fullName: 'Cross Shift Attempt',
          designation: 'Tester',
          shiftId: shiftOrgBId,
        }
      );
    },
    (err: any) => err?.statusCode === 403 && err?.code === 'CROSS_TENANT_REFERENCE'
  );
});

test('5. Existing duplicate attendance reconciliation preserves worked check-in/out data and breaks without silent loss', async () => {
  const testDate = '2027-03-10';
  // Temporarily drop unique index in a controlled check inside transaction? Better: test against isolated PGlite DB
  // OR insert into an isolated PGlite instance via Drizzle to exercise reconcileDuplicateAttendanceRows directly!
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE public.organizations (id serial PRIMARY KEY, name text NOT NULL);
      CREATE TABLE public.shifts (id serial PRIMARY KEY, organization_id integer NOT NULL, name text NOT NULL);
      CREATE TABLE public.employees (id serial PRIMARY KEY, organization_id integer NOT NULL, full_name text NOT NULL, shift_id integer);
      CREATE TABLE public.attendance (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL,
        employee_id integer NOT NULL,
        shift_id integer,
        date text NOT NULL,
        status text DEFAULT 'present' NOT NULL,
        check_in timestamp,
        check_out timestamp,
        check_in_loc text,
        check_out_loc text,
        total_working_minutes integer DEFAULT 0 NOT NULL,
        late_minutes integer DEFAULT 0 NOT NULL,
        early_exit_minutes integer DEFAULT 0 NOT NULL,
        is_correction boolean DEFAULT false NOT NULL,
        correction_reason text,
        correction_approved_by text,
        created_at timestamp DEFAULT now() NOT NULL
      );
      CREATE TABLE public.attendance_breaks (
        id serial PRIMARY KEY,
        attendance_id integer NOT NULL,
        start_time timestamp NOT NULL,
        end_time timestamp,
        duration_minutes integer DEFAULT 0 NOT NULL,
        type text DEFAULT 'lunch' NOT NULL
      );
      CREATE TABLE public.audit_logs (
        id serial PRIMARY KEY,
        organization_id integer NOT NULL,
        actor_user_id integer,
        actor_email text NOT NULL,
        actor_name text,
        action text NOT NULL,
        action_category text NOT NULL DEFAULT 'general',
        entity_type text NOT NULL,
        entity_id text,
        description text,
        old_values jsonb,
        new_values jsonb,
        request_id text,
        source text NOT NULL DEFAULT 'user',
        ip_address text,
        user_agent text,
        status text NOT NULL DEFAULT 'success',
        idempotency_key text,
        metadata_json text,
        created_at timestamp DEFAULT now() NOT NULL
      );
      INSERT INTO organizations (id, name) VALUES (1, 'Dup Reconcile Org');
      INSERT INTO shifts (id, organization_id, name) VALUES (5, 1, 'Day');
      INSERT INTO employees (id, organization_id, full_name, shift_id) VALUES (9, 1, 'Priya Worker', 5);

      -- Duplicate 1 (lower ID, empty absent/correction)
      INSERT INTO attendance (id, organization_id, employee_id, date, status, total_working_minutes, is_correction, correction_reason)
      VALUES (101, 1, 9, '${testDate}', 'absent', 0, false, 'Absent marker');

      -- Duplicate 2 (higher status present with check_in only)
      INSERT INTO attendance (id, organization_id, employee_id, shift_id, date, status, check_in, check_in_loc, late_minutes)
      VALUES (102, 1, 9, 5, '${testDate}', 'present', '${testDate} 09:05:00', 'Main Gate', 5);

      -- Duplicate 3 (same date with check_out & correction note)
      INSERT INTO attendance (id, organization_id, employee_id, date, status, check_out, check_out_loc, total_working_minutes, is_correction, correction_reason, correction_approved_by)
      VALUES (103, 1, 9, '${testDate}', 'present', '${testDate} 18:05:00', 'Main Gate Exit', 540, true, 'Verified gate log', 'mgr@org.test');

      -- Breaks attached to merged loser rows
      INSERT INTO attendance_breaks (id, attendance_id, start_time, duration_minutes, type)
      VALUES (501, 102, '${testDate} 13:00:00', 30, 'lunch'),
             (502, 103, '${testDate} 16:00:00', 15, 'break');
    `);

    const localDb = drizzle(pg);
    const reconciled = await reconcileDuplicateAttendanceRows(localDb, {
      organizationId: 1,
      actorEmail: 'reconciler@nexora.test',
    });

    assert.equal(reconciled.length, 1);
    assert.equal(reconciled[0].survivingAttendanceId, 103);
    assert.equal(reconciled[0].mergedDuplicateIds.length, 2);
    assert.equal(reconciled[0].preservedStatus, 'present');
    assert.equal(reconciled[0].relinkedBreakCount, 1);

    const remaining = await localDb
      .select()
      .from(attendance)
      .where(and(eq(attendance.organizationId, 1), eq(attendance.employeeId, 9)));
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].status, 'present');
    assert.ok(remaining[0].checkIn instanceof Date);
    assert.ok(remaining[0].checkOut instanceof Date);
    assert.equal(remaining[0].totalWorkingMinutes, 540);
    assert.equal(remaining[0].lateMinutes, 5);
    assert.equal(remaining[0].shiftId, 5);
    assert.equal(remaining[0].checkInLoc, 'Main Gate');
    assert.equal(remaining[0].checkOutLoc, 'Main Gate Exit');
    assert.match(String(remaining[0].correctionReason), /Verified gate log/);

    const breaksAfter = await localDb.select().from(attendanceBreaks);
    assert.equal(breaksAfter.length, 2);
    assert.ok(breaksAfter.every((b) => b.attendanceId === remaining[0].id));

    // Unique index can now be created safely after reconciliation
    await pg.exec(
      'CREATE UNIQUE INDEX "attendance_org_emp_date_uidx" ON "attendance" USING btree ("organization_id","employee_id","date");'
    );
  } finally {
    await pg.close();
  }
});

test('6. Concurrent duplicate attendance creation is blocked by DB uniqueness & FOR UPDATE locking', async () => {
  const dupDate = '2027-03-15';
  const [inserted] = await db
    .insert(attendance)
    .values({
      organizationId: orgAId,
      employeeId: empShiftAId,
      shiftId: shiftWeekdayId,
      date: dupDate,
      status: 'present',
    })
    .returning();
  assert.ok(inserted.id > 0);

  // Second insert for same (org, employee, date) must trigger Postgres 23505 unique constraint violation
  await assert.rejects(
    async () => {
      await db.insert(attendance).values({
        organizationId: orgAId,
        employeeId: empShiftAId,
        date: dupDate,
        status: 'absent',
      });
    },
    (err: unknown) => isUniqueConstraintViolation(err, 'attendance_org_emp_date_uidx')
  );

  // Concurrent attendanceCheckIn calls for the same employee today: only 1 succeeds, other gets clean error
  const fixedNowMs = Date.parse('2027-03-18T09:15:00.000Z');
  const results = await Promise.allSettled([
    attendanceCheckIn(orgAId, empShiftBId, TEST_TOKENS['token-emp2-c31'].email, 'Gate 1', {
      nowMs: fixedNowMs,
    }),
    attendanceCheckIn(orgAId, empShiftBId, TEST_TOKENS['token-emp2-c31'].email, 'Gate 2', {
      nowMs: fixedNowMs,
    }),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(
    ['ALREADY_CHECKED_IN', 'ATTENDANCE_DUPLICATE_CONFLICT'].includes(rejected[0].reason?.code)
  );

  const dayRows = await db
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, orgAId),
        eq(attendance.employeeId, empShiftBId),
        eq(attendance.date, '2027-03-18')
      )
    );
  assert.equal(dayRows.length, 1);
  assert.equal(dayRows[0].shiftId, shiftWeekendWorkerId);
});

test('7 & 8. Leave approval and post-reconciliation cancellation handle employee shift weekly offs cleanly', async () => {
  // empShiftBId works Tue-Sat (Mon 2027-04-05 is weekly off; Tue-Thu 2027-04-06..08 are working days)
  const app = await submitLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    {
      employeeId: empShiftBId,
      leaveTypeId: leaveTypeAId,
      startDate: '2027-04-05',
      endDate: '2027-04-08',
      reason: 'Spring break Mon-Thu',
    }
  );
  assert.equal(app.totalDays, 3);

  const approved = await decideLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    app.id,
    'approved'
  );
  assert.deepEqual(approved.skippedWeeklyOffDates, ['2027-04-05']);
  assert.deepEqual(
    approved.attendanceRecords.map((r) => r.date),
    ['2027-04-06', '2027-04-07', '2027-04-08']
  );

  // Cancel approved leave -> removes those 3 leave rows cleanly
  const cancelled = await cancelLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    app.id,
    'Plans changed'
  );
  assert.equal(cancelled.leaveApplication.status, 'cancelled');
  assert.equal(cancelled.deletedCount, 3);

  const remainingAtt = await db
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, orgAId),
        eq(attendance.employeeId, empShiftBId),
        eq(attendance.date, '2027-04-06')
      )
    );
  assert.equal(remainingAtt.length, 0);
});

test('9. Existing check-in/worked attendance is preserved when approved leave overlaps & check-in stamps shiftId', async () => {
  const workedDate = '2027-04-13';
  const checkInMs = Date.parse(`${workedDate}T09:00:00.000Z`);
  const checkOutMs = Date.parse(`${workedDate}T17:30:00.000Z`);

  const checkedIn = await attendanceCheckIn(
    orgAId,
    empShiftAId,
    TEST_TOKENS['token-emp-c31'].email,
    'HQ Office',
    { nowMs: checkInMs }
  );
  assert.equal(checkedIn.shiftId, shiftWeekdayId);

  const checkedOut = await attendanceCheckOut(
    orgAId,
    empShiftAId,
    TEST_TOKENS['token-emp-c31'].email,
    'HQ Office',
    { nowMs: checkOutMs }
  );
  assert.equal(checkedOut.totalWorkingMinutes, 510);

  // Submit & approve multi-day leave 2027-04-12..2027-04-14 covering workedDate 2027-04-13
  const leave = await submitLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    {
      employeeId: empShiftAId,
      leaveTypeId: leaveTypeAId,
      startDate: '2027-04-12',
      endDate: '2027-04-14',
      reason: 'Medical appointment range',
    }
  );
  const dec = await decideLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    leave.id,
    'approved'
  );
  assert.equal(dec.preservedAttendanceRecords.length, 1);
  assert.equal(dec.preservedAttendanceRecords[0].date, workedDate);
  assert.equal(dec.preservedAttendanceRecords[0].status, 'present');
  assert.equal(dec.attendanceRecords.length, 2);

  // Cancelling that leave preserves workedDate 2027-04-13 completely
  await cancelLeaveApplicationWorkflow(
    orgAId,
    ownerAUserId,
    TEST_TOKENS['token-owner-c31'].email,
    leave.id,
    'Retracted'
  );
  const [stillPresent] = await db
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, orgAId),
        eq(attendance.employeeId, empShiftAId),
        eq(attendance.date, workedDate)
      )
    );
  assert.ok(stillPresent);
  assert.equal(stillPresent.status, 'present');
  assert.equal(stillPresent.totalWorkingMinutes, 510);
});

test('10. Tenant isolation & RBAC enforcement on shift assignment endpoint', async () => {
  // Employee without employees-hr:edit gets 403 trying to reassign own or others shift
  const empAttempt = await apiJson(
    'token-emp-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empShiftAId}/shift`,
    { shiftId: shiftWeekendWorkerId }
  );
  assert.equal(empAttempt.status, 403);

  // Cross-tenant owner B attempting to touch Org A employee gets 403
  const crossOrgAttempt = await apiJson(
    'token-owner-b-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empShiftAId}/shift`,
    { shiftId: shiftWeekdayId }
  );
  assert.equal(crossOrgAttempt.status, 403);

  // Owner A trying to assign shift to Org B employee via Org A endpoint gets 404 EMPLOYEE_NOT_FOUND
  const foreignEmpAttempt = await apiJson(
    'token-owner-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empOrgBId}/shift`,
    { shiftId: shiftWeekdayId }
  );
  assert.equal(foreignEmpAttempt.status, 404);

  // Tenant override in request body rejected with 400
  const overrideAttempt = await apiJson(
    'token-owner-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empShiftAId}/shift`,
    { shiftId: shiftWeekdayId, organizationId: orgBId }
  );
  assert.equal(overrideAttempt.status, 400);

  // Unassigning shift (shiftId: null) succeeds for authorized owner
  const clearShiftRes = await apiJson(
    'token-owner-c31',
    'PATCH',
    `/api/organizations/${orgAId}/employees/${empShiftAId}/shift`,
    { shiftId: null }
  );
  assert.equal(clearShiftRes.status, 200);
  assert.equal(clearShiftRes.data.employee.shiftId, null);
});
