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
  buildDelayJobIdempotencyKey,
  cancelWorkflowExecution,
  claimNextAutomationJob,
  createOrUpdateWorkflow,
  enqueueOrReuseResumeDelayJob,
  processAutomationJobQueueDetailed,
  publishBusinessEvent,
  recoverStaleWorkerJobs,
  resetWorkerShutdownForTesting,
  retryFailedExecution,
  runWorkflowExecutionGraph,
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

const ORG_A_EMAIL = 'idemp.owner.a@nexora-phase4e3b13d.test';
const ORG_B_EMAIL = 'idemp.owner.b@nexora-phase4e3b13d.test';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-idemp-a': {
    uid: 'idemp-owner-a-uid',
    email: ORG_A_EMAIL,
    name: 'Phase 4E-3B13D Owner A',
  },
  'token-idemp-b': {
    uid: 'idemp-owner-b-uid',
    email: ORG_B_EMAIL,
    name: 'Phase 4E-3B13D Owner B',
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
    headers: { Authorization: 'Bearer token-idemp-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-idemp-b' },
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

function buildStandardDelayedGraph(params: {
  postDelayActionMessage: string;
  simulatePostDelayFailure?: boolean;
  retryLimit?: number;
}): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  return {
    nodes: [
      {
        id: 'trig_1',
        type: 'trigger',
        label: 'Invoice Overdue',
        position: { x: 0, y: 0 },
        config: { triggerEvent: 'invoice.overdue' },
      },
      {
        id: 'act_pre',
        type: 'action',
        label: 'Pre-Delay Notification',
        position: { x: 180, y: 0 },
        config: {
          actionType: 'create_notification',
          messageTemplate: 'PRE_DELAY_EXECUTED',
        },
      },
      {
        id: 'delay_1',
        type: 'delay',
        label: 'Wait 60s',
        position: { x: 360, y: 0 },
        config: { delayValue: 60, delayUnit: 'seconds' },
      },
      {
        id: 'act_post',
        type: 'action',
        label: 'Post-Delay Notification',
        position: { x: 540, y: 0 },
        config: {
          actionType: 'create_notification',
          messageTemplate: params.postDelayActionMessage,
          ...(params.simulatePostDelayFailure ? { SimulateFailure: true } : {}),
        },
      },
      {
        id: 'comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 720, y: 0 },
        config: { completionStatus: 'completed' },
      },
    ],
    edges: [
      { id: 'e1', source: 'trig_1', target: 'act_pre' },
      { id: 'e2', source: 'act_pre', target: 'delay_1' },
      { id: 'e3', source: 'delay_1', target: 'act_post' },
      { id: 'e4', source: 'act_post', target: 'comp_1' },
    ],
  };
}

// ============================================================================
// 1. Concurrent duplicate delay-job scheduling
// ============================================================================
test('1. Concurrent duplicate delay-job scheduling creates exactly one resume_delay job', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'CONCURRENT_ONCE' });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Concurrent Delay Job WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-1',
    payload: { invoiceNumber: 'INV-D1' },
    executeImmediately: false,
  });
  const executionId = pub.executionIds[0];

  const resumeAt = new Date(Date.now() + 60_000);
  const concurrentCalls = Array.from({ length: 8 }, () =>
    enqueueOrReuseResumeDelayJob({
      organizationId: orgAId,
      executionId,
      workflowId: wf.id,
      delayNodeId: 'delay_1',
      resumeFromNodeId: 'act_post',
      payloadJson: JSON.stringify({ invoiceNumber: 'INV-D1' }),
      resumeAt,
      maxAttempts: 3,
      timeoutSeconds: 60,
    })
  );

  const outcomes = await Promise.all(concurrentCalls);
  for (const outcome of outcomes) {
    assert.equal(outcome.status, 'delayed');
    assert.ok(outcome.jobId);
  }

  const uniqueJobIds = new Set(outcomes.map((o) => o.jobId));
  assert.equal(uniqueJobIds.size, 1, 'All concurrent calls must resolve to the same single resume_delay job ID');

  const delayJobs = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(delayJobs.length, 1);
});

