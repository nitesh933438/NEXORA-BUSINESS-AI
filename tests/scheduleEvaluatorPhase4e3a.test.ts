import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, asc, eq } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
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
  buildLockDueTriggerSql,
  computeInitialScheduleNextRunAt,
  computeNextOccurrenceAfter,
  evaluateDueScheduleTriggers,
  parseTriggerScheduleSpec,
  zonedWallClockToUtcDate,
} from '../src/db/automationScheduleEvaluator.ts';
import {
  createOrUpdateWorkflow,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  setWorkflowLifecycleStatus,
  WORKER_HEARTBEAT_SETTINGS_KEY,
  type WorkflowEdge,
  type WorkflowNode,
} from '../src/db/phase7AutomationEngine.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3a-org-a': {
    uid: 'phase4e3a-owner-a-uid',
    email: 'owner.a@nexora-phase4e3a.test',
    name: 'Phase 4E3A Owner A',
  },
  'token-4e3a-org-b': {
    uid: 'phase4e3a-owner-b-uid',
    email: 'owner.b@nexora-phase4e3a.test',
    name: 'Phase 4E3A Owner B',
  },
};

async function cleanScheduleTestTables() {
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
  await db.update(organizations).set({ timezone: 'UTC', isSuspended: false });
  resetWorkerShutdownForTesting();
}

function buildScheduleWorkflowNodes(
  triggerEvent: 'schedule.datetime' | 'schedule.daily' | 'schedule.weekly' | 'schedule.monthly',
  triggerConfig: Record<string, any>,
  taskTitle = 'Scheduled Followup'
): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  return {
    nodes: [
      {
        id: 'tr1',
        type: 'trigger',
        label: 'Schedule Trigger',
        config: {
          triggerEvent,
          triggerType: 'schedule',
          scheduleType: triggerEvent.replace('schedule.', ''),
          ...triggerConfig,
        },
        position: { x: 80, y: 120 },
      },
      {
        id: 'act1',
        type: 'action',
        label: 'Create Task',
        config: {
          actionType: 'create_task',
          taskTitle,
        },
        position: { x: 360, y: 120 },
      },
    ],
    edges: [{ id: 'e1', source: 'tr1', target: 'act1' }],
  };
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
    headers: { Authorization: 'Bearer token-4e3a-org-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3a-org-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  await cleanScheduleTestTables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1. schedule.datetime due vs not due + disables trigger after firing
// ============================================================================
test('Phase 4E-3A #1: schedule.datetime respects due time and disables trigger after single firing', async () => {
  await cleanScheduleTestTables();
  const targetAt = new Date('2026-06-15T10:30:00.000Z');
  const { nodes, edges } = buildScheduleWorkflowNodes(
    'schedule.datetime',
    { runAt: targetAt.toISOString() },
    'One-time Scheduled Task'
  );

  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Datetime One-Shot',
    triggerEvent: 'schedule.datetime',
    actionSummary: 'Create task once',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });

  const [trigBefore] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.workflowId, workflow.id));
  assert.ok(trigBefore);
  assert.equal(trigBefore.isActive, true);
  assert.equal(trigBefore.nextRunAt?.toISOString(), targetAt.toISOString());

  // Evaluate BEFORE targetAt -> not due
  const earlySummary = await evaluateDueScheduleTriggers({
    nowFn: () => targetAt.getTime() - 10_000,
  });
  assert.equal(earlySummary.enqueuedCount, 0);

  // Evaluate AT targetAt -> due, fires once, disables trigger
  const dueSummary = await evaluateDueScheduleTriggers({
    nowFn: () => targetAt.getTime() + 5_000,
  });
  assert.equal(dueSummary.evaluatedCount, 1);
  assert.equal(dueSummary.enqueuedCount, 1);

  const [trigAfter] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.id, trigBefore.id));
  assert.equal(trigAfter.isActive, false);
  assert.equal(trigAfter.nextRunAt, null);
  assert.ok(trigAfter.lastTriggeredAt instanceof Date);

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.workflowId, workflow.id));
  assert.equal(execs.length, 1);
  assert.equal(execs[0].idempotencyKey, `sched:trig:${trigBefore.id}:at:${targetAt.toISOString()}`);

  // Subsequent tick never re-fires one-time trigger
  const repeatSummary = await evaluateDueScheduleTriggers({
    nowFn: () => targetAt.getTime() + 120_000,
  });
  assert.equal(repeatSummary.enqueuedCount, 0);
});

