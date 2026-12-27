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
  automationJobs,
  automationTriggers,
  automationWorkflows,
  notifications,
  organizations,
  platformSettings,
  tasks,
} from '../src/db/schema.ts';
import {
  computeInitialScheduleNextRunAt,
  evaluateDueScheduleTriggers,
} from '../src/db/automationScheduleEvaluator.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  setWorkflowLifecycleStatus,
  SUPPORTED_TIME_TRIGGERS as BACKEND_TIME_TRIGGERS,
  validateWorkflowDefinition,
  WORKER_HEARTBEAT_SETTINGS_KEY,
  type WorkflowEdge,
  type WorkflowNode,
} from '../src/db/phase7AutomationEngine.ts';
import { SUPPORTED_TIME_TRIGGERS as FRONTEND_TIME_TRIGGERS } from '../src/types/automation.ts';
import {
  getTriggerMeta,
  validateWorkflowDraftClient,
} from '../src/lib/automationModule.ts';

let server: Server;
let baseUrl = '';
let orgId = 0;
let userId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-cleanup-test': {
    uid: 'cleanup-owner-uid',
    email: 'cleanup.owner@nexora-phase4e3b13a.test',
    name: 'Phase 4E-3B13A Owner',
  },
};

async function cleanTestTables() {
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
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
    headers: { Authorization: 'Bearer token-cleanup-test' },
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

// ============================================================================
// 1. Catalogs: schedule.relative_delay is removed from supported time triggers
// ============================================================================
test('1. schedule.relative_delay is removed from both backend and frontend SUPPORTED_TIME_TRIGGERS', () => {
  const backendKeys = BACKEND_TIME_TRIGGERS.map((t) => t.key);
  const frontendKeys = FRONTEND_TIME_TRIGGERS.map((t) => t.key);

  assert.ok(!backendKeys.includes('schedule.relative_delay' as any));
  assert.ok(!frontendKeys.includes('schedule.relative_delay' as any));

  // Ensure remaining schedule triggers are preserved
  for (const expected of ['schedule.datetime', 'schedule.daily', 'schedule.weekly', 'schedule.monthly']) {
    assert.ok(backendKeys.includes(expected as any));
    assert.ok(frontendKeys.includes(expected as any));
  }
});

// ============================================================================
// 2. getTriggerMeta: Reclassified as unsupported root trigger
// ============================================================================
test('2. getTriggerMeta reclassifies schedule.relative_delay with clear instructions', () => {
  const meta = getTriggerMeta('schedule.relative_delay');
  assert.equal(meta.key, 'schedule.relative_delay');
  assert.ok(meta.label.toLowerCase().includes('unsupported root trigger'));
  assert.ok(meta.executionNote.includes('in-workflow Delay step node'));
  assert.equal(meta.autoEmittedByBackend, false);
});

// ============================================================================
// 3. validateWorkflowDefinition: Blocks schedule.relative_delay root trigger
// ============================================================================
test('3. validateWorkflowDefinition rejects workflows with schedule.relative_delay trigger node', () => {
  const invalidGraph: { nodes: WorkflowNode[]; edges: WorkflowEdge[] } = {
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Relative Delay Trigger',
        position: { x: 80, y: 120 },
        config: { triggerEvent: 'schedule.relative_delay', triggerType: 'schedule' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Create Task',
        position: { x: 360, y: 120 },
        config: { actionType: 'create_task', taskTitle: 'Test' },
      },
    ],
    edges: [{ id: 'e1', source: 'node_trig_1', target: 'node_act_1' }],
  };

  const result = validateWorkflowDefinition(invalidGraph.nodes, invalidGraph.edges);
  assert.equal(result.valid, false);
  assert.ok(
    result.errors.some((e) =>
      e.includes("Trigger 'schedule.relative_delay' is unsupported as a standalone root trigger")
    )
  );
});