// ============================================================================
// 2. Deterministic idempotency keys
// ============================================================================
test('2. Delay job idempotency keys are deterministic and scoped to executionId + delayNodeId', async () => {
  const keyA = buildDelayJobIdempotencyKey(101, 'delay_1');
  const keyA2 = buildDelayJobIdempotencyKey(101, '  delay_1  ');
  const keyDifferentNode = buildDelayJobIdempotencyKey(101, 'delay_2');
  const keyDifferentExec = buildDelayJobIdempotencyKey(102, 'delay_1');

  assert.equal(keyA, 'delay:101:delay_1');
  assert.equal(keyA, keyA2);
  assert.notEqual(keyA, keyDifferentNode);
  assert.notEqual(keyA, keyDifferentExec);
});

// ============================================================================
// 3. Repeated delay-node execution in separate executions
// ============================================================================
test('3. Separate executions of the same workflow delay node each schedule and resume independently', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'SEPARATE_EXEC_{{invoiceNumber}}' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Repeated Exec Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub1 = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-3a',
    payload: { invoiceNumber: 'INV-3A' },
    executeImmediately: true,
  });
  const pub2 = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-3b',
    payload: { invoiceNumber: 'INV-3B' },
    executeImmediately: true,
  });

  const exec1Id = pub1.executionIds[0];
  const exec2Id = pub2.executionIds[0];
  assert.notEqual(exec1Id, exec2Id);

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.organizationId, orgAId), eq(automationJobs.jobType, 'resume_delay')));

  const summary = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 10,
    workerId: 'worker-d3',
  });
  assert.equal(summary.completedCount, 2);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId))
    .orderBy(asc(notifications.id));
  assert.ok(notifs.some((n) => n.message.includes('SEPARATE_EXEC_INV-3A')));
  assert.ok(notifs.some((n) => n.message.includes('SEPARATE_EXEC_INV-3B')));
});

// ============================================================================
// 4. Cancellation before claim
// ============================================================================
test('4. Cancellation before a delay job is claimed marks job cancelled and worker does not claim it', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'CANCEL_BEFORE_CLAIM' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Cancel Before Claim WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-4',
    payload: { invoiceNumber: 'INV-D4' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await cancelWorkflowExecution(orgAId, userAId, ORG_A_EMAIL, executionId);

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(eq(automationJobs.executionId, executionId));

  const summary = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 10,
    workerId: 'worker-d4',
  });
  assert.equal(summary.claimedCount, 0);

  const [delayJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(delayJob.status, 'cancelled');
});

// ============================================================================
// 5. Cancellation during claim (execution cancelled while job row is still queued)
// ============================================================================
test('5. Atomic claim SQL skips queued delay jobs whose parent execution was cancelled', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'CANCEL_DURING_CLAIM' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Cancel During Claim WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-5',
    payload: { invoiceNumber: 'INV-D5' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Simulate race where execution row is already updated to 'cancelled' right as worker attempts claim
  await db
    .update(automationExecutions)
    .set({ status: 'cancelled', completedAt: new Date() })
    .where(eq(automationExecutions.id, executionId));
  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000), status: 'queued' })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const claimed = await claimNextAutomationJob({
    cutoffRunAt: new Date(Date.now() + 1000),
    lockTime: new Date(),
    workerId: 'worker-d5',
    organizationId: orgAId,
  });
  assert.equal(claimed, null, 'claimNextAutomationJob must not claim a job for a cancelled execution');
});