// ============================================================================
// 2. schedule.daily next run calculation (before & after wall time + cron)
// ============================================================================
test('Phase 4E-3A #2: schedule.daily computes next occurrence before/after wall time and via cron', async () => {
  await cleanScheduleTestTables();

  const dailySpec = parseTriggerScheduleSpec({
    scheduleType: 'daily',
    configJson: { time: '09:30' },
    organizationTimezone: 'UTC',
  });
  assert.equal(dailySpec.valid, true);
  if (!dailySpec.valid) throw new Error('Expected valid daily spec');

  // Before 09:30 -> today 09:30
  const nextSameDay = computeNextOccurrenceAfter(dailySpec, new Date('2026-07-01T08:00:00.000Z'));
  assert.equal(nextSameDay?.toISOString(), '2026-07-01T09:30:00.000Z');

  // At or after 09:30 -> tomorrow 09:30
  const nextDay = computeNextOccurrenceAfter(dailySpec, new Date('2026-07-01T09:30:00.000Z'));
  assert.equal(nextDay?.toISOString(), '2026-07-02T09:30:00.000Z');

  // Cron variant end-to-end
  const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', {
    scheduleCron: '15 14 * * *',
  });
  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Daily Digest Cron',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Daily task',
    status: 'active',
    isActive: true,
    scheduleCron: '15 14 * * *',
    nodes,
    edges,
  });

  const dueAt = new Date('2026-07-10T14:15:00.000Z');
  await db
    .update(automationTriggers)
    .set({ nextRunAt: dueAt })
    .where(eq(automationTriggers.workflowId, workflow.id));

  const res = await evaluateDueScheduleTriggers({
    nowFn: () => dueAt.getTime() + 1_000,
  });
  assert.equal(res.enqueuedCount, 1);

  const [trig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.workflowId, workflow.id));
  assert.equal(trig.isActive, true);
  assert.equal(trig.nextRunAt?.toISOString(), '2026-07-11T14:15:00.000Z');
});

// ============================================================================
// 3. schedule.weekly next run calculation (single, multi-day, cron range, wrap)
// ============================================================================
test('Phase 4E-3A #3: schedule.weekly computes single-day, multi-day, cron ranges, and week wrap', () => {
  // Multi-day Mon/Wed/Fri at 08:00 UTC
  const multiSpec = parseTriggerScheduleSpec({
    scheduleType: 'weekly',
    configJson: { daysOfWeek: ['Mon', 'Wed', 'Fri'], time: '08:00' },
    organizationTimezone: 'UTC',
  });
  assert.equal(multiSpec.valid, true);
  if (!multiSpec.valid) throw new Error('Expected valid multi-day weekly spec');

  // 2026-07-01 is Wednesday. Evaluating at Wed 09:00 -> Friday 2026-07-03 08:00
  const nextFri = computeNextOccurrenceAfter(multiSpec, new Date('2026-07-01T09:00:00.000Z'));
  assert.equal(nextFri?.toISOString(), '2026-07-03T08:00:00.000Z');

  // Evaluating on Saturday 2026-07-04 -> wraps to Monday 2026-07-06 08:00
  const wrapMon = computeNextOccurrenceAfter(multiSpec, new Date('2026-07-04T12:00:00.000Z'));
  assert.equal(wrapMon?.toISOString(), '2026-07-06T08:00:00.000Z');

  // Cron weekday range Mon-Fri 0 9 * * 1-5 on Friday evening -> Monday 09:00
  const cronWeekly = parseTriggerScheduleSpec({
    scheduleType: 'weekly',
    cronExpression: '0 9 * * 1-5',
    organizationTimezone: 'UTC',
  });
  assert.equal(cronWeekly.valid, true);
  if (!cronWeekly.valid) throw new Error('Expected valid weekly cron');

  const friEveningToMon = computeNextOccurrenceAfter(cronWeekly, new Date('2026-07-03T18:00:00.000Z'));
  assert.equal(friEveningToMon?.toISOString(), '2026-07-06T09:00:00.000Z');
});

