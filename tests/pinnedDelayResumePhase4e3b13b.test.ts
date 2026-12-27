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
  automationExecutionSteps,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  automationWorkflowVersions,
  notifications,
  platformSettings,
  tasks,
} from '../src/db/schema.ts';
import {
  cancelWorkflowExecution,
  createOrUpdateWorkflow,
  decideWorkflowApproval,
  processAutomationJobQueueDetailed,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  WORKER_HEARTBEAT_SETTINGS_KEY,
  type WorkflowEdge,
  type WorkflowNode,
} from '../src/db/phase7AutomationEngine.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let userAId = 0;
let orgBId = 0;
let userBId = 0;

const ORG_A_EMAIL = 'pinned.owner.a@nexora-phase4e3b13b.test';
const ORG_B_EMAIL = 'pinned.owner.b@nexora-phase4e3b13b.test';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-pinned-a': {
    uid: 'pinned-owner-a-uid',
    email: ORG_A_EMAIL,
    name: 'Phase 4E-3B13B Owner A',
  },
  'token-pinned-b': {
    uid: 'pinned-owner-b-uid',
    email: ORG_B_EMAIL,
    name: 'Phase 4E-3B13B Owner B',
  },
};

async function cleanTestTables() {
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationExecutionSteps);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflowVersions);
  await db.delete(automationWorkflows);
  await db.delete(notifications);
  await db.delete(tasks);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  resetWorkerShutdownForTesting();
}

before(async () => {
  process.env.NODE_ENV = 'test';
  resetWorkerShutdownForTesting();

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid test Firebase token');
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
    headers: { Authorization: 'Bearer token-pinned-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-pinned-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  assert.notEqual(orgAId, orgBId);
  await cleanTestTables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  setTokenVerifierForTesting(null as any);
  if (server) {
    (server as any).closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function buildDelayedNotificationWorkflow(params: {
  actionMessage: string;
  triggerEvent?: string;
  postDelayNodeId?: string;
}): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const postNodeId = params.postDelayNodeId || 'action_post_delay';
  return {
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Invoice Overdue',
        position: { x: 0, y: 0 },
        config: { triggerEvent: params.triggerEvent || 'invoice.overdue' },
      },
      {
        id: 'delay_1',
        type: 'delay',
        label: 'Wait 60s',
        position: { x: 200, y: 0 },
        config: { delaySeconds: 60 },
      },
      {
        id: postNodeId,
        type: 'action',
        label: 'Send Reminder',
        position: { x: 400, y: 0 },
        config: {
          actionType: 'create_notification',
          messageTemplate: params.actionMessage,
        },
      },
      {
        id: 'comp_1',
        type: 'completion',
        label: 'Done',
        position: { x: 600, y: 0 },
        config: { completionStatus: 'completed' },
      },
    ],
    edges: [
      { id: 'e1', source: 'trig_1', target: 'delay_1' },
      { id: 'e2', source: 'delay_1', target: postNodeId },
      { id: 'e3', source: postNodeId, target: 'comp_1' },
    ],
  };
}

async function markDelayJobsDueAndRun(orgId: number) {
  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.organizationId, orgId), eq(automationJobs.status, 'queued')));

  return await processAutomationJobQueueDetailed({
    organizationId: orgId,
    maxJobs: 20,
    workerId: 'test-worker-pinned',
  });
}

// ============================================================================
// 1. Resume using the original pinned version
// ============================================================================
test('1. Delayed execution resumes using its original pinned v1 snapshot', async () => {
  await cleanTestTables();

  const graphV1 = buildDelayedNotificationWorkflow({ actionMessage: 'V1_REMINDER_EXECUTED' });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Pinned V1 Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  assert.equal(wf.currentVersion, 1);

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-pinned-1',
    payload: { invoiceNumber: 'INV-1001' },
    executeImmediately: true,
  });

  assert.equal(pub.executionIds.length, 1);
  const executionId = pub.executionIds[0];

  const [delayedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(delayedExec.status, 'delayed');
  assert.equal(delayedExec.workflowVersion, 1);

  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.completedCount, 1);

  const [completedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(completedExec.status, 'completed');
  assert.equal(completedExec.workflowVersion, 1);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('V1_REMINDER_EXECUTED'));
});

