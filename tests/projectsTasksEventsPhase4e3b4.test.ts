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
  auditLogs,
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutionLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  employees,
  notifications,
  organizations,
  platformSettings,
  projects,
  rolesPermissions,
  tasks,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import { updateKanbanTask } from '../src/db/phase4Workflows.ts';
import { AppSecurityError } from '../src/lib/validation.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b4-org-a': {
    uid: 'phase4e3b4-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b4.test',
    name: 'Phase 4E3B4 Owner A',
  },
  'token-4e3b4-org-b': {
    uid: 'phase4e3b4-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b4.test',
    name: 'Phase 4E3B4 Owner B',
  },
  'token-4e3b4-emp-a': {
    uid: 'phase4e3b4-emp-a-uid',
    email: 'emp.a@nexora-phase4e3b4.test',
    name: 'Phase 4E3B4 Employee A',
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

async function cleanPhase4e3b4Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(tasks);
  await db.delete(projects);
  await db.delete(employees);
  await db.delete(notifications);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  resetWorkerShutdownForTesting();
}

async function createTaskEventWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  triggerEvent: 'task.created' | 'task.completed';
  messageTemplate: string;
  status?: 'draft' | 'active' | 'paused';
  condition?: { field: string; operator: 'equals' | 'not_equals' | 'contains'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: `Trigger ${params.triggerEvent}`,
      position: { x: 50, y: 100 },
      config: { triggerEvent: params.triggerEvent, triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Task Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: `Notify ${params.triggerEvent}`,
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
      label: `Notify ${params.triggerEvent}`,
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
    triggerEvent: params.triggerEvent,
    actionSummary: `Notify on ${params.triggerEvent}`,
    status: params.status ?? 'active',
    isActive: (params.status ?? 'active') === 'active',
    nodes,
    edges,
  });
}

async function seedProjectAndEmployee(orgId: number, label: string) {
  const [proj] = await db
    .insert(projects)
    .values({
      organizationId: orgId,
      name: `${label} Project`,
      status: 'active',
      priority: 'high',
    })
    .returning();
  const [emp] = await db
    .insert(employees)
    .values({
      organizationId: orgId,
      employeeCode: `EMP-${label}-${Date.now()}`,
      fullName: `${label} Assignee`,
      email: `${label.toLowerCase()}@nexora-phase4e3b4.test`,
      designation: 'Engineer',
      joiningDate: '2026-01-15',
      status: 'active',
    })
    .returning();
  return { project: proj, employee: emp };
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

  const meA = await apiCall('token-4e3b4-org-a', 'GET', '/api/me');
  assert.equal(meA.status, 200);
  orgAId = meA.data.workspaces[0].organization.id;
  userAId = meA.data.user.id;

  const meB = await apiCall('token-4e3b4-org-b', 'GET', '/api/me');
  assert.equal(meB.status, 200);
  orgBId = meB.data.workspaces[0].organization.id;
  userBId = meB.data.user.id;

  await cleanPhase4e3b4Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1. task.created emitted on successful creation via both /tasks and /records
// ============================================================================
test('Phase 4E-3B4 #1: task.created emits after persisted task creation via POST /tasks and POST /records and executes through bounded worker tick', async () => {
  await cleanPhase4e3b4Tables();

  await createTaskEventWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b4-org-a'].email,
    name: 'Notify Task Created',
    triggerEvent: 'task.created',
    messageTemplate: 'Created task {{title}} in {{projectName}} for {{assigneeName}} ({{priority}})',
    condition: { field: 'priority', operator: 'equals', value: 'high' },
  });

  const { project, employee } = await seedProjectAndEmployee(orgAId, 'Alpha');

  // Path A: POST /api/organizations/:orgId/tasks
  const resTaskRoute = await apiCall(
    'token-4e3b4-org-a',
    'POST',
    `/api/organizations/${orgAId}/tasks`,
    {
      title: 'Deploy Production Telemetry',
      description: 'Roll out bounded worker metrics',
      projectId: project.id,
      assigneeId: employee.id,
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-15',
    }
  );
  assert.equal(resTaskRoute.status, 201);
  const createdTask1 = resTaskRoute.data.task;
  assert.ok(createdTask1?.id);

  // Path B: POST /api/organizations/:orgId/records (entityType: 'task')
  const resRecordRoute = await apiCall(
    'token-4e3b4-org-a',
    'POST',
    `/api/organizations/${orgAId}/records`,
    {
      entityType: 'task',
      payload: {
        title: 'Audit Workspace Permissions',
        projectId: project.id,
        assigneeId: employee.id,
        assigneeName: 'Alpha Assignee',
        priority: 'high',
        status: 'in_progress',
        dueDate: '2026-12-20',
      },
    }
  );
  assert.equal(resRecordRoute.status, 201);
  const createdTask2 = resRecordRoute.data.record;
  assert.ok(createdTask2?.id);

  const queuedExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(queuedExecs.length, 2);
  assert.ok(queuedExecs.every((e) => e.triggerEvent === 'task.created' && e.status === 'pending'));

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
      n.message.includes('Created task Deploy Production Telemetry in Alpha Project for Alpha Assignee (high)')
    )
  );
  assert.ok(
    notifs.some((n) =>
      n.message.includes('Created task Audit Workspace Permissions in Alpha Project for Alpha Assignee (high)')
    )
  );
});