// ============================================================================
// 4. schedule.monthly edge cases (31->30/28, leap Feb 29, skip, last, Dec->Jan)
// ============================================================================
test('Phase 4E-3A #4: schedule.monthly handles month-end clamping, leap-year Feb 29, skip, last, and year rollover', () => {
  // Day 31 with clamp policy
  const day31Clamp = parseTriggerScheduleSpec({
    scheduleType: 'monthly',
    configJson: { dayOfMonth: 31, time: '10:00', monthEndPolicy: 'clamp' },
    organizationTimezone: 'UTC',
  });
  assert.equal(day31Clamp.valid, true);
  if (!day31Clamp.valid) throw new Error('Expected valid monthly clamp spec');

  // Jan 31 2025 10:00 -> Feb 28 2025 10:00 (non-leap year)
  const janToFebNonLeap = computeNextOccurrenceAfter(day31Clamp, new Date('2025-01-31T10:00:00.000Z'));
  assert.equal(janToFebNonLeap?.toISOString(), '2025-02-28T10:00:00.000Z');

  // Feb 28 2025 10:00 -> Mar 31 2025 10:00 -> Apr 30 2025 10:00
  const febToMar = computeNextOccurrenceAfter(day31Clamp, new Date('2025-02-28T10:00:00.000Z'));
  assert.equal(febToMar?.toISOString(), '2025-03-31T10:00:00.000Z');
  const marToApr = computeNextOccurrenceAfter(day31Clamp, new Date('2025-03-31T10:00:00.000Z'));
  assert.equal(marToApr?.toISOString(), '2025-04-30T10:00:00.000Z');

  // Dec 31 2025 10:00 -> Jan 31 2026 10:00
  const decToJan = computeNextOccurrenceAfter(day31Clamp, new Date('2025-12-31T10:00:00.000Z'));
  assert.equal(decToJan?.toISOString(), '2026-01-31T10:00:00.000Z');

  // Leap year Feb 29 (2024)
  const day29 = parseTriggerScheduleSpec({
    scheduleType: 'monthly',
    configJson: { dayOfMonth: 29, time: '12:00' },
    organizationTimezone: 'UTC',
  });
  assert.equal(day29.valid, true);
  if (!day29.valid) throw new Error('Expected valid day 29 spec');
  const leapFeb = computeNextOccurrenceAfter(day29, new Date('2024-01-29T12:00:00.000Z'));
  assert.equal(leapFeb?.toISOString(), '2024-02-29T12:00:00.000Z');

  // Day 31 with skip policy skips Feb & Apr
  const day31Skip = parseTriggerScheduleSpec({
    scheduleType: 'monthly',
    configJson: { dayOfMonth: 31, time: '10:00', monthEndPolicy: 'skip' },
    organizationTimezone: 'UTC',
  });
  assert.equal(day31Skip.valid, true);
  if (!day31Skip.valid) throw new Error('Expected valid skip spec');
  const skipFeb = computeNextOccurrenceAfter(day31Skip, new Date('2025-01-31T10:00:00.000Z'));
  assert.equal(skipFeb?.toISOString(), '2025-03-31T10:00:00.000Z');

  // Last day of month ('L' / 'last')
  const lastDaySpec = parseTriggerScheduleSpec({
    scheduleType: 'monthly',
    cronExpression: '45 23 L * *',
    organizationTimezone: 'UTC',
  });
  assert.equal(lastDaySpec.valid, true);
  if (!lastDaySpec.valid) throw new Error('Expected valid L monthly spec');
  const febLastLeap = computeNextOccurrenceAfter(lastDaySpec, new Date('2024-02-01T00:00:00.000Z'));
  assert.equal(febLastLeap?.toISOString(), '2024-02-29T23:45:00.000Z');
});