// ============================================================================
// 4. validateWorkflowDraftClient: Blocks schedule.relative_delay on client
// ============================================================================
test('4. validateWorkflowDraftClient rejects workflows with schedule.relative_delay trigger node', () => {
  const draft = {
    name: 'Draft with relative delay',
    triggerEvent: 'schedule.relative_delay',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger' as const,
        label: 'Relative Delay Trigger',
        position: { x: 80, y: 120 },
        config: { triggerEvent: 'schedule.relative_delay' },
      },
      {
        id: 'node_act_1',
        type: 'action' as const,
        label: 'Create Task',
        position: { x: 360, y: 120 },
        config: { actionType: 'create_task', taskTitle: 'Test' },
      },
    ],
    edges: [{ id: 'e1', source: 'node_trig_1', target: 'node_act_1' }],
  };

  const result = validateWorkflowDraftClient(draft);
  assert.equal(result.valid, false);
  assert.ok(
    result.errors.some((e) =>
      e.includes("Trigger 'schedule.relative_delay' is unsupported as a standalone root trigger")
    )
  );
});

// ============================================================================
// 5. createOrUpdateWorkflow: Cannot be created as an active workflow
// ============================================================================
test('5. createOrUpdateWorkflow prevents activating workflow with schedule.relative_delay', async () => {
  await cleanTestTables();

  const invalidNodes: WorkflowNode[] = [
    {
      id: 'node_trig_1',
      type: 'trigger',
      label: 'Relative Delay Trigger',
      position: { x: 80, y: 120 },
      config: { triggerEvent: 'schedule.relative_delay' },
    },
    {
      id: 'node_act_1',
      type: 'action',
      label: 'Notification',
      position: { x: 360, y: 120 },
      config: { actionType: 'create_notification', messageTemplate: 'Test' },
    },
  ];
  const invalidEdges: WorkflowEdge[] = [{ id: 'e1', source: 'node_trig_1', target: 'node_act_1' }];

  await assert.rejects(
    async () => {
      await createOrUpdateWorkflow(orgId, userId, 'cleanup.owner@nexora-phase4e3b13a.test', {
        name: 'Active Relative Delay Workflow',
        triggerEvent: 'schedule.relative_delay',
        status: 'active',
        isActive: true,
        nodes: invalidNodes,
        edges: invalidEdges,
      });
    },
    (err: any) => {
      assert.equal(err.code, 'INVALID_WORKFLOW_GRAPH');
      assert.ok(err.message.includes('unsupported as a standalone root trigger'));
      return true;
    }
  );
});

// ============================================================================
// 6. setWorkflowLifecycleStatus: Cannot activate draft with schedule.relative_delay
// ============================================================================
test('6. setWorkflowLifecycleStatus blocks transitioning schedule.relative_delay workflow to active', async () => {
  await cleanTestTables();

  const draftNodes: WorkflowNode[] = [
    {
      id: 'node_trig_1',
      type: 'trigger',
      label: 'Relative Delay Trigger',
      position: { x: 80, y: 120 },
      config: { triggerEvent: 'schedule.relative_delay' },
    },
    {
      id: 'node_act_1',
      type: 'action',
      label: 'Notification',
      position: { x: 360, y: 120 },
      config: { actionType: 'create_notification', messageTemplate: 'Test' },
    },
  ];
  const draftEdges: WorkflowEdge[] = [{ id: 'e1', source: 'node_trig_1', target: 'node_act_1' }];

  // Allowed to save as draft
  const { workflow } = await createOrUpdateWorkflow(orgId, userId, 'cleanup.owner@nexora-phase4e3b13a.test', {
    name: 'Draft Relative Delay',
    triggerEvent: 'schedule.relative_delay',
    status: 'draft',
    isActive: false,
    nodes: draftNodes,
    edges: draftEdges,
  });
  assert.equal(workflow.status, 'draft');
  assert.equal(workflow.isActive, false);

  // Attempting to activate must fail
  await assert.rejects(
    async () => {
      await setWorkflowLifecycleStatus(orgId, userId, 'cleanup.owner@nexora-phase4e3b13a.test', workflow.id, 'active');
    },
    (err: any) => {
      assert.equal(err.code, 'INVALID_WORKFLOW_GRAPH');
      assert.ok(err.message.includes('unsupported as a standalone root trigger'));
      return true;
    }
  );
});