// ============================================================================
// 2. task.created NOT emitted on failed writes, reads, or Kanban updates
// ============================================================================
test('Phase 4E-3B4 #2: task.created does NOT emit on failed writes, reads, or Kanban updates', async () => {
  await cleanPhase4e3b4Tables();

  await createTaskEventWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b4-org-a'].email,
    name: 'Task Created Audit Guard',
    triggerEvent: 'task.created',
    messageTemplate: 'Created {{title}}',
  });

  const { project } = await seedProjectAndEmployee(orgAId, 'Guard');

  // Failed write 1: empty title
  const badTitle = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: '   ',
    projectId: project.id,
  });
  assert.equal(badTitle.status, 400);

  // Failed write 2: invalid status
  const badStatus = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Bad Status Task',
    status: 'archived',
  });
  assert.equal(badStatus.status, 400);

  // Failed write 3: invalid priority
  const badPriority = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Bad Priority Task',
    priority: 'super_urgent',
  });
  assert.equal(badPriority.status, 400);

  // Failed write 4: invalid /records payload
  const badRecord = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'task',
    payload: { title: 'A', status: 'todo' },
  });
  assert.equal(badRecord.status, 400);

  // Reads must emit zero events
  const bundleRead = await apiCall('token-4e3b4-org-a', 'GET', `/api/organizations/${orgAId}/bundle`);
  assert.equal(bundleRead.status, 200);

  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);

  // Create one valid task -> 1 task.created
  const validRes = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Valid Kanban Task',
    projectId: project.id,
    status: 'todo',
  });
  assert.equal(validRes.status, 201);
  const taskId = validRes.data.task.id;

  // Kanban metadata/status updates must NEVER emit task.created
  for (const status of ['in_progress', 'review', 'testing', 'blocked', 'done']) {
    const moveRes = await apiCall(
      'token-4e3b4-org-a',
      'POST',
      `/api/organizations/${orgAId}/tasks/${taskId}/kanban`,
      { status, sequence: 1 }
    );
    assert.equal(moveRes.status, 200);
  }

  const createdExecs = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.organizationId, orgAId),
        eq(automationExecutions.triggerEvent, 'task.created')
      )
    );
  assert.equal(createdExecs.length, 1);
});

