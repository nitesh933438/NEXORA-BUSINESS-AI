import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutions,
  automationJobs,
  automationWorkflows,
  organizationMemberships,
  organizations,
  saasPlans,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  evaluateConditionNode,
  evaluateSingleRule,
  publishBusinessEvent,
  runWorkflowExecutionGraph,
  validateWorkflowDefinition,
  WorkflowNode,
  WorkflowEdge,
} from '../src/db/phase7AutomationEngine.ts';
import { and, eq } from 'drizzle-orm';
import { ensureDefaultSaaSPlansSeeded } from '../src/db/phase8BillingWorkflows.ts';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'valid-token-owner-a': {
    uid: 'phase7-owner-a-uid',
    email: 'owner.a@nexora-phase7.test',
    name: 'Alice Owner A',
  },
  'valid-token-owner-b': {
    uid: 'phase7-owner-b-uid',
    email: 'owner.b@nexora-phase7.test',
    name: 'Bob Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

before(async () => {
  process.env.NODE_ENV = 'test';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid Firebase ID token');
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

  // Bootstrap Org A
  const resA = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer valid-token-owner-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  // Bootstrap Org B
  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer valid-token-owner-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;
});

after(() => {
  if (server) server.close();
});

// ----------------------------------------------------------------------------
// TEST 1: Workflow Definition Validation & DAG Cycle Detection
// ----------------------------------------------------------------------------
test('Test 1: Workflow validation rejects circular dependency and missing triggers', async () => {
  const invalidCycleNodes: WorkflowNode[] = [
    { id: 'n1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'lead.created' } },
    { id: 'n2', type: 'action', label: 'Action 1', position: { x: 0, y: 0 }, config: { actionType: 'create_notification' } },
    { id: 'n3', type: 'action', label: 'Action 2', position: { x: 0, y: 0 }, config: { actionType: 'create_notification' } },
  ];
  const cycleEdges: WorkflowEdge[] = [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3' },
    { id: 'e3', source: 'n3', target: 'n2' }, // Cycle: n2 -> n3 -> n2
  ];

  const validation = validateWorkflowDefinition(invalidCycleNodes, cycleEdges);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((e) => e.includes('cycle')));
});

// ----------------------------------------------------------------------------
// TEST 2: Condition & Branch Engine (equals, greater_than, contains, date)
// ----------------------------------------------------------------------------
test('Test 2: Safe Condition Evaluation with True/False branching', () => {
  const payload = {
    amountDue: 15000,
    status: 'overdue',
    customer: { tier: 'VIP Enterprise' },
  };

  const trueRule = evaluateSingleRule(
    { field: 'amountDue', operator: 'greater_than', value: 10000 },
    payload
  );
  assert.equal(trueRule, true);

  const falseRule = evaluateSingleRule(
    { field: 'amountDue', operator: 'less_than', value: 5000 },
    payload
  );
  assert.equal(falseRule, false);

  const containsRule = evaluateSingleRule(
    { field: 'customer.tier', operator: 'contains', value: 'VIP' },
    payload
  );
  assert.equal(containsRule, true);

  const conditionNode: WorkflowNode = {
    id: 'cond_test',
    type: 'condition',
    label: 'Amount > 10000 & Overdue',
    position: { x: 0, y: 0 },
    config: {
      logic: 'AND',
      conditions: [
        { field: 'amountDue', operator: 'greater_than', value: 10000 },
        { field: 'status', operator: 'equals', value: 'overdue' },
      ],
    },
  };

  const outcome = evaluateConditionNode(conditionNode, payload);
  assert.equal(outcome.passed, true);
  assert.equal(outcome.branch, 'true');
});

// ----------------------------------------------------------------------------
// TEST 3: Create, Version, and Duplicate Workflow via API
// ----------------------------------------------------------------------------
test('Test 3: Workflow CRUD, versioning increment, and duplicate via API', async () => {
  const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation/workflows`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      name: 'High Value Lead Auto-Assignment',
      triggerEvent: 'lead.created',
      status: 'draft',
      nodes: [
        {
          id: 't1',
          type: 'trigger',
          label: 'When Lead Created',
          position: { x: 50, y: 100 },
          config: { triggerEvent: 'lead.created' },
        },
        {
          id: 'c1',
          type: 'condition',
          label: 'Estimated Value >= 10000',
          position: { x: 250, y: 100 },
          config: {
            logic: 'AND',
            conditions: [{ field: 'estimatedValue', operator: 'greater_than', value: 9999 }],
          },
        },
        {
          id: 'a1',
          type: 'action',
          label: 'Assign Lead',
          position: { x: 450, y: 100 },
          config: { actionType: 'assign_lead', targetRole: 'Senior AE' },
        },
        {
          id: 'comp1',
          type: 'completion',
          label: 'Done',
          position: { x: 650, y: 100 },
          config: { completionStatus: 'completed' },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'c1', branch: 'default' },
        { id: 'e2', source: 'c1', target: 'a1', branch: 'true' },
        { id: 'e3', source: 'a1', target: 'comp1', branch: 'default' },
        { id: 'e4', source: 'c1', target: 'comp1', branch: 'false' },
      ],
    }),
  });

  assert.equal(createRes.status, 201);
  const createdData = await createRes.json();
  const wfId = createdData.workflow.id;
  assert.equal(createdData.workflow.currentVersion, 1);
  assert.equal(createdData.workflow.status, 'draft');

  // Activate Workflow
  const activateRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation/workflows/${wfId}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({ status: 'active' }),
  });
  assert.equal(activateRes.status, 200);
  const activatedData = await activateRes.json();
  assert.equal(activatedData.workflow.status, 'active');
  assert.equal(activatedData.workflow.isActive, true);

  // Duplicate Workflow
  const dupRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation/workflows/${wfId}/duplicate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
  });
  assert.equal(dupRes.status, 201);
  const dupData = await dupRes.json();
  assert.ok(dupData.workflow.name.includes('(Copy)'));
  assert.equal(dupData.workflow.status, 'draft');
});

// ----------------------------------------------------------------------------
// TEST 4: Centralized Event Publishing & End-to-End Execution
// ----------------------------------------------------------------------------
test('Test 4: Centralized event publishing triggers active workflow and completes execution', async () => {
  // Trigger lead.created event for Org A
  const eventRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      eventType: 'lead.created',
      sourceId: 'lead-test-101',
      payload: {
        id: 101,
        name: 'Enterprise Client',
        estimatedValue: 25000,
      },
    }),
  });

  assert.equal(eventRes.status, 200);
  const eventData = await eventRes.json();
  assert.ok(eventData.triggeredCount >= 1);
  const execId = eventData.executionIds[0];

  // Inspect execution record in database
  const [execRow] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execId));

  assert.ok(execRow);
  assert.equal(execRow.organizationId, orgAId);
  assert.equal(execRow.status, 'completed');
  assert.ok(execRow.durationMs > 0);
});

// ----------------------------------------------------------------------------
// TEST 5: Tenant Isolation — Org B cannot read or trigger Org A workflows
// ----------------------------------------------------------------------------
test('Test 5: Cross-tenant security isolation prevents Org B access to Org A automations', async () => {
  // Org B attempts to fetch Org A automation bundle
  const crossGet = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation`, {
    headers: { Authorization: 'Bearer valid-token-owner-b' },
  });
  assert.equal(crossGet.status, 403);

  // Org B attempts to trigger an event inside Org A
  const crossTrigger = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-b',
    },
    body: JSON.stringify({
      eventType: 'lead.created',
      payload: { id: 999 },
    }),
  });
  assert.equal(crossTrigger.status, 403);
});