// ============================================================================
// 7. computeInitialScheduleNextRunAt: Rejects schedule.relative_delay
// ============================================================================
test('7. computeInitialScheduleNextRunAt returns invalid for relative_delay', () => {
  const result = computeInitialScheduleNextRunAt({
    scheduleType: 'relative_delay',
    eventType: 'schedule.relative_delay',
    isActive: true,
  });
  assert.equal(result.valid, false);
  assert.equal(result.nextRunAt, null);
  assert.equal(result.reason, 'UNSUPPORTED_SCHEDULE_TYPE');
});

// ============================================================================
// 8. Legacy saved active trigger: Safely deactivated on worker tick without loops
// ============================================================================
test('8. evaluateDueScheduleTriggers deactivates legacy persisted active relative_delay trigger safely', async () => {
  await cleanTestTables();

  // Create a minimal placeholder workflow
  const [wf] = await db
    .insert(automationWorkflows)
    .values({
      organizationId: orgId,
      name: 'Legacy Relative Delay',
      triggerEvent: 'schedule.relative_delay',
      actionSummary: 'Legacy test',
      status: 'active',
      isActive: true,
      currentVersion: 1,
      nodesJson: '[]',
      edgesJson: '[]',
    })
    .returning();

  const dueTime = new Date(Date.now() - 60_000);

  // Directly insert a legacy active trigger row simulating old DB state
  const [legacyTrig] = await db
    .insert(automationTriggers)
    .values({
      organizationId: orgId,
      workflowId: wf.id,
      triggerType: 'schedule',
      eventType: 'schedule.relative_delay',
      scheduleType: 'relative_delay',
      nextRunAt: dueTime,
      isActive: true,
    })
    .returning();

  // Evaluate due triggers: must safely neutralize and deactivate
  const summary = await evaluateDueScheduleTriggers({
    nowFn: () => Date.now(),
  });

  assert.equal(summary.evaluatedCount, 1);
  assert.equal(summary.enqueuedCount, 0);
  assert.equal(summary.inactiveSkippedCount, 1);

  // Check that the trigger has been set to isActive = false, nextRunAt = null in DB
  const [updatedTrig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.id, legacyTrig.id));
  assert.equal(updatedTrig.isActive, false);
  assert.equal(updatedTrig.nextRunAt, null);

  // Check that audit log was recorded
  const logs = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgId),
        eq(auditLogs.action, 'automation.schedule.unsupported_deactivated')
      )
    );
  assert.ok(logs.length >= 1);

  // Subsequent tick skips it completely (evaluatedCount = 0)
  const repeatSummary = await evaluateDueScheduleTriggers({
    nowFn: () => Date.now(),
  });
  assert.equal(repeatSummary.evaluatedCount, 0);
  assert.equal(repeatSummary.enqueuedCount, 0);
});

// ============================================================================
// 9. Supported schedule triggers (datetime, daily, weekly, monthly) remain functional
// ============================================================================
test('9. Supported schedule triggers remain valid and functional', () => {
  const dtCalc = computeInitialScheduleNextRunAt({
    scheduleType: 'datetime',
    eventType: 'schedule.datetime',
    configJson: { runAt: new Date(Date.now() + 3600_000).toISOString() },
    organizationTimezone: 'UTC',
    isActive: true,
  });
  assert.equal(dtCalc.valid, true);
  assert.ok(dtCalc.nextRunAt instanceof Date);

  const dailyCalc = computeInitialScheduleNextRunAt({
    scheduleType: 'daily',
    eventType: 'schedule.daily',
    configJson: { time: '09:00' },
    organizationTimezone: 'UTC',
    isActive: true,
  });
  assert.equal(dailyCalc.valid, true);
  assert.ok(dailyCalc.nextRunAt instanceof Date);
});