// ============================================================================
// 2. Editing workflow while execution is delayed
// ============================================================================
test('2. Editing workflow to v2 while execution is delayed preserves v1 behavior on resume', async () => {
  await cleanTestTables();

  const graphV1 = buildDelayedNotificationWorkflow({ actionMessage: 'ORIGINAL_V1_MSG' });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Editable Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-edit-2',
    payload: { invoiceNumber: 'INV-1002' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Edit workflow to v2 while execution is waiting in delayed status
  const graphV2 = buildDelayedNotificationWorkflow({ actionMessage: 'MUTATED_V2_MSG' });
  const { workflow: updatedWf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    workflowId: wf.id,
    name: 'Editable Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV2.nodes,
    edges: graphV2.edges,
  });
  assert.equal(updatedWf.currentVersion, 2);

  // Resume delayed execution
  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.completedCount, 1);

  const [execAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execAfter.status, 'completed');
  assert.equal(execAfter.workflowVersion, 1);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('ORIGINAL_V1_MSG'));
  assert.ok(!notifs[0].message.includes('MUTATED_V2_MSG'));
});

// ============================================================================
// 3. Deleting a node from the latest workflow after delay scheduling
// ============================================================================
test('3. Deleting post-delay node from latest v2 workflow still completes v1 delayed execution', async () => {
  await cleanTestTables();

  const graphV1 = buildDelayedNotificationWorkflow({
    actionMessage: 'V1_STILL_EXISTS_AFTER_V2_DELETE',
    postDelayNodeId: 'action_keep_v1',
  });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Delete Node Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-del-3',
    payload: { invoiceNumber: 'INV-1003' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Update workflow to v2 removing 'action_keep_v1' completely
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    workflowId: wf.id,
    name: 'Delete Node Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Invoice Overdue',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'action_v2_replacement',
        type: 'action',
        label: 'V2 Replacement',
        position: { x: 200, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'WRONG_V2_REPLACEMENT' },
      },
    ],
    edges: [{ id: 'e1', source: 'trig_1', target: 'action_v2_replacement' }],
  });

  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.completedCount, 1);

  const [execAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execAfter.status, 'completed');
  assert.equal(execAfter.workflowVersion, 1);

  const steps = await db
    .select()
    .from(automationExecutionSteps)
    .where(eq(automationExecutionSteps.executionId, executionId));
  assert.ok(steps.some((s) => s.nodeId === 'action_keep_v1' && s.status === 'completed'));

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('V1_STILL_EXISTS_AFTER_V2_DELETE'));
});