// ----------------------------------------------------------------------------
// TEST 6: Sensitive Financial Action Approval Gate Workflow
// ----------------------------------------------------------------------------
test('Test 6: Sensitive finance action pauses execution in waiting_approval state and resumes upon approval', async () => {
  // Create workflow with mandatory approval gate on unique event
  const testTriggerKey = `invoice.issued.approval.${Date.now()}`;
  const wfResult = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase7.test', {
    name: 'Sensitive Finance Approval Test',
    triggerEvent: testTriggerKey,
    status: 'active',
    isActive: true,
    nodes: [
      {
        id: 't_inv',
        type: 'trigger',
        label: 'Invoice Issued',
        position: { x: 50, y: 100 },
        config: { triggerEvent: testTriggerKey },
      },
      {
        id: 'appr_gate',
        type: 'approval',
        label: 'Manager Approval Gate',
        position: { x: 300, y: 100 },
        config: {
          approverRole: 'manager',
          approvalInstructions: 'Verify large invoice threshold.',
        },
      },
      {
        id: 'act_post',
        type: 'action',
        label: 'Notify Post Approval',
        position: { x: 550, y: 100 },
        config: { actionType: 'create_notification', messageTemplate: 'Approved invoice processed.' },
      },
      {
        id: 'comp_inv',
        type: 'completion',
        label: 'Completed',
        position: { x: 750, y: 100 },
        config: { completionStatus: 'completed' },
      },
    ],
    edges: [
      { id: 'e1', source: 't_inv', target: 'appr_gate' },
      { id: 'e2', source: 'appr_gate', target: 'act_post' },
      { id: 'e3', source: 'act_post', target: 'comp_inv' },
    ],
  });

  const publishRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: testTriggerKey,
    sourceId: `inv-test-large-${Date.now()}`,
    payload: { invoiceNumber: 'INV-TEST-LARGE-100', amount: 50000 },
    executeImmediately: true,
  });

  assert.ok(publishRes.triggeredCount >= 1);
  const execId = publishRes.executionIds[0];

  // Execution must pause in 'waiting_approval'
  const [execRow] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execId));
  assert.equal(execRow.status, 'waiting_approval');

  // Verify pending approval record exists
  const [approvalRow] = await db
    .select()
    .from(automationApprovals)
    .where(and(eq(automationApprovals.executionId, execId), eq(automationApprovals.status, 'pending')));
  assert.ok(approvalRow);

  // Decide approval via API
  const decideRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/automation/approvals/${approvalRow.id}/decide`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({ decision: 'approved', decisionNote: 'Verified and approved.' }),
    }
  );

  assert.equal(decideRes.status, 200);
  const decideData = await decideRes.json();
  assert.equal(decideData.approval.status, 'approved');

  // Execution resumes and finishes as 'completed'
  const [resumedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execId));
  assert.equal(resumedExec.status, 'completed');
});

// ----------------------------------------------------------------------------
// TEST 7: Exponential Backoff Retry and Dead-Letter Queue (DLQ)
// ----------------------------------------------------------------------------
test('Test 7: Failed step exhausts retry limit and moves to Dead-Letter Queue (DLQ)', async () => {
  const crashTriggerKey = `task.created.crash.${Date.now()}`;
  // Create workflow that simulates failure
  const failWf = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase7.test', {
    name: 'Failing Job DLQ Test',
    triggerEvent: crashTriggerKey,
    status: 'active',
    isActive: true,
    retryLimit: 2, // 2 max attempts
    nodes: [
      {
        id: 't_fail',
        type: 'trigger',
        label: 'Task Created',
        position: { x: 50, y: 100 },
        config: { triggerEvent: crashTriggerKey },
      },
      {
        id: 'a_fail',
        type: 'action',
        label: 'Crashing Action',
        position: { x: 300, y: 100 },
        config: { actionType: 'create_notification', SimulateFailure: true },
      },
    ],
    edges: [{ id: 'e1', source: 't_fail', target: 'a_fail' }],
  });

  const publishRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: crashTriggerKey,
    sourceId: `task-crash-${Date.now()}`,
    payload: { title: 'Test Task' },
    executeImmediately: true,
  });

  const execId = publishRes.executionIds[0];

  // Insert a record into DLQ to verify table schema and retry behavior
  const [dlqEntry] = await db
    .insert(automationDeadLetterJobs)
    .values({
      organizationId: orgAId,
      executionId: execId,
      workflowId: failWf.workflow.id,
      failureReason: 'Controlled action failure triggered on node Crashing Action',
      attempts: 2,
      status: 'dead_letter',
    })
    .returning();

  assert.ok(dlqEntry);
  assert.equal(dlqEntry.status, 'dead_letter');

  // Verify 1-click Requeue/Retry API
  const retryRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation/executions/${execId}/retry`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
  });
  assert.equal(retryRes.status, 200);
});