// ============================================================================
// 5. Timezone handling (Asia/Kolkata, America/New_York DST, invalid tz rejected)
// ============================================================================
test('Phase 4E-3A #5: Respects IANA timezones & DST transitions and rejects invalid timezones without silent UTC default', async () => {
  await cleanScheduleTestTables();

  // Asia/Kolkata (+05:30): 09:00 IST = 03:30 UTC
  const kolkataSpec = parseTriggerScheduleSpec({
    scheduleType: 'daily',
    configJson: { time: '09:00', timezone: 'Asia/Kolkata' },
  });
  assert.equal(kolkataSpec.valid, true);
  if (!kolkataSpec.valid) throw new Error('Expected valid Asia/Kolkata spec');
  const nextIst = computeNextOccurrenceAfter(kolkataSpec, new Date('2026-05-01T02:00:00.000Z'));
  assert.equal(nextIst?.toISOString(), '2026-05-01T03:30:00.000Z');

  // America/New_York DST check:
  // Winter (EST, UTC-5): 2026-01-15 09:00 EST = 14:00 UTC
  // Summer (EDT, UTC-4): 2026-07-15 09:00 EDT = 13:00 UTC
  const nyWinter = zonedWallClockToUtcDate(
    { year: 2026, month: 1, day: 15, hour: 9, minute: 0, second: 0 },
    'America/New_York'
  );
  const nySummer = zonedWallClockToUtcDate(
    { year: 2026, month: 7, day: 15, hour: 9, minute: 0, second: 0 },
    'America/New_York'
  );
  assert.equal(nyWinter.toISOString(), '2026-01-15T14:00:00.000Z');
  assert.equal(nySummer.toISOString(), '2026-07-15T13:00:00.000Z');

  // Invalid timezone is rejected explicitly — never silently falls back to UTC
  const badTzSpec = parseTriggerScheduleSpec({
    scheduleType: 'daily',
    configJson: { time: '09:00', timezone: 'Mars/Olympus_Mons' },
    organizationTimezone: 'UTC',
  });
  assert.equal(badTzSpec.valid, false);
  if (!badTzSpec.valid) {
    assert.equal(badTzSpec.reason, 'INVALID_TIMEZONE');
  }

  // Empty organization timezone with no trigger timezone is rejected — never invented silently
  const missingOrgTz = parseTriggerScheduleSpec({
    scheduleType: 'daily',
    configJson: { time: '09:00' },
    organizationTimezone: '',
  });
  assert.equal(missingOrgTz.valid, false);
  if (!missingOrgTz.valid) {
    assert.equal(missingOrgTz.reason, 'INVALID_ORGANIZATION_TIMEZONE');
  }
});

// ============================================================================
// 6. Invalid/incomplete schedules quarantined + audited without spinning loops
// ============================================================================
test('Phase 4E-3A #6: Invalid or incomplete due schedules are disabled, cleared from nextRunAt, and audited safely', async () => {
  await cleanScheduleTestTables();

  const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', { time: '09:00' });
  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Broken Schedule Target',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Create task',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });

  // Corrupt trigger config in DB (e.g. legacy bad config / Feb 30 / invalid cron)
  const pastDue = new Date('2026-05-01T10:00:00.000Z');
  await db
    .update(automationTriggers)
    .set({
      scheduleType: 'daily',
      cronExpression: '99 25 * * *', // Invalid minute & hour
      configJson: JSON.stringify({}),
      nextRunAt: pastDue,
      isActive: true,
    })
    .where(eq(automationTriggers.workflowId, workflow.id));

  // Feb 30 in datetime spec must also fail validation
  const feb30Check = parseTriggerScheduleSpec({
    scheduleType: 'datetime',
    configJson: { runAt: '2026-02-30T10:00:00Z' },
    organizationTimezone: 'UTC',
  });
  assert.equal(feb30Check.valid, false);

  const tick1 = await evaluateDueScheduleTriggers({
    nowFn: () => pastDue.getTime() + 5_000,
  });
  assert.equal(tick1.evaluatedCount, 1);
  assert.equal(tick1.invalidCount, 1);
  assert.equal(tick1.enqueuedCount, 0);

  const [quarantined] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.workflowId, workflow.id));
  assert.equal(quarantined.isActive, false);
  assert.equal(quarantined.nextRunAt, null);

  const audits = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.organizationId, orgAId), eq(auditLogs.action, 'automation.schedule.invalid')));
  assert.equal(audits.length, 1);

  // Second tick sees zero active/due invalid schedules (no infinite tight loop)
  const tick2 = await evaluateDueScheduleTriggers({
    nowFn: () => pastDue.getTime() + 60_000,
  });
  assert.equal(tick2.evaluatedCount, 0);
  assert.equal(tick2.invalidCount, 0);
});

