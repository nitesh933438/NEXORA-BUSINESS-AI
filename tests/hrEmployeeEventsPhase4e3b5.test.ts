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
import { createWorkspaceRecord } from '../src/db/repository.ts';
import {
  assignTeamMemberDepartmentWorkflow,
  attendanceCheckIn,
  removeTeamMemberWorkflow,
} from '../src/db/phase4Workflows.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;
let empMemberUserId = 0;
let empMembershipAId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b5-org-a': {
    uid: 'phase4e3b5-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b5.test',
    name: 'Phase 4E3B5 Owner A',
  },
  'token-4e3b5-org-b': {
    uid: 'phase4e3b5-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b5.test',
    name: 'Phase 4E3B5 Owner B',
  },
  'token-4e3b5-emp-a': {
    uid: 'phase4e3b5-emp-a-uid',
    email: 'emp.a@nexora-phase4e3b5.test',
    name: 'Phase 4E3B5 Employee A',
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

async function cleanPhase4e3b5Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(attendance);
  await db.delete(employees);
  await db.delete(departments);
  await db.delete(notifications);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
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

async function createEmployeeCreatedWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  messageTemplate: string;
  status?: 'draft' | 'active' | 'paused';
  condition?: { field: string; operator: 'equals' | 'not_equals' | 'contains'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: 'Trigger employee.created',
      position: { x: 50, y: 100 },
      config: { triggerEvent: 'employee.created', triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Employee Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Notify Employee Created',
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
      label: 'Notify Employee Created',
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
    triggerEvent: 'employee.created',
    actionSummary: 'Notify on employee.created',
    status: params.status ?? 'active',
    isActive: (params.status ?? 'active') === 'active',
    nodes,
    edges,
  });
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

  const meA = await apiCall('token-4e3b5-org-a', 'GET', '/api/me');
  assert.equal(meA.status, 200);
  orgAId = meA.data.workspaces[0].organization.id;
  userAId = meA.data.user.id;

  const meB = await apiCall('token-4e3b5-org-b', 'GET', '/api/me');
  assert.equal(meB.status, 200);
  orgBId = meB.data.workspaces[0].organization.id;
  userBId = meB.data.user.id;

  const meEmp = await apiCall('token-4e3b5-emp-a', 'GET', '/api/me');
  assert.equal(meEmp.status, 200);
  empMemberUserId = meEmp.data.user.id;

  await cleanPhase4e3b5Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1, 2, 10. Valid employee creation fires exactly once across all call sites
// ============================================================================
test('Phase 4E-3B5 #1,2,10: employee.created emits once per persisted creation via POST /records and createWorkspaceRecord and executes via bounded worker tick', async () => {
  await cleanPhase4e3b5Tables();

  await createEmployeeCreatedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b5-org-a'].email,
    name: 'Employee Onboarding Workflow',
    messageTemplate: 'Onboarded {{name}} ({{designation}}) in {{department}} [{{status}}]',
    condition: { field: 'status', operator: 'equals', value: 'active' },
  });

  const dept = await createWorkspaceRecord(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'department',
    { name: 'Platform Engineering', description: 'Core infrastructure' }
  );

  // Path A: HTTP POST /api/organizations/:orgId/records (entityType: 'employee')
  const createViaApi = await apiCall(
    'token-4e3b5-org-a',
    'POST',
    `/api/organizations/${orgAId}/records`,
    {
      entityType: 'employee',
      moduleKey: 'employees-hr',
      payload: {
        employeeCode: 'EMP-4E3B5-01',
        fullName: 'Aarav Mehta',
        email: 'aarav.private@nexora-phase4e3b5.test',
        phone: '+91-9999900001',
        departmentId: dept.id,
        designation: 'Staff Backend Engineer',
        employmentType: 'full_time',
        workLocation: 'Bengaluru HQ',
        joiningDate: '2026-11-30',
        status: 'active',
        salary: 185000,
      },
    }
  );
  assert.equal(createViaApi.status, 201);
  assert.ok(createViaApi.data.record?.id);

  // Path B: Direct repository helper createWorkspaceRecord(..., 'employee', ...)
  const createdViaRepo = await createWorkspaceRecord(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'employee',
    {
      employeeCode: 'EMP-4E3B5-02',
      fullName: 'Meera Nair',
      email: 'meera.private@nexora-phase4e3b5.test',
      departmentId: dept.id,
      designation: 'Product Designer',
      reportingManagerId: createViaApi.data.record.id,
      employmentType: 'full_time',
      joiningDate: '2026-11-30',
      status: 'active',
      salary: 140000,
    }
  );
  assert.ok(createdViaRepo?.id);

  const queuedExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(queuedExecs.length, 2);
  assert.ok(queuedExecs.every((e) => e.triggerEvent === 'employee.created' && e.status === 'pending'));

  const queuedJobs = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.organizationId, orgAId));
  assert.equal(queuedJobs.length, 2);
  assert.ok(queuedJobs.every((j) => j.status === 'queued'));

  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000, maxScheduleTriggers: 0 });
  assert.equal(tick.queue.completedCount, 2);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 2);
  assert.ok(
    notifs.some((n) =>
      n.message.includes('Onboarded Aarav Mehta (Staff Backend Engineer) in Platform Engineering [active]')
    )
  );
  assert.ok(
    notifs.some((n) =>
      n.message.includes('Onboarded Meera Nair (Product Designer) in Platform Engineering [active]')
    )
  );
});