// ============================================================================
// 3, 4, 5. task.completed on transition to 'done', repeated completion, non-completed transitions
// ============================================================================
test('Phase 4E-3B4 #3-5: task.completed emits strictly on transition from non-done to done, ignores non-done moves and repeated done updates', async () => {
  await cleanPhase4e3b4Tables();

  await createTaskEventWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b4-org-a'].email,
    name: 'Notify Task Completed',
    triggerEvent: 'task.completed',
    messageTemplate: 'Completed {{title}} on {{projectName}} (from {{previousStatus}})',
  });

  const { project, employee } = await seedProjectAndEmployee(orgAId, 'Delivery');

  const createRes = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Finalize Sprint Specs',
    projectId: project.id,
    assigneeId: employee.id,
    assigneeName: 'Delivery Assignee',
    status: 'todo',
    priority: 'medium',
  });
  assert.equal(createRes.status, 201);
  const taskId = createRes.data.task.id;

  // #5: Non-completed status transitions must emit ZERO task.completed events
  for (const [idx, nextStatus] of ['in_progress', 'review', 'testing', 'blocked'].entries()) {
    const moveRes = await apiCall(
      'token-4e3b4-org-a',
      'POST',
      `/api/organizations/${orgAId}/tasks/${taskId}/kanban`,
      { status: nextStatus, sequence: idx + 1 }
    );
    assert.equal(moveRes.status, 200);
  }
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Creating a task directly in 'done' state does not emit task.completed (not a transition)
  const directDoneRes = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Already Done Imported Task',
    projectId: project.id,
    status: 'done',
  });
  assert.equal(directDoneRes.status, 201);
  const directDoneId = directDoneRes.data.task.id;
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Moving an already-'done' task with status='done' emits zero events
  const alreadyDoneMove = await apiCall(
    'token-4e3b4-org-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${directDoneId}/kanban`,
    { status: 'done', sequence: 5 }
  );
  assert.equal(alreadyDoneMove.status, 200);
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // #3: Genuine transition blocked -> done emits exactly ONE task.completed
  const completeRes = await apiCall(
    'token-4e3b4-org-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskId}/kanban`,
    { status: 'done', sequence: 10 }
  );
  assert.equal(completeRes.status, 200);
  assert.equal(completeRes.data.task.status, 'done');

  // #4: Repeated 'done' updates emit ZERO additional events
  const repeatDone1 = await apiCall(
    'token-4e3b4-org-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskId}/kanban`,
    { status: 'done', sequence: 11 }
  );
  assert.equal(repeatDone1.status, 200);

  const repeatDone2 = await apiCall(
    'token-4e3b4-org-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskId}/kanban`,
    { status: 'done', sequence: 12 }
  );
  assert.equal(repeatDone2.status, 200);

  // Even direct idempotent replay produces no duplicate execution
  await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'task.completed',
    sourceId: String(taskId),
    idempotencySalt: 'completed',
    executeImmediately: false,
    payload: { taskId, title: 'Finalize Sprint Specs', status: 'done' },
  });

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 1);
  assert.equal(execs[0].triggerEvent, 'task.completed');

  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000, maxScheduleTriggers: 0 });
  assert.equal(tick.queue.completedCount, 1);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('Completed Finalize Sprint Specs on Delivery Project (from blocked)'));
});

