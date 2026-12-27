import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  contactConsents,
  conversationMessages,
  conversations,
  customers,
  organizationMemberships,
  organizations,
  rolesPermissions,
  subscriptions,
  users,
  whatsappAccounts,
} from '../src/db/schema.ts';
import {
  formatSafeErrorForLog,
  getSafeClientErrorMessage,
  redactSensitiveText,
} from '../src/lib/safeError.ts';
import { AppSecurityError } from '../src/lib/validation.ts';
import {
  executeControlledAction,
  formatWorkflowRecord,
} from '../src/db/phase7AutomationEngine.ts';
import { executeAuthorizedAiToolCall } from '../src/db/aiWorkflow.ts';
import { getSystemHealthWorkflow } from '../src/db/phase9PlatformWorkflows.ts';
import { parseApiResponse } from '../src/lib/apiClient.ts';
import { updateKanbanTask } from '../src/db/phase4Workflows.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { ReportBuilderView } from '../src/components/ReportBuilderView.tsx';
import { AiAssistantView } from '../src/components/AiAssistantView.tsx';
import { SuperAdminControlCenterView } from '../src/components/modules/SuperAdminControlCenterView.tsx';

let server: Server;
let baseUrl = '';

const TOKEN_OWNER_A = 'phase4d4-owner-a-token';
const TOKEN_OWNER_B = 'phase4d4-owner-b-token';

