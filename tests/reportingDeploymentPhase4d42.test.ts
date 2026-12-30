import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  notifications,
  organizationMemberships,
  organizations,
  platformSettings,
  reportExecutions,
  reportSchedules,
  users,
} from '../src/db/schema.ts';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import {
  beginWorkerShutdown,
  readWorkerHeartbeat,
  releaseWorkerLocksForShutdown,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
  WORKER_HEARTBEAT_STALE_MS,
} from '../src/db/phase7AutomationEngine.ts';
import {
  createReportScheduleWorkflow,
  evaluateDueReportSchedules,
  REPORT_STALE_EXECUTION_MS,
} from '../src/db/reportingWorkflows.ts';
import { runSystemHealthDiagnostics } from '../src/db/healthDiagnostics.ts';

let server: Server;
let baseUrl = '';
let orgId = 0;
let ownerUserId = 0;
let ownerEmail = 'owner.4d42@nexora.test';
const OWNER_TOKEN = 'token-owner-4d42';

async function bootstrapWorkspace() {
  const slug = `phase4d42-deploy-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const [owner] = await db
    .insert(users)
    .values({
      uid: `uid-4d42-owner-${Date.now()}`,
      email: ownerEmail,
      fullName: 'Phase 4D-4.2 Owner',
      isSuperAdmin: true,
    })
    .returning();
  ownerUserId = owner.id;

  const [org] = await db
    .insert(organizations)
    .values({
      name: 'Nexora 4D-4.2 Deployment Org',
      slug,
      industry: 'Technology',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    })
    .returning();
  orgId = org.id;

  await db.insert(organizationMemberships).values({
    organizationId: orgId,
    userId: ownerUserId,
    role: 'owner',
    status: 'active',
  });
}

async function cleanReportingState() {
  await db.delete(reportExecutions).where(eq(reportExecutions.organizationId, orgId));
  await db.delete(reportSchedules).where(eq(reportSchedules.organizationId, orgId));
  await db.delete(notifications).where(eq(notifications.organizationId, orgId));
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  resetWorkerShutdownForTesting();
}

test.before(async () => {
  process.env.NODE_ENV = 'test';
  await bootstrapWorkspace();

  setTokenVerifierForTesting(async (token) => {
    if (token === OWNER_TOKEN) {
      return { uid: `uid-4d42-owner-auth`, email: ownerEmail, name: 'Phase 4D-4.2 Owner' } as any;
    }
    throw new Error('Invalid token');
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
});

test.after(async () => {
  resetWorkerShutdownForTesting();
  setTokenVerifierForTesting(null);
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Phase 4D-4.2 #1: Authenticated POST /api/internal/worker/tick executes due scheduled reports and returns strictly sanitized metrics', async () => {
  await cleanReportingState();
  const prevSecret = process.env.WORKER_CRON_SECRET;

  try {
    // Create a due scheduled report
    const created = await createReportScheduleWorkflow(
      orgId,
      { userId: ownerUserId, userEmail: ownerEmail, effectiveRole: 'owner' },
      {
        name: '4D-4.2 Authenticated Tick Report',
        reportType: 'sales',
        category: 'sales',
        frequency: 'daily',
        scheduledTime: '09:00',
        timezone: 'Asia/Kolkata',
        exportFormat: 'csv',
        recipients: [{ userId: ownerUserId, email: ownerEmail }],
      }
    );

    const dueAt = new Date(Date.now() - 5 * 60_000);
    await db
      .update(reportSchedules)
      .set({ nextRunAt: dueAt })
      .where(eq(reportSchedules.id, created.id));

    // Unconfigured secret -> 503
    delete process.env.WORKER_CRON_SECRET;
    const unconfRes = await fetch(`${baseUrl}/api/internal/worker/tick`, { method: 'POST' });
    assert.equal(unconfRes.status, 503);

    // Configured secret -> reject missing/wrong/Firebase token & tenant override
    const testSecret = 'nexora-phase4d42-cron-secret-0123456789abcdef';
    process.env.WORKER_CRON_SECRET = testSecret;

    const missingRes = await fetch(`${baseUrl}/api/internal/worker/tick`, { method: 'POST' });
    assert.equal(missingRes.status, 401);

    const wrongRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-secret-token' },
    });
    assert.equal(wrongRes.status, 401);

    const tenantOverrideRes = await fetch(
      `${baseUrl}/api/internal/worker/tick?organizationId=${orgId}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${testSecret}` },
      }
    );
    assert.equal(tenantOverrideRes.status, 400);

    // Valid authenticated tick executes the due schedule
    const validRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testSecret}` },
    });
    assert.equal(validRes.status, 200);
    const body = await validRes.json();
    const rawBody = JSON.stringify(body);

    assert.equal(body.status, 'ok');
    assert.ok(body.scheduleEvaluation?.reportSchedules, 'Response must include scheduleEvaluation.reportSchedules metrics');
    assert.equal(body.scheduleEvaluation.reportSchedules.evaluatedCount, 1);
    assert.equal(body.scheduleEvaluation.reportSchedules.executedSuccessCount, 1);
    assert.equal(body.scheduleEvaluation.reportSchedules.executedFailureCount, 0);

    // Never leak secret or tenant email/names in tick response
    assert.equal(rawBody.includes(testSecret), false);
    assert.equal(rawBody.includes(ownerEmail), false);
    assert.equal(rawBody.includes('4D-4.2 Authenticated Tick Report'), false);

    // Verify execution history & notification persisted cleanly
    const execs = await db
      .select()
      .from(reportExecutions)
      .where(
        and(
          eq(reportExecutions.organizationId, orgId),
          eq(reportExecutions.scheduleId, created.id)
        )
      );
    assert.equal(execs.length, 1);
    assert.equal(execs[0].status, 'success');

    const notifs = await db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.organizationId, orgId), eq(notifications.userId, ownerUserId))
      );
    assert.equal(notifs.length, 1);
    assert.match(notifs[0].message, /\/reports\/executions\/\d+\/download/);

    // Verify heartbeat recorded report scheduling counts
    const hb = await readWorkerHeartbeat();
    assert.ok(hb);
    assert.equal(hb.reportSchedulesEvaluated, 1);
    assert.equal(hb.reportSchedulesExecuted, 1);
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

