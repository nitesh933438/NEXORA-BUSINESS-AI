import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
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
  computeSafeDelayResumeAt,
  createOrUpdateWorkflow,
  formatNormalizedDelaySummary,
  MAX_DELAY_BY_UNIT,
  MAX_DELAY_SECONDS,
  MIN_DELAY_SECONDS,
  normalizeDelayNodeConfig,
  processAutomationJobQueueDetailed,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  validateWorkflowDefinition,
  WORKER_HEARTBEAT_SETTINGS_KEY,
  type WorkflowEdge,
  type WorkflowNode,
} from '../src/db/phase7AutomationEngine.ts';
import {
  buildWorkflowHumanPreview,
  validateWorkflowDraftClient,
} from '../src/lib/automationModule.ts';

let server: Server;
let baseUrl = '';
let orgId = 0;
let userId = 0;
const USER_EMAIL = 'delay.norm.owner@nexora-phase4e3b13c.test';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-delay-norm': {
    uid: 'delay-norm-owner-uid',
    email: USER_EMAIL,
    name: 'Phase 4E-3B13C Owner',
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

  const res = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-delay-norm' },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  orgId = data.workspaces[0].organization.id;
  userId = data.user.id;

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

function buildWorkflowGraphWithDelay(
  delayConfig: Record<string, any>,
  actionMessage = 'DELAY_NORM_ACTION_COMPLETED'
): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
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
        id: 'delay_1',
        type: 'delay',
        label: 'Configured Delay',
        position: { x: 220, y: 0 },
        config: delayConfig,
      },
      {
        id: 'act_1',
        type: 'action',
        label: 'Send Notification',
        position: { x: 440, y: 0 },
        config: {
          actionType: 'create_notification',
          messageTemplate: actionMessage,
        },
      },
      {
        id: 'comp_1',
        type: 'completion',
        label: 'Done',
        position: { x: 660, y: 0 },
        config: { completionStatus: 'completed' },
      },
    ],
    edges: [
      { id: 'e1', source: 'trig_1', target: 'delay_1' },
      { id: 'e2', source: 'delay_1', target: 'act_1' },
      { id: 'e3', source: 'act_1', target: 'comp_1' },
    ],
  };
}

// ============================================================================
// 1. Legacy delaySeconds
// ============================================================================
test('1. Legacy delaySeconds normalizes and schedules accurately at runtime', async () => {
  await cleanTestTables();

  const norm = normalizeDelayNodeConfig({ delaySeconds: 45 });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, 45);
  assert.equal(norm.resolvedUnit, 'seconds');
  assert.equal(norm.resolvedValue, 45);
  assert.equal(norm.isZeroDelay, false);

  const graph = buildWorkflowGraphWithDelay({ delaySeconds: 45 }, 'LEGACY_SECONDS_45');
  await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Legacy Seconds WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const beforeMs = Date.now();
  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-1',
    payload: { invoiceNumber: 'INV-C1' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [delayJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.ok(delayJob);
  const deltaSec = Math.round((delayJob.runAt.getTime() - beforeMs) / 1000);
  assert.ok(deltaSec >= 44 && deltaSec <= 48, `Expected ~45s resumeAt offset, got ${deltaSec}s`);
});

// ============================================================================
// 2. Legacy delayMinutes
// ============================================================================
test('2. Legacy delayMinutes normalizes and schedules accurately at runtime', async () => {
  await cleanTestTables();

  const norm = normalizeDelayNodeConfig({ delayMinutes: 15 });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, 900);
  assert.equal(norm.resolvedUnit, 'minutes');
  assert.equal(norm.resolvedValue, 15);

  const combined = normalizeDelayNodeConfig({ delayMinutes: 2, delaySeconds: 30 });
  assert.equal(combined.valid, true);
  assert.equal(combined.totalDelaySeconds, 150);

  const graph = buildWorkflowGraphWithDelay({ delayMinutes: 15 }, 'LEGACY_MINUTES_15');
  await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Legacy Minutes WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const beforeMs = Date.now();
  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-2',
    payload: { invoiceNumber: 'INV-C2' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [delayJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.ok(delayJob);
  const deltaSec = Math.round((delayJob.runAt.getTime() - beforeMs) / 1000);
  assert.ok(deltaSec >= 898 && deltaSec <= 905, `Expected ~900s resumeAt offset, got ${deltaSec}s`);
});

// ============================================================================
// 3. delayValue + seconds
// ============================================================================
test('3. delayValue + seconds unit normalizes to exact seconds', () => {
  const norm = normalizeDelayNodeConfig({ delayValue: 90, delayUnit: 'seconds' });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, 90);
  assert.equal(norm.resolvedUnit, 'seconds');
  assert.equal(norm.resolvedValue, 90);
  assert.equal(formatNormalizedDelaySummary({ delayValue: 90, delayUnit: 'seconds' }), 'Wait 90s');
});

// ============================================================================
// 4. delayValue + minutes
// ============================================================================
test('4. delayValue + minutes unit normalizes to exact seconds', () => {
  const norm = normalizeDelayNodeConfig({ delayValue: 20, delayUnit: 'minutes' });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, 1200);
  assert.equal(norm.resolvedUnit, 'minutes');
  assert.equal(norm.resolvedValue, 20);
  assert.equal(formatNormalizedDelaySummary({ delayValue: 20, delayUnit: 'minutes' }), 'Wait 20m');
});