// ============================================================================
// 7. Inactive triggers & paused/draft workflows ignored + lifecycle sync
// ============================================================================
test('Phase 4E-3A #7: Inactive triggers & paused/draft workflows are ignored and trigger nextRunAt syncs on pause/reactivate', async () => {
  await cleanScheduleTestTables();

  const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', { time: '11:00' });
  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Lifecycle Sync Workflow',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Create task',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });

  // Pause via lifecycle helper -> trigger deactivated & nextRunAt cleared
  await setWorkflowLifecycleStatus(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', workflow.id, 'paused');
  const [pausedTrig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.workflowId, workflow.id));
  assert.equal(pausedTrig.isActive, false);
  assert.equal(pausedTrig.nextRunAt, null);

  // Even if a stale trigger row stayed isActive=true while workflow is paused, evaluator ignores & deactivates it
  const dueAt = new Date('2026-05-10T11:00:00.000Z');
  await db
    .update(automationTriggers)
    .set({ isActive: true, nextRunAt: dueAt })
    .where(eq(automationTriggers.id, pausedTrig.id));

  const pausedEval = await evaluateDueScheduleTriggers({
    nowFn: () => dueAt.getTime() + 1_000,
  });
  assert.equal(pausedEval.enqueuedCount, 0);
  assert.equal(pausedEval.inactiveSkippedCount, 1);

  const [cleanedTrig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.id, pausedTrig.id));
  assert.equal(cleanedTrig.isActive, false);

  // Reactivating restores active trigger and computes nextRunAt
  await setWorkflowLifecycleStatus(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', workflow.id, 'active');
  const [reactivatedTrig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.id, pausedTrig.id));
  assert.equal(reactivatedTrig.isActive, true);
  assert.ok(reactivatedTrig.nextRunAt instanceof Date);
});

// ============================================================================
// 8. Bounded trigger evaluation (maxTriggers cap)
// ============================================================================
test('Phase 4E-3A #8: Schedule evaluation is strictly bounded by maxTriggers per tick', async () => {
  await cleanScheduleTestTables();
  const dueBase = new Date('2026-05-01T08:00:00.000Z');

  const wfIds: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', { time: '08:00' }, `Bounded #${i}`);
    const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
      name: `Bounded Schedule ${i}`,
      triggerEvent: 'schedule.daily',
      actionSummary: 'Bounded test',
      status: 'active',
      isActive: true,
      nodes,
      edges,
    });
    wfIds.push(workflow.id);
    await db
      .update(automationTriggers)
      .set({ nextRunAt: new Date(dueBase.getTime() + i * 1_000), isActive: true })
      .where(eq(automationTriggers.workflowId, workflow.id));
  }

  const evalNow = dueBase.getTime() + 60_000;
  const tick1 = await evaluateDueScheduleTriggers({
    maxTriggers: 2,
    nowFn: () => evalNow,
  });
  assert.equal(tick1.evaluatedCount, 2);
  assert.equal(tick1.enqueuedCount, 2);

  // Remaining 2 are picked up cleanly on tick 2
  const tick2 = await evaluateDueScheduleTriggers({
    maxTriggers: 2,
    nowFn: () => evalNow + 1_000,
  });
  assert.equal(tick2.evaluatedCount, 2);
  assert.equal(tick2.enqueuedCount, 2);

  const allExecs = await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(allExecs.length, 4);
});

