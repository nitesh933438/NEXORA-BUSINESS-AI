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
  auditLogs,
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutionLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  campaigns,
  marketingSegments,
  notifications,
  organizationMemberships,
  organizations,
  platformSettings,
  rolesPermissions,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import {
  createMarketingSegmentWorkflow,
  updateWhatsAppConfigWorkflow,
  upsertCampaignWorkflow,
} from '../src/db/phase6Workflows.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;
let empMemberUserId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b7-org-a': {
    uid: 'phase4e3b7-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b7.test',
    name: 'Phase 4E3B7 Owner A',
  },
  'token-4e3b7-org-b': {
    uid: 'phase4e3b7-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b7.test',
    name: 'Phase 4E3B7 Owner B',
  },
  'token-4e3b7-emp-a': {
    uid: 'phase4e3b7-emp-a-uid',
    email: 'emp.a@nexora-phase4e3b7.test',
    name: 'Phase 4E3B7 Employee A',
  },
};

async function apiCall(
  tokenKey: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenKey}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

async function cleanPhase4e3b7Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(campaigns);
  await db.delete(marketingSegments);
  await db.delete(notifications);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  await db
    .update(rolesPermissions)
    .set({ canView: false, canCreate: false, canEdit: false, canDelete: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'marketing-campaigns')
      )
    );
  resetWorkerShutdownForTesting();
}

async function ensureEmpMemberInOrgA() {
  const existing = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgAId),
        eq(organizationMemberships.userId, empMemberUserId)
      )
    );
  if (existing.length > 0) return existing[0].id;
  const [inserted] = await db
    .insert(organizationMemberships)
    .values({
      organizationId: orgAId,
      userId: empMemberUserId,
      role: 'employee',
      status: 'active',
    })
    .returning();
  return inserted.id;
}

async function createCampaignCompletedWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  messageTemplate: string;
  condition?: { field: string; operator: 'equals' | 'not_equals' | 'contains' | 'greater_than'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: 'Trigger campaign.completed',
      position: { x: 50, y: 100 },
      config: { triggerEvent: 'campaign.completed', triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Campaign Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Notify Campaign Completed',
      position: { x: 450, y: 100 },
      config: {
        actionType: 'create_notification',
        messageTemplate: params.messageTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'c1', branch: 'default' });
    edges.push({ id: 'e2', source: 'c1', target: 'a1', branch: 'true' });
  } else {
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Notify Campaign Completed',
      position: { x: 300, y: 100 },
      config: {
        actionType: 'create_notification',
        messageTemplate: params.messageTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'a1', branch: 'default' });
  }

  return createOrUpdateWorkflow(params.orgId, params.userId, params.userEmail, {
    name: params.name,
    triggerEvent: 'campaign.completed',
    actionSummary: 'Notify on campaign completed',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });
}

let prevWaEncKey: string | undefined;