// ============================================================================
// 6 & 7. Transaction rollback safety & concurrent completion serialization
// ============================================================================
test('Phase 4E-3B4 #6-7: Rolls back task events on transaction failure and serializes concurrent completions cleanly', async () => {
  await cleanPhase4e3b4Tables();

  await createTaskEventWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b4-org-a'].email,
    name: 'Rollback & Concurrency Created WF',
    triggerEvent: 'task.created',
    messageTemplate: 'Created {{title}}',
  });
  await createTaskEventWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b4-org-a'].email,
    name: 'Rollback & Concurrency Completed WF',
    triggerEvent: 'task.completed',
    messageTemplate: 'Done {{title}}',
  });

  const { project } = await seedProjectAndEmployee(orgAId, 'Concurrency');

  // #6: Transaction rollback leaves zero tasks, executions, or jobs
  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        const [tempTask] = await tx
          .insert(tasks)
          .values({
            organizationId: orgAId,
            projectId: project.id,
            title: 'Should Rollback Task',
            status: 'todo',
            priority: 'medium',
          })
          .returning();

        await publishBusinessEvent({
          organizationId: orgAId,
          eventType: 'task.created',
          sourceId: String(tempTask.id),
          idempotencySalt: 'created',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'task',
            id: tempTask.id,
            taskId: tempTask.id,
            title: tempTask.title,
            status: tempTask.status,
          },
        });

        throw new Error('Simulated task transaction failure');
      }),
    /Simulated task transaction failure/
  );

  assert.equal((await db.select().from(tasks)).length, 0);
  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);

  // Create one real task (emits 1 task.created)
  const createRes = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Concurrent Target Task',
    projectId: project.id,
    status: 'in_progress',
    priority: 'urgent',
  });
  assert.equal(createRes.status, 201);
  const taskId = createRes.data.task.id;

  // #7: Concurrent completion calls via FOR UPDATE serialization -> strictly ONE task.completed
  const concurrentResults = await Promise.allSettled([
    updateKanbanTask(orgAId, taskId, 'done', 1, TEST_TOKENS['token-4e3b4-org-a'].email),
    updateKanbanTask(orgAId, taskId, 'done', 2, TEST_TOKENS['token-4e3b4-org-a'].email),
    updateKanbanTask(orgAId, taskId, 'done', 3, TEST_TOKENS['token-4e3b4-org-a'].email),
  ]);
  assert.equal(concurrentResults.filter((r) => r.status === 'fulfilled').length, 3);

  const completedExecs = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.organizationId, orgAId),
        eq(automationExecutions.triggerEvent, 'task.completed')
      )
    );
  assert.equal(completedExecs.length, 1);

  const allJobs = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.organizationId, orgAId));
  // 1 task.created + 1 task.completed
  assert.equal(allJobs.length, 2);
});