test('Phase 4D-4.2 #2: Concurrent worker invocations race safely and produce exactly one execution and zero duplicate deliveries', async () => {
  await cleanReportingState();

  const created = await createReportScheduleWorkflow(
    orgId,
    { userId: ownerUserId, userEmail: ownerEmail, effectiveRole: 'owner' },
    {
      name: '4D-4.2 Concurrency Race Schedule',
      reportType: 'business_performance',
      category: 'executive',
      frequency: 'daily',
      scheduledTime: '08:00',
      timezone: 'UTC',
      exportFormat: 'csv',
      recipients: [{ userId: ownerUserId, email: ownerEmail }],
    }
  );

  const dueAt = new Date(Date.now() - 10 * 60_000);
  await db
    .update(reportSchedules)
    .set({ nextRunAt: dueAt })
    .where(eq(reportSchedules.id, created.id));

  // Simulate 3 concurrent Render instances invoking the scheduler simultaneously
  const results = await Promise.all([
    evaluateDueReportSchedules({ organizationId: orgId }),
    evaluateDueReportSchedules({ organizationId: orgId }),
    evaluateDueReportSchedules({ organizationId: orgId }),
  ]);

  const totalExecuted = results.reduce((sum, r) => sum + r.executedSuccessCount, 0);
  assert.equal(totalExecuted, 1, 'Exactly one concurrent worker may execute the due slot');

  const execRows = await db
    .select()
    .from(reportExecutions)
    .where(
      and(
        eq(reportExecutions.organizationId, orgId),
        eq(reportExecutions.scheduleId, created.id)
      )
    );
  assert.equal(execRows.length, 1, 'Must persist exactly 1 report execution row');

  const notifRows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.organizationId, orgId), eq(notifications.userId, ownerUserId)));
  assert.equal(notifRows.length, 1, 'Must deliver exactly 1 notification with zero duplicates');
});