before(async () => {
  process.env.NODE_ENV = 'test';
  prevWaEncKey = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY ||=
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  resetWorkerShutdownForTesting();

  setTokenVerifierForTesting(async (token) => {
    const match = TEST_TOKENS[token];
    if (!match) throw new Error('Invalid test token');
    return match as any;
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

  const meA = await apiCall('token-4e3b7-org-a', 'GET', '/api/me');
  assert.equal(meA.status, 200);
  orgAId = meA.data.workspaces[0].organization.id;
  userAId = meA.data.user.id;

  const meB = await apiCall('token-4e3b7-org-b', 'GET', '/api/me');
  assert.equal(meB.status, 200);
  orgBId = meB.data.workspaces[0].organization.id;
  userBId = meB.data.user.id;

  const meEmp = await apiCall('token-4e3b7-emp-a', 'GET', '/api/me');
  assert.equal(meEmp.status, 200);
  empMemberUserId = meEmp.data.user.id;

  await ensureEmpMemberInOrgA();
  await cleanPhase4e3b7Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  setTokenVerifierForTesting(null);
  if (prevWaEncKey === undefined) delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  else process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = prevWaEncKey;
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Transitioning an existing campaign to completed emits campaign.completed and executes via worker tick', async () => {
  await cleanPhase4e3b7Tables();

  const wf = await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'On Campaign Completed Alert',
    messageTemplate: 'Campaign {{name}} ({{channel}}) completed with budget {{budget}}',
    condition: { field: 'channel', operator: 'equals', value: 'whatsapp' },
  });

  const created = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    {
      name: 'Q4 WhatsApp Renewal Push',
      channel: 'whatsapp',
      objective: 'retention',
      status: 'running',
      budget: 12500,
    }
  );
  assert.equal(created.status, 'running');

  // Creation must not emit
  const execsBefore = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execsBefore.length, 0);

  // Transition running -> completed
  const completed = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'completed' },
    created.id
  );
  assert.equal(completed.status, 'completed');

  const execsAfter = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.organizationId, orgAId),
        eq(automationExecutions.workflowId, wf.workflow.id)
      )
    );
  assert.equal(execsAfter.length, 1);
  assert.equal(execsAfter[0].triggerEvent, 'campaign.completed');
  assert.equal(execsAfter[0].triggerSourceId, `camp:${created.id}`);
  assert.equal(execsAfter[0].status, 'pending');

  const queuedJobs = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.executionId, execsAfter[0].id));
  assert.equal(queuedJobs.length, 1);
  assert.equal(queuedJobs[0].status, 'queued');

  const tick = await runBoundedWorkerTick({
    workerId: 'worker-4e3b7-1',
    maxJobs: 10,
    maxDurationMs: 8000,
    maxScheduleTriggers: 0,
  });
  assert.equal(tick.queue.claimedCount, 1);
  assert.equal(tick.queue.completedCount, 1);

  const [completedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, execsAfter[0].id));
  assert.equal(completedExec.status, 'completed');

  const orgNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(orgNotifs.length, 1);
  assert.ok(orgNotifs[0].message.includes('Q4 WhatsApp Renewal Push'));
  assert.ok(orgNotifs[0].message.includes('whatsapp'));
  assert.ok(orgNotifs[0].message.includes('12500'));
});

test('2. Creation (even with status completed), draft/scheduled/running/paused/failed, metadata edits, reads, and unrelated marketing mutations emit nothing', async () => {
  await cleanPhase4e3b7Tables();

  await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'Strict Transition Guard WF',
    messageTemplate: 'Completed {{name}}',
  });

  // 1) HTTP POST creation with draft and even with status: 'completed'
  const createDraftRes = await apiCall('token-4e3b7-org-a', 'POST', `/api/organizations/${orgAId}/campaigns`, {
    name: 'Draft Campaign',
    channel: 'email',
    status: 'draft',
    budget: 1000,
  });
  assert.equal(createDraftRes.status, 201);
  const draftCampId = createDraftRes.data.campaign.id;

  const createCompletedDirectlyRes = await apiCall(
    'token-4e3b7-org-a',
    'POST',
    `/api/organizations/${orgAId}/campaigns`,
    {
      name: 'Direct Completed Creation Must Not Emit',
      channel: 'sms',
      status: 'completed',
      budget: 500,
    }
  );
  assert.equal(createCompletedDirectlyRes.status, 201);

  // 2) Lifecycle updates that do NOT transition to 'completed'
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'scheduled', scheduledAt: '2026-12-15T10:00:00Z' },
    draftCampId
  );
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'running', name: 'Renamed Running Campaign', budget: 2500 },
    draftCampId
  );
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'paused' },
    draftCampId
  );
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'failed' },
    draftCampId
  );
  // Unknown / unsupported status string must not invent a new status or emit
  const afterBogus = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'finished_custom' },
    draftCampId
  );
  assert.equal(afterBogus.status, 'failed');

  // 3) Read-only endpoints
  const listRes = await apiCall('token-4e3b7-org-a', 'GET', `/api/organizations/${orgAId}/campaigns`);
  assert.equal(listRes.status, 200);
  const bundleRes = await apiCall('token-4e3b7-org-a', 'GET', `/api/organizations/${orgAId}/bundle`);
  assert.equal(bundleRes.status, 200);

  // 4) Unrelated marketing mutations: segment creation & WhatsApp config update
  const segRes = await apiCall('token-4e3b7-org-a', 'POST', `/api/organizations/${orgAId}/segments`, {
    name: 'VIP Retention Segment',
    description: 'High value buyers',
  });
  assert.equal(segRes.status, 201);
  await createMarketingSegmentWorkflow(orgAId, { name: 'Direct Segment' });
  await updateWhatsAppConfigWorkflow(orgAId, {
    phoneNumberId: 'pn-4e3b7-1',
    wabaId: 'waba-4e3b7-1',
    accessToken: 'wa-secret-token-value',
    webhookVerificationToken: 'verify-4e3b7',
    status: 'connected',
  });

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 0);
});

