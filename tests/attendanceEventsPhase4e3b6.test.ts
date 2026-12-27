import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsForTesting } from '../src/middleware/rateLimit.ts';
import { db } from '../src/db/index.ts';
import {
  attendance,
  auditLogs,
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutionLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  departments,
  employees,
  leaveApplications,
  leaveTypes,
  notifications,
  organizationMemberships,
  organizations,
  platformSettings,
  rolesPermissions,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import {
  assignTeamMemberDepartmentWorkflow,
  attendanceCheckIn,
  attendanceCheckOut,
  decideLeaveApplicationWorkflow,
} from '../src/db/phase4Workflows.ts';
import { createWorkspaceRecord } from '../src/db/repository.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;
let empMemberUserId = 0;
let empMembershipAId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b6-org-a': {
    uid: 'phase4e3b6-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b6.test',
    name: 'Phase 4E3B6 Owner A',
  },
  'token-4e3b6-org-b': {
    uid: 'phase4e3b6-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b6.test',
    name: 'Phase 4E3B6 Owner B',
  },
  'token-4e3b6-emp-a': {
    uid: 'phase4e3b6-emp-a-uid',
    email: 'emp.a@nexora-phase4e3b6.test',
    name: 'Phase 4E3B6 Employee A',
  },
};

async function apiCall(
  tokenKey: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenKey}`,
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

async function cleanPhase4e3b6Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(leaveApplications);
  await db.delete(leaveTypes);
  await db.delete(attendance);
  await db.delete(employees);
  await db.delete(departments);
  await db.delete(notifications);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  await db
    .update(rolesPermissions)
    .set({ canView: true, canCreate: true, canEdit: true, canDelete: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'attendance')
      )
    );
  resetWorkerShutdownForTesting();
}

async function ensureEmpMemberInOrgA() {
  const existing = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgAId),
        eq(organizationMemberships.userId, empMemberUserId)
      )
    );
  if (existing.length > 0) {
    empMembershipAId = existing[0].id;
    return empMembershipAId;
  }
  const [inserted] = await db
    .insert(organizationMemberships)
    .values({
      organizationId: orgAId,
      userId: empMemberUserId,
      role: 'employee',
      status: 'active',
    })
    .returning();
  empMembershipAId = inserted.id;
  return empMembershipAId;
}

async function createAttendanceWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  messageTemplate: string;
  condition?: { field: string; operator: 'equals' | 'not_equals' | 'contains'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: 'Trigger employee.attendance_event',
      position: { x: 50, y: 100 },
      config: { triggerEvent: 'employee.attendance_event', triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Attendance Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Notify Attendance Event',
      position: { x: 450, y: 100 },
      config: {
        actionType: 'create_notification',
        messageTemplate: params.messageTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'c1', branch: 'default' });
    edges.push({ id: 'e2', source: 'c1', target: 'a1', branch: 'true' });
  } else {
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Notify Attendance Event',
      position: { x: 300, y: 100 },
      config: {
        actionType: 'create_notification',
        messageTemplate: params.messageTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'a1', branch: 'default' });
  }

  return createOrUpdateWorkflow(params.orgId, params.userId, params.userEmail, {
    name: params.name,
    triggerEvent: 'employee.attendance_event',
    actionSummary: 'Notify on attendance event',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });
}

async function seedEmployee(orgId: number, label: string, userId?: number) {
  const [emp] = await db
    .insert(employees)
    .values({
      organizationId: orgId,
      userId: userId ?? null,
      employeeCode: `EMP-${label}-${Date.now()}`,
      fullName: `${label} Member`,
      email: `${label.toLowerCase()}@nexora-phase4e3b6.test`,
      phone: '+91-9999911111',
      designation: 'Engineer',
      joiningDate: '2026-01-10',
      status: 'active',
      salary: '150000.00',
    })
    .returning();
  return emp;
}

before(async () => {
  process.env.NODE_ENV = 'test';
  resetWorkerShutdownForTesting();

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid test token');
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  const meA = await apiCall('token-4e3b6-org-a', 'GET', '/api/me');
  assert.equal(meA.status, 200);
  orgAId = meA.data.workspaces[0].organization.id;
  userAId = meA.data.user.id;

  const meB = await apiCall('token-4e3b6-org-b', 'GET', '/api/me');
  assert.equal(meB.status, 200);
  orgBId = meB.data.workspaces[0].organization.id;
  userBId = meB.data.user.id;

  const meEmp = await apiCall('token-4e3b6-emp-a', 'GET', '/api/me');
  assert.equal(meEmp.status, 200);
  empMemberUserId = meEmp.data.user.id;

  await cleanPhase4e3b6Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1. Check-in & Check-out emit employee.attendance_event and execute via worker
// ============================================================================
test('Phase 4E-3B6 #1: Check-in and check-out emit employee.attendance_event and execute cleanly via bounded worker tick', async () => {
  await cleanPhase4e3b6Tables();

  await createAttendanceWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b6-org-a'].email,
    name: 'Attendance Event Notifier',
    messageTemplate: 'Attendance {{action}} for {{employeeName}} on {{date}} ({{status}})',
    condition: { field: 'status', operator: 'equals', value: 'present' },
  });

  const emp = await seedEmployee(orgAId, 'Clocked');

  // Check-in via HTTP API
  const checkInRes = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    {
      employeeId: emp.id,
      location: '12.9716,77.5946 (Private GPS)',
    }
  );
  assert.equal(checkInRes.status, 201);
  const attId = checkInRes.data.attendance.id;
  assert.ok(attId);

  // Check-out via HTTP API
  const checkOutRes = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-out`,
    {
      employeeId: emp.id,
      location: '12.9716,77.5946 (Private GPS)',
    }
  );
  assert.equal(checkOutRes.status, 200);
  assert.equal(checkOutRes.data.attendance.id, attId);

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 2);
  assert.ok(execs.every((e) => e.triggerEvent === 'employee.attendance_event' && e.status === 'pending'));

  const jobs = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.organizationId, orgAId));
  assert.equal(jobs.length, 2);

  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000, maxScheduleTriggers: 0 });
  assert.equal(tick.queue.completedCount, 2);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 2);
  assert.ok(notifs.some((n) => n.message.includes(`Attendance check_in for Clocked Member`)));
  assert.ok(notifs.some((n) => n.message.includes(`Attendance check_out for Clocked Member`)));
});

