import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  createApp,
  createGracefulShutdownHandler,
  verifyWorkerCronSecret,
} from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutions,
  automationJobs,
  automationWorkflows,
  conversationMessages,
  conversations,
  customers,
  notifications,
  organizations,
  platformSettings,
  tasks,
} from '../src/db/schema.ts';
import {
  ATOMIC_CLAIM_LOCKING_CLAUSE,
  buildAtomicClaimAutomationJobSql,
  claimNextAutomationJob,
  createOrUpdateWorkflow,
  decideWorkflowApproval,
  processAutomationJobQueue,
  processAutomationJobQueueDetailed,
  publishBusinessEvent,
  readWorkerHeartbeat,
  recoverStaleWorkerJobs,
  resetWorkerShutdownForTesting,
  resolveDefaultUserForOrg,
  runBoundedWorkerTick,
  trackActiveWorkerJobForTesting,
  WORKER_HEARTBEAT_SETTINGS_KEY,
  WORKER_HEARTBEAT_STALE_MS,
} from '../src/db/phase7AutomationEngine.ts';
import {
  sendWhatsAppMessageWorkflow,
  updateWhatsAppConfigWorkflow,
} from '../src/db/phase6Workflows.ts';
import { getSystemHealthWorkflow } from '../src/db/phase9PlatformWorkflows.ts';

let server: Server;
let baseUrl = '';
let fixtureSeq = 0;

function nextKey(prefix: string): string {
  fixtureSeq += 1;
  return `${prefix}-${Date.now()}-${fixtureSeq}`;
}

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e2-org-a': {
    uid: 'phase4e2-owner-a-uid',
    email: 'owner.a@nexora-phase4e2.test',
    name: 'Phase 4E2 Owner A',
  },
  'token-4e2-org-b': {
    uid: 'phase4e2-owner-b-uid',
    email: 'owner.b@nexora-phase4e2.test',
    name: 'Phase 4E2 Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

async function cleanWorkerTables() {
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  resetWorkerShutdownForTesting();
}

async function seedExecutionAndJob(params: {
  organizationId: number;
  workflowId: number;
  triggerEvent: string;
  execStatus?: string;
  jobStatus?: string;
  jobType?: string;
  runAt?: Date;
  lockedAt?: Date | null;
  lockedByWorker?: string | null;
  attempts?: number;
  maxAttempts?: number;
  payloadJson?: string;
}) {
  const execKey = nextKey('exec');
  const [exec] = await db
    .insert(automationExecutions)
    .values({
      organizationId: params.organizationId,
      workflowId: params.workflowId,
      triggerEvent: params.triggerEvent,
      status: params.execStatus ?? 'pending',
      idempotencyKey: execKey,
      payloadJson: params.payloadJson ?? '{}',
    })
    .returning();

  const [job] = await db
    .insert(automationJobs)
    .values({
      organizationId: params.organizationId,
      executionId: exec.id,
      workflowId: params.workflowId,
      jobType: params.jobType ?? 'execute_workflow',
      status: params.jobStatus ?? 'queued',
      idempotencyKey: `job:${execKey}`,
      payloadJson: params.payloadJson ?? '{}',
      runAt: params.runAt ?? new Date(Date.now() - 5_000),
      lockedAt: params.lockedAt ?? null,
      lockedByWorker: params.lockedByWorker ?? null,
      attempts: params.attempts ?? 0,
      maxAttempts: params.maxAttempts ?? 3,
    })
    .returning();

  return { exec, job };
}

before(async () => {
  process.env.NODE_ENV = 'test';
  resetWorkerShutdownForTesting();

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

  const resA = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e2-org-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e2-org-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  await cleanWorkerTables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1 & 2. ATOMIC JOB CLAIMING + POSTGRES FOR UPDATE SKIP LOCKED SQL
// ============================================================================

test('Phase 4E-2 #1-2: Atomic claim SQL uses FOR UPDATE SKIP LOCKED and concurrent claimers never double-claim a job', async () => {
  await cleanWorkerTables();

  // Verify compiled PostgreSQL SQL includes FOR UPDATE SKIP LOCKED
  const dialect = new PgDialect();
  const now = new Date();
  const claimSql = buildAtomicClaimAutomationJobSql({
    cutoffRunAt: now,
    lockTime: now,
    workerId: 'worker-sql-check',
  });
  const compiled = dialect.sqlToQuery(claimSql);
  assert.ok(
    compiled.sql.includes(ATOMIC_CLAIM_LOCKING_CLAUSE),
    `Expected atomic claim SQL to contain ${ATOMIC_CLAIM_LOCKING_CLAUSE}, got: ${compiled.sql}`
  );
  assert.ok(
    compiled.sql.includes('UPDATE automation_jobs') && compiled.sql.includes('RETURNING'),
    'Expected single-statement CTE atomic claim UPDATE ... RETURNING'
  );

  // Create a real workflow & 4 queued due jobs
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
    name: 'Concurrent Claim Test WF',
    triggerEvent: 'phase4e2.claim.test',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.claim.test' } },
      { id: 'a1', type: 'action', label: 'Create Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Claimed Task' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  });

  const insertedJobIds: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { job } = await seedExecutionAndJob({
      organizationId: orgAId,
      workflowId: wf.id,
      triggerEvent: 'phase4e2.claim.test',
    });
    insertedJobIds.push(job.id);
  }

  // Launch 10 concurrent claim attempts for only 4 jobs
  const claimNow = new Date();
  const claimResults = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      claimNextAutomationJob({
        organizationId: orgAId,
        workerId: `concurrent-worker-${idx}`,
        cutoffRunAt: claimNow,
        lockTime: claimNow,
      })
    )
  );

  const claimedJobs = claimResults.filter((j): j is NonNullable<typeof j> => Boolean(j));
  assert.equal(claimedJobs.length, 4, 'Exactly 4 jobs should be claimed across 10 concurrent claimers');

  const uniqueIds = new Set(claimedJobs.map((j) => j.id));
  assert.equal(uniqueIds.size, 4, 'No job may be claimed twice concurrently');

  for (const job of claimedJobs) {
    assert.ok(insertedJobIds.includes(job.id));
    assert.equal(job.status, 'running');
    assert.equal(job.attempts, 1);
    assert.ok(job.lockedAt instanceof Date || typeof job.lockedAt === 'string');
    assert.ok(typeof job.lockedByWorker === 'string' && job.lockedByWorker.startsWith('concurrent-worker-'));
  }

  // Also test concurrent processAutomationJobQueueDetailed workers on 5 fresh jobs
  await cleanWorkerTables();
  const executedJobIds: number[] = [];
  for (let i = 0; i < 5; i++) {
    await seedExecutionAndJob({
      organizationId: orgAId,
      workflowId: wf.id,
      triggerEvent: 'phase4e2.claim.test',
    });
  }

  const [w1, w2, w3] = await Promise.all([
    processAutomationJobQueueDetailed({
      organizationId: orgAId,
      maxJobs: 5,
      workerId: 'parallel-proc-1',
      jobRunner: async (job) => {
        executedJobIds.push(job.id);
        await new Promise((r) => setTimeout(r, 15));
        return { status: 'completed', executionId: job.executionId };
      },
    }),
    processAutomationJobQueueDetailed({
      organizationId: orgAId,
      maxJobs: 5,
      workerId: 'parallel-proc-2',
      jobRunner: async (job) => {
        executedJobIds.push(job.id);
        await new Promise((r) => setTimeout(r, 15));
        return { status: 'completed', executionId: job.executionId };
      },
    }),
    processAutomationJobQueueDetailed({
      organizationId: orgAId,
      maxJobs: 5,
      workerId: 'parallel-proc-3',
      jobRunner: async (job) => {
        executedJobIds.push(job.id);
        await new Promise((r) => setTimeout(r, 15));
        return { status: 'completed', executionId: job.executionId };
      },
    }),
  ]);

  assert.equal(w1.completedCount + w2.completedCount + w3.completedCount, 5);
  assert.equal(executedJobIds.length, 5);
  assert.equal(new Set(executedJobIds).size, 5, 'Every queued job must execute strictly once');
});