// ============================================================================
// 5. delayValue + hours
// ============================================================================
test('5. delayValue + hours unit normalizes and schedules 3600s per hour at runtime', async () => {
  await cleanTestTables();

  const norm = normalizeDelayNodeConfig({ delayValue: 3, delayUnit: 'hours' });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, 10800);
  assert.equal(norm.resolvedUnit, 'hours');
  assert.equal(norm.resolvedValue, 3);
  assert.equal(formatNormalizedDelaySummary({ delayValue: 3, delayUnit: 'hours' }), 'Wait 3h');

  const graph = buildWorkflowGraphWithDelay({ delayValue: 3, delayUnit: 'hours' }, 'HOURS_3_MSG');
  await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Hours Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const beforeMs = Date.now();
  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-5',
    payload: { invoiceNumber: 'INV-C5' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [delayJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.ok(delayJob);
  const deltaSec = Math.round((delayJob.runAt.getTime() - beforeMs) / 1000);
  assert.ok(deltaSec >= 10798 && deltaSec <= 10805, `Expected ~10800s offset, got ${deltaSec}s`);
});

// ============================================================================
// 6. delayValue + days
// ============================================================================
test('6. delayValue + days unit normalizes and schedules 86400s per day at runtime', async () => {
  await cleanTestTables();

  const norm = normalizeDelayNodeConfig({ delayValue: 2, delayUnit: 'days' });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, 172800);
  assert.equal(norm.resolvedUnit, 'days');
  assert.equal(norm.resolvedValue, 2);
  assert.equal(formatNormalizedDelaySummary({ delayValue: 2, delayUnit: 'days' }), 'Wait 2d');

  const graph = buildWorkflowGraphWithDelay({ delayValue: 2, delayUnit: 'days' }, 'DAYS_2_MSG');
  const preview = buildWorkflowHumanPreview({
    triggerEvent: 'invoice.overdue',
    nodes: graph.nodes,
    edges: graph.edges,
  });
  const delayStep = preview.steps.find((s) => s.type === 'delay');
  assert.equal(delayStep?.detail, 'Wait 2d');

  await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Days Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const beforeMs = Date.now();
  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-6',
    payload: { invoiceNumber: 'INV-C6' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [delayJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.ok(delayJob);
  const deltaSec = Math.round((delayJob.runAt.getTime() - beforeMs) / 1000);
  assert.ok(deltaSec >= 172798 && deltaSec <= 172805, `Expected ~172800s offset, got ${deltaSec}s`);
});

// ============================================================================
// 7. Legacy/new field conflict precedence (no double-counting)
// ============================================================================
test('7. Legacy and new fields coexisting follow deterministic precedence without double-counting', () => {
  // Default template config where both delayMinutes: 15 and delayValue: 15, delayUnit: 'minutes' exist
  const tplNorm = normalizeDelayNodeConfig({
    delaySeconds: 0,
    delayMinutes: 15,
    delayUnit: 'minutes',
    delayValue: 15,
  });
  assert.equal(tplNorm.valid, true);
  assert.equal(tplNorm.totalDelaySeconds, 900); // 15m = 900s (NOT 1800s!)

  // Explicit hours unit + delayValue takes precedence over stale legacy delayMinutes: 15
  const hoursOverride = normalizeDelayNodeConfig({
    delaySeconds: 0,
    delayMinutes: 15,
    delayUnit: 'hours',
    delayValue: 2,
  });
  assert.equal(hoursOverride.valid, true);
  assert.equal(hoursOverride.totalDelaySeconds, 7200);
  assert.equal(hoursOverride.resolvedUnit, 'hours');
  assert.equal(hoursOverride.resolvedValue, 2);

  // Legacy builder composite where delayMinutes: 10, delayValue: 10 (mirrored), and delaySeconds: 25
  const legacyComposite = normalizeDelayNodeConfig({
    delayMinutes: 10,
    delayValue: 10,
    delaySeconds: 25,
  });
  assert.equal(legacyComposite.valid, true);
  assert.equal(legacyComposite.totalDelaySeconds, 625);
});

// ============================================================================
// 8. Negative values rejected
// ============================================================================
test('8. Negative delay values are rejected by normalizer, client validator, and server validator', () => {
  for (const badConfig of [
    { delaySeconds: -1 },
    { delayMinutes: -5 },
    { delayValue: -10, delayUnit: 'minutes' },
    { delayValue: -1, delayUnit: 'hours' },
    { delayValue: 5, delayUnit: 'minutes', delaySeconds: -1 },
  ]) {
    const norm = normalizeDelayNodeConfig(badConfig);
    assert.equal(norm.valid, false, `Expected negative config ${JSON.stringify(badConfig)} to be invalid`);
    assert.equal(norm.isZeroDelay, false);

    const graph = buildWorkflowGraphWithDelay(badConfig);
    const serverVal = validateWorkflowDefinition(graph.nodes, graph.edges);
    assert.equal(serverVal.valid, false);

    const clientVal = validateWorkflowDraftClient({
      name: 'Neg WF',
      triggerEvent: 'invoice.overdue',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    assert.equal(clientVal.valid, false);
    assert.ok(clientVal.errors.some((e) => e.includes('Delay step')));
  }
});

// ============================================================================
// 9. Fractional values rejected
// ============================================================================
test('9. Fractional delay values are rejected without silent truncation or zero conversion', () => {
  for (const badConfig of [
    { delaySeconds: 1.5 },
    { delayMinutes: 0.5 },
    { delayValue: 2.25, delayUnit: 'hours' },
    { delayValue: '1.5', delayUnit: 'days' },
  ]) {
    const norm = normalizeDelayNodeConfig(badConfig);
    assert.equal(norm.valid, false, `Expected fractional config ${JSON.stringify(badConfig)} to be invalid`);
    assert.ok((norm.error || '').toLowerCase().includes('fractional'));

    const graph = buildWorkflowGraphWithDelay(badConfig);
    assert.equal(validateWorkflowDefinition(graph.nodes, graph.edges).valid, false);
    const clientVal = validateWorkflowDraftClient({
      name: 'Frac WF',
      triggerEvent: 'invoice.overdue',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    assert.equal(clientVal.valid, false);
    assert.ok(clientVal.errors.some((e) => e.includes('Delay step')));
  }
});

// ============================================================================
// 10. Malformed values rejected
// ============================================================================
test('10. Malformed delay values and units are rejected without silent conversion to zero delay', () => {
  for (const badConfig of [
    { delaySeconds: 'abc' },
    { delayMinutes: '' },
    { delayValue: NaN, delayUnit: 'minutes' },
    { delayValue: '15m', delayUnit: 'minutes' },
    { delayValue: {}, delayUnit: 'seconds' },
    { delayValue: true, delayUnit: 'seconds' },
    { delayValue: 10, delayUnit: 'weeks' },
    { delayValue: 10, delayUnit: 'months' },
    { delayValue: 10, delayUnit: 123 },
  ]) {
    const norm = normalizeDelayNodeConfig(badConfig as any);
    assert.equal(norm.valid, false, `Expected malformed config ${JSON.stringify(badConfig)} to be invalid`);
    assert.equal(norm.isZeroDelay, false);

    const graph = buildWorkflowGraphWithDelay(badConfig as any);
    assert.equal(validateWorkflowDefinition(graph.nodes, graph.edges).valid, false);
    const clientVal = validateWorkflowDraftClient({
      name: 'Malformed WF',
      triggerEvent: 'invoice.overdue',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    assert.equal(clientVal.valid, false);
    assert.ok(clientVal.errors.some((e) => e.includes('Delay step')));
  }
});

// ============================================================================
// 11. Overflow values rejected
// ============================================================================
test('11. Non-finite and integer overflow values are rejected safely', () => {
  for (const badConfig of [
    { delaySeconds: Infinity },
    { delayMinutes: Number.POSITIVE_INFINITY },
    { delayValue: Number.MAX_SAFE_INTEGER, delayUnit: 'days' },
    { delayValue: 1e30, delayUnit: 'seconds' },
  ]) {
    const norm = normalizeDelayNodeConfig(badConfig);
    assert.equal(norm.valid, false, `Expected overflow config ${JSON.stringify(badConfig)} to be invalid`);
  }

  const badDateCalc = computeSafeDelayResumeAt(Number.MAX_SAFE_INTEGER, Date.now());
  assert.equal(badDateCalc.valid, false);
  assert.equal(badDateCalc.resumeAt, null);
});

// ============================================================================
// 12. Maximum boundary (30 days = 2,592,000 seconds) allowed
// ============================================================================
test('12. Exact maximum delay boundary (30 days / 720 hours / 43,200 minutes / 2,592,000 seconds) is accepted', () => {
  assert.equal(MAX_DELAY_SECONDS, 2592000);
  assert.equal(MAX_DELAY_BY_UNIT.days, 30);
  assert.equal(MAX_DELAY_BY_UNIT.hours, 720);
  assert.equal(MAX_DELAY_BY_UNIT.minutes, 43200);
  assert.equal(MAX_DELAY_BY_UNIT.seconds, 2592000);

  for (const maxConfig of [
    { delayValue: 30, delayUnit: 'days' },
    { delayValue: 720, delayUnit: 'hours' },
    { delayValue: 43200, delayUnit: 'minutes' },
    { delayValue: 2592000, delayUnit: 'seconds' },
    { delayMinutes: 43200, delaySeconds: 0 },
  ]) {
    const norm = normalizeDelayNodeConfig(maxConfig);
    assert.equal(norm.valid, true);
    assert.equal(norm.totalDelaySeconds, MAX_DELAY_SECONDS);

    const graph = buildWorkflowGraphWithDelay(maxConfig);
    assert.equal(validateWorkflowDefinition(graph.nodes, graph.edges).valid, true);
    assert.equal(
      validateWorkflowDraftClient({
        name: 'Max Boundary WF',
        triggerEvent: 'invoice.overdue',
        nodes: graph.nodes,
        edges: graph.edges,
      }).valid,
      true
    );
  }
});

// ============================================================================
// 13. Above-maximum rejection (never silently clamped)
// ============================================================================
test('13. Delay values above maximum boundary are rejected at client, server, and workflow activation', async () => {
  await cleanTestTables();

  for (const overMaxConfig of [
    { delayValue: 31, delayUnit: 'days' },
    { delayValue: 721, delayUnit: 'hours' },
    { delayValue: 43201, delayUnit: 'minutes' },
    { delayValue: 2592001, delayUnit: 'seconds' },
    { delayMinutes: 43200, delaySeconds: 1 },
  ]) {
    const norm = normalizeDelayNodeConfig(overMaxConfig);
    assert.equal(norm.valid, false);
    assert.ok((norm.error || '').includes(String(MAX_DELAY_SECONDS)));

    const graph = buildWorkflowGraphWithDelay(overMaxConfig);
    const serverVal = validateWorkflowDefinition(graph.nodes, graph.edges);
    assert.equal(serverVal.valid, false);

    const clientVal = validateWorkflowDraftClient({
      name: 'Over Max WF',
      triggerEvent: 'invoice.overdue',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    assert.equal(clientVal.valid, false);
    assert.ok(clientVal.errors.some((e) => e.includes('Delay step')));

    await assert.rejects(
      async () => {
        await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
          name: 'Over Max Active Attempt',
          triggerEvent: 'invoice.overdue',
          status: 'active',
          nodes: graph.nodes,
          edges: graph.edges,
        });
      },
      (err: any) => err?.code === 'INVALID_WORKFLOW_GRAPH'
    );
  }
});

// ============================================================================
// 14. Zero delay explicit pass-through behavior
// ============================================================================
test('14. Explicit zero delay continues immediately to downstream nodes without creating a resume_delay job', async () => {
  await cleanTestTables();

  const norm = normalizeDelayNodeConfig({ delayValue: 0, delayUnit: 'minutes', delayMinutes: 0, delaySeconds: 0 });
  assert.equal(norm.valid, true);
  assert.equal(norm.totalDelaySeconds, MIN_DELAY_SECONDS);
  assert.equal(norm.isZeroDelay, true);

  const graph = buildWorkflowGraphWithDelay(
    { delayValue: 0, delayUnit: 'minutes', delayMinutes: 0, delaySeconds: 0 },
    'ZERO_DELAY_IMMEDIATE_MSG'
  );
  const val = validateWorkflowDefinition(graph.nodes, graph.edges);
  assert.equal(val.valid, true);
  assert.ok(val.warnings.some((w) => w.includes('0 delay')));

  await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Zero Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graph.nodes,
    edges: graph.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-14',
    payload: { invoiceNumber: 'INV-C14' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [execRow] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execRow.status, 'completed');

  const delayJobs = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(delayJobs.length, 0);

  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('ZERO_DELAY_IMMEDIATE_MSG'));
});

// ============================================================================
// 15. Invalid delay at runtime fails safely and creates NO resume job
// ============================================================================
test('15. Legacy persisted workflow with invalid delay config fails permanently at runtime and creates NO resume_delay job', async () => {
  await cleanTestTables();

  // Create valid active workflow first, then simulate legacy corrupted delay config in DB
  const validGraph = buildWorkflowGraphWithDelay({ delayMinutes: 5 }, 'CORRUPT_DELAY_MUST_NOT_RUN');
  const { workflow: wf } = await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Corrupt Runtime Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: validGraph.nodes,
    edges: validGraph.edges,
  });

  const corruptedGraph = buildWorkflowGraphWithDelay(
    { delayValue: -15, delayUnit: 'minutes', delayMinutes: -15 },
    'CORRUPT_DELAY_MUST_NOT_RUN'
  );
  await db
    .update(automationWorkflows)
    .set({ nodesJson: JSON.stringify(corruptedGraph.nodes) })
    .where(eq(automationWorkflows.id, wf.id));

  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-15',
    payload: { invoiceNumber: 'INV-C15' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [execRow] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execRow.status, 'failed');
  assert.ok((execRow.errorMessage || '').toLowerCase().includes('invalid delay'));

  // Zero resume_delay jobs created!
  const delayJobs = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));
  assert.equal(delayJobs.length, 0);

  // Initial execute_workflow job failed permanently without retries
  const [execJob] = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'execute_workflow')));
  assert.equal(execJob.status, 'failed');

  // Downstream notification did not run
  const notifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgId));
  assert.equal(notifs.length, 0);
});