// ============================================================================
// 2, 3, 4. Failed ops, retries/idempotency, read-only, leave & employee updates emit nothing
// ============================================================================
test('Phase 4E-3B6 #2-4: Failed ops, duplicate retries, reads, unrelated employee updates, and leave ops emit no attendance events', async () => {
  await cleanPhase4e3b6Tables();
  await ensureEmpMemberInOrgA();

  await createAttendanceWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b6-org-a'].email,
    name: 'Attendance Guard WF',
    messageTemplate: 'Att {{action}}',
  });

  const dept = await createWorkspaceRecord(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b6-org-a'].email,
    'department',
    { name: 'Engineering' }
  );
  const emp = await seedEmployee(orgAId, 'Guard', empMemberUserId);

  // Failed check-out before check-in -> 400 NO_CHECK_IN, emits 0
  const prematureOut = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-out`,
    { employeeId: emp.id }
  );
  assert.equal(prematureOut.status, 400);
  assert.equal(prematureOut.data.code, 'NO_CHECK_IN');

  // Invalid employeeId -> 400, emits 0
  const badEmpIn = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { employeeId: -5 }
  );
  assert.equal(badEmpIn.status, 400);

  // Read-only bundle query -> emits 0
  const bundleRes = await apiCall('token-4e3b6-org-a', 'GET', `/api/organizations/${orgAId}/bundle`);
  assert.equal(bundleRes.status, 200);

  // Unrelated employee update (department assignment) -> emits 0
  await assignTeamMemberDepartmentWorkflow(
    orgAId,
    empMembershipAId,
    dept.id,
    userAId,
    TEST_TOKENS['token-4e3b6-org-a'].email,
    'owner'
  );

  // Leave submission & approval (creates 'on_leave' attendance rows for a future date) -> must NOT emit employee.attendance_event
  const [lt] = await db
    .insert(leaveTypes)
    .values({ organizationId: orgAId, name: 'Casual Leave', annualLimit: 10, isPaid: true })
    .returning();
  const [leaveApp] = await db
    .insert(leaveApplications)
    .values({
      organizationId: orgAId,
      employeeId: emp.id,
      leaveTypeId: lt.id,
      startDate: '2026-12-25',
      endDate: '2026-12-25',
      totalDays: 1,
      reason: 'Year end holiday leave',
      status: 'pending',
    })
    .returning();
  await decideLeaveApplicationWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b6-org-a'].email,
    leaveApp.id,
    'approved'
  );

  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // One genuine check-in -> 1 event
  const in1 = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { employeeId: emp.id }
  );
  assert.equal(in1.status, 201);
  const attId = in1.data.attendance.id;
  const attDate = in1.data.attendance.date;

  // Duplicate check-in retry -> 400 ALREADY_CHECKED_IN, 0 extra events
  const inDup = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { employeeId: emp.id }
  );
  assert.equal(inDup.status, 400);
  assert.equal(inDup.data.code, 'ALREADY_CHECKED_IN');

  // Direct idempotent replay of check-in event -> 0 duplicate executions
  await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'employee.attendance_event',
    sourceId: `att:${attId}`,
    idempotencySalt: `check_in:${attDate}`,
    executeImmediately: false,
    payload: { entityType: 'attendance', attendanceId: attId, employeeId: emp.id, date: attDate, action: 'check_in' },
  });

  // One genuine check-out -> 2nd event
  const out1 = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-out`,
    { employeeId: emp.id }
  );
  assert.equal(out1.status, 200);

  // Duplicate check-out retry -> 400 ALREADY_CHECKED_OUT, 0 extra events
  const outDup = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-out`,
    { employeeId: emp.id }
  );
  assert.equal(outDup.status, 400);
  assert.equal(outDup.data.code, 'ALREADY_CHECKED_OUT');

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 2);
});

// ============================================================================
// 5, 6. Rollback safety & concurrency serialization (FOR UPDATE)
// ============================================================================
test('Phase 4E-3B6 #5-6: Rolls back attendance events on tx failure and serializes concurrent check-in/out safely', async () => {
  await cleanPhase4e3b6Tables();

  await createAttendanceWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b6-org-a'].email,
    name: 'Concurrency & Rollback WF',
    messageTemplate: 'Att {{action}}',
  });

  const emp = await seedEmployee(orgAId, 'Concurrent');

  // Transaction rollback test
  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        const today = new Date().toISOString().split('T')[0];
        const [attRow] = await tx
          .insert(attendance)
          .values({
            organizationId: orgAId,
            employeeId: emp.id,
            date: today,
            status: 'present',
            checkIn: new Date(),
          })
          .returning();

        await publishBusinessEvent({
          organizationId: orgAId,
          eventType: 'employee.attendance_event',
          sourceId: `att:${attRow.id}`,
          idempotencySalt: `check_in:${attRow.date}`,
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'attendance',
            id: attRow.id,
            attendanceId: attRow.id,
            employeeId: emp.id,
            date: attRow.date,
            action: 'check_in',
            status: 'present',
          },
        });

        throw new Error('Simulated attendance rollback');
      }),
    /Simulated attendance rollback/
  );

  assert.equal((await db.select().from(attendance)).length, 0);
  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);

  // Concurrent check-in calls -> FOR UPDATE allows strictly 1 check-in and rejects duplicates
  const concIn = await Promise.allSettled([
    attendanceCheckIn(orgAId, emp.id, TEST_TOKENS['token-4e3b6-org-a'].email, 'Office A'),
    attendanceCheckIn(orgAId, emp.id, TEST_TOKENS['token-4e3b6-org-a'].email, 'Office B'),
    attendanceCheckIn(orgAId, emp.id, TEST_TOKENS['token-4e3b6-org-a'].email, 'Office C'),
  ]);
  assert.equal(concIn.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(concIn.filter((r) => r.status === 'rejected').length, 2);

  assert.equal((await db.select().from(attendance).where(eq(attendance.organizationId, orgAId))).length, 1);
  assert.equal(
    (await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgAId))).length,
    1
  );

  // Concurrent check-out calls -> FOR UPDATE allows strictly 1 check-out and rejects duplicates
  const concOut = await Promise.allSettled([
    attendanceCheckOut(orgAId, emp.id, TEST_TOKENS['token-4e3b6-org-a'].email, 'Office A'),
    attendanceCheckOut(orgAId, emp.id, TEST_TOKENS['token-4e3b6-org-a'].email, 'Office B'),
  ]);
  assert.equal(concOut.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(concOut.filter((r) => r.status === 'rejected').length, 1);

  assert.equal(
    (await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgAId))).length,
    2
  );
});

// ============================================================================
// 7, 8. Tenant isolation, RBAC & strict payload sanitization
// ============================================================================
test('Phase 4E-3B6 #7-8: Enforces tenant isolation, attendance RBAC, and strips GPS/biometric/device/IP/PII/payroll fields', async () => {
  await cleanPhase4e3b6Tables();
  await ensureEmpMemberInOrgA();

  await createAttendanceWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b6-org-a'].email,
    name: 'Org A Att WF',
    messageTemplate: 'OrgA {{action}}',
  });
  await createAttendanceWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: TEST_TOKENS['token-4e3b6-org-b'].email,
    name: 'Org B Att WF',
    messageTemplate: 'OrgB {{action}}',
  });

  const empA = await seedEmployee(orgAId, 'TenantA', empMemberUserId);
  const empB = await seedEmployee(orgBId, 'TenantB');

  // Revoke attendance:create for employee role -> 403 and 0 events
  await db
    .update(rolesPermissions)
    .set({ canCreate: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'attendance')
      )
    );

  const rbacBlocked = await apiCall(
    'token-4e3b6-emp-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { employeeId: empA.id }
  );
  assert.equal(rbacBlocked.status, 403);

  // Cross-tenant access (Org B owner trying Org A endpoint) -> 403
  const crossMember = await apiCall(
    'token-4e3b6-org-b',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { employeeId: empA.id }
  );
  assert.equal(crossMember.status, 403);

  // Cross-tenant employeeId (Org A owner clocking Org B employee) -> 403 EMPLOYEE_NOT_FOUND
  const crossEmp = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { employeeId: empB.id }
  );
  assert.equal(crossEmp.status, 403);
  assert.equal(crossEmp.data.code, 'EMPLOYEE_NOT_FOUND');

  // Spoofed organizationId in body -> 400 TENANT_OVERRIDE_FORBIDDEN
  const spoofOrg = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    { organizationId: orgBId, employeeId: empA.id }
  );
  assert.equal(spoofOrg.status, 400);
  assert.equal(spoofOrg.data.code, 'TENANT_OVERRIDE_FORBIDDEN');

  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Valid Org A check-in with location provided -> emits ONLY in Org A without leaking location/PII/payroll
  const validIn = await apiCall(
    'token-4e3b6-org-a',
    'POST',
    `/api/organizations/${orgAId}/attendance/check-in`,
    {
      employeeId: empA.id,
      location: '37.7749,-122.4194 Sensitive Home GPS',
    }
  );
  assert.equal(validIn.status, 201);

  const execsA = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  const execsB = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgBId));
  assert.equal(execsA.length, 1);
  assert.equal(execsB.length, 0);

  const storedPayload = JSON.parse(execsA[0].payloadJson);
  assert.equal(storedPayload._organizationId, orgAId);
  assert.equal(storedPayload._triggerEvent, 'employee.attendance_event');
  assert.equal(storedPayload.entityType, 'attendance');
  assert.equal(storedPayload.attendanceId, validIn.data.attendance.id);
  assert.equal(storedPayload.employeeId, empA.id);
  assert.equal(storedPayload.employeeName, 'TenantA Member');
  assert.equal(storedPayload.action, 'check_in');
  assert.equal(storedPayload.status, 'present');
  assert.ok(storedPayload.date);
  assert.ok(storedPayload.checkInTime);

  // Excluded sensitive/tracking fields
  for (const forbidden of [
    'organizationId',
    'checkInLoc',
    'checkOutLoc',
    'location',
    'gps',
    'latitude',
    'longitude',
    'biometric',
    'deviceId',
    'ipAddress',
    'email',
    'phone',
    'salary',
    'correctionReason',
  ]) {
    assert.equal(storedPayload[forbidden], undefined, `Forbidden key '${forbidden}' leaked`);
  }

  // Verify shared sanitizer strips GPS, biometric, device, IP, session, and auth keys directly
  const sanitizeRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'employee.attendance_event',
    sourceId: 'att-sanitize-test',
    idempotencySalt: 'sanitize',
    executeImmediately: false,
    payload: {
      entityType: 'attendance',
      attendanceId: 999999,
      employeeId: empA.id,
      date: '2026-11-30',
      action: 'check_in',
      status: 'present',
      location: 'Secret GPS',
      checkInLoc: 'Office GPS',
      checkOutLoc: 'Exit GPS',
      latitude: 12.9,
      longitude: 77.6,
      biometricData: 'hash-bio',
      fingerprint: 'fp-123',
      deviceId: 'dev-xyz',
      ipAddress: '203.0.113.5',
      userAgent: 'Mozilla/5.0',
      sessionId: 'sess-secret',
      token: 'bearer-secret',
      salary: 999999,
      organizationId: orgBId,
    },
  });
  assert.equal(sanitizeRes.triggeredCount, 1);
  const [sanitizedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, sanitizeRes.executionIds[0]));
  const sanitizedPayload = JSON.parse(sanitizedExec.payloadJson);
  for (const forbidden of [
    'location',
    'checkInLoc',
    'checkOutLoc',
    'latitude',
    'longitude',
    'biometricData',
    'fingerprint',
    'deviceId',
    'ipAddress',
    'userAgent',
    'sessionId',
    'token',
    'salary',
    'organizationId',
  ]) {
    assert.equal(sanitizedPayload[forbidden], undefined, `Sanitizer failed to strip '${forbidden}'`);
  }
});