// ============================================================================
// 4. Missing pinned snapshot (and legacy null workflowVersion)
// ============================================================================
test('4. Missing pinned snapshot or null workflowVersion fails safely without falling back to latest workflow', async () => {
  await cleanTestTables();

  const graphV1 = buildDelayedNotificationWorkflow({ actionMessage: 'SHOULD_NEVER_RUN_LATEST' });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Missing Snapshot WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub1 = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-missing-snap-4a',
    payload: { invoiceNumber: 'INV-1004A' },
    executeImmediately: true,
  });
  const execMissingSnapId = pub1.executionIds[0];

  // Delete immutable version snapshot to simulate missing snapshot
  await db
    .delete(automationWorkflowVersions)
    .where(eq(automationWorkflowVersions.workflowId, wf.id));

  const summary1 = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary1.failedCount, 1);
  assert.equal(summary1.retriedCount, 0);
  assert.equal(summary1.completedCount, 0);

  const [failedExec1] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execMissingSnapId));
  assert.equal(failedExec1.status, 'failed');
  assert.ok((failedExec1.errorMessage || '').toLowerCase().includes('snapshot'));

  const [failedJob1] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.executionId, execMissingSnapId),
        eq(automationJobs.jobType, 'resume_delay')
      )
    );
  assert.equal(failedJob1.status, 'failed');

  const logs1 = await db
    .select()
    .from(automationExecutionLogs)
    .where(eq(automationExecutionLogs.executionId, execMissingSnapId));
  assert.ok(logs1.some((l) => l.level === 'error' && l.message.includes('snapshot')));

  // Legacy invalid/unversioned workflowVersion (e.g. <= 0) case without valid snapshot
  const [legacyExec] = await db
    .insert(automationExecutions)
    .values({
      organizationId: orgAId,
      workflowId: wf.id,
      workflowVersion: 0,
      triggerEvent: 'invoice.overdue',
      idempotencyKey: `legacy-invalid-ver-${Date.now()}`,
      payloadJson: JSON.stringify({ invoiceNumber: 'LEGACY-1' }),
      status: 'delayed',
    })
    .returning();

  await db.insert(automationJobs).values({
    organizationId: orgAId,
    executionId: legacyExec.id,
    workflowId: wf.id,
    jobType: 'resume_delay',
    status: 'queued',
    idempotencyKey: `delay:${legacyExec.id}:delay_1`,
    payloadJson: JSON.stringify({ invoiceNumber: 'LEGACY-1' }),
    resumeFromNodeId: 'action_post_delay',
    runAt: new Date(Date.now() - 5000),
    maxAttempts: 3,
    timeoutSeconds: 60,
  });

  const summary2 = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary2.failedCount, 1);
  assert.equal(summary2.retriedCount, 0);

  const [failedLegacyExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, legacyExec.id));
  assert.equal(failedLegacyExec.status, 'failed');
  assert.ok((failedLegacyExec.errorMessage || '').includes('workflowVersion'));

  // Latest workflow notification must NEVER have run for either execution
  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 0);
});

// ============================================================================
// 5. Missing resume node in pinned snapshot
// ============================================================================
test('5. Missing or non-existent resumeFromNodeId in pinned snapshot fails permanently without retries', async () => {
  await cleanTestTables();

  const graphV1 = buildDelayedNotificationWorkflow({ actionMessage: 'SHOULD_NOT_RUN' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Missing Resume Node WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-missing-node-5',
    payload: { invoiceNumber: 'INV-1005' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Corrupt queued resume_delay job's resumeFromNodeId to a nonexistent node
  await db
    .update(automationJobs)
    .set({ resumeFromNodeId: 'non_existent_node_999' })
    .where(
      and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay'))
    );

  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.retriedCount, 0);

  const [execAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execAfter.status, 'failed');
  assert.ok((execAfter.errorMessage || '').includes('non_existent_node_999'));

  const [jobAfter] = await db
    .select()
    .from(automationJobs)
    .where(
      and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay'))
    );
  assert.equal(jobAfter.status, 'failed');

  const logs = await db
    .select()
    .from(automationExecutionLogs)
    .where(eq(automationExecutionLogs.executionId, executionId));
  assert.ok(logs.some((l) => l.level === 'error' && l.message.includes('non_existent_node_999')));

  // Running worker again does NOT retry
  const secondTick = await markDelayJobsDueAndRun(orgAId);
  assert.equal(secondTick.claimedCount, 0);
});

// ============================================================================
// 6. Cross-tenant snapshot rejection
// ============================================================================
test('6. Cross-tenant resume_delay job cannot resolve or execute another tenant snapshot', async () => {
  await cleanTestTables();

  const graphA = buildDelayedNotificationWorkflow({ actionMessage: 'TENANT_A_SECRET_MSG' });
  const { workflow: wfA } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Tenant A WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphA.nodes,
    edges: graphA.edges,
  });

  const graphB = buildDelayedNotificationWorkflow({ actionMessage: 'TENANT_B_MSG' });
  const { workflow: wfB } = await createOrUpdateWorkflow(orgBId, userBId, ORG_B_EMAIL, {
    name: 'Tenant B WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphB.nodes,
    edges: graphB.edges,
  });

  const pubA = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-tenant-a-6',
    payload: { invoiceNumber: 'INV-A6' },
    executeImmediately: true,
  });
  const execAId = pubA.executionIds[0];

  // Insert rogue resume_delay job belonging to Org B targeting Org A execution
  const [rogueJob] = await db
    .insert(automationJobs)
    .values({
      organizationId: orgBId,
      executionId: execAId,
      workflowId: wfB.id,
      jobType: 'resume_delay',
      status: 'queued',
      idempotencyKey: `rogue-cross-tenant:${execAId}`,
      payloadJson: '{}',
      resumeFromNodeId: 'action_post_delay',
      runAt: new Date(Date.now() - 5000),
      maxAttempts: 3,
      timeoutSeconds: 60,
    })
    .returning();

  const summaryB = await markDelayJobsDueAndRun(orgBId);
  assert.equal(summaryB.failedCount, 1);
  assert.equal(summaryB.completedCount, 0);

  const [updatedRogueJob] = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.id, rogueJob.id));
  assert.equal(updatedRogueJob.status, 'failed');

  // Verify Org A execution and Org B notifications remain untouched
  const [execA] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execAId));
  assert.equal(execA.status, 'delayed');
  assert.equal(execA.workflowId, wfA.id);

  const orgBNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgBId));
  assert.equal(orgBNotifs.length, 0);
});