test('3. Repeated completion requests, metadata edits while already completed, and idempotent replay produce strictly one execution', async () => {
  await cleanPhase4e3b7Tables();

  await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'Dedup Completion WF',
    messageTemplate: 'Campaign {{name}} finished',
  });

  const camp = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { name: 'Festival Launch', channel: 'email', status: 'scheduled' }
  );

  // Transition scheduled -> completed (should emit 1)
  const firstComplete = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'completed' },
    camp.id
  );
  assert.equal(firstComplete.status, 'completed');

  // Repeated completed update (no-op status)
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'completed' },
    camp.id
  );

  // Metadata edit while already completed
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { name: 'Festival Launch (Archived Copy)', budget: 9999 },
    camp.id
  );

  // Direct idempotency replay with same sourceId + salt
  const replayRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'campaign.completed',
    sourceId: `camp:${camp.id}`,
    idempotencySalt: 'completed',
    executeImmediately: false,
    payload: {
      entityType: 'campaign',
      id: camp.id,
      campaignId: camp.id,
      name: camp.name,
      channel: camp.channel,
      status: 'completed',
    },
  });
  assert.equal(replayRes.executionIds.length, 1);

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 1);
});

test('4. Failed updates emit nothing and concurrent completion transitions serialize safely to one emission', async () => {
  await cleanPhase4e3b7Tables();

  await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'Concurrency Guard WF',
    messageTemplate: 'Completed {{name}}',
  });

  const camp = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { name: 'Concurrent Broadcast', channel: 'whatsapp', status: 'running' }
  );

  // Failed updates (empty name / invalid scheduledAt / missing ID / invalid campaignId)
  await assert.rejects(
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { name: '   ', status: 'completed' },
      camp.id
    ),
    (err: any) => err?.code === 'INVALID_CAMPAIGN_NAME'
  );
  await assert.rejects(
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { scheduledAt: 'not-a-valid-date', status: 'completed' },
      camp.id
    ),
    (err: any) => err?.code === 'INVALID_SCHEDULED_DATE'
  );
  await assert.rejects(
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { status: 'completed' },
      0
    ),
    (err: any) => err?.code === 'INVALID_CAMPAIGN_ID'
  );
  await assert.rejects(
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { status: 'completed' },
      99999999
    ),
    (err: any) => err?.code === 'CAMPAIGN_NOT_FOUND'
  );

  const execsAfterFailures = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execsAfterFailures.length, 0);

  // Concurrent transition attempts
  const results = await Promise.allSettled([
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { status: 'completed' },
      camp.id
    ),
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { status: 'completed' },
      camp.id
    ),
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { status: 'completed' },
      camp.id
    ),
  ]);
  assert.ok(results.every((r) => r.status === 'fulfilled'));

  const execsAfterConcurrency = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execsAfterConcurrency.length, 1);
});