// ============================================================================
// 16. Pinned workflow-version resume remains intact with normalized hours/days
// ============================================================================
test('16. Pinned workflow-version resume from Phase 4E-3B13-B remains intact with normalized hours delay', async () => {
  await cleanTestTables();

  const graphV1 = buildWorkflowGraphWithDelay(
    { delayValue: 2, delayUnit: 'hours' },
    'PINNED_V1_AFTER_2_HOURS'
  );
  const { workflow: wf } = await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    name: 'Pinned Hours Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV1.nodes,
    edges: graphV1.edges,
  });

  const pub = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'invoice.overdue',
    sourceId: 'inv-c-16',
    payload: { invoiceNumber: 'INV-C16' },
    executeImmediately: true,
  });
  const executionId = pub.executionIds[0];

  const [delayedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(delayedExec.status, 'delayed');
  assert.equal(delayedExec.workflowVersion, 1);

  // Edit workflow to v2 while execution is delayed
  const graphV2 = buildWorkflowGraphWithDelay(
    { delayValue: 4, delayUnit: 'days' },
    'MUTATED_V2_SHOULD_NOT_RUN'
  );
  const { workflow: updatedWf } = await createOrUpdateWorkflow(orgId, userId, USER_EMAIL, {
    workflowId: wf.id,
    name: 'Pinned Hours Delay WF',
    triggerEvent: 'invoice.overdue',
    status: 'active',
    nodes: graphV2.nodes,
    edges: graphV2.edges,
  });
  assert.equal(updatedWf.currentVersion, 2);

  // Mark due and resume
  await db
    .update(automationJobs)
    .set({ runAt: new Date(Date.now() - 5000) })
    .where(and(eq(automationJobs.executionId, executionId), eq(automationJobs.jobType, 'resume_delay')));

  const summary = await processAutomationJobQueueDetailed({
    organizationId: orgId,
    maxJobs: 10,
    workerId: 'test-worker-phase4e3b13c',
  });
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
    .where(eq(notifications.organizationId, orgId));
  assert.equal(notifs.length, 1);
  assert.ok(notifs[0].message.includes('PINNED_V1_AFTER_2_HOURS'));
});