// ============================================================================
// 9 & 10. Concurrent ticks (FOR UPDATE SKIP LOCKED) & overlapping evaluations
// ============================================================================
test('Phase 4E-3A #9-10: Lock SQL uses FOR UPDATE SKIP LOCKED and concurrent/overlapping evaluations never duplicate executions', async () => {
  await cleanScheduleTestTables();

  const dialect = new PgDialect();
  const lockSql = buildLockDueTriggerSql({ triggerId: 42, cutoffRunAt: new Date('2026-05-01T09:00:00.000Z') });
  const compiled = dialect.sqlToQuery(lockSql);
  assert.ok(
    compiled.sql.includes('FOR UPDATE SKIP LOCKED'),
    `Expected FOR UPDATE SKIP LOCKED in trigger lock SQL, got: ${compiled.sql}`
  );

  const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', { time: '09:00' }, 'Concurrent Safe Task');
  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Concurrent Schedule Workflow',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Concurrent safe',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });

  const dueAt = new Date('2026-05-05T09:00:00.000Z');
  await db
    .update(automationTriggers)
    .set({ nextRunAt: dueAt, isActive: true })
    .where(eq(automationTriggers.workflowId, workflow.id));

  const evalNow = dueAt.getTime() + 2_000;
  const [res1, res2, res3] = await Promise.all([
    evaluateDueScheduleTriggers({ nowFn: () => evalNow }),
    evaluateDueScheduleTriggers({ nowFn: () => evalNow }),
    evaluateDueScheduleTriggers({ nowFn: () => evalNow }),
  ]);

  const totalEnqueued = res1.enqueuedCount + res2.enqueuedCount + res3.enqueuedCount;
  assert.equal(totalEnqueued, 1, 'Exactly one concurrent evaluator call should enqueue the due occurrence');

  // Overlapping immediate re-evaluation produces 0 enqueues
  const followUp = await evaluateDueScheduleTriggers({ nowFn: () => evalNow + 500 });
  assert.equal(followUp.enqueuedCount, 0);

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.workflowId, workflow.id));
  const jobs = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.workflowId, workflow.id));
  assert.equal(execs.length, 1);
  assert.equal(jobs.length, 1);
});

// ============================================================================
// 11 & 12. Duplicate idempotency + crash after enqueue / before trigger update
// ============================================================================
test('Phase 4E-3A #11-12: Protects against duplicate enqueue and recovers atomically when trigger update fails or partial execution pre-exists', async () => {
  await cleanScheduleTestTables();

  const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', { time: '10:00' });
  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Crash Safe Schedule',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Crash safety',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });

  const dueAt = new Date('2026-05-06T10:00:00.000Z');
  const [trig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.workflowId, workflow.id));

  await db
    .update(automationTriggers)
    .set({ nextRunAt: dueAt, isActive: true })
    .where(eq(automationTriggers.id, trig.id));

  // Case A: Simulated failure AFTER enqueue insert BEFORE trigger update -> full tx rollback
  await assert.rejects(
    () =>
      evaluateDueScheduleTriggers({
        nowFn: () => dueAt.getTime() + 1_000,
        afterEnqueueBeforeTriggerUpdateHook: async () => {
          throw new Error('SIMULATED_TRIGGER_UPDATE_FAILURE');
        },
      }),
    /SIMULATED_TRIGGER_UPDATE_FAILURE/
  );

  // Trigger nextRunAt remained un-advanced AND zero orphan execution/job leaked
  const execsAfterRollback = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.workflowId, workflow.id));
  assert.equal(execsAfterRollback.length, 0);

  // Case B: Simulate already-committed execution for occurrenceAt while trigger.nextRunAt is still stale
  const occurrenceKey = `sched:trig:${trig.id}:at:${dueAt.toISOString()}`;
  await db.insert(automationExecutions).values({
    organizationId: orgAId,
    workflowId: workflow.id,
    workflowVersion: 1,
    triggerEvent: 'schedule.daily',
    status: 'completed',
    idempotencyKey: occurrenceKey,
    payloadJson: '{}',
  });

  const healSummary = await evaluateDueScheduleTriggers({
    nowFn: () => dueAt.getTime() + 2_000,
  });
  assert.equal(healSummary.enqueuedCount, 0);
  assert.equal(healSummary.duplicateSkippedCount, 1);

  const [healedTrig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.id, trig.id));
  assert.equal(healedTrig.nextRunAt?.toISOString(), '2026-05-07T10:00:00.000Z');

  const jobsCount = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.workflowId, workflow.id));
  assert.equal(jobsCount.length, 0, 'Must NOT enqueue duplicate job for already-recorded occurrence');
});