test('Phase 4D-4.2 #3: Worker shutdown halts new claims and worker restart recovers stale executions & expired leases cleanly', async () => {
  await cleanReportingState();

  const created = await createReportScheduleWorkflow(
    orgId,
    { userId: ownerUserId, userEmail: ownerEmail, effectiveRole: 'owner' },
    {
      name: '4D-4.2 Crash Recovery Schedule',
      reportType: 'inventory_valuation',
      category: 'inventory',
      frequency: 'daily',
      scheduledTime: '07:30',
      timezone: 'UTC',
      exportFormat: 'csv',
      recipients: [{ userId: ownerUserId, email: ownerEmail }],
    }
  );

  const dueAt = new Date(Date.now() - 20 * 60_000);
  const expiredLease = new Date(Date.now() - 2 * 60_000);
  await db
    .update(reportSchedules)
    .set({ nextRunAt: dueAt, lockedUntil: expiredLease })
    .where(eq(reportSchedules.id, created.id));

  // Insert a stale 'running' execution left behind by an abrupt container restart
  const staleStartedAt = new Date(Date.now() - REPORT_STALE_EXECUTION_MS - 60_000);
  const [staleExec] = await db
    .insert(reportExecutions)
    .values({
      organizationId: orgId,
      scheduleId: created.id,
      reportName: created.name,
      reportType: created.reportType,
      exportFormat: 'csv',
      triggerSource: 'scheduled',
      status: 'running',
      idempotencyKey: `sched:${created.id}:stale-previous-slot`,
      startedAt: staleStartedAt,
    })
    .returning();

  // 1. During SIGTERM graceful shutdown, runBoundedWorkerTick must halt without claiming schedules
  beginWorkerShutdown();
  const shutdownTick = await runBoundedWorkerTick({
    maxJobs: 5,
    maxDurationMs: 2_000,
    workerId: 'shutdown-test',
  });
  assert.equal(shutdownTick.status, 'shutting_down');
  assert.equal(shutdownTick.reportScheduling?.evaluatedCount, 0);

  await releaseWorkerLocksForShutdown();

  // 2. After container restart (shutdown flag reset), worker recovers stale execution, releases expired lease, and executes due schedule
  resetWorkerShutdownForTesting();
  const restartTick = await runBoundedWorkerTick({
    maxJobs: 5,
    maxDurationMs: 4_000,
    workerId: 'restarted-worker',
  });
  assert.equal(restartTick.status, 'ok');
  assert.ok((restartTick.reportScheduling?.recoveredStaleCount ?? 0) >= 2);
  assert.equal(restartTick.reportScheduling?.executedSuccessCount, 1);

  const [updatedStale] = await db
    .select()
    .from(reportExecutions)
    .where(eq(reportExecutions.id, staleExec.id));
  assert.equal(updatedStale.status, 'failure');
  assert.match(updatedStale.errorSummary || '', /Recovered stale execution/i);

  const [repairedSched] = await db
    .select()
    .from(reportSchedules)
    .where(eq(reportSchedules.id, created.id));
  assert.equal(repairedSched.lockedUntil, null);
  assert.equal(repairedSched.lastStatus, 'success');
});