// ============================================================================
// 3, 4, 5. Failed creation, employee updates/attendance/reads, duplicate retries
// ============================================================================
test('Phase 4E-3B5 #3-5: Ignores failed validation, reads, employee updates, attendance events, and deduplicates retries', async () => {
  await cleanPhase4e3b5Tables();
  await ensureEmpMemberInOrgA();

  await createEmployeeCreatedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b5-org-a'].email,
    name: 'Employee Guard Workflow',
    messageTemplate: 'Hired {{name}}',
  });

  const dept1 = await createWorkspaceRecord(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'department',
    { name: 'Security' }
  );
  const dept2 = await createWorkspaceRecord(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'department',
    { name: 'Platform' }
  );

  // #3: Failed validation cases emit ZERO events
  const invalidName = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: { fullName: 'A', designation: 'Engineer' },
  });
  assert.equal(invalidName.status, 400);

  const invalidSalary = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: { fullName: 'Valid Name', designation: 'Engineer', salary: -500 },
  });
  assert.equal(invalidSalary.status, 400);

  const invalidDeptRef = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: { fullName: 'Valid Name', designation: 'Engineer', departmentId: 'not-a-number' },
  });
  assert.equal(invalidDeptRef.status, 400);
  assert.equal(invalidDeptRef.data.code, 'INVALID_DEPARTMENT_ID');

  // Reads emit zero events
  const bundleRead = await apiCall('token-4e3b5-org-a', 'GET', `/api/organizations/${orgAId}/bundle`);
  assert.equal(bundleRead.status, 200);

  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Create one legitimate employee linked to empMemberUserId
  const empRes = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      employeeCode: 'EMP-RETRY-100',
      fullName: 'Rohan Kulkarni',
      email: TEST_TOKENS['token-4e3b5-emp-a'].email,
      departmentId: dept1.id,
      designation: 'Security Analyst',
      status: 'active',
    },
  });
  assert.equal(empRes.status, 201);
  const createdEmpId = empRes.data.record.id;

  await db
    .update(employees)
    .set({ userId: empMemberUserId })
    .where(eq(employees.id, createdEmpId));

  // #5: Duplicate/retry request with same employeeCode fails cleanly (409) and emits zero extra events
  const dupRetry = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      employeeCode: 'EMP-RETRY-100',
      fullName: 'Rohan Kulkarni',
      departmentId: dept1.id,
      designation: 'Security Analyst',
      status: 'active',
    },
  });
  assert.equal(dupRetry.status, 409);
  assert.equal(dupRetry.data.code, 'DUPLICATE_EMPLOYEE_CODE');

  // Direct idempotent event replay on the same employee ID creates no duplicate execution
  await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'employee.created',
    sourceId: String(createdEmpId),
    idempotencySalt: 'created',
    executeImmediately: false,
    payload: {
      entityType: 'employee',
      employeeId: createdEmpId,
      name: 'Rohan Kulkarni',
    },
  });

  // #4: Employee update (department change), attendance check-in, and member unlinking emit zero employee.created events
  await assignTeamMemberDepartmentWorkflow(
    orgAId,
    empMembershipAId,
    dept2.id,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'owner'
  );
  await attendanceCheckIn(orgAId, createdEmpId, TEST_TOKENS['token-4e3b5-org-a'].email, 'HQ Office');
  await removeTeamMemberWorkflow(
    orgAId,
    empMembershipAId,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'owner'
  );

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 1);
  assert.equal(execs[0].triggerEvent, 'employee.created');
});