// ============================================================================
// 3. BOUNDED PROCESSING TIME, MAX JOBS & NO UNBOUNDED LOOP ON NEWLY QUEUED JOBS
// ============================================================================

test('Phase 4E-2 #3: Tick time budget stops claiming additional jobs without losing unfinished jobs, and ignores newly queued mid-tick jobs', async () => {
  await cleanWorkerTables();

  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
    name: 'Budget Test WF',
    triggerEvent: 'phase4e2.budget.test',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.budget.test' } },
      { id: 'a1', type: 'action', label: 'Create Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Budget Task' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  });

  for (let i = 0; i < 4; i++) {
    await seedExecutionAndJob({
      organizationId: orgAId,
      workflowId: wf.id,
      triggerEvent: 'phase4e2.budget.test',
      runAt: new Date(Date.now() - 10_000),
    });
  }

  // Deterministic clock: starts near real Date.now() so runAt <= now, then jumps past 500ms budget after 1st job
  let fakeNow = Date.now();
  let newlyInsertedJobId = 0;

  const summary = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 10,
    maxDurationMs: 500,
    nowFn: () => fakeNow,
    jobRunner: async (job) => {
      const { job: spawned } = await seedExecutionAndJob({
        organizationId: orgAId,
        workflowId: wf.id,
        triggerEvent: 'phase4e2.budget.test',
        runAt: new Date(fakeNow - 10_000),
      });
      newlyInsertedJobId = spawned.id;
      fakeNow += 600;
      return { status: 'completed', executionId: job.executionId };
    },
  });

  assert.equal(summary.claimedCount, 1, 'Should stop claiming once time budget is exhausted');
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.budgetExhausted, true);

  // Verify the remaining 3 original jobs + newly inserted job are still safely queued (never lost or falsely completed)
  const remainingQueued = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.organizationId, orgAId), eq(automationJobs.status, 'queued')));
  assert.equal(remainingQueued.length, 4);
  assert.ok(remainingQueued.some((j) => j.id === newlyInsertedJobId));

  // Verify snapshot bound prevents newly enqueued jobs from extending a single tick beyond snapshot
  await cleanWorkerTables();
  await seedExecutionAndJob({
    organizationId: orgAId,
    workflowId: wf.id,
    triggerEvent: 'phase4e2.budget.test',
    runAt: new Date(Date.now() - 5_000),
  });

  let spawnedDuringTick = 0;
  const boundedRes = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 10,
    maxDurationMs: 5_000,
    jobRunner: async (job) => {
      spawnedDuringTick += 1;
      await seedExecutionAndJob({
        organizationId: orgAId,
        workflowId: wf.id,
        triggerEvent: 'phase4e2.budget.test',
        runAt: new Date(Date.now() - 5_000),
      });
      return { status: 'completed', executionId: job.executionId };
    },
  });

  assert.equal(spawnedDuringTick, 1, 'Tick must not chase newly queued jobs in an unbounded loop');
  assert.equal(boundedRes.claimedCount, 1);
});

// ============================================================================
// 4, 5 & 6. STALE JOB RECOVERY CAS SAFETY, ATTEMPTS/MAX_ATTEMPTS & DLQ SAFETY
// ============================================================================