test('Phase 4D-4.2 #4: Super Admin Health Diagnostics monitors scheduled reports, repeated failures, sanitized errors, and scheduler inactivity', async () => {
  await cleanReportingState();

  const created = await createReportScheduleWorkflow(
    orgId,
    { userId: ownerUserId, userEmail: ownerEmail, effectiveRole: 'owner' },
    {
      name: '4D-4.2 Monitored Health Schedule',
      reportType: 'sales',
      category: 'sales',
      frequency: 'daily',
      scheduledTime: '10:00',
      timezone: 'UTC',
      exportFormat: 'csv',
      recipients: [{ userId: ownerUserId, email: ownerEmail }],
    }
  );

  // 1. Active schedule with WORKER_CRON_SECRET unset -> degraded
  const hUnconfigured = await runSystemHealthDiagnostics({
    env: { NODE_ENV: 'test' },
  });
  assert.equal(hUnconfigured.checks.scheduledReports?.status, 'degraded');
  assert.match(hUnconfigured.checks.scheduledReports?.errorSummary || '', /WORKER_CRON_SECRET/);

  // 2. WORKER_CRON_SECRET set, but no tick heartbeat yet -> degraded (scheduler inactivity detected)
  const hInactive = await runSystemHealthDiagnostics({
    env: { NODE_ENV: 'test', WORKER_CRON_SECRET: 'test-monitor-secret-123456' },
  });
  assert.equal(hInactive.checks.scheduledReports?.status, 'degraded');
  assert.match(hInactive.checks.scheduledReports?.errorSummary || '', /inactivity/i);

  // 3. After real tick + successful execution -> healthy with lastSuccessfulExecutionAt recorded
  await db
    .update(reportSchedules)
    .set({ nextRunAt: new Date(Date.now() - 60_000) })
    .where(eq(reportSchedules.id, created.id));

  await runBoundedWorkerTick({ maxJobs: 5, maxDurationMs: 4_000, workerId: 'diag-worker' });

  const hHealthy = await runSystemHealthDiagnostics({
    env: { NODE_ENV: 'test', WORKER_CRON_SECRET: 'test-monitor-secret-123456' },
  });
  assert.equal(hHealthy.checks.scheduledReports?.status, 'healthy');
  assert.ok(hHealthy.checks.scheduledReports?.lastSuccessfulExecutionAt);
  const comp = hHealthy.components?.find((c) => c.id === 'scheduled_reports');
  assert.ok(comp, 'components[] must include scheduled_reports');
  assert.equal(comp?.status, 'healthy');

  // 4. Repeated consecutive failures with raw credential-like error -> degraded & strictly sanitized
  await db
    .update(reportSchedules)
    .set({ consecutiveFailures: 3, lastStatus: 'failure' })
    .where(eq(reportSchedules.id, created.id));
  await db.insert(reportExecutions).values({
    organizationId: orgId,
    scheduleId: created.id,
    reportName: created.name,
    reportType: created.reportType,
    exportFormat: 'csv',
    triggerSource: 'scheduled',
    status: 'failure',
    errorSummary: 'Failed connecting postgresql://neondb_owner:TopSecret99@ep-prod.neon.tech/neondb',
    idempotencyKey: `sched:${created.id}:fail-diag`,
    startedAt: new Date(),
    completedAt: new Date(),
  });

  const hFailing = await runSystemHealthDiagnostics({
    env: { NODE_ENV: 'test', WORKER_CRON_SECRET: 'test-monitor-secret-123456' },
  });
  assert.equal(hFailing.checks.scheduledReports?.status, 'degraded');
  assert.equal(hFailing.checks.scheduledReports?.failingSchedules, 1);
  assert.equal(
    (hFailing.checks.scheduledReports?.errorSummary || '').includes('TopSecret99'),
    false,
    'Diagnostic error summary must never expose database credentials'
  );

  // 5. Stale worker heartbeat -> degraded inactivity detection
  await db
    .update(reportSchedules)
    .set({ consecutiveFailures: 0, lastStatus: 'success' })
    .where(eq(reportSchedules.id, created.id));
  const hb = await readWorkerHeartbeat();
  const staleIso = new Date(Date.now() - WORKER_HEARTBEAT_STALE_MS - 120_000).toISOString();
  await db
    .update(platformSettings)
    .set({
      valueJson: JSON.stringify({ ...hb, lastTickCompletedAt: staleIso }),
    })
    .where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));

  const hStale = await runSystemHealthDiagnostics({
    env: { NODE_ENV: 'test', WORKER_CRON_SECRET: 'test-monitor-secret-123456' },
  });
  assert.equal(hStale.checks.scheduledReports?.status, 'degraded');
  assert.match(hStale.checks.scheduledReports?.errorSummary || '', /stale/i);
});

test('Phase 4D-4.2 #5: Production migration & zero-cost scheduler deployment artifacts are properly configured with zero hardcoded secrets', () => {
  const root = process.cwd();
  const migrationWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/production-db-migration.yml'),
    'utf8'
  );
  assert.match(migrationWorkflow, /npm run db:verify-pre-migration/);
  assert.match(migrationWorkflow, /npm run db:migrate/);
  assert.match(migrationWorkflow, /npm run db:verify-migrations/);

  const schedulerWorkflow = fs.readFileSync(
    path.join(root, '.github/workflows/scheduled-worker-tick.yml'),
    'utf8'
  );
  assert.match(schedulerWorkflow, /\/api\/internal\/worker\/tick/);
  assert.match(schedulerWorkflow, /secrets\.WORKER_CRON_SECRET/);
  assert.match(schedulerWorkflow, /vars\.PRODUCTION_BACKEND_URL/);
  assert.match(schedulerWorkflow, /cancel-in-progress:\s*false/);

  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /COPY --from=build (?:--chown=node:node )?\/app\/drizzle \.\/drizzle/);

  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.match(envExample, /^WORKER_CRON_SECRET=$/m);
});