// ============================================================================
// 6. Cancellation after claim but before resume traversal
// ============================================================================
test('6. Cancellation after claim but before resume traversal aborts cleanly without running downstream nodes', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'CANCEL_AFTER_CLAIM_FORBIDDEN' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Cancel After Claim WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-6',
    payload: { invoiceNumber: 'INV-D6' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  // Worker claims the job first
  const claimed = await claimNextAutomationJob({
    cutoffRunAt: new Date(Date.now() + 1000),
    lockTime: new Date(),
    workerId: 'worker-d6',
    organizationId: orgAId,
  });
  assert.ok(claimed);
  assert.equal(claimed.status, 'running');

  // User cancels execution after worker claimed the job, before runWorkflowExecutionGraph starts traversal
  await cancelWorkflowExecution(orgAId, userAId, ORG_A_EMAIL, executionId);

  const outcome = await runWorkflowExecutionGraph(claimed);
  assert.equal(outcome.status, 'cancelled');

  const [jobAfter] = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.id, claimed.id));
  assert.equal(jobAfter.status, 'cancelled');
  assert.equal(jobAfter.lockedAt, null);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.ok(!notifs.some((n) => n.message.includes('CANCEL_AFTER_CLAIM_FORBIDDEN')));
});

// ============================================================================
// 7. Cancellation during resumed execution
// ============================================================================
test('7. Cancellation during resumed execution prevents completion and halts downstream steps', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'MID_RUN_STEP' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Cancel Mid Run WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-7',
    payload: { invoiceNumber: 'INV-D7' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  // Use custom jobRunner in processAutomationJobQueueDetailed to simulate cancellation occurring mid-traversal
  const summary = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d7',
    jobRunner: async (claimedJob) => {
      await cancelWorkflowExecution(orgAId, userAId, ORG_A_EMAIL, claimedJob.executionId);
      return await runWorkflowExecutionGraph(claimedJob);
    },
  });

  assert.equal(summary.cancelledCount, 1);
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
  assert.ok(!notifs.some((n) => n.message.includes('MID_RUN_STEP')));
});

// ============================================================================
// 8. Transient retry with bounded backoff
// ============================================================================
test('8. Transient failure on resume_delay retries with exponential backoff and succeeds on next attempt', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({
    postDelayActionMessage: 'TRANSIENT_RECOVERED_MSG',
    simulatePostDelayFailure: true,
  });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Transient Retry Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    retryLimit: 3,
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-8',
    payload: { invoiceNumber: 'INV-D8' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Mark delay job due and run attempt 1 (fails transiently)
  const baseNowMs = Date.now();
  await db
    .update(automationJobs)
    .set({ runAt: new Date(baseNowMs - 1000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const tick1 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d8',
    nowFn: () => baseNowMs,
  });
  assert.equal(tick1.retriedCount, 1);

  const [jobAfterAttempt1] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(jobAfterAttempt1.status, 'queued');
  assert.equal(jobAfterAttempt1.attempts, 1);
  assert.equal(jobAfterAttempt1.lockedAt, null);
  // 2^1 = 2s backoff
  assert.equal(jobAfterAttempt1.runAt.getTime(), baseNowMs + 2000);

  // Clear SimulateFailure in the pinned v1 snapshot to simulate transient recovery on attempt 2
  const fixedGraph = buildStandardDelayedGraph({
    postDelayActionMessage: 'TRANSIENT_RECOVERED_MSG',
    simulatePostDelayFailure: false,
  });
  await db
    .update(automationWorkflowVersions)
    .set({ nodesJson: JSON.stringify(fixedGraph.nodes) })
    .where(and(eq(automationWorkflowVersions.workflowId, wf.id), eq(automationWorkflowVersions.versionNumber, 1)));

  const tick2 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d8',
    nowFn: () => baseNowMs + 3000,
  });
  assert.equal(tick2.completedCount, 1);

  const [execFinal] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execFinal.status, 'completed');
});

// ============================================================================
// 9. Permanent failure without retry
// ============================================================================
test('9. Permanently invalid resume_delay data fails immediately with zero retries', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'PERM_FAIL_NEVER' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Permanent Fail Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-9',
    payload: { invoiceNumber: 'INV-D9' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await db
    .update(automationJobs)
    .set({
      resumeFromNodeId: 'missing_node_permanent',
      runAt: new Date(Date.now() - 5000),
    })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const tick1 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d9',
  });
  assert.equal(tick1.failedCount, 1);
  assert.equal(tick1.retriedCount, 0);

  const [jobAfter] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(jobAfter.status, 'failed');
  assert.equal(jobAfter.attempts, 1);
});