test('Phase 4E-2 #4-6: Stale recovery enforces CAS safety, attempts/maxAttempts limits, and dead-letter transitions', async () => {
  await cleanWorkerTables();

  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
    name: 'Stale Recovery WF',
    triggerEvent: 'phase4e2.stale.test',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.stale.test' } },
      { id: 'a1', type: 'action', label: 'Create Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Stale Task' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  });

  const staleTime = new Date(Date.now() - 5 * 60_000); // 5 minutes ago
  const freshTime = new Date(Date.now() - 10_000); // 10 seconds ago

  // Job 1: Freshly locked running job -> must NOT be touched
  const { job: freshJob } = await seedExecutionAndJob({
    organizationId: orgAId,
    workflowId: wf.id,
    triggerEvent: 'phase4e2.stale.test',
    execStatus: 'running',
    jobStatus: 'running',
    lockedAt: freshTime,
    lockedByWorker: 'active-worker-1',
    attempts: 1,
    maxAttempts: 3,
    runAt: freshTime,
  });

  // Job 2: Stale running job with attempts < maxAttempts -> must be requeued
  const { job: requeueJob } = await seedExecutionAndJob({
    organizationId: orgAId,
    workflowId: wf.id,
    triggerEvent: 'phase4e2.stale.test',
    execStatus: 'running',
    jobStatus: 'running',
    lockedAt: staleTime,
    lockedByWorker: 'dead-worker-1',
    attempts: 1,
    maxAttempts: 3,
    runAt: staleTime,
  });

  // Job 3: Stale running job with attempts >= maxAttempts -> must transition to dead_letter + DLQ table + failed execution
  const { exec: execExhausted, job: exhaustedJob } = await seedExecutionAndJob({
    organizationId: orgAId,
    workflowId: wf.id,
    triggerEvent: 'phase4e2.stale.test',
    execStatus: 'running',
    jobStatus: 'running',
    lockedAt: staleTime,
    lockedByWorker: 'dead-worker-2',
    attempts: 3,
    maxAttempts: 3,
    runAt: staleTime,
  });

  // Run two concurrent stale recovery sweeps to verify CAS deduplication
  const [rec1, rec2] = await Promise.all([
    recoverStaleWorkerJobs(120),
    recoverStaleWorkerJobs(120),
  ]);

  assert.equal(rec1.recoveredCount + rec2.recoveredCount, 1, 'Exactly 1 stale job should be requeued across concurrent sweeps');
  assert.equal(rec1.deadLetteredCount + rec2.deadLetteredCount, 1, 'Exactly 1 exhausted stale job should be dead-lettered');

  // Check Job 1 (fresh) remained running & locked
  const [freshAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, freshJob.id));
  assert.equal(freshAfter.status, 'running');
  assert.equal(freshAfter.lockedByWorker, 'active-worker-1');

  // Check Job 2 (requeued)
  const [requeueAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, requeueJob.id));
  assert.equal(requeueAfter.status, 'queued');
  assert.equal(requeueAfter.lockedAt, null);
  assert.equal(requeueAfter.lockedByWorker, null);

  // Check Job 3 (dead-lettered)
  const [exhaustedAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, exhaustedJob.id));
  assert.equal(exhaustedAfter.status, 'dead_letter');
  assert.equal(exhaustedAfter.lockedAt, null);
  assert.equal(exhaustedAfter.lockedByWorker, null);

  const dlqRows = await db
    .select()
    .from(automationDeadLetterJobs)
    .where(eq(automationDeadLetterJobs.originalJobId, exhaustedJob.id));
  assert.equal(dlqRows.length, 1, 'Exactly one DLQ row must exist for attempt-exhausted stale job');
  assert.equal(dlqRows[0].organizationId, orgAId);
  assert.equal(dlqRows[0].status, 'dead_letter');

  const [execExhaustedAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execExhausted.id));
  assert.equal(execExhaustedAfter.status, 'failed');

  // Also verify execution-failure attempts / maxAttempts transition to DLQ on final attempt
  await cleanWorkerTables();
  const { job: failJob } = await seedExecutionAndJob({
    organizationId: orgAId,
    workflowId: wf.id,
    triggerEvent: 'phase4e2.stale.test',
    attempts: 1, // Next claim increments to 2 === maxAttempts
    maxAttempts: 2,
  });

  const failSummary = await processAutomationJobQueueDetailed({
    organizationId: orgAId,
    maxJobs: 5,
    jobRunner: async () => {
      throw new Error('Simulated permanent failure');
    },
  });
  assert.equal(failSummary.deadLetteredCount, 1);
  const [failJobAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, failJob.id));
  assert.equal(failJobAfter.status, 'dead_letter');
  assert.equal(failJobAfter.attempts, 2);
});

// ============================================================================
// 7, 8 & 9. APPROVAL RESUMPTION, REPLAY IDEMPOTENCY & CROSS-TENANT REJECTION
// ============================================================================