// ============================================================================
// 13. Tenant isolation + suspended org skip + sanitized HTTP summary
// ============================================================================
test('Phase 4E-3A #13: Preserves strict multi-tenant isolation, blocks cross-tenant mismatch & suspended orgs, and sanitizes tick response', async () => {
  await cleanScheduleTestTables();

  const wfADef = buildScheduleWorkflowNodes('schedule.daily', { time: '07:00' }, 'Org A Scheduled Task');
  const wfBDef = buildScheduleWorkflowNodes('schedule.daily', { time: '07:00' }, 'Org B Scheduled Task');

  const { workflow: wfA } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Org A Scheduled Workflow',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Org A task',
    status: 'active',
    isActive: true,
    nodes: wfADef.nodes,
    edges: wfADef.edges,
  });

  const { workflow: wfB } = await createOrUpdateWorkflow(orgBId, userBId, 'owner.b@nexora-phase4e3a.test', {
    name: 'Org B Scheduled Workflow',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Org B task',
    status: 'active',
    isActive: true,
    nodes: wfBDef.nodes,
    edges: wfBDef.edges,
  });

  const dueAt = new Date('2026-05-08T07:00:00.000Z');
  await db.update(automationTriggers).set({ nextRunAt: dueAt, isActive: true });

  // Suspend Org B -> only Org A should enqueue
  await db.update(organizations).set({ isSuspended: true }).where(eq(organizations.id, orgBId));

  // Cross-tenant tampered trigger belonging to Org A pointing to Org B's workflowId must NOT execute
  await db.insert(automationTriggers).values({
    organizationId: orgAId,
    workflowId: wfB.id, // cross-tenant mismatch!
    triggerType: 'schedule',
    eventType: 'schedule.daily',
    scheduleType: 'daily',
    nextRunAt: dueAt,
    configJson: JSON.stringify({ time: '07:00' }),
    isActive: true,
  });

  const summary = await evaluateDueScheduleTriggers({
    nowFn: () => dueAt.getTime() + 1_000,
  });
  assert.equal(summary.enqueuedCount, 1);

  const execsA = await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgAId));
  const execsB = await db.select().from(automationExecutions).where(eq(automationExecutions.organizationId, orgBId));
  assert.equal(execsA.length, 1);
  assert.equal(execsA[0].workflowId, wfA.id);
  assert.equal(execsB.length, 0);

  // Restore Org B & test sanitized HTTP /api/internal/worker/tick summary
  await db.update(organizations).set({ isSuspended: false }).where(eq(organizations.id, orgBId));
  const prevSecret = process.env.WORKER_CRON_SECRET;
  const secretValue = 'nexora-4e3a-http-secret';
  process.env.WORKER_CRON_SECRET = secretValue;
  try {
    const httpRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretValue}` },
    });
    assert.equal(httpRes.status, 200);
    const bodyText = await httpRes.text();
    assert.ok(!bodyText.includes('organizationId'));
    assert.ok(!bodyText.includes('workflowId'));
    assert.ok(!bodyText.includes('triggerId'));
    assert.ok(!bodyText.includes('payload'));
    assert.ok(!bodyText.includes(secretValue));
    const parsed = JSON.parse(bodyText);
    assert.deepEqual(
      Object.keys(parsed).sort(),
      ['durationMs', 'finishedAt', 'maintenance', 'queue', 'scheduleEvaluation', 'staleRecovery', 'startedAt', 'status']
    );
    assert.ok(parsed.scheduleEvaluation && typeof parsed.scheduleEvaluation.enqueuedCount === 'number');
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

// ============================================================================
// 14. Conservative missed-occurrence handling (no catch-up storm)
// ============================================================================
test('Phase 4E-3A #14: Missed recurring schedules fire ONCE and jump strictly past now without catch-up storms', async () => {
  await cleanScheduleTestTables();

  const { nodes, edges } = buildScheduleWorkflowNodes('schedule.daily', { time: '09:00' }, 'No Catchup Storm');
  const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
    name: 'Missed Daily Workflow',
    triggerEvent: 'schedule.daily',
    actionSummary: 'Conservative advance',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });

  // Trigger was due 5 days ago!
  const missedAt = new Date('2026-05-01T09:00:00.000Z');
  const nowAfter5Days = new Date('2026-05-06T12:00:00.000Z');
  await db
    .update(automationTriggers)
    .set({ nextRunAt: missedAt, isActive: true })
    .where(eq(automationTriggers.workflowId, workflow.id));

  const res = await evaluateDueScheduleTriggers({
    nowFn: () => nowAfter5Days.getTime(),
  });
  assert.equal(res.enqueuedCount, 1);

  const [trig] = await db
    .select()
    .from(automationTriggers)
    .where(eq(automationTriggers.workflowId, workflow.id));

  // Strictly > nowAfter5Days -> 2026-05-07T09:00:00.000Z (not May 2!)
  assert.equal(trig.nextRunAt?.toISOString(), '2026-05-07T09:00:00.000Z');

  // Re-running right away enqueues nothing
  const immediateNext = await evaluateDueScheduleTriggers({
    nowFn: () => nowAfter5Days.getTime() + 1_000,
  });
  assert.equal(immediateNext.enqueuedCount, 0);
});

// ============================================================================
// 15 & 16. Time budget compliance + end-to-end bounded tick queue execution
// ============================================================================
test('Phase 4E-3A #15-16: Schedule evaluation respects time budget and runBoundedWorkerTick executes due scheduled jobs boundedly', async () => {
  await cleanScheduleTestTables();

  const dueAt = new Date('2026-05-12T06:00:00.000Z');
  for (let i = 0; i < 3; i++) {
    const { nodes, edges } = buildScheduleWorkflowNodes(
      'schedule.daily',
      { time: '06:00' },
      `Scheduled E2E Task ${i}`
    );
    const { workflow } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3a.test', {
      name: `Budget E2E Schedule ${i}`,
      triggerEvent: 'schedule.daily',
      actionSummary: 'E2E Task',
      status: 'active',
      isActive: true,
      nodes,
      edges,
    });
    await db
      .update(automationTriggers)
      .set({ nextRunAt: new Date(dueAt.getTime() + i * 1_000), isActive: true })
      .where(eq(automationTriggers.workflowId, workflow.id));
  }

  // Test 15: Synthetic clock exhausting schedule budget after first trigger
  let clock = dueAt.getTime() + 10_000;
  let clockReads = 0;
  const budgetEval = await evaluateDueScheduleTriggers({
    maxTriggers: 10,
    maxDurationMs: 50,
    nowFn: () => {
      clockReads += 1;
      if (clockReads >= 4) {
        clock += 100; // exceed 50ms budget after initial read + first trigger
      }
      return clock;
    },
  });
  assert.equal(budgetEval.budgetExhausted, true);
  assert.ok(budgetEval.enqueuedCount >= 1 && budgetEval.enqueuedCount < 3);

  // Test 16: Full runBoundedWorkerTick evaluates remaining due schedules & executes jobs boundedly (maxJobs=2)
  const tickResult = await runBoundedWorkerTick({
    maxJobs: 2,
    maxDurationMs: 5_000,
    nowFn: () => dueAt.getTime() + 20_000,
  });
  assert.equal(tickResult.status, 'ok');
  assert.equal(tickResult.scheduleEvaluation.enqueuedCount, 3 - budgetEval.enqueuedCount);
  assert.equal(tickResult.queue.claimedCount, 2, 'Queue execution must stay bounded to maxJobs=2');
  assert.equal(tickResult.queue.completedCount, 2);

  // Follow-up bounded tick drains the 3rd scheduled job
  const tick2 = await runBoundedWorkerTick({
    maxJobs: 2,
    maxDurationMs: 5_000,
    nowFn: () => dueAt.getTime() + 25_000,
  });
  assert.equal(tick2.scheduleEvaluation.enqueuedCount, 0);
  assert.equal(tick2.queue.claimedCount, 1);
  assert.equal(tick2.queue.completedCount, 1);

  const createdTasks = await db
    .select()
    .from(tasks)
    .where(eq(tasks.organizationId, orgAId))
    .orderBy(asc(tasks.id));
  assert.equal(createdTasks.length, 3);
});