// ============================================================================
// 10. Canonical in-workflow delay node remains valid
// ============================================================================
test('10. In-workflow delay node (node.type === "delay") remains valid and supported', () => {
  const validDelayWorkflow: { nodes: WorkflowNode[]; edges: WorkflowEdge[] } = {
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Customer Created',
        position: { x: 80, y: 120 },
        config: { triggerEvent: 'customer.created', triggerType: 'event' },
      },
      {
        id: 'node_delay_1',
        type: 'delay',
        label: 'Wait 15 Minutes',
        position: { x: 280, y: 120 },
        config: { delayMinutes: 15, delaySeconds: 0, delayUnit: 'minutes', delayValue: 15 },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Send Welcome Notification',
        position: { x: 480, y: 120 },
        config: { actionType: 'create_notification', messageTemplate: 'Welcome!' },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 680, y: 120 },
        config: { completionStatus: 'completed' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_delay_1' },
      { id: 'e2', source: 'node_delay_1', target: 'node_act_1' },
      { id: 'e3', source: 'node_act_1', target: 'node_comp_1' },
    ],
  };

  const backendResult = validateWorkflowDefinition(validDelayWorkflow.nodes, validDelayWorkflow.edges);
  assert.equal(backendResult.valid, true);
  assert.equal(backendResult.errors.length, 0);

  const clientResult = validateWorkflowDraftClient({
    name: 'Customer Followup with Delay',
    triggerEvent: 'customer.created',
    nodes: validDelayWorkflow.nodes as any,
    edges: validDelayWorkflow.edges,
  });
  assert.equal(clientResult.valid, true);
  assert.equal(clientResult.errors.length, 0);
});

// ============================================================================
// 11. publishBusinessEvent blocks schedule.relative_delay execution
// ============================================================================
test('11. publishBusinessEvent rejects schedule.relative_delay even if legacy active workflow exists without triggers', async () => {
  await cleanTestTables();

  await db.insert(automationWorkflows).values({
    organizationId: orgId,
    name: 'Legacy Active Relative Delay No Trigger Row',
    triggerEvent: 'schedule.relative_delay',
    actionSummary: 'Legacy',
    status: 'active',
    isActive: true,
    currentVersion: 1,
    nodesJson: '[]',
    edgesJson: '[]',
  });

  const pubResult = await publishBusinessEvent({
    organizationId: orgId,
    eventType: 'schedule.relative_delay',
    sourceId: 'legacy-test-1',
    payload: { id: 1 },
    executeImmediately: true,
  });

  assert.equal(pubResult.triggeredCount, 0);
  assert.equal(pubResult.skippedReason, 'UNSUPPORTED_TRIGGER_TYPE');
  assert.deepEqual(pubResult.executionIds, []);

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgId));
  assert.equal(execs.length, 0);
});

// ============================================================================
// 12. Legacy empty-nodes activation blocked when triggerEvent is schedule.relative_delay
// ============================================================================
test('12. createOrUpdateWorkflow blocks legacy empty-nodes activation for schedule.relative_delay', async () => {
  await cleanTestTables();

  await assert.rejects(
    async () => {
      await createOrUpdateWorkflow(orgId, userId, 'cleanup.owner@nexora-phase4e3b13a.test', {
        name: 'Legacy Empty Nodes Relative Delay',
        triggerEvent: 'schedule.relative_delay',
        status: 'active',
        isActive: true,
        nodes: [],
        edges: [],
      });
    },
    (err: any) => {
      assert.equal(err.code, 'INVALID_WORKFLOW_GRAPH');
      assert.ok(err.message.includes('unsupported as a standalone root trigger'));
      return true;
    }
  );
});