// ============================================================================
// 8 & 9. Tenant isolation, project/assignee ownership, RBAC & payload sanitization
// ============================================================================
test('Phase 4E-3B4 #8-9: Enforces tenant isolation, project/assignee ownership, RBAC, and minimal sanitized payloads', async () => {
  await cleanPhase4e3b4Tables();

  await createTaskEventWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b4-org-a'].email,
    name: 'Org A Task Created WF',
    triggerEvent: 'task.created',
    messageTemplate: 'OrgA created {{title}}',
  });
  await createTaskEventWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: TEST_TOKENS['token-4e3b4-org-b'].email,
    name: 'Org B Task Created WF',
    triggerEvent: 'task.created',
    messageTemplate: 'OrgB created {{title}}',
  });
  await createTaskEventWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: TEST_TOKENS['token-4e3b4-org-b'].email,
    name: 'Org B Task Completed WF',
    triggerEvent: 'task.completed',
    messageTemplate: 'OrgB done {{title}}',
  });

  const seededA = await seedProjectAndEmployee(orgAId, 'OrgA');
  const seededB = await seedProjectAndEmployee(orgBId, 'OrgB');

  // Cross-tenant projectId on POST /tasks rejected with 403 CROSS_TENANT_REFERENCE
  const crossProj = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Cross Project Probe',
    projectId: seededB.project.id,
  });
  assert.equal(crossProj.status, 403);
  assert.equal(crossProj.data.code, 'CROSS_TENANT_REFERENCE');

  // Cross-tenant assigneeId on POST /tasks rejected with 403 CROSS_TENANT_REFERENCE
  const crossAssignee = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Cross Assignee Probe',
    assigneeId: seededB.employee.id,
  });
  assert.equal(crossAssignee.status, 403);
  assert.equal(crossAssignee.data.code, 'CROSS_TENANT_REFERENCE');

  // Cross-tenant projectId on POST /records (entityType: 'task') rejected with 403 CROSS_TENANT_REFERENCE
  const crossRecordProj = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/records`, {
    entityType: 'task',
    payload: {
      title: 'Cross Record Project Probe',
      projectId: seededB.project.id,
      status: 'todo',
    },
  });
  assert.equal(crossRecordProj.status, 403);
  assert.equal(crossRecordProj.data.code, 'CROSS_TENANT_REFERENCE');

  // Spoofed organizationId in POST /tasks body rejected with 400 TENANT_OVERRIDE_FORBIDDEN
  const spoofCreate = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    organizationId: orgBId,
    title: 'Spoofed Org Task',
  });
  assert.equal(spoofCreate.status, 400);
  assert.equal(spoofCreate.data.code, 'TENANT_OVERRIDE_FORBIDDEN');

  // Unauthorized employee without projects-tasks create/edit permission cannot emit events
  const meEmp = await apiCall('token-4e3b4-emp-a', 'GET', '/api/me');
  assert.equal(meEmp.status, 200);
  const empCreateForbidden = await apiCall(
    'token-4e3b4-emp-a',
    'POST',
    `/api/organizations/${orgAId}/tasks`,
    { title: 'Non-member attempt' }
  );
  assert.equal(empCreateForbidden.status, 403);

  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Create legitimate task in Org A -> triggers ONLY Org A workflow
  const validTaskRes = await apiCall('token-4e3b4-org-a', 'POST', `/api/organizations/${orgAId}/tasks`, {
    title: 'Scoped Security Audit',
    description: 'Internal sensitive notes that must not leak into automation payload',
    projectId: seededA.project.id,
    assigneeId: seededA.employee.id,
    priority: 'high',
    status: 'todo',
    dueDate: '2026-12-31',
  });
  assert.equal(validTaskRes.status, 201);
  const taskAId = validTaskRes.data.task.id;

  // Cross-org Kanban attempt by Org B owner targeting Org A task -> rejected cleanly
  const crossKanban = await apiCall(
    'token-4e3b4-org-b',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    { status: 'done', sequence: 1 }
  );
  assert.equal(crossKanban.status, 403);

  // Org B owner probing Org A task under Org B URL -> 404 TASK_NOT_FOUND
  const crossKanbanProbe = await apiCall(
    'token-4e3b4-org-b',
    'POST',
    `/api/organizations/${orgBId}/tasks/${taskAId}/kanban`,
    { status: 'done', sequence: 1 }
  );
  assert.equal(crossKanbanProbe.status, 404);

  // Corrupted cross-tenant project reference blocked inside updateKanbanTask
  await assert.rejects(
    async () => {
      // Directly insert a task in Org A pointing to Org B project (simulating corrupted FK)
      const [corruptedTask] = await db
        .insert(tasks)
        .values({
          organizationId: orgAId,
          projectId: seededB.project.id,
          title: 'Corrupted Cross-Tenant Task',
          status: 'todo',
        })
        .returning();
      return updateKanbanTask(
        orgAId,
        corruptedTask.id,
        'done',
        1,
        TEST_TOKENS['token-4e3b4-org-a'].email
      );
    },
    (err: any) => err instanceof AppSecurityError && err.statusCode === 403 && err.code === 'CROSS_TENANT_REFERENCE'
  );

  // Verify Org B received ZERO executions
  const execsB = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgBId));
  assert.equal(execsB.length, 0);

  // Verify Org A payload is minimal and sanitized (no description, watchersJson, tagsJson, credentials, or organizationId override)
  const execsA = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execsA.length, 1);

  const payload = JSON.parse(execsA[0].payloadJson);
  assert.equal(payload._organizationId, orgAId);
  assert.equal(payload._triggerEvent, 'task.created');
  assert.equal(payload.organizationId, undefined);
  assert.equal(payload.taskId, taskAId);
  assert.equal(payload.title, 'Scoped Security Audit');
  assert.equal(payload.projectId, seededA.project.id);
  assert.equal(payload.projectName, 'OrgA Project');
  assert.equal(payload.status, 'todo');
  assert.equal(payload.priority, 'high');
  assert.equal(payload.assigneeId, seededA.employee.id);
  assert.equal(payload.assigneeName, 'OrgA Assignee');
  assert.equal(payload.dueDate, '2026-12-31');
  // Excluded bloated/internal fields
  assert.equal(payload.description, undefined);
  assert.equal(payload.watchersJson, undefined);
  assert.equal(payload.tagsJson, undefined);
  assert.equal(payload.estimatedMinutes, undefined);
  assert.equal(payload.actualMinutes, undefined);
});