test('Phase 4E-2 #7-9: Approval resumes cleanly after restart, handles replay idempotently, and rejects cross-tenant/invalid approvals', async () => {
  await cleanWorkerTables();

  const markerTitle = `Approved Post-Restart Task ${Date.now()}`;
  const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
    name: 'Approval Resume Safety WF',
    triggerEvent: 'phase4e2.approval.resume',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.approval.resume' } },
      { id: 'ap1', type: 'approval', label: 'Manager Sign-off', position: { x: 200, y: 0 }, config: { actionType: 'request_approval', approverRole: 'owner' } },
      { id: 'a1', type: 'action', label: 'Create Task After Approval', position: { x: 400, y: 0 }, config: { actionType: 'create_task', taskTitle: markerTitle } },
    ],
    edges: [
      { id: 'e1', source: 't1', target: 'ap1' },
      { id: 'e2', source: 'ap1', target: 'a1' },
    ],
  });

  // Trigger workflow -> pauses at approval node
  const pubRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'phase4e2.approval.resume',
    payload: { amount: 50000 },
    executeImmediately: true,
  });
  assert.equal(pubRes.triggeredCount, 1);
  const executionId = pubRes.executionIds[0];

  const [execPending] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execPending.status, 'waiting_approval');

  const approvalsBefore = await db
    .select()
    .from(automationApprovals)
    .where(eq(automationApprovals.executionId, executionId));
  assert.equal(approvalsBefore.length, 1);
  assert.equal(approvalsBefore[0].status, 'pending');
  const approvalId = approvalsBefore[0].id;

  // Approve WITHOUT immediate execution -> simulates process restart where no in-memory options exist
  const decision = await decideWorkflowApproval(
    orgAId,
    userAId,
    'owner.a@nexora-phase4e2.test',
    approvalId,
    'approved',
    'Approved before restart',
    { executeImmediately: false }
  );
  assert.equal(decision.approval.status, 'approved');

  // Duplicate approval decision must be rejected cleanly
  await assert.rejects(
    async () =>
      decideWorkflowApproval(
        orgAId,
        userAId,
        'owner.a@nexora-phase4e2.test',
        approvalId,
        'approved',
        'Duplicate click',
        { executeImmediately: false }
      ),
    (err: any) => err?.code === 'APPROVAL_ALREADY_DECIDED'
  );

  // Independent queue processor runs later (no in-memory approval state)
  const queueRes = await processAutomationJobQueueDetailed({ organizationId: orgAId, maxJobs: 5 });
  assert.equal(queueRes.completedCount, 1);

  const [execAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, executionId));
  assert.equal(execAfter.status, 'completed', 'Execution must complete after restart-resumed approval');

  // Ensure NO second pending approval was created
  const approvalsAfter = await db
    .select()
    .from(automationApprovals)
    .where(eq(automationApprovals.executionId, executionId));
  assert.equal(approvalsAfter.length, 1, 'Must never create duplicate approval record on resume');
  assert.equal(approvalsAfter[0].status, 'approved');

  // Ensure downstream task executed exactly once
  const createdTasks = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.organizationId, orgAId), eq(tasks.title, markerTitle)));
  assert.equal(createdTasks.length, 1);

  // #8: Replay a duplicate resume_approval job -> must complete idempotently without re-running action or creating duplicate approval
  const [replayJob] = await db
    .insert(automationJobs)
    .values({
      organizationId: orgAId,
      executionId,
      workflowId: wf.id,
      jobType: 'resume_approval',
      status: 'queued',
      idempotencyKey: nextKey('replay-approval'),
      runAt: new Date(Date.now() - 1000),
      payloadJson: JSON.stringify({ _approvalId: approvalId, _approvedStepNodeId: 'ap1' }),
      attempts: 0,
      maxAttempts: 3,
    })
    .returning();

  await processAutomationJobQueue({ organizationId: orgAId, maxJobs: 5 });
  const [replayJobAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, replayJob.id));
  assert.equal(replayJobAfter.status, 'completed');

  const tasksAfterReplay = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.organizationId, orgAId), eq(tasks.title, markerTitle)));
  assert.equal(tasksAfterReplay.length, 1, 'Replay of resume_approval must not re-run downstream actions');

  // #9: Cross-tenant / invalid / non-approved resume_approval job rejection
  const { workflow: wfPending } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
    name: 'Pending Approval Rejection WF',
    triggerEvent: 'phase4e2.approval.invalid',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.approval.invalid' } },
      { id: 'ap1', type: 'approval', label: 'Gate', position: { x: 200, y: 0 }, config: { actionType: 'request_approval', approverRole: 'owner' } },
      { id: 'a1', type: 'action', label: 'Should Not Run', position: { x: 400, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Forbidden Unapproved Task' } },
    ],
    edges: [
      { id: 'e1', source: 't1', target: 'ap1' },
      { id: 'e2', source: 'ap1', target: 'a1' },
    ],
  });

  const pubPending = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'phase4e2.approval.invalid',
    payload: {},
    executeImmediately: true,
  });
  const pendingExecId = pubPending.executionIds[0];

  // Case 9a: Crafted resume_approval job while approval is still pending
  const [forgedPendingJob] = await db
    .insert(automationJobs)
    .values({
      organizationId: orgAId,
      executionId: pendingExecId,
      workflowId: wfPending.id,
      jobType: 'resume_approval',
      status: 'queued',
      idempotencyKey: nextKey('forged-pending'),
      resumeFromNodeId: 'ap1',
      runAt: new Date(Date.now() - 1000),
      payloadJson: JSON.stringify({ _approvedStepNodeId: 'ap1' }),
      attempts: 0,
      maxAttempts: 3,
    })
    .returning();

  // Case 9b: Cross-tenant resume_approval job referencing Org A's execution under Org B
  const [crossTenantJob] = await db
    .insert(automationJobs)
    .values({
      organizationId: orgBId,
      executionId: pendingExecId,
      workflowId: wfPending.id,
      jobType: 'resume_approval',
      status: 'queued',
      idempotencyKey: nextKey('cross-tenant-approval'),
      resumeFromNodeId: 'ap1',
      runAt: new Date(Date.now() - 1000),
      payloadJson: JSON.stringify({ _approvalId: approvalId, _approvedStepNodeId: 'ap1' }),
      attempts: 0,
      maxAttempts: 3,
    })
    .returning();

  await processAutomationJobQueue({ maxJobs: 10 });

  const [forgedAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, forgedPendingJob.id));
  const [crossAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, crossTenantJob.id));
  assert.equal(forgedAfter.status, 'failed', 'Unapproved resume_approval job must be rejected permanently');
  assert.equal(crossAfter.status, 'failed', 'Cross-tenant resume_approval job must be rejected permanently');

  // Execution must still be waiting_approval and forbidden task must NOT exist
  const [stillWaiting] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, pendingExecId));
  assert.equal(stillWaiting.status, 'waiting_approval');

  const forbiddenTasks = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.organizationId, orgAId), eq(tasks.title, 'Forbidden Unapproved Task')));
  assert.equal(forbiddenTasks.length, 0);
});

// ============================================================================
// 10. NO CROSS-TENANT DEFAULT USER FALLBACK (NEVER TARGET user_id = 1)
// ============================================================================