// ============================================================================
// 7. Cross-workflow snapshot rejection
// ============================================================================
test('7. Cross-workflow resume_delay job mismatching execution.workflowId is rejected safely', async () => {
  await cleanTestTables();

  const graphA = buildDelayedNotificationWorkflow({ actionMessage: 'WF_A_EXPECTED' });
  const { workflow: wfA } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'WF A',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphA.nodes,
    edges: graphA.edges,
  });

  const graphB = buildDelayedNotificationWorkflow({
    actionMessage: 'WF_B_FORBIDDEN',
    triggerEvent: 'task.created',
  });
  const { workflow: wfB } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'WF B',
    triggerEvent: 'task.created',
    status: 'active',
    nodes: graphB.nodes,
    edges: graphB.edges,
  });

  const pubA = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-cross-wf-7',
    payload: { invoiceNumber: 'INV-XW-7' },
    executeImmediately: true,
  });
  const execAId = pubA.executionIds[0];

  // Tamper the resume_delay job so workflowId points to WF B while executionId points to WF A
  await db
    .update(automationJobs)
    .set({ workflowId: wfB.id })
    .where(
      and(eq(automationJobs.executionId, execAId), eq(automationJobs.jobType, 'resume_delay'))
    );

  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.completedCount, 0);

  const [jobAfter] = await db
    .select()
    .from(automationJobs)
    .where(
      and(eq(automationJobs.executionId, execAId), eq(automationJobs.jobType, 'resume_delay'))
    );
  assert.equal(jobAfter.status, 'failed');
  assert.ok((jobAfter.lastError || '').includes(String(wfB.id)));

  const logs = await db
    .select()
    .from(automationExecutionLogs)
    .where(eq(automationExecutionLogs.executionId, execAId));
  assert.ok(logs.some((l) => l.level === 'error' && l.message.includes('Workflow mismatch')));

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 0);
  assert.notEqual(wfA.id, wfB.id);
});