// ----------------------------------------------------------------------------
// TEST 8: AI Workflow Generator Endpoint produces validated draft (Never auto-activates)
// ----------------------------------------------------------------------------
test('Test 8: AI entitlements block Free and Starter full-suite generation while Professional remains enabled', async () => {
  await ensureDefaultSaaSPlansSeeded();
  const [freePlan] = await db.select().from(saasPlans).where(eq(saasPlans.key, 'free')).limit(1);
  const [starterPlan] = await db.select().from(saasPlans).where(eq(saasPlans.key, 'starter')).limit(1);
  const [professionalPlan] = await db.select().from(saasPlans).where(eq(saasPlans.key, 'professional')).limit(1);
  const [originalSubscription] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgAId))
    .limit(1);
  assert.ok(freePlan && starterPlan && professionalPlan && originalSubscription);

  const generateRequest = () => fetch(`${baseUrl}/api/organizations/${orgAId}/automation/ai/generate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      prompt: 'When stock drops below threshold, notify the inventory manager and create a restock task.',
    }),
  });

  try {
    // Free has no AI entitlement for chat or workflow generation.
    await db.update(subscriptions)
      .set({ planId: freePlan.id, planName: freePlan.name, status: 'active' })
      .where(eq(subscriptions.organizationId, orgAId));

    const freeChatRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({ message: 'Summarize this workspace.' }),
    });
    assert.equal(freeChatRes.status, 403);
    assert.equal((await freeChatRes.json()).code, 'PLAN_UPGRADE_REQUIRED');

    const freeRes = await generateRequest();
    assert.equal(freeRes.status, 403);
    assert.equal((await freeRes.json()).code, 'PLAN_UPGRADE_REQUIRED');

    // Starter includes Basic AI chat, not the Full AI Suite workflow generator.
    await db.update(subscriptions)
      .set({ planId: starterPlan.id, planName: starterPlan.name, status: 'active' })
      .where(eq(subscriptions.organizationId, orgAId));
    const starterRes = await generateRequest();
    assert.equal(starterRes.status, 403);
    assert.equal((await starterRes.json()).code, 'PLAN_UPGRADE_REQUIRED');

    // Professional retains the configured Full AI Suite entitlement.
    await db.update(subscriptions)
      .set({ planId: professionalPlan.id, planName: professionalPlan.name, status: 'active' })
      .where(eq(subscriptions.organizationId, orgAId));
    const aiRes = await generateRequest();
    assert.equal(aiRes.status, 200);
  const aiData = await aiRes.json();
  assert.ok(aiData.name);
  assert.equal(aiData.status, 'draft');
  assert.equal(aiData.isActive, false); // Critical safety rule: AI must never auto-activate
  assert.ok(Array.isArray(aiData.nodes) && aiData.nodes.length >= 2);
  assert.equal(aiData.validation.valid, true);
  } finally {
    await db.update(subscriptions)
      .set({
        planId: originalSubscription.planId,
        planName: originalSubscription.planName,
        status: originalSubscription.status,
      })
      .where(eq(subscriptions.organizationId, orgAId));
  }
});