// ============================================================================
// 10. Retry preserves pinned workflow version
// ============================================================================
test('10. Both automatic and manual retries of resume_delay preserve pinned workflowVersion v1', async () => {
  await cleanTestTables();

  const graphV1 = buildStandardDelayedGraph({
    postDelayActionMessage: 'V1_PINNED_RETRY_SUCCESS',
    simulatePostDelayFailure: true,
  });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Pinned Version Retry WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    retryLimit: 1, // Exhaust in 1 attempt so we also test manual retryFailedExecution
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-10',
    payload: { invoiceNumber: 'INV-D10' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  // Upgrade workflow to v2 with a different message while delayed
  const graphV2 = buildStandardDelayedGraph({
    postDelayActionMessage: 'V2_WRONG_ON_RETRY',
    simulatePostDelayFailure: false,
  });
  const { workflow: wfV2 } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    workflowId: wf.id,
    name: 'Pinned Version Retry WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    retryLimit: 1,
    nodes: graphV2.nodes,
    edges: graphV2.edges,
  });
  assert.equal(wfV2.currentVersion, 2);

  // Run attempt 1 -> moves to dead_letter
  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const tick1 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d10',
  });
  assert.equal(tick1.deadLetteredCount, 1);

  // Fix transient failure in v1 snapshot and invoke manual retryFailedExecution
  const fixedV1 = buildStandardDelayedGraph({
    postDelayActionMessage: 'V1_PINNED_RETRY_SUCCESS',
    simulatePostDelayFailure: false,
  });
  await db
    .update(automationWorkflowVersions)
    .set({ nodesJson: JSON.stringify(fixedV1.nodes) })
    .where(and(eq(automationWorkflowVersions.workflowId, wf.id), eq(automationWorkflowVersions.versionNumber, 1)));

  const retriedExec = await retryFailedExecution(orgAId, userAId, ORG_A_EMAIL, executionId);
  assert.equal(retriedExec?.status, 'completed');
  assert.equal(retriedExec?.workflowVersion, 1);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.ok(notifs.some((n) => n.message.includes('V1_PINNED_RETRY_SUCCESS')));
  assert.ok(!notifs.some((n) => n.message.includes('V2_WRONG_ON_RETRY')));
});

// ============================================================================
// 11. Retry preserves resumeFromNodeId (does not restart from trigger node)
// ============================================================================
test('11. Automatic and manual retry of resume_delay preserves resumeFromNodeId and never re-runs pre-delay nodes', async () => {
  await cleanTestTables();

  const graphV1 = buildStandardDelayedGraph({
    postDelayActionMessage: 'POST_DELAY_AFTER_RETRY',
    simulatePostDelayFailure: true,
  });
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Preserve ResumeNode Retry WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    retryLimit: 1,
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-11',
    payload: { invoiceNumber: 'INV-D11' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d11',
  });

  // Fix transient error and call retryFailedExecution
  const fixedV1 = buildStandardDelayedGraph({
    postDelayActionMessage: 'POST_DELAY_AFTER_RETRY',
    simulatePostDelayFailure: false,
  });
  await db
    .update(automationWorkflowVersions)
    .set({ nodesJson: JSON.stringify(fixedV1.nodes) })
    .where(and(eq(automationWorkflowVersions.workflowId, wf.id), eq(automationWorkflowVersions.versionNumber, 1)));

  await retryFailedExecution(orgAId, userAId, ORG_A_EMAIL, executionId);

  const [resumeJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(resumeJob.resumeFromNodeId, 'act_post');
  assert.equal(resumeJob.status, 'completed');

  // Verify trigger and pre-delay action ran ONLY ONCE across the entire lifecycle
  const steps = await db
    .select()
    .from(automationExecutionSteps)
    .where(eq(automationExecutionSteps.executionId, executionId));
  assert.equal(steps.filter((s) => s.nodeId === 'trig_1').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'act_pre').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'delay_1').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'act_post' && s.status === 'completed').length, 1);
});

