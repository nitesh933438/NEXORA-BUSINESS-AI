import 'dotenv/config';
import crypto from 'crypto';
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
  contactConsents,
  conversationMessages,
  conversations,
  customers,
  leads,
  messageDeliveryEvents,
  notifications,
  organizations,
  platformSettings,
  whatsappAccounts,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import {
  handleWhatsAppWebhookWorkflow,
  sendWhatsAppMessageWorkflow,
  updateWhatsAppConfigWorkflow,
} from '../src/db/phase6Workflows.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;
let prevMetaSecret: string | undefined;
let prevWaEncKey: string | undefined;

const TEST_META_SECRET = 'phase4e3b8-test-meta-app-secret';
const PHONE_ID_A = 'wa-phone-id-org-a-4e3b8';
const PHONE_ID_B = 'wa-phone-id-org-b-4e3b8';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b8-org-a': {
    uid: 'phase4e3b8-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b8.test',
    name: 'Phase 4E3B8 Owner A',
  },
  'token-4e3b8-org-b': {
    uid: 'phase4e3b8-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b8.test',
    name: 'Phase 4E3B8 Owner B',
  },
};

function signWebhookBody(rawBody: string, secret = TEST_META_SECRET): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

async function apiCall(
  tokenKey: string | null,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (tokenKey) {
    headers.Authorization = `Bearer ${tokenKey}`;
  }
  const rawBody = body !== undefined ? JSON.stringify(body) : undefined;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: rawBody,
  });
  let data: any = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function postSignedWebhook(orgId: number, payload: unknown, signatureOverride?: string) {
  const rawBody = JSON.stringify(payload);
  const sig = signatureOverride !== undefined ? signatureOverride : signWebhookBody(rawBody);
  const res = await fetch(`${baseUrl}/api/webhooks/whatsapp/${orgId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(sig ? { 'x-hub-signature-256': sig } : {}),
    },
    body: rawBody,
  });
  let data: any = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function cleanPhase4e3b8Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(messageDeliveryEvents);
  await db.delete(conversationMessages);
  await db.delete(conversations);
  await db.delete(contactConsents);
  await db.delete(whatsappAccounts);
  await db.delete(leads);
  await db.delete(customers);
  await db.delete(notifications);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  resetWorkerShutdownForTesting();
}

async function seedWhatsAppAccounts() {
  await updateWhatsAppConfigWorkflow(orgAId, {
    phoneNumberId: PHONE_ID_A,
    wabaId: 'waba-org-a-4e3b8',
    accessToken: 'EAAG_SECRET_ACCESS_TOKEN_ORG_A',
    webhookVerificationToken: 'verify-token-org-a-4e3b8',
    status: 'connected',
  });
  await updateWhatsAppConfigWorkflow(orgBId, {
    phoneNumberId: PHONE_ID_B,
    wabaId: 'waba-org-b-4e3b8',
    accessToken: 'EAAG_SECRET_ACCESS_TOKEN_ORG_B',
    webhookVerificationToken: 'verify-token-org-b-4e3b8',
    status: 'connected',
  });
}

async function createInboundWaWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  messageTemplate: string;
  condition?: { field: string; operator: 'equals' | 'not_equals' | 'contains'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: 'Trigger whatsapp.inbound_message',
      position: { x: 50, y: 100 },
      config: { triggerEvent: 'whatsapp.inbound_message', triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Inbound WA Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Notify Inbound WhatsApp',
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
      label: 'Notify Inbound WhatsApp',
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
    triggerEvent: 'whatsapp.inbound_message',
    actionSummary: 'Notify on inbound WhatsApp message',
    status: 'active',
    isActive: true,
    nodes,
    edges,
  });
}

before(async () => {
  process.env.NODE_ENV = 'test';
  prevMetaSecret = process.env.META_APP_SECRET;
  prevWaEncKey = process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  process.env.META_APP_SECRET = TEST_META_SECRET;
  process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY =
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

  const meA = await apiCall('token-4e3b8-org-a', 'GET', '/api/me');
  assert.equal(meA.status, 200);
  orgAId = meA.data.workspaces[0].organization.id;
  userAId = meA.data.user.id;

  const meB = await apiCall('token-4e3b8-org-b', 'GET', '/api/me');
  assert.equal(meB.status, 200);
  orgBId = meB.data.workspaces[0].organization.id;
  userBId = meB.data.user.id;

  await cleanPhase4e3b8Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  setTokenVerifierForTesting(null);
  if (prevMetaSecret === undefined) delete process.env.META_APP_SECRET;
  else process.env.META_APP_SECRET = prevMetaSecret;
  if (prevWaEncKey === undefined) delete process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY;
  else process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = prevWaEncKey;
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Valid verified inbound webhook persists message, emits whatsapp.inbound_message, and executes via worker tick', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  const wf = await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Inbound WA Triage WF',
    messageTemplate: 'Inbound {{messageType}} in conv {{conversationId}} from {{senderType}}',
    condition: { field: 'messageType', operator: 'equals', value: 'text' },
  });

  const [custA] = await db
    .insert(customers)
    .values({
      organizationId: orgAId,
      name: 'Customer Priya',
      email: 'priya@example.com',
      phone: '+919800011122',
      status: 'active',
    })
    .returning();

  const msgId = `wamid.valid.${Date.now()}`;
  const webhookRes = await postSignedWebhook(orgAId, {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: {
                phone_number_id: PHONE_ID_A,
                display_phone_number: '+911122334455',
              },
              messages: [
                {
                  id: msgId,
                  from: '+919800011122',
                  type: 'text',
                  timestamp: '1732940000',
                  text: { body: 'Confidential order quote request from Priya' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(webhookRes.status, 200);

  const msgs = await db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.providerMessageId, msgId));
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].senderRole, 'customer');
  assert.equal(msgs[0].messageType, 'text');

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.organizationId, orgAId),
        eq(automationExecutions.workflowId, wf.workflow.id)
      )
    );
  assert.equal(execs.length, 1);
  assert.equal(execs[0].triggerEvent, 'whatsapp.inbound_message');
  assert.equal(execs[0].triggerSourceId, `wa_msg:${msgId}`);
  assert.equal(execs[0].status, 'pending');

  const parsedPayload = JSON.parse(execs[0].payloadJson || '{}');
  assert.equal(parsedPayload.customerId, custA.id);
  assert.equal(parsedPayload.senderType, 'customer');
  assert.equal(parsedPayload.messageType, 'text');

  const tick = await runBoundedWorkerTick({
    workerId: 'worker-4e3b8-1',
    maxJobs: 10,
    maxDurationMs: 8000,
    maxScheduleTriggers: 0,
  });
  assert.equal(tick.queue.claimedCount, 1);
  assert.equal(tick.queue.completedCount, 1);

  const orgNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  assert.equal(orgNotifs.length, 1);
  assert.ok(orgNotifs[0].message.includes('Inbound text in conv'));
  assert.ok(orgNotifs[0].message.includes('from customer'));
});

test('2. Invalid signature, GET verification, malformed message, and unresolved tenant mapping emit nothing', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Guard WF',
    messageTemplate: 'Inbound {{messageId}}',
  });

  const samplePayload = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              messages: [
                {
                  id: 'wamid.unverified.1',
                  from: '+919800099999',
                  text: { body: 'Should be rejected' },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  // 1) Missing signature -> 401
  const missingSigRes = await postSignedWebhook(orgAId, samplePayload, '');
  assert.equal(missingSigRes.status, 401);

  // 2) Wrong HMAC signature -> 401
  const wrongSig = signWebhookBody(JSON.stringify(samplePayload), 'wrong-meta-secret');
  const badSigRes = await postSignedWebhook(orgAId, samplePayload, wrongSig);
  assert.equal(badSigRes.status, 401);

  // 3) GET webhook challenge -> 200 challenge, 0 events
  const getVerifyRes = await apiCall(
    null,
    'GET',
    `/api/webhooks/whatsapp/${orgAId}?hub.mode=subscribe&hub.verify_token=verify-token-org-a-4e3b8&hub.challenge=challenge-ok`
  );
  assert.equal(getVerifyRes.status, 200);
  assert.equal(getVerifyRes.data, 'challenge-ok');

  // 4) Unresolved phone_number_id -> 200 ack, 0 persisted, 0 events
  const unknownTenantRes = await postSignedWebhook(orgAId, {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: 'unknown-phone-number-id' },
              messages: [
                {
                  id: 'wamid.unknown.tenant',
                  from: '+919800088888',
                  text: { body: 'Unknown tenant' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(unknownTenantRes.status, 200);

  // 5) Malformed message missing msg.id or msg.from -> 0 persisted, 0 events
  const malformedMsgRes = await postSignedWebhook(orgAId, {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              messages: [
                { from: '+919800077777', text: { body: 'Missing id' } },
                { id: 'wamid.missing.from', text: { body: 'Missing from' } },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(malformedMsgRes.status, 200);

  assert.equal((await db.select().from(conversationMessages)).length, 0);
  assert.equal((await db.select().from(automationExecutions)).length, 0);
});

test('3. Status callbacks (delivered/read/failed) and outbound messages emit nothing', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Status/Outbound Guard WF',
    messageTemplate: 'Inbound {{messageId}}',
  });

  const [custA] = await db
    .insert(customers)
    .values({
      organizationId: orgAId,
      name: 'Outbound Target',
      email: 'outbound@example.com',
      phone: '+919811122233',
      status: 'active',
    })
    .returning();

  const [conv] = await db
    .insert(conversations)
    .values({
      organizationId: orgAId,
      customerId: custA.id,
      channel: 'whatsapp',
      status: 'open',
    })
    .returning();

  // Seed an existing outbound agent message so status callbacks can match it
  const outboundProviderId = `wamid.outbound.${Date.now()}`;
  await db.insert(conversationMessages).values({
    conversationId: conv.id,
    senderRole: 'agent',
    content: 'Existing outbound template',
    messageType: 'template',
    providerMessageId: outboundProviderId,
  });

  // Delivery/read/failed status callbacks
  const statusRes = await postSignedWebhook(orgAId, {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              statuses: [
                { id: outboundProviderId, status: 'delivered' },
                { id: outboundProviderId, status: 'read' },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(statusRes.status, 200);

  const deliveryRows = await db.select().from(messageDeliveryEvents);
  assert.equal(deliveryRows.length, 2);

  // Outbound template message via workflow must not emit whatsapp.inbound_message
  const outboundSent = await sendWhatsAppMessageWorkflow(
    orgAId,
    conv.id,
    'Approved template follow-up',
    true
  );
  assert.equal(outboundSent.senderRole, 'agent');

  // Unrelated WhatsApp config update must not emit
  await updateWhatsAppConfigWorkflow(orgAId, {
    phoneNumberId: PHONE_ID_A,
    wabaId: 'waba-org-a-4e3b8',
    accessToken: 'EAAG_ROTATED_TOKEN',
    webhookVerificationToken: 'verify-token-org-a-4e3b8',
    status: 'connected',
  });

  const execs = await db.select().from(automationExecutions);
  assert.equal(execs.length, 0);
});

test('4. Duplicate webhook deliveries and concurrent retries serialize to strictly one message and one event', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Dedup Inbound WA WF',
    messageTemplate: 'Inbound {{providerMessageId}}',
  });

  const dedupMsgId = `wamid.dedup.${Date.now()}`;
  const webhookPayload = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              messages: [
                {
                  id: dedupMsgId,
                  from: '+919822233344',
                  type: 'image',
                  image: { id: 'media-123', url: 'https://private.cdn.example/secret.jpg', caption: 'Private photo' },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  // Concurrent webhook deliveries
  const concurrentResults = await Promise.allSettled([
    postSignedWebhook(orgAId, webhookPayload),
    postSignedWebhook(orgAId, webhookPayload),
    postSignedWebhook(orgAId, webhookPayload),
  ]);
  assert.ok(concurrentResults.every((r) => r.status === 'fulfilled' && r.value.status === 200));

  // Subsequent sequential retry
  const retryRes = await postSignedWebhook(orgAId, webhookPayload);
  assert.equal(retryRes.status, 200);

  const msgs = await db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.providerMessageId, dedupMsgId));
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].messageType, 'image');

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 1);
});

test('5. Tenant isolation blocks cross-tenant webhook spoofing and scopes automation triggers to verified account tenant', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Org A Inbound WA WF',
    messageTemplate: 'Org A {{messageId}}',
  });
  await createInboundWaWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: TEST_TOKENS['token-4e3b8-org-b'].email,
    name: 'Org B Inbound WA WF',
    messageTemplate: 'Org B {{messageId}}',
  });

  // Cross-tenant route mismatch: Org A's phone_number_id sent to Org B's signed webhook URL -> 403
  const crossTenantRes = await postSignedWebhook(orgBId, {
    organizationId: orgBId,
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              messages: [
                {
                  id: `wamid.cross.${Date.now()}`,
                  from: '+919833344455',
                  text: { body: 'Cross tenant attack' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(crossTenantRes.status, 403);
  assert.equal(crossTenantRes.data.code, 'WHATSAPP_TENANT_MISMATCH');
  assert.equal((await db.select().from(conversationMessages)).length, 0);
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Valid Org A webhook even if spoofed organizationId: orgBId is embedded in payload body -> resolves to Org A only
  const orgAMsgId = `wamid.orga.${Date.now()}`;
  const validOrgARes = await postSignedWebhook(orgAId, {
    organizationId: orgBId,
    orgId: orgBId,
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              messages: [
                {
                  id: orgAMsgId,
                  from: '+919833344455',
                  text: { body: 'Legitimate Org A inbound message' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(validOrgARes.status, 200);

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

test('6. Privacy-safe payload omits raw body, phone numbers, media URLs, tokens, signatures, raw webhook, and client orgId', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Privacy Hygiene WF',
    messageTemplate: 'Received {{messageType}}',
  });

  const secretBody = 'TOP_SECRET_OTP_948271_AND_PRIVATE_ADDRESS';
  const secretPhone = '+919844455566';
  const secretMediaUrl = 'https://lookaside.fbsbx.com/private-media-secret-url';

  await db.insert(leads).values({
    organizationId: orgAId,
    title: 'Sensitive Lead Inquiry',
    contactName: 'Sensitive Lead Name',
    email: 'sensitive.lead@example.com',
    phone: secretPhone,
    stage: 'new',
  });

  const privMsgId = `wamid.privacy.${Date.now()}`;
  const res = await postSignedWebhook(orgAId, {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: {
                phone_number_id: PHONE_ID_A,
                display_phone_number: '+911100220033',
              },
              contacts: [{ profile: { name: 'Sensitive Lead Name' }, wa_id: secretPhone }],
              messages: [
                {
                  id: privMsgId,
                  from: secretPhone,
                  type: 'document',
                  timestamp: '1732941111',
                  text: { body: secretBody },
                  document: { id: 'doc-secret-1', url: secretMediaUrl, filename: 'passport.pdf' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(res.status, 200);

  const [execRow] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.ok(execRow);

  const rawJson = execRow.payloadJson || '';
  assert.equal(rawJson.includes(secretBody), false);
  assert.equal(rawJson.includes(secretPhone), false);
  assert.equal(rawJson.includes(secretMediaUrl), false);
  assert.equal(rawJson.includes('Sensitive Lead Name'), false);
  assert.equal(rawJson.includes('EAAG_SECRET_ACCESS_TOKEN_ORG_A'), false);
  assert.equal(rawJson.includes(TEST_META_SECRET), false);
  assert.equal(rawJson.includes(PHONE_ID_A), false);

  const parsed = JSON.parse(rawJson);
  assert.equal(parsed.entityType, 'whatsapp_message');
  assert.equal(parsed.providerMessageId, privMsgId);
  assert.equal(parsed.senderType, 'lead');
  assert.equal(parsed.messageType, 'document');
  assert.equal(typeof parsed.conversationId, 'number');
  assert.equal(typeof parsed.messageId, 'number');
  assert.equal(typeof parsed.receivedAt, 'string');
  assert.equal('organizationId' in parsed, false);

  // Direct sanitizer verification against all prohibited WhatsApp keys
  const directSanitized = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'whatsapp.inbound_message',
    sourceId: 'wa_msg:direct_sanitize',
    idempotencySalt: 'direct',
    executeImmediately: false,
    payload: {
      entityType: 'whatsapp_message',
      id: 777,
      messageId: 777,
      messageType: 'text',
      organizationId: orgBId,
      from: secretPhone,
      phone: secretPhone,
      senderPhone: secretPhone,
      waId: secretPhone,
      phoneNumberId: PHONE_ID_A,
      displayPhoneNumber: '+910000',
      content: secretBody,
      body: secretBody,
      text: secretBody,
      messageText: secretBody,
      messageBody: secretBody,
      mediaUrl: secretMediaUrl,
      mediaId: 'm-1',
      attachments: ['file.pdf'],
      caption: 'Secret caption',
      rawWebhookPayload: { entry: [] },
      entry: [],
      xHubSignature256: 'sha256=deadbeef',
      accessToken: 'EAAG_LEAK',
      webhookVerificationToken: 'verify-leak',
    },
  });
  assert.equal(directSanitized.executionIds.length, 1);
  const [directExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, directSanitized.executionIds[0]));
  const directParsed = JSON.parse(directExec.payloadJson || '{}');
  for (const forbidden of [
    'organizationId',
    'from',
    'phone',
    'senderPhone',
    'waId',
    'phoneNumberId',
    'displayPhoneNumber',
    'content',
    'body',
    'text',
    'messageText',
    'messageBody',
    'mediaUrl',
    'mediaId',
    'attachments',
    'caption',
    'rawWebhookPayload',
    'entry',
    'xHubSignature256',
    'accessToken',
    'webhookVerificationToken',
  ]) {
    assert.equal(forbidden in directParsed, false, `Expected ${forbidden} to be stripped`);
  }
});

test('7. Transaction rollback consistency and preservation of 24-hour window & consent rules', async () => {
  await cleanPhase4e3b8Tables();
  await seedWhatsAppAccounts();

  await createInboundWaWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: TEST_TOKENS['token-4e3b8-org-a'].email,
    name: 'Rollback & 24h Window WF',
    messageTemplate: 'Inbound {{messageType}}',
  });

  const [custA] = await db
    .insert(customers)
    .values({
      organizationId: orgAId,
      name: 'Window Policy Customer',
      email: 'window@example.com',
      phone: '+919855566677',
      status: 'active',
    })
    .returning();

  const [conv] = await db
    .insert(conversations)
    .values({
      organizationId: orgAId,
      customerId: custA.id,
      channel: 'whatsapp',
      status: 'open',
    })
    .returning();

  // 1) Rollback test: simulated error inside transaction rolls back both message and event
  await assert.rejects(
    db.transaction(async (tx) => {
      const [msg] = await tx
        .insert(conversationMessages)
        .values({
          conversationId: conv.id,
          senderRole: 'customer',
          content: 'Should roll back',
          messageType: 'text',
          providerMessageId: 'wamid.rollback.1',
        })
        .returning();

      await publishBusinessEvent({
        organizationId: orgAId,
        eventType: 'whatsapp.inbound_message',
        sourceId: `wa_msg:${msg.providerMessageId}`,
        idempotencySalt: `conv:${conv.id}`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'whatsapp_message',
          id: msg.id,
          messageId: msg.id,
          providerMessageId: msg.providerMessageId,
          conversationId: conv.id,
          messageType: 'text',
        },
      });

      throw new Error('SIMULATED_WA_ROLLBACK');
    }),
    /SIMULATED_WA_ROLLBACK/
  );

  assert.equal((await db.select().from(conversationMessages)).length, 0);
  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);

  // 2) 24-hour policy intact: before any inbound customer message, non-template outbound fails with WHATSAPP_WINDOW_EXPIRED
  await assert.rejects(
    sendWhatsAppMessageWorkflow(orgAId, conv.id, 'Freeform before customer message', false),
    (err: any) => err?.code === 'WHATSAPP_WINDOW_EXPIRED'
  );

  // 3) Receiving a verified inbound message opens the 24h window and emits 1 whatsapp.inbound_message event
  const inboundRes = await postSignedWebhook(orgAId, {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: PHONE_ID_A },
              messages: [
                {
                  id: `wamid.window.open.${Date.now()}`,
                  from: '+919855566677',
                  type: 'text',
                  text: { body: 'Hi, opening 24h window' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(inboundRes.status, 200);
  assert.equal((await db.select().from(automationExecutions)).length, 1);

  // Now freeform outbound within 24h succeeds (and does not emit another whatsapp.inbound_message)
  const reply = await sendWhatsAppMessageWorkflow(orgAId, conv.id, 'Hello back within 24h', false);
  assert.equal(reply.senderRole, 'agent');
  assert.equal((await db.select().from(automationExecutions)).length, 1);

  // 4) Opt-out consent check still enforced
  await db.insert(contactConsents).values({
    organizationId: orgAId,
    customerId: custA.id,
    channel: 'whatsapp',
    status: 'opt_out',
  });
  await assert.rejects(
    sendWhatsAppMessageWorkflow(orgAId, conv.id, 'Blocked after opt out', false),
    (err: any) => err?.code === 'CONSENT_OPT_OUT'
  );
  // Keep direct import used cleanly
  assert.equal(typeof handleWhatsAppWebhookWorkflow, 'function');
});