test('Phase 4E-2 #10: Org with no active member never falls back to userId=1; notification fails safely while org-scoped task still succeeds', async () => {
  await cleanWorkerTables();

  // Create an isolated organization with ZERO active memberships
  const [emptyOrg] = await db
    .insert(organizations)
    .values({
      name: `Empty Memberless Org ${Date.now()}`,
      slug: `empty-org-${Date.now()}`,
      currency: 'INR',
    })
    .returning();

  // Verify resolveDefaultUserForOrg returns null (never 1)
  const defaultUser = await resolveDefaultUserForOrg(emptyOrg.id);
  assert.equal(defaultUser, null, 'resolveDefaultUserForOrg must return null when org has no active users');

  // Create a workflow with a pure notification action for emptyOrg (retryLimit: 1 so failure is terminal immediately)
  await db.insert(automationWorkflows).values({
    organizationId: emptyOrg.id,
    name: 'Empty Org Notify WF',
    triggerEvent: 'phase4e2.emptyorg.notify',
    actionSummary: 'Notify',
    status: 'active',
    isActive: true,
    retryLimit: 1,
    nodesJson: JSON.stringify([
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.emptyorg.notify' } },
      { id: 'a1', type: 'action', label: 'Notify', position: { x: 200, y: 0 }, config: { actionType: 'send_notification', messageTemplate: 'Tenant isolated' } },
    ]),
    edgesJson: JSON.stringify([{ id: 'e1', source: 't1', target: 'a1' }]),
  });

  const user1NotifsBefore = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, 1));

  const pubNotif = await publishBusinessEvent({
    organizationId: emptyOrg.id,
    eventType: 'phase4e2.emptyorg.notify',
    payload: {},
    executeImmediately: true,
  });
  assert.equal(pubNotif.triggeredCount, 1);
  const notifExecId = pubNotif.executionIds[0];

  const [notifExecAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, notifExecId));
  assert.equal(notifExecAfter.status, 'failed');
  assert.ok(
    (notifExecAfter.errorMessage || '').includes('organization has no active member'),
    `Expected explicit missing-member error, got: ${notifExecAfter.errorMessage}`
  );

  // Assert zero notifications were inserted for emptyOrg OR userId = 1
  const emptyOrgNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, emptyOrg.id));
  assert.equal(emptyOrgNotifs.length, 0);

  const user1NotifsAfter = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, 1));
  assert.equal(user1NotifsAfter.length, user1NotifsBefore.length, 'Must NEVER notify userId = 1');

  // Now verify non-user org-scoped action (create_task) still succeeds for emptyOrg
  const validTaskTitle = `Memberless Org Task ${Date.now()}`;
  await db.insert(automationWorkflows).values({
    organizationId: emptyOrg.id,
    name: 'Empty Org Task WF',
    triggerEvent: 'phase4e2.emptyorg.task',
    actionSummary: 'Create task',
    status: 'active',
    isActive: true,
    nodesJson: JSON.stringify([
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.emptyorg.task' } },
      { id: 'a1', type: 'action', label: 'Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: validTaskTitle } },
    ]),
    edgesJson: JSON.stringify([{ id: 'e1', source: 't1', target: 'a1' }]),
  });

  const pubTask = await publishBusinessEvent({
    organizationId: emptyOrg.id,
    eventType: 'phase4e2.emptyorg.task',
    payload: {},
    executeImmediately: true,
  });
  assert.equal(pubTask.triggeredCount, 1);
  const [taskExecAfter] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, pubTask.executionIds[0]));
  assert.equal(taskExecAfter.status, 'completed');

  const emptyOrgTasks = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.organizationId, emptyOrg.id), eq(tasks.title, validTaskTitle)));
  assert.equal(emptyOrgTasks.length, 1);
});

// ============================================================================
// 11, 12, 13 & 14. INTERNAL WORKER TICK AUTH, TIMING-SAFE CHECK, CONCURRENCY & SANITIZED OUTPUT
// ============================================================================