// ============================================================================
// 8. Multiple delay nodes in one execution
// ============================================================================
test('8. Multiple delay nodes preserve workflowVersion=1 across all resumes even after v2 edits', async () => {
  await cleanTestTables();

  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Multi Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Start',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'act_1',
        type: 'action',
        label: 'Step 1',
        position: { x: 150, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'MULTI_V1_STEP_1' },
      },
      {
        id: 'delay_1',
        type: 'delay',
        label: 'Delay 1',
        position: { x: 300, y: 0 },
        config: { delaySeconds: 30 },
      },
      {
        id: 'act_2',
        type: 'action',
        label: 'Step 2',
        position: { x: 450, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'MULTI_V1_STEP_2' },
      },
      {
        id: 'delay_2',
        type: 'delay',
        label: 'Delay 2',
        position: { x: 600, y: 0 },
        config: { delaySeconds: 45 },
      },
      {
        id: 'act_3',
        type: 'action',
        label: 'Step 3',
        position: { x: 750, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'MULTI_V1_STEP_3' },
      },
      {
        id: 'comp_1',
        type: 'completion',
        label: 'Done',
        position: { x: 900, y: 0 },
        config: { completionStatus: 'completed' },
      },
    ],
    edges: [
      { id: 'e1', source: 'trig_1', target: 'act_1' },
      { id: 'e2', source: 'act_1', target: 'delay_1' },
      { id: 'e3', source: 'delay_1', target: 'act_2' },
      { id: 'e4', source: 'act_2', target: 'delay_2' },
      { id: 'e5', source: 'delay_2', target: 'act_3' },
      { id: 'e6', source: 'act_3', target: 'comp_1' },
    ],
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-multi-8',
    payload: { invoiceNumber: 'INV-MULTI-8' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Edit workflow to v2 after first delay is scheduled
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    workflowId: wf.id,
    name: 'Multi Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Start V2',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'act_2_v2',
        type: 'action',
        label: 'V2 Only',
        position: { x: 200, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'WRONG_MULTI_V2' },
      },
    ],
    edges: [{ id: 'ev2', source: 'trig_1', target: 'act_2_v2' }],
  });

  // Resume Delay 1 -> runs Step 2 -> pauses at Delay 2
  const firstResume = await markDelayJobsDueAndRun(orgAId);
  assert.equal(firstResume.delayedCount, 1);

  const [midExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(midExec.status, 'delayed');
  assert.equal(midExec.workflowVersion, 1);

  // Resume Delay 2 -> runs Step 3 -> completes under v1
  const secondResume = await markDelayJobsDueAndRun(orgAId);
  assert.equal(secondResume.completedCount, 1);

  const [finalExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(finalExec.status, 'completed');
  assert.equal(finalExec.workflowVersion, 1);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId))
    .orderBy(asc(notifications.id));
  assert.equal(notifs.length, 3);
  assert.ok(notifs[0].message.includes('MULTI_V1_STEP_1'));
  assert.ok(notifs[1].message.includes('MULTI_V1_STEP_2'));
  assert.ok(notifs[2].message.includes('MULTI_V1_STEP_3'));
});

// ============================================================================
// 9. Cancellation before resume
// ============================================================================
test('9. Cancelling a delayed execution before resume prevents downstream node execution', async () => {
  await cleanTestTables();

  const graphV1 = buildDelayedNotificationWorkflow({ actionMessage: 'CANCELLED_SHOULD_NOT_FIRE' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Cancel Before Resume WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-cancel-9',
    payload: { invoiceNumber: 'INV-CANCEL-9' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await cancelWorkflowExecution(orgAId, userAId, ORG_A_EMAIL, executionId);

  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.claimedCount, 0);
  assert.equal(summary.completedCount, 0);

  const [execAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execAfter.status, 'cancelled');

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 0);
});

// ============================================================================
// 10. Normal event-triggered workflow execution unaffected
// ============================================================================
test('10. Normal event-triggered workflow execution completes cleanly without delay changes', async () => {
  await cleanTestTables();

  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Normal Event WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Invoice Overdue',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'act_normal',
        type: 'action',
        label: 'Notify',
        position: { x: 200, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'NORMAL_EVENT_FIRED' },
      },
    ],
    edges: [{ id: 'e1', source: 'trig_1', target: 'act_normal' }],
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-normal-10',
    payload: { invoiceNumber: 'INV-NORMAL-10' },
    executeImmediately: true,
  });

  assert.equal(pub.executionIds.length, 1);
  const [execAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, pub.executionIds[0]));
  assert.equal(execAfter.status, 'completed');

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('NORMAL_EVENT_FIRED'));
});