const TEST_USERS = {
  [TOKEN_OWNER_A]: {
    uid: 'phase4d4-owner-a-uid',
    email: 'owner.a@nexora-phase4d4.test',
    email_verified: true,
    name: 'Phase4D4 Owner A',
  },
  [TOKEN_OWNER_B]: {
    uid: 'phase4d4-owner-b-uid',
    email: 'owner.b@nexora-phase4d4.test',
    email_verified: true,
    name: 'Phase4D4 Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAId = 0;
let ownerBId = 0;
let customerAId = 0;
let convAId = 0;
let convBId = 0;

function makeWorkspaceCtx(overrides: Partial<WorkspaceContextValue> = {}): WorkspaceContextValue {
  return {
    firebaseUser: {
      uid: 'phase4d4-owner-a-uid',
      email: 'owner.a@nexora-phase4d4.test',
      displayName: 'Phase4D4 Owner A',
    } as any,
    userProfile: {
      id: ownerAId || 1,
      uid: 'phase4d4-owner-a-uid',
      email: 'owner.a@nexora-phase4d4.test',
      fullName: 'Phase4D4 Owner A',
      isSuperAdmin: true,
    },
    workspaces: [],
    activeOrg: {
      id: orgAId || 1,
      name: 'Phase4D4 Workspace',
      slug: 'phase4d4-workspace',
      industry: 'SaaS',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth',
      defaultTaxRate: '0',
      createdAt: new Date().toISOString(),
    },
    bundle: {
      organization: { id: orgAId || 1, name: 'Phase4D4 Workspace', currency: 'USD' },
      permissions: [
        { moduleKey: 'ai-assistant', canView: true, canCreate: true, canEdit: true, canDelete: true },
        { moduleKey: 'analytics-reports', canView: true, canCreate: true, canEdit: true, canDelete: true },
        { moduleKey: 'whatsapp', canView: true, canCreate: true, canEdit: true, canDelete: true },
      ],
      savedReports: [],
      invoices: [],
    } as any,
    effectiveRole: 'owner',
    actualRole: 'owner',
    sampleMode: false,
    setSampleMode: () => {},
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    authInitializing: false,
    loading: false,
    syncState: 'ready',
    syncErrorDetails: null,
    error: null,
    activeModule: 'overview',
    setActiveModule: () => {},
    viewMode: 'app',
    setViewMode: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    signInWithGoogle: async () => {},
    signInWithEmail: async () => {},
    registerWithEmail: async () => {},
    sendPasswordReset: async () => {},
    enterWorkspaceSandbox: async () => {},
    logoutWorkspace: async () => {},
    switchOrganization: () => {},
    refreshWorkspace: async () => {},
    createOrganization: async () => {},
    createRecord: async () => {},
    updateOrgSettings: async () => {},
    apiRequest: (async () => ({})) as any,
    formatCurrency: (val) => `$${Number(val || 0).toFixed(2)}`,
    joinWorkspaceWithToken: async () => {},
    ...overrides,
  };
}

before(async () => {
  setTokenVerifierForTesting(async (token: string) => {
    const u = (TEST_USERS as any)[token];
    if (!u) throw new Error('Invalid test token');
    return u;
  });

  const app = createApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  for (const userDef of Object.values(TEST_USERS)) {
    await db
      .insert(users)
      .values({
        uid: userDef.uid,
        email: userDef.email,
        fullName: userDef.name,
        isSuperAdmin: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: userDef.email, fullName: userDef.name },
      });
  }

  const [uA] = await db.select().from(users).where(eq(users.uid, TEST_USERS[TOKEN_OWNER_A].uid));
  const [uB] = await db.select().from(users).where(eq(users.uid, TEST_USERS[TOKEN_OWNER_B].uid));
  ownerAId = uA.id;
  ownerBId = uB.id;

  const [orgA] = await db
    .insert(organizations)
    .values({
      name: 'Phase 4D4 Org A',
      slug: `phase4d4-org-a-${Date.now()}`,
      industry: 'SaaS',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth',
    })
    .returning();
  orgAId = orgA.id;

  const [orgB] = await db
    .insert(organizations)
    .values({
      name: 'Phase 4D4 Org B',
      slug: `phase4d4-org-b-${Date.now()}`,
      industry: 'SaaS',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth',
    })
    .returning();
  orgBId = orgB.id;

  await db.insert(organizationMemberships).values([
    { organizationId: orgAId, userId: ownerAId, role: 'owner', status: 'active' },
    { organizationId: orgBId, userId: ownerBId, role: 'owner', status: 'active' },
  ]);

  const renewsAt = new Date(Date.now() + 30 * 86400 * 1000).toISOString();
  await db.insert(subscriptions).values([
    { organizationId: orgAId, planName: 'Growth', status: 'active', billingCycle: 'monthly', amount: '0.00', currency: 'USD', renewsAt },
    { organizationId: orgBId, planName: 'Growth', status: 'active', billingCycle: 'monthly', amount: '0.00', currency: 'USD', renewsAt },
  ]);

  await db.insert(rolesPermissions).values([
    { organizationId: orgAId, role: 'owner', moduleKey: 'overview', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { organizationId: orgAId, role: 'owner', moduleKey: 'ai-assistant', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { organizationId: orgBId, role: 'owner', moduleKey: 'overview', canView: true, canCreate: true, canEdit: true, canDelete: true },
  ]);

  const [custA] = await db
    .insert(customers)
    .values({
      organizationId: orgAId,
      name: 'Opted-Out Customer A',
      email: 'optout@org-a.test',
      phone: '+15550001111',
    })
    .returning();
  customerAId = custA.id;

  const [custB] = await db
    .insert(customers)
    .values({
      organizationId: orgBId,
      name: 'Tenant B Customer',
      email: 'cust@org-b.test',
      phone: '+15550002222',
    })
    .returning();

  const [cA] = await db
    .insert(conversations)
    .values({
      organizationId: orgAId,
      customerId: customerAId,
      channel: 'whatsapp',
      status: 'open',
    })
    .returning();
  convAId = cA.id;

  const [cB] = await db
    .insert(conversations)
    .values({
      organizationId: orgBId,
      customerId: custB.id,
      channel: 'whatsapp',
      status: 'open',
    })
    .returning();
  convBId = cB.id;
});

after(async () => {
  setTokenVerifierForTesting(null);
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  const orgIds = [orgAId, orgBId].filter((id) => id > 0);
  if (orgIds.length > 0) {
    await db.delete(contactConsents).where(inArray(contactConsents.organizationId, orgIds));
    await db.delete(whatsappAccounts).where(inArray(whatsappAccounts.organizationId, orgIds));
    const convIds = [convAId, convBId].filter((id) => id > 0);
    if (convIds.length > 0) {
      await db.delete(conversationMessages).where(inArray(conversationMessages.conversationId, convIds));
      await db.delete(conversations).where(inArray(conversations.id, convIds));
    }
    await db.delete(customers).where(inArray(customers.organizationId, orgIds));
    await db.delete(auditLogs).where(inArray(auditLogs.organizationId, orgIds));
    await db.delete(rolesPermissions).where(inArray(rolesPermissions.organizationId, orgIds));
    await db.delete(subscriptions).where(inArray(subscriptions.organizationId, orgIds));
    await db.delete(organizationMemberships).where(inArray(organizationMemberships.organizationId, orgIds));
    await db.delete(organizations).where(inArray(organizations.id, orgIds));
  }
  const userIds = [ownerAId, ownerBId].filter((id) => id > 0);
  if (userIds.length > 0) {
    await db.delete(users).where(inArray(users.id, userIds));
  }
});

test('F-024 - 1: safeError redacts credentials, tokens, connection strings, and raw SQL from logs and client errors', () => {
  const rawLeak =
    'Failed connecting to postgres://admin:SuperSecretPass@db.internal:5432/nexora with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig123456 and rzp_live_AbCdEf123456 key AIzaSySecretKey1234567890';
  const redacted = redactSensitiveText(rawLeak);

  assert.equal(redacted.includes('SuperSecretPass'), false);
  assert.equal(redacted.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(redacted.includes('rzp_live_AbCdEf123456'), false);
  assert.equal(redacted.includes('AIzaSySecretKey1234567890'), false);
  assert.ok(redacted.includes('postgres://[REDACTED]'));
  assert.ok(redacted.includes('Bearer [REDACTED]'));

  const structured = formatSafeErrorForLog(new Error(rawLeak), {
    orgId: 42,
    accessToken: 'raw-secret-token',
    authorization: 'Bearer secret',
  });
  assert.equal(structured.context?.accessToken, '[REDACTED]');
  assert.equal(structured.context?.authorization, '[REDACTED]');
  assert.equal(structured.context?.orgId, 42);
  assert.equal(structured.message.includes('SuperSecretPass'), false);

  assert.equal(
    getSafeClientErrorMessage(new Error('SELECT * FROM users WHERE password = ...'), 'Safe fallback.'),
    'Safe fallback.'
  );
  assert.equal(
    getSafeClientErrorMessage(
      new AppSecurityError(403, 'FORBIDDEN', 'Permission denied for this workspace.'),
      'Safe fallback.'
    ),
    'Permission denied for this workspace.'
  );
});

test('F-024 - 2: API server returns structured JSON errors on malformed JSON, unknown /api routes, and cross-tenant failures without stack leaks', async () => {
  // 1. Malformed JSON -> 400 INVALID_JSON, never HTML or stack trace
  const badJsonRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN_OWNER_A}`,
      'Content-Type': 'application/json',
    },
    body: '{"brokenJson": ',
  });
  assert.equal(badJsonRes.status, 400);
  const badJsonBody = await badJsonRes.json();
  assert.equal(badJsonBody.code, 'INVALID_JSON');
  assert.equal(JSON.stringify(badJsonBody).includes('SyntaxError:'), false);

  // 2. Unmatched /api/* -> structured 404 JSON
  const missingApiRes = await fetch(`${baseUrl}/api/non-existent-endpoint-4d4`, {
    headers: { Authorization: `Bearer ${TOKEN_OWNER_A}` },
  });
  assert.equal(missingApiRes.status, 404);
  const missingApiBody = await missingApiRes.json();
  assert.equal(missingApiBody.code, 'API_ENDPOINT_NOT_FOUND');

  // 3. Cross-tenant access fails explicitly with 403 JSON, never empty 200
  const crossTenantRes = await fetch(`${baseUrl}/api/organizations/${orgBId}/bundle`, {
    headers: { Authorization: `Bearer ${TOKEN_OWNER_A}` },
  });
  assert.equal(crossTenantRes.status, 403);
  const crossTenantBody = await crossTenantRes.json();
  assert.ok(crossTenantBody.error);
  assert.equal('stack' in crossTenantBody, false);
});

test('F-024 - 3: Automation WhatsApp step propagates consent/cross-tenant errors instead of swallowing them and keeps sandbox fallback only when unconfigured', async () => {
  // 1. Intentional fallback: Org B has no whatsappAccounts configured -> WHATSAPP_NOT_CONFIGURED falls back cleanly to unified note
  const unconfiguredResult = await executeControlledAction(
    orgBId,
    0,
    0,
    {
      id: 'wa-sandbox-fallback',
      type: 'action',
      label: 'WhatsApp Sandbox',
      position: { x: 0, y: 0 },
      config: { actionType: 'send_whatsapp_message', messageTemplate: 'Hello {{name}}' },
    },
    { conversationId: convBId, name: 'Tenant B' }
  );
  assert.equal(unconfiguredResult.status, 'completed');

  // 2. Configure WhatsApp for Org A and opt-out customer A
  await db
    .insert(whatsappAccounts)
    .values({
      organizationId: orgAId,
      phoneNumberId: '100200300',
      wabaId: '900800700',
      accessTokenEncrypted: 'test_encrypted_wa_token_4d4',
      webhookVerificationToken: 'verify-4d4',
      status: 'connected',
    })
    .onConflictDoUpdate({
      target: whatsappAccounts.organizationId,
      set: { status: 'connected', phoneNumberId: '100200300' },
    });

  await db.insert(contactConsents).values({
    organizationId: orgAId,
    customerId: customerAId,
    channel: 'whatsapp',
    status: 'opt_out',
  });

  // Must NOT swallow CONSENT_OPT_OUT!
  await assert.rejects(
    async () => {
      await executeControlledAction(
        orgAId,
        0,
        0,
        {
          id: 'wa-optout-fail',
          type: 'action',
          label: 'WhatsApp OptOut',
          position: { x: 0, y: 0 },
          config: { actionType: 'send_whatsapp_message', messageTemplate: 'Promo message' },
        },
        { conversationId: convAId }
      );
    },
    (err: any) => err instanceof AppSecurityError && err.code === 'CONSENT_OPT_OUT'
  );

  // 3. Cross-tenant conversationId (convBId passed under orgAId) MUST throw CONVERSATION_NOT_FOUND, never swallow!
  await assert.rejects(
    async () => {
      await executeControlledAction(
        orgAId,
        0,
        0,
        {
          id: 'wa-cross-tenant-fail',
          type: 'action',
          label: 'WhatsApp Cross Tenant',
          position: { x: 0, y: 0 },
          config: { actionType: 'send_whatsapp_message', messageTemplate: 'Cross tenant probe' },
        },
        { conversationId: convBId }
      );
    },
    (err: any) => err instanceof AppSecurityError && err.code === 'CONVERSATION_NOT_FOUND'
  );
});

test('F-024 - 4: Failed workflow/DB operation propagates error and leaves no partial audit records', async () => {
  const beforeLogs = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.organizationId, orgAId), eq(auditLogs.action, 'TASK_KANBAN_MOVE')));

  await assert.rejects(
    async () => {
      await updateKanbanTask(orgAId, 99999999, 'in_progress', 1, 'owner.a@nexora-phase4d4.test');
    },
    (err: any) => err instanceof AppSecurityError && err.code === 'TASK_NOT_FOUND'
  );

  const afterLogs = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.organizationId, orgAId), eq(auditLogs.action, 'TASK_KANBAN_MOVE')));

  assert.equal(afterLogs.length, beforeLogs.length);
});

test('F-024 - 5: AI tool boundary returns safe structured error codes without raw internal exceptions and logs safely', async () => {
  const deniedToolRes = await executeAuthorizedAiToolCall(
    orgAId,
    'getRevenueStats',
    {},
    {
      actorUserId: ownerAId,
      allowedModules: { 'ai-assistant': true, 'quotations-invoices': false },
    }
  );
  assert.equal(deniedToolRes.code, 'PERMISSION_DENIED');
  assert.ok(deniedToolRes.error);

  // Unknown tool returns clean structured error
  const unknownToolRes = await executeAuthorizedAiToolCall(
    orgAId,
    'nonExistentToolName',
    {},
    { actorUserId: ownerAId, allowedModules: { 'ai-assistant': true } }
  );
  assert.equal(unknownToolRes.code, 'UNKNOWN_TOOL');
});

test('F-024 - 6: Intentional fallbacks remain functional while API client fails closed on HTTP error or HTML fallback', async () => {
  // Intentional JSON parse fallback in formatWorkflowRecord
  const formatted = formatWorkflowRecord({
    id: 101,
    organizationId: orgAId,
    name: 'Corrupt Graph Fallback Test',
    description: 'Testing intentional fallback',
    triggerEvent: 'lead.created',
    actionSummary: 'Notify',
    status: 'draft',
    isActive: false,
    currentVersion: 1,
    nodesJson: '{corrupt-json',
    edgesJson: '{corrupt-json',
    scheduleCron: null,
    maxExecutionsPerHour: 100,
    timeoutSeconds: 60,
    retryLimit: 3,
    isTemplate: false,
    templateCategory: null,
    createdByUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  assert.ok(Array.isArray(formatted.nodes) && formatted.nodes.length >= 1);

  // Health workflow succeeds cleanly when DB is up and truthfully reports unconfigured worker (never falsely active)
  const previousWorkerSecret = process.env.WORKER_CRON_SECRET;
  delete process.env.WORKER_CRON_SECRET;
  try {
    const health = await getSystemHealthWorkflow();
    assert.equal(health.checks.database.status, 'healthy');
    assert.equal(health.checks.backgroundWorkers.automationWorker, 'not_configured');
    assert.notEqual(health.checks.backgroundWorkers.automationWorker, 'active');
    assert.equal(health.checks.backgroundWorkers.error, undefined);
  } finally {
    if (previousWorkerSecret !== undefined) {
      process.env.WORKER_CRON_SECRET = previousWorkerSecret;
    }
  }

  // apiClient rejects HTTP 500 JSON responses instead of returning defaults
  const errResponse = new Response(JSON.stringify({ error: 'DB unavailable', code: 'DB_DOWN' }), {
    status: 500,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    async () => parseApiResponse(errResponse, '/api/test'),
    (err: any) => err?.statusCode === 500 && err?.code === 'DB_DOWN' && err?.message === 'DB unavailable'
  );
});

test('F-024 - 7: Frontend modules render cleanly and enforce user-visible error handling instead of silent catches', () => {
  const ctx = makeWorkspaceCtx();

  const reportHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctx },
      React.createElement(ReportBuilderView)
    )
  );
  assert.ok(reportHtml.includes('Report Builder'));

  const aiHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctx },
      React.createElement(AiAssistantView)
    )
  );
  assert.ok(aiHtml.includes('AI Business Analyst'));

  const superAdminHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctx },
      React.createElement(SuperAdminControlCenterView, {
        initialSection: 'diagnostics',
        initialData: {
          health: {
            status: 'degraded',
            timestamp: new Date().toISOString(),
            uptimeSeconds: 120,
            environment: 'test',
            version: '1.9.0',
            checks: {
              database: { status: 'healthy', responseTimeMs: 4, pool: { totalCount: 1, idleCount: 1, waitingCount: 0 } },
              server: { status: 'healthy', memoryUsageMb: 64, activeConnections: 1 },
              aiProvider: { status: 'not_configured', provider: 'Gemini', model: 'gemini-2.5-flash' },
              whatsappGateway: { status: 'not_configured', provider: 'Meta', webhookConfigured: false },
              paymentGateway: {
                razorpay: { configured: false, isLiveMode: false, webhookConfigured: false },
                stripe: { configured: false, isLiveMode: false },
              },
              backgroundWorkers: {
                automationWorker: 'stopped',
                pendingJobs: 0,
                deadLetterJobs: 0,
                error: 'Queue metrics query failed.',
              },
            },
          },
        },
      })
    )
  );
  assert.ok(superAdminHtml.includes('Super Admin Control Center'));

  // Source contract checks guaranteeing silent catches were removed
  const reportSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ReportBuilderView.tsx'), 'utf8');
  assert.ok(reportSrc.includes('setSaveError('));
  assert.ok(reportSrc.includes('Report Action Failed'));

  const aiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AiAssistantView.tsx'), 'utf8');
  assert.ok(aiSrc.includes("setError(err?.message || 'Unable to load AI conversation history.')"));
  assert.ok(aiSrc.includes('prev.filter((m) => m.id !== tempMsgId)'));

  const saSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/modules/SuperAdminControlCenterView.tsx'),
    'utf8'
  );
  assert.ok(saSrc.includes('Partial Telemetry Warning'));
  assert.equal(saSrc.includes('.catch(() => null)'), false);

  const healthSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/db/phase9PlatformWorkflows.ts'), 'utf8');
  assert.ok(healthSrc.includes('workerQueueCheckError'));
  assert.ok(healthSrc.includes('[HEALTH_QUEUE_CHECK_ERROR]'));
});