test('5. Tenant isolation, RBAC enforcement, and cross-tenant rejection', async () => {
  await cleanPhase4e3b7Tables();

  // Org A & Org B each register a campaign.completed workflow
  await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'Org A Campaign WF',
    messageTemplate: 'Org A: {{name}}',
  });
  await createCampaignCompletedWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: TEST_TOKENS['token-4e3b7-org-b'].email,
    name: 'Org B Campaign WF',
    messageTemplate: 'Org B: {{name}}',
  });

  // RBAC: employee without marketing-campaigns create/view permission is denied on HTTP endpoints
  const deniedCreate = await apiCall('token-4e3b7-emp-a', 'POST', `/api/organizations/${orgAId}/campaigns`, {
    name: 'Unauthorized Employee Campaign',
    channel: 'email',
  });
  assert.equal(deniedCreate.status, 403);

  const deniedView = await apiCall('token-4e3b7-emp-a', 'GET', `/api/organizations/${orgAId}/campaigns`);
  assert.equal(deniedView.status, 403);

  // Tenant override rejection on both HTTP & workflow paths
  const spoofHttp = await apiCall('token-4e3b7-org-a', 'POST', `/api/organizations/${orgAId}/campaigns`, {
    name: 'Tenant Spoof Campaign',
    channel: 'whatsapp',
    organizationId: orgBId,
  });
  assert.equal(spoofHttp.status, 400);
  assert.equal(spoofHttp.data.code, 'TENANT_OVERRIDE_FORBIDDEN');

  const orgACamp = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { name: 'Org A Promo', channel: 'email', status: 'running' }
  );

  await assert.rejects(
    upsertCampaignWorkflow(
      orgAId,
      userAId,
      TEST_TOKENS['token-4e3b7-org-a'].email,
      { status: 'completed', orgId: orgBId },
      orgACamp.id
    ),
    (err: any) => err?.code === 'TENANT_OVERRIDE_FORBIDDEN'
  );

  // Cross-tenant update attempt (Org B user trying to complete Org A's campaign) must fail with 404
  await assert.rejects(
    upsertCampaignWorkflow(
      orgBId,
      userBId,
      TEST_TOKENS['token-4e3b7-org-b'].email,
      { status: 'completed' },
      orgACamp.id
    ),
    (err: any) => err?.code === 'CAMPAIGN_NOT_FOUND'
  );

  // Confirm Org A campaign stayed 'running' and zero executions created in either org
  const [stillRunning] = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, orgACamp.id));
  assert.equal(stillRunning.status, 'running');
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Complete Org A's campaign as Org A -> only Org A triggers fire
  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'completed' },
    orgACamp.id
  );

  const orgAExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  const orgBExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgBId));
  assert.equal(orgAExecs.length, 1);
  assert.equal(orgBExecs.length, 0);
});

