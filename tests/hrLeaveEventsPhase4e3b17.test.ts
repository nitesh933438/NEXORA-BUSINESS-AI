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
  attendance,
  auditLogs,
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutionLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  departments,
  employees,
  leaveApplications,
  leaveTypes,
  notifications,
  organizations,
  platformSettings,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  resetWorkerShutdownForTesting,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import { submitLeaveApplicationWorkflow, decideLeaveApplicationWorkflow } from '../src/db/phase4Workflows.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b17-org-a': {
    uid: 'phase4e3b17-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b17.test',
    name: 'Phase 4E3B17 Owner A',
  },
  'token-4e3b17-org-b': {
    uid: 'phase4e3b17-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b17.test',
    name: 'Phase 4E3B17 Owner B',
  },
};

async function cleanPhase4e3b17Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(leaveApplications);
  await db.delete(leaveTypes);
  await db.delete(attendance);
  await db.delete(employees);
  await db.delete(departments);
  await db.delete(notifications);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  resetWorkerShutdownForTesting();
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
    headers: { Authorization: 'Bearer token-4e3b17-org-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3b17-org-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  await cleanPhase4e3b17Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Phase 4E-3B17: leave.submitted and leave.decided workflows and events', async () => {
  await cleanPhase4e3b17Tables();

  // Create test employees in Org A and Org B
  const [empA] = await db.insert(employees).values({
    organizationId: orgAId,
    employeeCode: 'EMP-A-1',
    fullName: 'Alice Employee A',
    designation: 'Software Engineer',
    email: 'alice.a@test.com',
    status: 'active',
    joiningDate: '2026-01-01',
  }).returning();
  const empAId = empA.id;

  const [empB] = await db.insert(employees).values({
    organizationId: orgBId,
    employeeCode: 'EMP-B-1',
    fullName: 'Bob Employee B',
    designation: 'Product Manager',
    email: 'bob.b@test.com',
    status: 'active',
    joiningDate: '2026-01-01',
  }).returning();
  const empBId = empB.id;

  // 1. Create active workflows for leave.submitted and leave.decided in Org A
  await createOrUpdateWorkflow(orgAId, userAId, TEST_TOKENS['token-4e3b17-org-a'].email, {
    name: 'Leave Submitted Workflow',
    triggerEvent: 'leave.submitted',
    actionSummary: 'Notify on leave submission',
    status: 'active',
    isActive: true,
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'leave.submitted', triggerType: 'event' } },
      { id: 'a1', type: 'action', label: 'Notify', position: { x: 100, y: 0 }, config: { actionType: 'create_notification', messageTemplate: 'Leave submitted' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1', branch: 'default' }],
  });

  await createOrUpdateWorkflow(orgAId, userAId, TEST_TOKENS['token-4e3b17-org-a'].email, {
    name: 'Leave Decided Workflow',
    triggerEvent: 'leave.decided',
    actionSummary: 'Notify on leave decision',
    status: 'active',
    isActive: true,
    nodes: [
      { id: 't1', type: 'trigger', label: 'Trigger', position: { x: 0, y: 0 }, config: { triggerEvent: 'leave.decided', triggerType: 'event' } },
      { id: 'a1', type: 'action', label: 'Notify', position: { x: 100, y: 0 }, config: { actionType: 'create_notification', messageTemplate: 'Leave decided' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1', branch: 'default' }],
  });

  // 2. Test leave.submitted emission on valid submission
  const leaveApp = await submitLeaveApplicationWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b17-org-a'].email,
    {
      employeeId: empAId,
      startDate: '2026-10-01',
      endDate: '2026-10-03',
      totalDays: 3,
      reason: 'Vacation trip',
    }
  );
  assert.ok(leaveApp.id);
  assert.equal(leaveApp.status, 'pending');

  const execsSubmitted = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'leave.submitted')));
  assert.equal(execsSubmitted.length, 1);

  const payloadSubmitted = JSON.parse(execsSubmitted[0].payloadJson);
  assert.equal(payloadSubmitted.entityType, 'leave_application');
  assert.equal(payloadSubmitted.leaveId, leaveApp.id);
  assert.equal(payloadSubmitted.employeeId, empAId);
  assert.equal(payloadSubmitted.employeeName, 'Alice Employee A');
  assert.equal(payloadSubmitted.totalDays, 3);
  assert.equal(payloadSubmitted.status, 'pending');

  // 3. Test cross-tenant leave submission rejection
  await assert.rejects(async () => {
    await submitLeaveApplicationWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b17-org-a'].email,
      {
        employeeId: empBId, // Belongs to Org B
        startDate: '2026-10-05',
        endDate: '2026-10-06',
        totalDays: 2,
        reason: 'Cross tenant test',
      }
    );
  });

  // 4. Test leave.decided emission on approval
  const decisionResult = await decideLeaveApplicationWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b17-org-a'].email,
    leaveApp.id,
    'approved'
  );
  assert.equal(decisionResult.leaveApplication.status, 'approved');

  const execsDecided = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'leave.decided')));
  assert.equal(execsDecided.length, 1);

  const payloadDecided = JSON.parse(execsDecided[0].payloadJson);
  assert.equal(payloadDecided.entityType, 'leave_application');
  assert.equal(payloadDecided.leaveId, leaveApp.id);
  assert.equal(payloadDecided.decision, 'approved');
  assert.equal(payloadDecided.status, 'approved');
  assert.equal(payloadDecided.previousStatus, 'pending');
  assert.equal(payloadDecided.approvedByEmail, TEST_TOKENS['token-4e3b17-org-a'].email);

  // 5. Test repeated / no-op decision does not emit duplicate event
  await assert.rejects(async () => {
    await decideLeaveApplicationWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b17-org-a'].email,
      leaveApp.id,
      'rejected'
    );
  });

  const execsDecidedAfter = await db
    .select()
    .from(automationExecutions)
    .where(and(eq(automationExecutions.organizationId, orgAId), eq(automationExecutions.triggerEvent, 'leave.decided')));
  assert.equal(execsDecidedAfter.length, 1); // Still exactly 1 event
});