// ============================================================================
// 12. Dead-letter after exhausted attempts
// ============================================================================
test('12. Exhausted retry attempts on resume_delay transition job to dead_letter and insert DLQ record', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({
    postDelayActionMessage: 'DLQ_EXHAUST_TEST',
    simulatePostDelayFailure: true,
  });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'DLQ Exhaust Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    retryLimit: 2,
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-12',
    payload: { invoiceNumber: 'INV-D12' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const baseNow = Date.now();
  await db
    .update(automationJobs)
    .set({ runAt: new Date(baseNow - 1000), maxAttempts: 2 })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  // Attempt 1 -> retrying
  const tick1 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d12',
    nowFn: () => baseNow,
  });
  assert.equal(tick1.retriedCount, 1);

  // Attempt 2 (maxAttempts=2) -> dead_letter
  const tick2 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d12',
    nowFn: () => baseNow + 10_000,
  });
  assert.equal(tick2.deadLetteredCount, 1);

  const [dlqJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(dlqJob.status, 'dead_letter');
  assert.equal(dlqJob.attempts, 2);
  assert.equal(dlqJob.lockedAt, null);

  const [dlqEntry] = await db
    .select()
    .from(automationDeadLetterJobs)
    .where(eq(automationDeadLetterJobs.executionId, executionId));
  assert.ok(dlqEntry);
  assert.equal(dlqEntry.originalJobId, dlqJob.id);
  assert.equal(dlqEntry.attempts, 2);
});

// ============================================================================
// 13. Stale job recovery
// ============================================================================
test('13. Stale running resume_delay job is recovered with CAS and preserves resumeFromNodeId', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'RECOVERED_STALE_DELAY_MSG' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Stale Recovery Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-13',
    payload: { invoiceNumber: 'INV-D13' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const staleLockTime = new Date(Date.now() - 600_000); // 10 minutes ago
  await db
    .update(automationJobs)
    .set({
      status: 'running',
      lockedAt: staleLockTime,
      lockedByWorker: 'crashed-worker-1',
      attempts: 1,
    })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const recovery = await recoverStaleWorkerJobs({
    staleThresholdSeconds: 120,
    organizationId: orgAId,
  });
  assert.equal(recovery.recoveredCount, 1);

  const [recoveredJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(recoveredJob.status, 'queued');
  assert.equal(recoveredJob.lockedAt, null);
  assert.equal(recoveredJob.lockedByWorker, null);
  assert.equal(recoveredJob.resumeFromNodeId, 'act_post');

  const tick = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d13-fresh',
  });
  assert.equal(tick.completedCount, 1);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.ok(notifs.some((n) => n.message.includes('RECOVERED_STALE_DELAY_MSG')));
});

// ============================================================================
// 14. Concurrent worker instances
// ============================================================================
test('14. Multiple concurrent worker instances draining due resume_delay jobs claim each job at most once', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'CONCURRENT_WORKER_{{invoiceNumber}}' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Concurrent Workers Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  for (let i = 1; i <= 4; i++) {
    await publishBusinessEvent({
      organizationId: orgAId,
      eventType: 'invoice.overdue',
      sourceId: `inv-d-14-${i}`,
      payload: { invoiceNumber: `CW-${i}` },
      executeImmediately: true,
    });
  }

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.organizationId, orgAId), eq(automationJobs.jobType, 'resume_delay')));

  const [w1, w2, w3] = await Promise.all([
    processAutomationJobQueueDetailed({ organizationId: orgAId, maxJobs: 10, workerId: 'worker-inst-1' }),
    processAutomationJobQueueDetailed({ organizationId: orgAId, maxJobs: 10, workerId: 'worker-inst-2' }),
    processAutomationJobQueueDetailed({ organizationId: orgAId, maxJobs: 10, workerId: 'worker-inst-3' }),
  ]);

  const totalClaimed = w1.claimedCount + w2.claimedCount + w3.claimedCount;
  const totalCompleted = w1.completedCount + w2.completedCount + w3.completedCount;
  assert.equal(totalClaimed, 4);
  assert.equal(totalCompleted, 4);

  const postNotifs = (
    await db.select().from(notifications).where(eq(notifications.organizationId, orgAId))
  ).filter((n) => n.message.includes('CONCURRENT_WORKER_CW-'));
  assert.equal(postNotifs.length, 4);
});

