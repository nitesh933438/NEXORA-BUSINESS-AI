import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, asc, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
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
  customers,
  inventoryTransactions,
  leads,
  notifications,
  orderItems,
  orders,
  organizations,
  platformSettings,
  products,
  stockTransferItems,
  quotations,
  tasks,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import {
  convertLeadToCustomerWorkflow,
  convertQuotationWorkflow,
  createQuotationWorkflow,
  createSalesOrderWorkflow,
  updateSalesOrderStatusWorkflow,
  upsertLeadWorkflow,
} from '../src/db/workflows.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b1-org-a': {
    uid: 'phase4e3b1-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b1.test',
    name: 'Phase 4E3B1 Owner A',
  },
  'token-4e3b1-org-b': {
    uid: 'phase4e3b1-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b1.test',
    name: 'Phase 4E3B1 Owner B',
  },
};

async function cleanPhase4e3b1Tables() {
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(inventoryTransactions);
  await db.delete(stockTransferItems);
  await db.delete(orderItems);
  await db.delete(quotations);
  await db.delete(orders);
  await db.delete(leads);
  await db.delete(customers);
  await db.delete(products);
  await db.delete(notifications);
  await db.delete(tasks);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  resetWorkerShutdownForTesting();
}

async function createEventTaskWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  eventType: 'lead.created' | 'lead.stage_changed' | 'order.created' | 'order.confirmed' | 'order.cancelled';
  taskTitleTemplate: string;
  status?: 'draft' | 'active' | 'paused';
  condition?: { field: string; operator: 'equals' | 'greater_than'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: `Trigger ${params.eventType}`,
      position: { x: 50, y: 100 },
      config: { triggerEvent: params.eventType, triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Create Task',
      position: { x: 450, y: 100 },
      config: {
        actionType: 'create_task',
        taskTitle: params.taskTitleTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'c1', branch: 'default' });
    edges.push({ id: 'e2', source: 'c1', target: 'a1', branch: 'true' });
  } else {
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Create Task',
      position: { x: 300, y: 100 },
      config: {
        actionType: 'create_task',
        taskTitle: params.taskTitleTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'a1', branch: 'default' });
  }

  return createOrUpdateWorkflow(params.orgId, params.userId, params.userEmail, {
    name: params.name,
    triggerEvent: params.eventType,
    actionSummary: 'Create task',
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

  const resA = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3b1-org-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3b1-org-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  await cleanPhase4e3b1Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1. lead.created emitted exactly once after successful creation + worker run
// ============================================================================
test('Phase 4E-3B1 #1: lead.created is queued atomically once upon lead creation and processed by worker tick', async () => {
  await cleanPhase4e3b1Tables();

  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Lead Created Outreach',
    eventType: 'lead.created',
    taskTitleTemplate: 'Call new lead {{name}} ({{stage}})',
    condition: { field: 'estimatedValue', operator: 'greater_than', value: 5000 },
  });

  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({
      title: 'Enterprise CRM Rollout',
      contactName: 'Riya Kapoor',
      email: 'riya@kapoor-tech.example',
      phone: '+91-9999999999',
      company: 'Kapoor Tech',
      stage: 'qualified',
      priority: 'high',
      estimatedValue: 12500,
      notes: 'Confidential negotiation notes must stay out of event payload',
    }),
  });
  assert.equal(res.status, 201);
  const { lead } = await res.json();

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'lead.created')));
  assert.equal(execs.length, 1);
  assert.equal(execs[0].status, 'pending');
  assert.equal(execs[0].triggerSourceId, String(lead.id));

  // Verify minimal sanitized payload (no notes, no phone)
  const storedPayload = JSON.parse(execs[0].payloadJson);
  assert.equal(storedPayload.name, 'Riya Kapoor');
  assert.equal(storedPayload.estimatedValue, 12500);
  assert.equal(storedPayload.notes, undefined);
  assert.equal(storedPayload.phone, undefined);

  // Worker tick executes queued job
  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000 });
  assert.equal(tick.queue.completedCount, 1);

  const createdTasks = await db.select().from(tasks).where(eq(tasks.organizationId, orgAId));
  assert.equal(createdTasks.length, 1);
  assert.equal(createdTasks[0].title, 'Call new lead Riya Kapoor (qualified)');
});