test('Phase 4E-2 #11-12 & #14: verifyWorkerCronSecret and POST /api/internal/worker/tick enforce timing-safe auth, reject Firebase tokens and tenant params, never leak secrets, and return sanitized summary', async () => {
  // #12 Unit tests for verifyWorkerCronSecret
  assert.deepEqual(verifyWorkerCronSecret('Bearer abc', undefined), { ok: false, reason: 'not_configured' });
  assert.deepEqual(verifyWorkerCronSecret('Bearer abc', '   '), { ok: false, reason: 'not_configured' });
  assert.deepEqual(verifyWorkerCronSecret(undefined, 'super-secret-value'), { ok: false, reason: 'missing' });
  assert.deepEqual(verifyWorkerCronSecret('', 'super-secret-value'), { ok: false, reason: 'missing' });
  assert.deepEqual(verifyWorkerCronSecret('Basic abc', 'super-secret-value'), { ok: false, reason: 'malformed' });
  assert.deepEqual(verifyWorkerCronSecret('Bearer ', 'super-secret-value'), { ok: false, reason: 'malformed' });
  assert.deepEqual(verifyWorkerCronSecret('Bearer a b', 'super-secret-value'), { ok: false, reason: 'malformed' });
  assert.deepEqual(verifyWorkerCronSecret('Bearer short', 'super-secret-value'), { ok: false, reason: 'invalid' });
  assert.deepEqual(verifyWorkerCronSecret('Bearer super-secret-valuX', 'super-secret-value'), { ok: false, reason: 'invalid' });
  assert.deepEqual(verifyWorkerCronSecret('Bearer super-secret-value', 'super-secret-value'), { ok: true, reason: 'ok' });

  const prevSecret = process.env.WORKER_CRON_SECRET;
  try {
    // Unconfigured secret -> 503
    delete process.env.WORKER_CRON_SECRET;
    const unconfRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer anything' },
    });
    assert.equal(unconfRes.status, 503);

    // Configured secret
    const secretValue = 'nexora-4e2-test-cron-secret-998877';
    process.env.WORKER_CRON_SECRET = secretValue;

    // Missing header -> 401
    const rMissing = await fetch(`${baseUrl}/api/internal/worker/tick`, { method: 'POST' });
    assert.equal(rMissing.status, 401);

    // Empty / malformed header -> 401
    const rMalformed = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' },
    });
    assert.equal(rMalformed.status, 401);

    // Invalid secret -> 401 and secret value never leaked
    const rInvalid = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-secret-value' },
    });
    assert.equal(rInvalid.status, 401);
    const invalidText = await rInvalid.text();
    assert.ok(!invalidText.includes(secretValue), 'Response must never leak configured secret');

    // Valid Firebase user token must be rejected -> 401
    const rFirebase = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer token-4e2-org-a' },
    });
    assert.equal(rFirebase.status, 401);

    // Arbitrary tenant selection in body or query must be rejected -> 400
    const rTenantBody = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretValue}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ organizationId: orgAId }),
    });
    assert.equal(rTenantBody.status, 400);
    const bodyErr = await rTenantBody.json();
    assert.equal(bodyErr.code, 'TENANT_SELECTION_FORBIDDEN');

    const rTenantQuery = await fetch(`${baseUrl}/api/internal/worker/tick?orgId=${orgAId}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretValue}` },
    });
    assert.equal(rTenantQuery.status, 400);

    // Valid tick succeeds with bounded sanitized summary ONLY (#14)
    const rValid = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretValue}` },
    });
    assert.equal(rValid.status, 200);
    const rawBody = await rValid.text();
    assert.ok(!rawBody.includes(secretValue), 'Success response must not contain secret');
    assert.ok(!rawBody.includes('organizationId'), 'Success response must not expose organizationId');
    assert.ok(!rawBody.includes('payload'), 'Success response must not expose job payloads');
    const summary = JSON.parse(rawBody);
    assert.deepEqual(
      Object.keys(summary).sort(),
      ['durationMs', 'finishedAt', 'maintenance', 'queue', 'scheduleEvaluation', 'staleRecovery', 'startedAt', 'status']
    );
    assert.equal(summary.status, 'ok');
    assert.equal(typeof summary.staleRecovery.recoveredCount, 'number');
    assert.equal(typeof summary.staleRecovery.deadLetteredCount, 'number');
    assert.equal(typeof summary.queue.claimedCount, 'number');
    assert.equal(typeof summary.queue.completedCount, 'number');
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

test('Phase 4E-2 #13: Internal worker tick enforces in-process concurrency guard (409 on overlap)', async () => {
  const prevSecret = process.env.WORKER_CRON_SECRET;
  const secretValue = 'nexora-4e2-concurrency-secret';
  process.env.WORKER_CRON_SECRET = secretValue;

  let releaseFirstTick!: () => void;
  const firstTickGate = new Promise<void>((resolve) => {
    releaseFirstTick = resolve;
  });
  let startedResolve!: () => void;
  const firstTickStarted = new Promise<void>((resolve) => {
    startedResolve = resolve;
  });

  const guardedApp = createApp({
    workerTickExecutor: async () => {
      startedResolve();
      await firstTickGate;
      const nowIso = new Date().toISOString();
      return {
        status: 'ok',
        startedAt: nowIso,
        finishedAt: nowIso,
        durationMs: 25,
        staleRecovery: { recoveredCount: 0, deadLetteredCount: 0 },
        scheduleEvaluation: {
          evaluatedCount: 0,
          enqueuedCount: 0,
          duplicateSkippedCount: 0,
          invalidCount: 0,
          inactiveSkippedCount: 0,
          quotaSkippedCount: 0,
          lockedSkippedCount: 0,
          budgetExhausted: false,
        },
        queue: {
          claimedCount: 0,
          completedCount: 0,
          retriedCount: 0,
          deadLetteredCount: 0,
          delayedCount: 0,
          waitingApprovalCount: 0,
          cancelledCount: 0,
          failedCount: 0,
          budgetExhausted: false,
          maxJobs: 10,
          maxDurationMs: 8000,
        },
      };
    },
  });

  let guardedServer!: Server;
  let guardedUrl = '';
  await new Promise<void>((resolve) => {
    guardedServer = guardedApp.listen(0, '127.0.0.1', () => {
      const addr = guardedServer.address();
      if (addr && typeof addr === 'object') guardedUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  try {
    const req1Promise = fetch(`${guardedUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretValue}` },
    });
    await firstTickStarted;

    // Overlapping second tick must immediately return 409
    const req2Res = await fetch(`${guardedUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretValue}` },
    });
    assert.equal(req2Res.status, 409);
    const req2Json = await req2Res.json();
    assert.equal(req2Json.code, 'WORKER_TICK_IN_PROGRESS');

    releaseFirstTick();
    const req1Res = await req1Promise;
    assert.equal(req1Res.status, 200);
  } finally {
    await new Promise<void>((resolve) => guardedServer.close(() => resolve()));
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

// ============================================================================
// 15. TRUTHFUL WORKER HEALTH STATES (not_configured / stopped / active / stale)
// ============================================================================

test('Phase 4E-2 #15: Health reporting truthfully distinguishes not_configured, stopped, active, and stale worker states', async () => {
  await cleanWorkerTables();
  const prevSecret = process.env.WORKER_CRON_SECRET;

  try {
    // 1. Secret unset -> not_configured (never falsely 'active')
    delete process.env.WORKER_CRON_SECRET;
    const hUnconfigured = await getSystemHealthWorkflow();
    assert.equal(hUnconfigured.checks.backgroundWorkers.automationWorker, 'not_configured');
    assert.notEqual(hUnconfigured.checks.backgroundWorkers.automationWorker, 'active');

    // 2. Secret set, no heartbeat recorded yet -> stopped
    process.env.WORKER_CRON_SECRET = 'nexora-4e2-health-secret';
    const hStopped = await getSystemHealthWorkflow();
    assert.equal(hStopped.checks.backgroundWorkers.automationWorker, 'stopped');
    assert.equal(hStopped.checks.backgroundWorkers.lastHeartbeatAt, null);

    // 3. Real bounded worker tick completes -> persists heartbeat -> active
    await runBoundedWorkerTick({ maxJobs: 5, maxDurationMs: 2_000, workerId: 'health-test-worker' });
    const hb = await readWorkerHeartbeat();
    assert.ok(hb && hb.lastTickCompletedAt, 'Worker heartbeat must be persisted in platform_settings');

    const hActive = await getSystemHealthWorkflow();
    assert.equal(hActive.checks.backgroundWorkers.automationWorker, 'active');
    assert.equal(hActive.checks.backgroundWorkers.lastHeartbeatAt, hb.lastTickCompletedAt);

    // 4. Persisted heartbeat older than WORKER_HEARTBEAT_STALE_MS -> stale
    const staleIso = new Date(Date.now() - WORKER_HEARTBEAT_STALE_MS - 60_000).toISOString();
    await db
      .update(platformSettings)
      .set({
        valueJson: JSON.stringify({
          ...hb,
          lastTickCompletedAt: staleIso,
        }),
      })
      .where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));

    const hStale = await getSystemHealthWorkflow();
    assert.equal(hStale.checks.backgroundWorkers.automationWorker, 'stale');
    assert.equal(hStale.checks.backgroundWorkers.lastHeartbeatAt, staleIso);

    // Also verify /readyz returns the truthful worker health payload
    const readyzRes = await fetch(`${baseUrl}/readyz`);
    assert.equal(readyzRes.status, 200);
    const readyzBody = await readyzRes.json();
    assert.equal(readyzBody.checks.backgroundWorkers.automationWorker, 'stale');
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

// ============================================================================
// 16. GET /api/organizations/:orgId/automation CAUSES ZERO QUEUE MUTATIONS
// ============================================================================

test('Phase 4E-2 #16: GET /api/organizations/:orgId/automation is strictly read-only and causes zero queue mutations', async () => {
  await cleanWorkerTables();

  const { workflow: wfA } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
    name: 'Read-Only GET Check WF A',
    triggerEvent: 'phase4e2.readonly.a',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.readonly.a' } },
      { id: 'a1', type: 'action', label: 'Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Should Not Run On GET' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  });

  const { workflow: wfB } = await createOrUpdateWorkflow(orgBId, userBId, 'owner.b@nexora-phase4e2.test', {
    name: 'Read-Only GET Check WF B',
    triggerEvent: 'phase4e2.readonly.b',
    status: 'active',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.readonly.b' } },
      { id: 'a1', type: 'action', label: 'Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Org B Task' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  });

  // Insert due queued job in Org A
  const { job: queuedJobA } = await seedExecutionAndJob({
    organizationId: orgAId,
    workflowId: wfA.id,
    triggerEvent: 'phase4e2.readonly.a',
    runAt: new Date(Date.now() - 60_000),
  });

  // Insert stale running job in Org B (previously mutated globally by recoverStaleWorkerJobs() during Org A GET!)
  const staleAt = new Date(Date.now() - 10 * 60_000);
  const { job: staleJobB } = await seedExecutionAndJob({
    organizationId: orgBId,
    workflowId: wfB.id,
    triggerEvent: 'phase4e2.readonly.b',
    execStatus: 'running',
    jobStatus: 'running',
    lockedAt: staleAt,
    lockedByWorker: 'other-worker',
    runAt: staleAt,
    attempts: 1,
    maxAttempts: 3,
  });

  // Call GET /api/organizations/:orgId/automation for Org A
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/automation`, {
    headers: { Authorization: 'Bearer token-4e2-org-a' },
  });
  assert.equal(res.status, 200);
  const bundle = await res.json();
  assert.ok(Array.isArray(bundle.workflows));

  // Verify zero mutations occurred to Org A's queued job OR Org B's stale running job
  const [jobAAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, queuedJobA.id));
  const [jobBAfter] = await db.select().from(automationJobs).where(eq(automationJobs.id, staleJobB.id));

  assert.equal(jobAAfter.status, 'queued', 'GET automation must NOT process queued jobs');
  assert.equal(jobAAfter.attempts, 0);
  assert.equal(jobBAfter.status, 'running', 'GET automation must NOT recover stale jobs in other orgs');
  assert.equal(jobBAfter.lockedByWorker, 'other-worker');
});