test('6. Payload minimization & sanitization strips audience, recipients, message content, secrets, and tenant overrides', async () => {
  await cleanPhase4e3b7Tables();

  await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'Payload Hygiene WF',
    messageTemplate: 'Finished {{name}}',
  });

  const camp = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    {
      name: 'Sanitized Campaign',
      channel: 'whatsapp',
      objective: 'conversion',
      status: 'running',
      budget: '3200.50',
      metadataJson: JSON.stringify({
        recipients: ['vip@example.com', '+919999999999'],
        messageBody: 'Secret promotional copy',
        token: 'do-not-leak',
      }),
    }
  );

  await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { status: 'completed' },
    camp.id
  );

  const [execRow] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.ok(execRow);

  const parsed = JSON.parse(execRow.payloadJson || '{}');
  assert.equal(parsed.entityType, 'campaign');
  assert.equal(parsed.id, camp.id);
  assert.equal(parsed.campaignId, camp.id);
  assert.equal(parsed.name, 'Sanitized Campaign');
  assert.equal(parsed.channel, 'whatsapp');
  assert.equal(parsed.objective, 'conversion');
  assert.equal(parsed.previousStatus, 'running');
  assert.equal(parsed.status, 'completed');
  assert.equal(parsed.budget, 3200.5);
  assert.equal(parsed.conversions, 0);
  assert.equal(typeof parsed.completedAt, 'string');

  // Ensure no audience/recipient/message/secret/tenant leak
  assert.equal('organizationId' in parsed, false);
  assert.equal('assignedToId' in parsed, false);
  assert.equal('metadataJson' in parsed, false);
  assert.equal('recipients' in parsed, false);
  assert.equal('recipientList' in parsed, false);
  assert.equal('contacts' in parsed, false);
  assert.equal('audience' in parsed, false);
  assert.equal('emails' in parsed, false);
  assert.equal('phones' in parsed, false);
  assert.equal('messageBody' in parsed, false);
  assert.equal('messageContent' in parsed, false);
  assert.equal('whatsappMessage' in parsed, false);
  assert.equal('token' in parsed, false);
  assert.equal(execRow.payloadJson?.includes('vip@example.com'), false);
  assert.equal(execRow.payloadJson?.includes('Secret promotional copy'), false);
  assert.equal(execRow.payloadJson?.includes('do-not-leak'), false);

  // Direct sanitizer test via publishBusinessEvent with forbidden marketing keys
  const directRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'campaign.completed',
    sourceId: 'camp:sanitizer-check',
    idempotencySalt: 'completed',
    executeImmediately: false,
    payload: {
      entityType: 'campaign',
      id: 999,
      campaignId: 999,
      name: 'Direct Hygiene Check',
      organizationId: orgBId,
      recipients: ['leak@example.com'],
      recipientList: ['leak2@example.com'],
      contacts: ['John'],
      audience: ['VIP'],
      emails: ['a@b.com'],
      phones: ['+12345'],
      messageBody: 'Private body',
      messageContent: 'Private content',
      whatsappMessage: 'Private WA',
      metadataJson: '{"secret":"x"}',
      token: 'tok-123',
      secret: 'sec-123',
    },
  });
  assert.equal(directRes.executionIds.length, 1);
  const [directExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, directRes.executionIds[0]));
  const directParsed = JSON.parse(directExec.payloadJson || '{}');
  for (const forbidden of [
    'organizationId',
    'recipients',
    'recipientList',
    'contacts',
    'audience',
    'emails',
    'phones',
    'messageBody',
    'messageContent',
    'whatsappMessage',
    'metadataJson',
    'token',
    'secret',
  ]) {
    assert.equal(forbidden in directParsed, false, `Expected ${forbidden} to be stripped`);
  }
});

test('7. Transaction rollback after publishBusinessEvent leaves zero orphaned automation executions or jobs', async () => {
  await cleanPhase4e3b7Tables();

  await createCampaignCompletedWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b7-org-a'].email,
    name: 'Rollback Consistency WF',
    messageTemplate: 'Completed {{name}}',
  });

  const camp = await upsertCampaignWorkflow(
    orgAId,
    userAId,
    TEST_TOKENS['token-4e3b7-org-a'].email,
    { name: 'Rollback Campaign', channel: 'email', status: 'running' }
  );

  await assert.rejects(
    db.transaction(async (tx) => {
      const [updated] = await tx
        .update(campaigns)
        .set({ status: 'completed', updatedAt: new Date() })
        .where(and(eq(campaigns.id, camp.id), eq(campaigns.organizationId, orgAId)))
        .returning();

      await publishBusinessEvent({
        organizationId: orgAId,
        eventType: 'campaign.completed',
        sourceId: `camp:${updated.id}`,
        idempotencySalt: 'completed',
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'campaign',
          id: updated.id,
          campaignId: updated.id,
          name: updated.name,
          channel: updated.channel,
          status: updated.status,
        },
      });

      throw new Error('SIMULATED_POST_EVENT_ROLLBACK');
    }),
    /SIMULATED_POST_EVENT_ROLLBACK/
  );

  const [campAfter] = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, camp.id));
  assert.equal(campAfter.status, 'running');

  const execsAfter = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  const jobsAfter = await db
    .select()
    .from(automationJobs)
    .where(eq(automationJobs.organizationId, orgAId));
  assert.equal(execsAfter.length, 0);
  assert.equal(jobsAfter.length, 0);
});