// ============================================================================
// 2. lead.stage_changed emitted ONLY when stage genuinely changes
// ============================================================================
test('Phase 4E-3B1 #2: lead.stage_changed emits only on genuine stage change and conversion to won', async () => {
  await cleanPhase4e3b1Tables();

  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Lead Stage Changed Followup',
    eventType: 'lead.stage_changed',
    taskTitleTemplate: 'Stage {{previousStage}} -> {{stage}} for {{name}}',
  });

  const createdLead = await upsertLeadWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
    title: 'Cloud Migration Lead',
    contactName: 'Arjun Mehta',
    email: 'arjun@mehta-ops.example',
    stage: 'qualified',
    estimatedValue: 8000,
  });

  // Update lead WITHOUT changing stage -> ZERO lead.stage_changed events
  await fetch(`${baseUrl}/api/organizations/${orgAId}/leads/${createdLead.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({
      title: 'Cloud Migration Lead Updated Title',
      contactName: 'Arjun Mehta',
      email: 'arjun@mehta-ops.example',
      stage: 'qualified', // unchanged!
      activityNote: 'Called prospect, still qualified',
    }),
  });

  const execsAfterSameStage = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'lead.stage_changed')));
  assert.equal(execsAfterSameStage.length, 0);

  // Update lead WITH stage change qualified -> proposal -> emits 1 event
  const stageRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads/${createdLead.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({
      title: 'Cloud Migration Lead Updated Title',
      contactName: 'Arjun Mehta',
      email: 'arjun@mehta-ops.example',
      stage: 'proposal',
    }),
  });
  assert.equal(stageRes.status, 200);

  const execsAfterStageChange = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'lead.stage_changed')))
    .orderBy(asc(automationExecutions.id));
  assert.equal(execsAfterStageChange.length, 1);
  const p1 = JSON.parse(execsAfterStageChange[0].payloadJson);
  assert.equal(p1.previousStage, 'qualified');
  assert.equal(p1.stage, 'proposal');

  // Convert lead to customer -> transitions proposal -> won and emits lead.stage_changed
  const convRes = await convertLeadToCustomerWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', createdLead.id);
  assert.equal(convRes.lead.stage, 'won');

  const execsAfterConvert = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'lead.stage_changed')))
    .orderBy(asc(automationExecutions.id));
  assert.equal(execsAfterConvert.length, 2);
  const p2 = JSON.parse(execsAfterConvert[1].payloadJson);
  assert.equal(p2.previousStage, 'proposal');
  assert.equal(p2.stage, 'won');

  // Re-converting already-won lead fails cleanly & emits no additional event
  await assert.rejects(
    () => convertLeadToCustomerWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', createdLead.id),
    /already been converted/i
  );
  const execsFinal = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'lead.stage_changed')));
  assert.equal(execsFinal.length, 2);
});

// ============================================================================
// 3, 4 & 5. order.created, order.confirmed, order.cancelled lifecycle transitions
// ============================================================================
test('Phase 4E-3B1 #3-5: order.created, order.confirmed, and order.cancelled fire only on valid creation/transitions', async () => {
  await cleanPhase4e3b1Tables();

  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'On Order Created',
    eventType: 'order.created',
    taskTitleTemplate: 'Created {{orderNumber}} ({{status}})',
  });
  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'On Order Confirmed',
    eventType: 'order.confirmed',
    taskTitleTemplate: 'Confirmed {{orderNumber}} from {{previousStatus}}',
  });
  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'On Order Cancelled',
    eventType: 'order.cancelled',
    taskTitleTemplate: 'Cancelled {{orderNumber}}: {{reason}}',
  });

  // Create draft order -> emits ONLY order.created (not order.confirmed)
  const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({
      customerName: 'Apex Industries',
      status: 'draft',
      items: [{ productName: 'Widget Pro', quantity: 2, unitPrice: 750 }],
    }),
  });
  assert.equal(createRes.status, 201);
  const { order } = await createRes.json();

  let allExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId))
    .orderBy(asc(automationExecutions.id));
  assert.equal(allExecs.length, 1);
  assert.equal(allExecs[0].triggerEvent, 'order.created');

  // Transition draft -> confirmed -> emits order.confirmed
  const confirmRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders/${order.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({ status: 'confirmed' }),
  });
  assert.equal(confirmRes.status, 200);

  allExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId))
    .orderBy(asc(automationExecutions.id));
  assert.equal(allExecs.length, 2);
  assert.equal(allExecs[1].triggerEvent, 'order.confirmed');
  const confirmPayload = JSON.parse(allExecs[1].payloadJson);
  assert.equal(confirmPayload.previousStatus, 'draft');
  assert.equal(confirmPayload.totalAmount, 1500);

  // Transition confirmed -> processing -> emits neither confirmed nor cancelled
  const procRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders/${order.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({ status: 'processing' }),
  });
  assert.equal(procRes.status, 200);
  allExecs = await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(allExecs.length, 2);

  // Transition processing -> cancelled -> emits order.cancelled
  const cancelRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders/${order.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({ status: 'cancelled', note: 'Customer requested cancellation' }),
  });
  assert.equal(cancelRes.status, 200);

  allExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId))
    .orderBy(asc(automationExecutions.id));
  assert.equal(allExecs.length, 3);
  assert.equal(allExecs[2].triggerEvent, 'order.cancelled');
  const cancelPayload = JSON.parse(allExecs[2].payloadJson);
  assert.equal(cancelPayload.previousStatus, 'processing');
  assert.equal(cancelPayload.reason, 'Customer requested cancellation');

  // Quotation converted to Order also emits order.created atomically
  const qt = await createQuotationWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
    clientName: 'Quotation Client',
    items: [{ description: 'Annual License', quantity: 1, unitPrice: 2400 }],
  });
  await convertQuotationWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', qt.id, 'order');

  allExecs = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'order.created')));
  assert.equal(allExecs.length, 2);

  // Worker drains all queued events
  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000 });
  assert.equal(tick.queue.completedCount, 4);
});

// ============================================================================
// 6. Failed business mutation emits no event
// ============================================================================
test('Phase 4E-3B1 #6: Failed CRM/Sales mutations emit zero executions or jobs', async () => {
  await cleanPhase4e3b1Tables();

  for (const ev of ['lead.created', 'lead.stage_changed', 'order.created', 'order.confirmed', 'order.cancelled'] as const) {
    await createEventTaskWorkflow({
      orgId: orgAId,
      userId: userAId,
      userEmail: 'owner.a@nexora-phase4e3b1.test',
      name: `WF ${ev}`,
      eventType: ev,
      taskTitleTemplate: `${ev}`,
    });
  }

  // Failed lead creation (invalid email)
  const badLeadRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({
      title: 'Invalid Lead',
      contactName: 'Bad User',
      email: 'not-an-email',
    }),
  });
  assert.equal(badLeadRes.status, 400);

  // Failed order creation (insufficient stock rolls back tx)
  const [prod] = await db
    .insert(products)
    .values({
      organizationId: orgAId,
      name: 'Limited Sensor',
      sku: 'SNS-1',
      unitPrice: '500.00',
      stockQuantity: 2,
    })
    .returning();

  await assert.rejects(
    () =>
      createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
        customerName: 'Stock Overflow Client',
        status: 'confirmed',
        items: [{ productId: prod.id, productName: prod.name, quantity: 10, unitPrice: 500 }],
      }),
    /Insufficient available stock/i
  );

  // Completed order cannot transition to cancelled
  const completedOrd = await createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
    customerName: 'Done Client',
    status: 'completed',
    items: [{ productName: 'Service', quantity: 1, unitPrice: 200 }],
  });
  const countBeforeBadTransition = (await db.select().from(automationExecutions)).length;
  assert.equal(countBeforeBadTransition, 1); // Only order.created for completedOrd

  await assert.rejects(
    () =>
      updateSalesOrderStatusWorkflow(
        orgAId,
        userAId,
        'owner.a@nexora-phase4e3b1.test',
        completedOrd.id,
        'cancelled'
      ),
    /Invalid status transition/i
  );

  const countAfter = (await db.select().from(automationExecutions)).length;
  assert.equal(countAfter, 1);
});

// ============================================================================
// 7. Duplicate/retry requests do not duplicate executions
// ============================================================================
test('Phase 4E-3B1 #7: Duplicate transitions, concurrent lead stage updates, duplicate orderNumbers, and event replays never duplicate executions', async () => {
  await cleanPhase4e3b1Tables();

  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Dedup Lead Stage WF',
    eventType: 'lead.stage_changed',
    taskTitleTemplate: 'Stage {{stage}}',
  });
  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Dedup Order Confirmed WF',
    eventType: 'order.confirmed',
    taskTitleTemplate: 'Order {{orderNumber}}',
  });
  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Dedup Order Created WF',
    eventType: 'order.created',
    taskTitleTemplate: 'Order Created {{orderNumber}}',
  });

  // Concurrent lead stage transition new -> proposal
  const lead = await upsertLeadWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
    title: 'Concurrent Lead',
    contactName: 'Vikram Rao',
    email: 'vikram@rao.example',
    stage: 'new',
  });

  await Promise.all([
    upsertLeadWorkflow(
      orgAId,
      userAId,
      'owner.a@nexora-phase4e3b1.test',
      { title: 'Concurrent Lead', contactName: 'Vikram Rao', email: 'vikram@rao.example', stage: 'proposal' },
      lead.id
    ),
    upsertLeadWorkflow(
      orgAId,
      userAId,
      'owner.a@nexora-phase4e3b1.test',
      { title: 'Concurrent Lead', contactName: 'Vikram Rao', email: 'vikram@rao.example', stage: 'proposal' },
      lead.id
    ),
  ]);

  const stageExecs = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'lead.stage_changed')));
  assert.equal(stageExecs.length, 1, 'Concurrent identical stage update must emit only 1 lead.stage_changed');

  // Duplicate orderNumber retry fails & produces 1 order.created total
  const ord = await createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
    customerName: 'Retry Buyer',
    orderNumber: 'ORD-RETRY-1001',
    status: 'draft',
    items: [{ productName: 'Item A', quantity: 1, unitPrice: 300 }],
  });
  await assert.rejects(() =>
    createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
      customerName: 'Retry Buyer',
      orderNumber: 'ORD-RETRY-1001',
      status: 'draft',
      items: [{ productName: 'Item A', quantity: 1, unitPrice: 300 }],
    })
  );

  // Concurrent order confirmation attempts -> 1 succeeds, 1 rejects, strictly 1 order.confirmed
  const confirmResults = await Promise.allSettled([
    updateSalesOrderStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', ord.id, 'confirmed'),
    updateSalesOrderStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', ord.id, 'confirmed'),
  ]);
  assert.equal(confirmResults.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(confirmResults.filter((r) => r.status === 'rejected').length, 1);

  const confirmExecs = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'order.confirmed')));
  assert.equal(confirmExecs.length, 1);

  // Direct idempotency replay of publishBusinessEvent with same sourceId/salt produces 0 extra jobs
  const replay = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'order.created',
    sourceId: String(ord.id),
    idempotencySalt: 'created',
    payload: { orderNumber: ord.orderNumber },
    executeImmediately: false,
  });
  assert.equal(replay.executionIds.length, 1);
  const totalJobs = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.organizationId, orgAId));
  assert.equal(totalJobs.length, 3); // 1 lead.stage_changed + 1 order.created + 1 order.confirmed
});

// ============================================================================
// 8. Tenant isolation & sanitized worker tick output
// ============================================================================
test('Phase 4E-3B1 #8: Strict tenant isolation across Org A and Org B triggers and sanitized worker tick responses', async () => {
  await cleanPhase4e3b1Tables();

  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Org A Lead WF',
    eventType: 'lead.created',
    taskTitleTemplate: 'OrgA {{name}}',
  });
  await createEventTaskWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: 'owner.b@nexora-phase4e3b1.test',
    name: 'Org B Order WF',
    eventType: 'order.created',
    taskTitleTemplate: 'OrgB {{orderNumber}}',
  });

  // Create lead in Org A (even with spoofed organizationId in body, server uses orgAId)
  const leadRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-a',
    },
    body: JSON.stringify({
      organizationId: orgBId, // spoofed tenant attempt in body
      title: 'Isolated Lead',
      contactName: 'Sneha Nair',
      email: 'sneha@nair.example',
      estimatedValue: 4000,
    }),
  });
  assert.equal(leadRes.status, 201);

  // Create order in Org B
  const orderRes = await fetch(`${baseUrl}/api/organizations/${orgBId}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b1-org-b',
    },
    body: JSON.stringify({
      customerName: 'Org B Private Customer',
      status: 'confirmed',
      items: [{ productName: 'Suite', quantity: 1, unitPrice: 900 }],
    }),
  });
  assert.equal(orderRes.status, 201);

  const execsA = await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgAId));
  const execsB = await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgBId));
  assert.equal(execsA.length, 1);
  assert.equal(execsA[0].triggerEvent, 'lead.created');
  assert.equal(execsB.length, 1);
  assert.equal(execsB[0].triggerEvent, 'order.created');

  // Execute via HTTP /api/internal/worker/tick and verify no customer/lead PII leaks in tick response
  const prevSecret = process.env.WORKER_CRON_SECRET;
  const secretValue = 'nexora-4e3b1-tick-secret';
  process.env.WORKER_CRON_SECRET = secretValue;
  try {
    const tickRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretValue}` },
    });
    assert.equal(tickRes.status, 200);
    const rawTick = await tickRes.text();
    assert.ok(!rawTick.includes('Sneha Nair'));
    assert.ok(!rawTick.includes('Org B Private Customer'));
    assert.ok(!rawTick.includes('sneha@nair.example'));
    assert.ok(!rawTick.includes(secretValue));
    const parsedTick = JSON.parse(rawTick);
    assert.equal(parsedTick.queue.completedCount, 2);
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

// ============================================================================
// 9 & 10. Inactive/invalid triggers ignored + payload validation & secret stripping
// ============================================================================
test('Phase 4E-3B1 #9-10: Inactive/paused/invalid triggers and suspended orgs are ignored safely, and unsafe payload fields are stripped', async () => {
  await cleanPhase4e3b1Tables();

  // Paused workflow -> ignored
  await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Paused Lead WF',
    eventType: 'lead.created',
    taskTitleTemplate: 'Should not run',
    status: 'paused',
  });

  // Active workflow whose trigger row was deactivated -> ignored
  const { workflow: deactivatedTrigWf } = await createEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b1.test',
    name: 'Deactivated Trigger WF',
    eventType: 'lead.created',
    taskTitleTemplate: 'Also should not run',
    status: 'active',
  });
  await db
    .update(automationTriggers)
    .set({ isActive: false })
    .where(eq(automationTriggers.workflowId, deactivatedTrigWf.id));

  await upsertLeadWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b1.test', {
    title: 'No Trigger Should Fire',
    contactName: 'Dev Patel',
    email: 'dev@patel.example',
  });
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Reactivate trigger, verify invalid payloads & suspended org are safely skipped, and forbidden keys stripped
  await db
    .update(automationTriggers)
    .set({ isActive: true })
    .where(eq(automationTriggers.workflowId, deactivatedTrigWf.id));

  const badPayloadRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'lead.created',
    payload: null as any,
    executeImmediately: false,
  });
  assert.equal(badPayloadRes.triggeredCount, 0);
  assert.equal(badPayloadRes.skippedReason, 'INVALID_EVENT_PAYLOAD');

  const badEventRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: '   ',
    payload: { name: 'x' },
    executeImmediately: false,
  });
  assert.equal(badEventRes.triggeredCount, 0);
  assert.equal(badEventRes.skippedReason, 'INVALID_EVENT_TYPE');

  await db.update(organizations).set({ isSuspended: true }).where(eq(organizations.id, orgAId));
  const suspendedRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'lead.created',
    sourceId: 'susp-1',
    payload: { name: 'Suspended' },
    executeImmediately: false,
  });
  assert.equal(suspendedRes.triggeredCount, 0);
  assert.equal(suspendedRes.skippedReason, 'ORGANIZATION_SUSPENDED_OR_MISSING');

  // Unsuspend & verify secret/reserved keys are stripped from stored payloadJson
  await db.update(organizations).set({ isSuspended: false }).where(eq(organizations.id, orgAId));
  const cleanRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'lead.created',
    sourceId: 'safe-1',
    idempotencySalt: 'safe-check',
    payload: {
      name: 'Verified Lead',
      password: 'plaintext-password',
      apiKey: 'sk-secret',
      token: 'jwt-secret',
      organizationId: 99999,
    },
    executeImmediately: false,
  });
  assert.equal(cleanRes.triggeredCount, 1);

  const [stored] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, cleanRes.executionIds[0]));
  const storedJson = JSON.parse(stored.payloadJson);
  assert.equal(storedJson.name, 'Verified Lead');
  assert.equal(storedJson.password, undefined);
  assert.equal(storedJson.apiKey, undefined);
  assert.equal(storedJson.token, undefined);
  assert.equal(storedJson.organizationId, undefined);
  assert.equal(storedJson._organizationId, orgAId);
});