// ============================================================================
// 6. Transaction rollback leaves zero orphaned employees, executions, or jobs
// ============================================================================
test('Phase 4E-3B5 #6: Rolls back employee.created executions and jobs when transaction fails', async () => {
  await cleanPhase4e3b5Tables();

  await createEmployeeCreatedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b5-org-a'].email,
    name: 'Rollback Guard WF',
    messageTemplate: 'Hired {{name}}',
  });

  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        const [empRow] = await tx
          .insert(employees)
          .values({
            organizationId: orgAId,
            employeeCode: 'EMP-ROLLBACK-1',
            fullName: 'Rolled Back Employee',
            designation: 'Analyst',
            joiningDate: '2026-11-30',
            status: 'active',
          })
          .returning();

        await publishBusinessEvent({
          organizationId: orgAId,
          eventType: 'employee.created',
          sourceId: String(empRow.id),
          idempotencySalt: 'created',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'employee',
            id: empRow.id,
            employeeId: empRow.id,
            name: empRow.fullName,
            designation: empRow.designation,
            status: empRow.status,
          },
        });

        throw new Error('Simulated employee creation tx rollback');
      }),
    /Simulated employee creation tx rollback/
  );

  assert.equal((await db.select().from(employees)).length, 0);
  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);
});

// ============================================================================
// 7, 8, 9. Tenant isolation, HR RBAC enforcement, and payload sanitization
// ============================================================================
test('Phase 4E-3B5 #7-9: Enforces tenant isolation, HR RBAC permissions, and strict payroll/PII/secret payload sanitization', async () => {
  await cleanPhase4e3b5Tables();
  await ensureEmpMemberInOrgA();

  await createEmployeeCreatedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b5-org-a'].email,
    name: 'Org A HR Created WF',
    messageTemplate: 'OrgA {{name}}',
  });
  await createEmployeeCreatedWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: TEST_TOKENS['token-4e3b5-org-b'].email,
    name: 'Org B HR Created WF',
    messageTemplate: 'OrgB {{name}}',
  });

  const deptB = await createWorkspaceRecord(
    orgBId,
    userBId,
    TEST_TOKENS['token-4e3b5-org-b'].email,
    'department',
    { name: 'OrgB Finance' }
  );
  const empB = await createWorkspaceRecord(
    orgBId,
    userBId,
    TEST_TOKENS['token-4e3b5-org-b'].email,
    'employee',
    {
      employeeCode: 'EMP-ORGB-01',
      fullName: 'Org B Manager',
      departmentId: deptB.id,
      designation: 'Controller',
      status: 'active',
    }
  );
  // Clear Org B initial execution so we can assert zero cross-tenant trigger later
  await db.delete(automationJobs).where(eq(automationJobs.organizationId, orgBId));
  await db.delete(automationExecutions).where(eq(automationExecutions.organizationId, orgBId));

  // #8: HR RBAC enforcement — employee role lacks employees-hr:create -> 403 and 0 events
  const empForbidden = await apiCall('token-4e3b5-emp-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      fullName: 'Unauthorized Hire',
      designation: 'Intern',
    },
  });
  assert.equal(empForbidden.status, 403);

  // Even if employee role temporarily had employees-hr:create disabled explicitly in rolesPermissions
  await db
    .update(rolesPermissions)
    .set({ canCreate: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'employees-hr')
      )
    );

  // #7: Cross-tenant member (Org B owner targeting Org A) -> 403
  const crossMemberRes = await apiCall('token-4e3b5-org-b', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: { fullName: 'Cross Tenant Intruder', designation: 'Spy' },
  });
  assert.equal(crossMemberRes.status, 403);

  // #7: Cross-tenant departmentId and reportingManagerId rejected with 403 CROSS_TENANT_REFERENCE
  const crossDeptRes = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      fullName: 'Cross Dept Hire',
      designation: 'Engineer',
      departmentId: deptB.id,
    },
  });
  assert.equal(crossDeptRes.status, 403);
  assert.equal(crossDeptRes.data.code, 'CROSS_TENANT_REFERENCE');

  const crossMgrRes = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      fullName: 'Cross Manager Hire',
      designation: 'Engineer',
      reportingManagerId: empB.id,
    },
  });
  assert.equal(crossMgrRes.status, 403);
  assert.equal(crossMgrRes.data.code, 'CROSS_TENANT_REFERENCE');

  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // #7: Spoofed organizationId in payload is rejected with 400 TENANT_OVERRIDE_FORBIDDEN and emits 0 events
  const spoofedOrgRes = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      organizationId: orgBId,
      orgId: orgBId,
      employeeCode: 'EMP-ORGA-SPOOF',
      fullName: 'Spoofed Org Hire',
      designation: 'Operations Lead',
    },
  });
  assert.equal(spoofedOrgRes.status, 400);
  assert.equal(spoofedOrgRes.data.code, 'TENANT_OVERRIDE_FORBIDDEN');
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // #7 & #9: Create valid employee in Org A with sensitive payroll/contact/private data
  const deptA = await createWorkspaceRecord(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b5-org-a'].email,
    'department',
    { name: 'Revenue Operations' }
  );

  const validEmpRes = await apiCall('token-4e3b5-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'employee',
    payload: {
      employeeCode: 'EMP-ORGA-SAFE',
      fullName: 'Priya Deshmukh',
      email: 'priya.private@personal.test',
      phone: '+91-9876543210',
      departmentId: deptA.id,
      designation: 'Operations Lead',
      employmentType: 'full_time',
      workLocation: 'Mumbai Private Residence',
      joiningDate: '2026-12-01',
      status: 'active',
      salary: 225000,
      bankAccountNumber: '999988887777',
      ssn: '123-45-6789',
      aadhaar: '1234-5678-9012',
    },
  });
  assert.equal(validEmpRes.status, 201);
  assert.equal(validEmpRes.data.record.organizationId, orgAId);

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
  assert.equal(storedPayload._triggerEvent, 'employee.created');
  assert.equal(storedPayload.organizationId, undefined);
  assert.equal(storedPayload.orgId, undefined);
  assert.equal(storedPayload.entityType, 'employee');
  assert.equal(storedPayload.employeeId, validEmpRes.data.record.id);
  assert.equal(storedPayload.name, 'Priya Deshmukh');
  assert.equal(storedPayload.department, 'Revenue Operations');
  assert.equal(storedPayload.designation, 'Operations Lead');
  assert.equal(storedPayload.status, 'active');

  // Sensitive fields must NEVER appear in emitted event payload
  assert.equal(storedPayload.salary, undefined);
  assert.equal(storedPayload.email, undefined);
  assert.equal(storedPayload.phone, undefined);
  assert.equal(storedPayload.workLocation, undefined);
  assert.equal(storedPayload.emergencyContactJson, undefined);
  assert.equal(storedPayload.bankAccountNumber, undefined);
  assert.equal(storedPayload.ssn, undefined);
  assert.equal(storedPayload.aadhaar, undefined);
  assert.equal(storedPayload.password, undefined);

  // Also verify shared event sanitizer strips payroll/bank/gov-ID/HR document keys if supplied directly
  const manualSanitizeRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'employee.created',
    sourceId: 'manual-sanitize-check',
    idempotencySalt: 'sanitize',
    executeImmediately: false,
    payload: {
      entityType: 'employee',
      employeeId: 999999,
      name: 'Sanitize Target',
      salary: 500000,
      compensation: '600000',
      payroll: { band: 'L8' },
      bankAccount: 'ACCT-1',
      bankAccountNumber: '123456',
      ifsc: 'HDFC0001',
      iban: 'DE89370400440532013000',
      ssn: '123-45-6789',
      aadhaar: '1111-2222-3333',
      governmentId: 'GOV-99',
      passportNumber: 'P12345',
      emergencyContactJson: '{"phone":"911"}',
      documentsJson: '[{"doc":"offer.pdf"}]',
      password: 'secret-password',
      organizationId: orgBId,
    },
  });
  assert.equal(manualSanitizeRes.triggeredCount, 1);

  const [manualExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, manualSanitizeRes.executionIds[0]));
  const manualPayload = JSON.parse(manualExec.payloadJson);
  assert.equal(manualPayload._organizationId, orgAId);
  assert.equal(manualPayload.name, 'Sanitize Target');
  for (const forbidden of [
    'salary',
    'compensation',
    'payroll',
    'bankAccount',
    'bankAccountNumber',
    'ifsc',
    'iban',
    'ssn',
    'aadhaar',
    'governmentId',
    'passportNumber',
    'emergencyContactJson',
    'documentsJson',
    'password',
    'organizationId',
  ]) {
    assert.equal(manualPayload[forbidden], undefined, `Forbidden key '${forbidden}' leaked into payload`);
  }
});