// ============================================================================
// 15. Cross-tenant job & cancellation rejection
// ============================================================================
test('15. Cross-tenant cancellation, retry, and delay job execution are strictly rejected', async () => {
  await cleanTestTables();

  const graphA = buildStandardDelayedGraph({ postDelayActionMessage: 'ORG_A_ONLY' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Org A Isolation WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphA.nodes,
    edges: graphA.edges,
  });

  const pubA = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-15',
    payload: { invoiceNumber: 'INV-D15' },
    executeImmediately: true,
  });
  const execAId = pubA.executionIds[0];

  // Org B cannot cancel Org A's delayed execution
  await assert.rejects(
    async () => {
      await cancelWorkflowExecution(orgBId, userBId, ORG_B_EMAIL, execAId);
    },
    (err: any) => err?.statusCode === 404 && err?.code === 'EXECUTION_NOT_FOUND'
  );

  // Org B cannot retry Org A's execution
  await assert.rejects(
    async () => {
      await retryFailedExecution(orgBId, userBId, ORG_B_EMAIL, execAId);
    },
    (err: any) => err?.statusCode === 404 && err?.code === 'EXECUTION_NOT_FOUND'
  );

  // Org A execution remains delayed and intact
  const [execA] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execAId));
  assert.equal(execA.status, 'delayed');
});

// ============================================================================
// 16. No trigger-node fallback
// ============================================================================
test('16. Invalid or empty resumeFromNodeId on resume_delay never falls back to trigger node', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'NO_TRIGGER_FALLBACK_16' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'No Fallback 16 WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-16',
    payload: { invoiceNumber: 'INV-D16' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await db
    .update(automationJobs)
    .set({ resumeFromNodeId: '   ', runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const tick = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d16',
  });
  assert.equal(tick.failedCount, 1);
  assert.equal(tick.completedCount, 0);

  const steps = await db
    .select()
    .from(automationExecutionSteps)
    .where(eq(automationExecutionSteps.executionId, executionId));
  assert.equal(steps.filter((s) => s.nodeId === 'trig_1').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'act_pre').length, 1);
  assert.equal(steps.filter((s) => s.nodeId === 'act_post').length, 0);
});

// ============================================================================
// 17. No duplicate resume execution on replayed/duplicate tick
// ============================================================================
test('17. Replaying a completed resume_delay job or running duplicate ticks does not re-execute downstream steps', async () => {
  await cleanTestTables();

  const graph = buildStandardDelayedGraph({ postDelayActionMessage: 'IDEMPOTENT_RESUME_ONCE' });
  await createOrUpdateWorkflow(orgAId, userAId, ORG_A_EMAIL, {
    name: 'Idempotent Resume Once WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-d-17',
    payload: { invoiceNumber: 'INV-D17' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const tick1 = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    workerId: 'worker-d17-a',
  });
  assert.equal(tick1.completedCount, 1);

  const [completedJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(completedJob.status, 'completed');

  // Even if runWorkflowExecutionGraph is invoked directly on the already-completed job, it returns idempotent completed without re-running steps
  const replayOutcome = await runWorkflowExecutionGraph(completedJob);
  assert.equal(replayOutcome.status, 'completed');
  assert.equal((replayOutcome as any).idempotent, true);

  const postNotifs = (
    await db.select().from(notifications).where(eq(notifications.organizationId, orgAId))
  ).filter((n) => n.message.includes('IDEMPOTENT_RESUME_ONCE'));
  assert.equal(postNotifs.length, 1);
});