// ============================================================================
// 11. Existing approval resume unaffected
// ============================================================================
test('11. Existing approval resume flow completes cleanly and remains unaffected', async () => {
  await cleanTestTables();

  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Approval Resume WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Invoice Overdue',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'appr_1',
        type: 'approval',
        label: 'Manager Approval',
        position: { x: 200, y: 0 },
        config: { approvalInstructions: 'Approve overdue action' },
      },
      {
        id: 'act_after_appr',
        type: 'action',
        label: 'Notify Approved',
        position: { x: 400, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'APPROVED_ACTION_DONE' },
      },
    ],
    edges: [
      { id: 'e1', source: 'trig_1', target: 'appr_1' },
      { id: 'e2', source: 'appr_1', target: 'act_after_appr' },
    ],
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-appr-11',
    payload: { invoiceNumber: 'INV-APPR-11' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [waitingExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(waitingExec.status, 'waiting_approval');

  const [approvalRow] = await db
    .select()
    .from(automationApprovals)
    .where(eq(automationApprovals.executionId, executionId));
  assert.ok(approvalRow);

  const decided = await decideWorkflowApproval(
    orgAId,
    userAId,
    ORG_A_EMAIL,
    approvalRow.id,
    'approved'
  );
  assert.equal(decided.executionStatus, 'completed');

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('APPROVED_ACTION_DONE'));
});

// ============================================================================
// 12. No fallback to trigger node when resumeFromNodeId is null or invalid
// ============================================================================
test('12. Missing/null resumeFromNodeId on resume_delay never falls back to trigger node (nodes[0])', async () => {
  await cleanTestTables();

  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'No Trigger Fallback WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Invoice Overdue',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'act_pre_delay',
        type: 'action',
        label: 'Pre-Delay Action',
        position: { x: 150, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'PRE_DELAY_ONCE_ONLY' },
      },
      {
        id: 'delay_1',
        type: 'delay',
        label: 'Wait 60s',
        position: { x: 300, y: 0 },
        config: { delaySeconds: 60 },
      },
      {
        id: 'act_post_delay',
        type: 'action',
        label: 'Post-Delay Action',
        position: { x: 450, y: 0 },
        config: { actionType: 'create_notification', messageTemplate: 'POST_DELAY_MSG' },
      },
    ],
    edges: [
      { id: 'e1', source: 'trig_1', target: 'act_pre_delay' },
      { id: 'e2', source: 'act_pre_delay', target: 'delay_1' },
      { id: 'e3', source: 'delay_1', target: 'act_post_delay' },
    ],
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-nofallback-12',
    payload: { invoiceNumber: 'INV-1012' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Clear resumeFromNodeId (set NULL) on the queued resume_delay job
  await db
    .update(automationJobs)
    .set({ resumeFromNodeId: null })
    .where(
      and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay'))
    );

  const summary = await markDelayJobsDueAndRun(orgAId);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.completedCount, 0);

  // Trigger step and Pre-Delay action must each have run ONLY ONCE (never restarted from nodes[0])
  const steps = await db
    .select()
    .from(automationExecutionSteps)
    .where(eq(automationExecutionSteps.executionId, executionId));
  assert.equal(steps.filter((s) => s.nodeId === 'trig_1').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'act_pre_delay').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'act_post_delay').length, 0);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('PRE_DELAY_ONCE_ONLY'));
});