// ============================================================================
// 17. GRACEFUL SHUTDOWN LIFECYCLE
// ============================================================================

test('Phase 4E-2 #17: Graceful shutdown rejects new ticks, waits bounded period, deduplicates signals, and releases locks on timeout', async () => {
  await cleanWorkerTables();
  const prevSecret = process.env.WORKER_CRON_SECRET;
  process.env.WORKER_CRON_SECRET = 'nexora-4e2-shutdown-secret';

  try {
    // Scenario A: Clean drain within grace period + duplicate signal deduplication
    let releaseJob!: () => void;
    const activeJobPromise = new Promise<void>((resolve) => {
      releaseJob = resolve;
    });
    trackActiveWorkerJobForTesting(activeJobPromise, 'drain-test-worker');

    let httpCloseCalls = 0;
    let poolCloseCalls = 0;
    const exitCodes: number[] = [];

    const handler = createGracefulShutdownHandler({
      server: {
        close: (cb) => {
          httpCloseCalls += 1;
          setTimeout(() => cb(), 20);
        },
      },
      gracePeriodMs: 1_000,
      closeDatabasePool: async () => {
        poolCloseCalls += 1;
      },
      onExit: (code) => {
        exitCodes.push(code);
      },
    });

    // Finish active job after 40ms
    setTimeout(() => releaseJob(), 40);

    // Fire SIGTERM and duplicate SIGINT concurrently
    const [o1, o2] = await Promise.all([handler.trigger('SIGTERM'), handler.trigger('SIGINT')]);

    assert.equal(handler.getInvocationCount(), 2);
    assert.deepEqual(o1, o2, 'Duplicate shutdown signals must share a single shutdown execution');
    assert.equal(httpCloseCalls, 1, 'HTTP server close must run only once');
    assert.equal(poolCloseCalls, 1, 'Pool close must run only once');
    assert.equal(exitCodes.length, 1);
    assert.equal(o1.jobsDrained, true);
    assert.equal(o1.timedOut, false);
    assert.equal(o1.exitCode, 0);

    // While shutdown flag is active, POST /api/internal/worker/tick must return 503
    const tickDuringShutdown = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: { Authorization: 'Bearer nexora-4e2-shutdown-secret' },
    });
    assert.equal(tickDuringShutdown.status, 503);
    const tickBody = await tickDuringShutdown.json();
    assert.equal(tickBody.code, 'SERVER_SHUTTING_DOWN');

    // Scenario B: Stuck job exceeds grace period -> bounded exit + releases held locks without hanging
    resetWorkerShutdownForTesting();
    let stuckRelease!: () => void;
    const stuckJobPromise = new Promise<void>((resolve) => {
      stuckRelease = resolve;
    });
    const stuckWorkerId = `http-tick-${process.pid}`;
    trackActiveWorkerJobForTesting(stuckJobPromise, stuckWorkerId);

    const { workflow: wf } = await createOrUpdateWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e2.test', {
      name: 'Shutdown Lock Release WF',
      triggerEvent: 'phase4e2.shutdown.lock',
      status: 'active',
      nodes: [
        { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'phase4e2.shutdown.lock' } },
        { id: 'a1', type: 'action', label: 'Task', position: { x: 200, y: 0 }, config: { actionType: 'create_task', taskTitle: 'Lock Task' } },
      ],
      edges: [{ id: 'e1', source: 't1', target: 'a1' }],
    });
    const { job: lockedJob } = await seedExecutionAndJob({
      organizationId: orgAId,
      workflowId: wf.id,
      triggerEvent: 'phase4e2.shutdown.lock',
      execStatus: 'running',
      jobStatus: 'running',
      lockedAt: new Date(),
      lockedByWorker: stuckWorkerId,
      attempts: 1,
      maxAttempts: 3,
      runAt: new Date(),
    });

    const exitCodesB: number[] = [];
    const timeoutHandler = createGracefulShutdownHandler({
      server: {
        close: (cb) => cb(),
      },
      gracePeriodMs: 120,
      closeDatabasePool: async () => {},
      onExit: (code) => exitCodesB.push(code),
    });

    const t0 = Date.now();
    const outcomeB = await timeoutHandler.trigger('SIGTERM');
    const elapsed = Date.now() - t0;

    stuckRelease();
    assert.ok(elapsed < 2_500, `Shutdown must remain bounded and never hang (took ${elapsed}ms)`);
    assert.equal(outcomeB.jobsDrained, false);
    assert.equal(outcomeB.timedOut, true);
    assert.equal(outcomeB.exitCode, 1);
    assert.ok(outcomeB.locksReleased >= 1, 'Shutdown timeout should safely release locks held by this worker');
    assert.deepEqual(exitCodesB, [1]);

    const [releasedJob] = await db.select().from(automationJobs).where(eq(automationJobs.id, lockedJob.id));
    assert.equal(releasedJob.status, 'queued');
    assert.equal(releasedJob.lockedAt, null);
    assert.equal(releasedJob.lockedByWorker, null);
  } finally {
    resetWorkerShutdownForTesting();
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

// ============================================================================
// 18. OUTBOUND REQUEST TIMEOUT PROPAGATION (MOCKED FETCH, ZERO EXTERNAL CALLS)
// ============================================================================

test('Phase 4E-2 #18: Outbound WhatsApp API fetch enforces AbortSignal.timeout and propagates timeout errors cleanly without false success', async () => {
  const prevLiveApi = process.env.WHATSAPP_LIVE_API;
  const prevEncKey = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  process.env.WHATSAPP_LIVE_API = 'true';
  process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  try {
    // Configure sandbox WhatsApp credentials + customer + conversation in Org A
    await updateWhatsAppConfigWorkflow(orgAId, {
      phoneNumberId: '100200300400',
      wabaId: 'waba-4e2-test',
      accessToken: 'test-wa-token-never-sent-externally',
    });

    const [cust] = await db
      .insert(customers)
      .values({
        organizationId: orgAId,
        name: 'Timeout Test Customer',
        email: `timeout-${Date.now()}@nexora-phase4e2.test`,
        phone: '+919876543210',
      })
      .returning();

    const [conv] = await db
      .insert(conversations)
      .values({
        organizationId: orgAId,
        customerId: cust.id,
        channel: 'whatsapp',
        status: 'open',
      })
      .returning();

    let receivedSignal: AbortSignal | null | undefined;
    const hangingFetch: typeof fetch = (_url, init) => {
      receivedSignal = init?.signal;
      return new Promise((_resolve, reject) => {
        if (!init?.signal) return;
        const onAbort = () => {
          const abortReason = init.signal?.reason;
          if (abortReason instanceof Error) {
            reject(abortReason);
          } else {
            const err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            reject(err);
          }
        };
        if (init.signal.aborted) {
          onAbort();
          return;
        }
        init.signal.addEventListener('abort', onAbort, { once: true });
      });
    };

    await assert.rejects(
      async () =>
        sendWhatsAppMessageWorkflow(orgAId, conv.id, 'Timeout verification message', true, {
          allowLiveApiInTest: true,
          fetchImpl: hangingFetch,
          timeoutMs: 50,
        }),
      (err: any) =>
        err?.name === 'OutboundTimeoutError' &&
        err?.code === 'OUTBOUND_REQUEST_TIMEOUT' &&
        String(err?.message).includes('timed out')
    );

    assert.ok(receivedSignal instanceof AbortSignal, 'Outbound fetch must receive an AbortSignal timeout');
    assert.equal(receivedSignal.aborted, true, 'AbortSignal must fire on timeout');

    // Ensure zero fake messages were saved on timeout failure
    const savedMsgs = await db
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.conversationId, conv.id));
    assert.equal(savedMsgs.length, 0, 'Timeout failure must never be converted to false success or persist a sent message');
  } finally {
    if (prevLiveApi === undefined) delete process.env.WHATSAPP_LIVE_API;
    else process.env.WHATSAPP_LIVE_API = prevLiveApi;
    if (prevEncKey === undefined) delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
    else process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = prevEncKey;
  }
});
