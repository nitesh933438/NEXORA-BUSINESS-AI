import 'dotenv/config';
process.env.RAZORPAY_KEY_SECRET =
  process.env.RAZORPAY_KEY_SECRET || 'test_razorpay_secret_key_4e3b2_123456';
process.env.RAZORPAY_WEBHOOK_SECRET =
  process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_4e3b2_123456';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import type { Server } from 'node:http';
import { and, asc, eq } from 'drizzle-orm';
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
  customers,
  invoiceItems,
  invoices,
  notifications,
  orderItems,
  orders,
  organizations,
  payments,
  platformSettings,
  products,
  stockTransferItems,
  quotations,
  saasBillingInvoiceItems,
  saasBillingInvoices,
  saasPaymentTransactions,
  saasRefundRecords,
  saasSubscriptionAuditLogs,
  saasWebhookEvents,
  tasks,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import {
  convertQuotationWorkflow,
  createInvoiceWorkflow,
  createQuotationWorkflow,
  recordInvoicePaymentWorkflow,
  updateInvoiceStatusWorkflow,
} from '../src/db/workflows.ts';
import { razorpayProvider } from '../src/services/paymentProvider.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b2-org-a': {
    uid: 'phase4e3b2-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b2.test',
    name: 'Phase 4E3B2 Owner A',
  },
  'token-4e3b2-org-b': {
    uid: 'phase4e3b2-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b2.test',
    name: 'Phase 4E3B2 Owner B',
  },
};

async function cleanPhase4e3b2Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(saasRefundRecords);
  await db.delete(saasSubscriptionAuditLogs);
  await db.delete(saasWebhookEvents);
  await db.delete(saasPaymentTransactions);
  await db.delete(saasBillingInvoiceItems);
  await db.delete(saasBillingInvoices);
  await db.delete(payments);
  await db.delete(invoiceItems);
  await db.delete(quotations);
  await db.delete(invoices);
  await db.delete(orderItems);
  await db.delete(orders);
  await db.delete(customers);
  await db.delete(stockTransferItems);
  await db.delete(products);
  await db.delete(notifications);
  await db.delete(tasks);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false });
  resetWorkerShutdownForTesting();
}

async function createFinanceEventTaskWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  eventType: 'invoice.issued' | 'payment.received';
  taskTitleTemplate: string;
  status?: 'draft' | 'active' | 'paused';
  condition?: { field: string; operator: 'equals' | 'greater_than'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: `Trigger ${params.eventType}`,
      position: { x: 50, y: 100 },
      config: { triggerEvent: params.eventType, triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Finance Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Create Finance Task',
      position: { x: 450, y: 100 },
      config: {
        actionType: 'create_task',
        taskTitle: params.taskTitleTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'c1', branch: 'default' });
    edges.push({ id: 'e2', source: 'c1', target: 'a1', branch: 'true' });
  } else {
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Create Finance Task',
      position: { x: 300, y: 100 },
      config: {
        actionType: 'create_task',
        taskTitle: params.taskTitleTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'a1', branch: 'default' });
  }

  return createOrUpdateWorkflow(params.orgId, params.userId, params.userEmail, {
    name: params.name,
    triggerEvent: params.eventType,
    actionSummary: 'Create finance task',
    status: params.status ?? 'active',
    isActive: (params.status ?? 'active') === 'active',
    nodes,
    edges,
  });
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
    headers: { Authorization: 'Bearer token-4e3b2-org-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3b2-org-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  await cleanPhase4e3b2Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1. invoice.issued emitted exactly once across valid issuance lifecycles
// ============================================================================
test('Phase 4E-3B2 #1: invoice.issued emits exactly once on creation, draft-to-issued, quotation conversion, and records endpoint, and executes via worker tick', async () => {
  await cleanPhase4e3b2Tables();

  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Invoice Issued Follow-up',
    eventType: 'invoice.issued',
    taskTitleTemplate: 'Collect {{invoiceNumber}} from {{customerName}} ({{amountDue}})',
    condition: { field: 'totalAmount', operator: 'greater_than', value: 100 },
  });

  // Path A: Direct issued invoice via POST /api/organizations/:orgId/invoices
  const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/invoices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      clientName: 'Orion Manufacturing',
      clientEmail: 'ap@orion.example',
      clientAddress: '99 Industrial Estate, Secret Suite',
      clientTaxId: '29ABCDE1234F1Z5',
      status: 'issued',
      dueDate: '2026-12-31',
      notes: 'Confidential customer billing terms',
      items: [{ description: 'Annual Platform Suite', quantity: 2, unitPrice: 1500 }],
    }),
  });
  assert.equal(createRes.status, 201);
  const { invoice: inv1 } = await createRes.json();

  // Path B: Accepted quotation -> converted to invoice (created with status 'issued')
  const qt = await createQuotationWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', {
    clientName: 'Vega Logistics',
    status: 'accepted',
    validUntil: '2026-12-31',
    items: [{ description: 'Freight Module', quantity: 1, unitPrice: 800 }],
  });
  const convRes = await convertQuotationWorkflow(
    orgAId,
    userAId,
    'owner.a@nexora-phase4e3b2.test',
    qt.id,
    'invoice'
  );
  const inv2 = convRes.invoice!;

  // Path C: Generic /records endpoint creating a 'sent' invoice
  const recRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      entityType: 'invoice',
      payload: {
        clientName: 'Nova Bio',
        status: 'sent',
        dueDate: '2026-12-31',
        totalAmount: 550,
      },
    }),
  });
  assert.equal(recRes.status, 201);
  const { record: inv3 } = await recRes.json();

  const execs = await db
    .select()
    .from(automationExecutions)
    .orderBy(asc(automationExecutions.id));
  assert.equal(execs.length, 3);
  assert.ok(execs.every((e) => e.triggerEvent === 'invoice.issued' && e.status === 'pending'));

  const jobs = await db.select().from(automationJobs).orderBy(asc(automationJobs.id));
  assert.equal(jobs.length, 3);
  assert.ok(jobs.every((j) => j.status === 'queued'));

  // Verify minimal sanitized payload on inv1 (sensitive address, taxId, notes stripped)
  const payload1 = JSON.parse(execs[0].payloadJson);
  assert.equal(payload1.invoiceId, inv1.id);
  assert.equal(payload1.invoiceNumber, inv1.invoiceNumber);
  assert.equal(payload1.customerName, 'Orion Manufacturing');
  assert.equal(payload1.totalAmount, 3000);
  assert.equal(payload1.amountDue, 3000);
  assert.equal(payload1.dueDate, '2026-12-31');
  assert.equal(payload1.clientAddress, undefined);
  assert.equal(payload1.clientTaxId, undefined);
  assert.equal(payload1.notes, undefined);
  assert.equal(payload1._organizationId, orgAId);

  // Execute via bounded worker tick
  const tickResult = await runBoundedWorkerTick({
    workerId: 'worker-4e3b2-inv-test',
    maxJobs: 10,
    maxDurationMs: 8000,
    maxScheduleTriggers: 0,
  });
  assert.equal(tickResult.queue.completedCount, 3);

  const createdTasks = await db.select().from(tasks).where(eq(tasks.organizationId, orgAId));
  assert.equal(createdTasks.length, 3);
  assert.ok(createdTasks.some((t) => t.title.includes(inv1.invoiceNumber) && t.title.includes('Orion Manufacturing')));
  assert.ok(createdTasks.some((t) => t.title.includes(inv2.invoiceNumber) && t.title.includes('Vega Logistics')));
  assert.ok(createdTasks.some((t) => t.title.includes(inv3.invoiceNumber) && t.title.includes('Nova Bio')));
});

// ============================================================================
// 2 & 3. Draft invoices, reads, and repeated issue updates do NOT emit duplicates
// ============================================================================
test('Phase 4E-3B2 #2-3: Draft invoices, workspace reads, and repeated/non-issue status transitions emit zero duplicate invoice.issued events', async () => {
  await cleanPhase4e3b2Tables();

  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Invoice Issued Guard',
    eventType: 'invoice.issued',
    taskTitleTemplate: 'Issued {{invoiceNumber}}',
  });

  // 1. Create draft invoice -> must NOT emit invoice.issued or payment.received
  const draftRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/invoices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      clientName: 'Draft Holdings',
      status: 'draft',
      dueDate: '2026-12-31',
      items: [{ description: 'Draft Item', quantity: 1, unitPrice: 900 }],
    }),
  });
  assert.equal(draftRes.status, 201);
  const { invoice: draftInv } = await draftRes.json();

  // Workspace bundle read must NOT emit anything
  const wsRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: { Authorization: 'Bearer token-4e3b2-org-a' },
  });
  assert.equal(wsRes.status, 200);
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // 2. Genuine transition: draft -> issued -> emits exactly ONCE
  const issueRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${draftInv.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ status: 'issued' }),
    }
  );
  assert.equal(issueRes.status, 200);
  assert.equal((await db.select().from(automationExecutions)).length, 1);

  // 3. Repeated issue / already-issued transitions (issued->issued, issued->sent, sent->overdue, concurrent) must NOT emit duplicates
  await fetch(`${baseUrl}/api/organizations/${orgAId}/invoices/${draftInv.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ status: 'issued' }),
  });
  await fetch(`${baseUrl}/api/organizations/${orgAId}/invoices/${draftInv.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ status: 'sent' }),
  });
  await fetch(`${baseUrl}/api/organizations/${orgAId}/invoices/${draftInv.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ status: 'overdue' }),
  });

  // Create a second draft invoice and race two concurrent draft -> issued transitions
  const draft2 = await createInvoiceWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', {
    clientName: 'Concurrent Draft Co',
    status: 'draft',
    dueDate: '2026-12-31',
    items: [{ description: 'Item', quantity: 1, unitPrice: 400 }],
  });
  assert.equal((await db.select().from(automationExecutions)).length, 1);

  await Promise.all([
    updateInvoiceStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', draft2.id, 'issued'),
    updateInvoiceStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', draft2.id, 'sent'),
  ]);

  const allExecs = await db.select().from(automationExecutions).orderBy(asc(automationExecutions.id));
  assert.equal(allExecs.length, 2);
  assert.deepEqual(
    allExecs.map((e) => e.triggerSourceId),
    [String(draftInv.id), String(draft2.id)]
  );
});

// ============================================================================
// 4 & 5. payment.received emits ONLY on valid persisted/verified payments
// ============================================================================
test('Phase 4E-3B2 #4-5: payment.received emits on valid invoice and verified checkout payments, never on failed/pending/invalid payments', async () => {
  await cleanPhase4e3b2Tables();

  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Payment Received Alert',
    eventType: 'payment.received',
    taskTitleTemplate: 'Reconcile {{amount}} for {{invoiceNumber}} via {{method}}',
  });

  const inv = await createInvoiceWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', {
    clientName: 'Helios Retail',
    status: 'issued',
    dueDate: '2026-12-31',
    items: [{ description: 'Retail POS Pack', quantity: 1, unitPrice: 1000 }],
  });

  // Invalid / rejected invoice payments -> zero payment.received events
  const overpayRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${inv.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ amount: 5000, method: 'Bank Transfer' }),
    }
  );
  assert.equal(overpayRes.status, 400);

  const negativeRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${inv.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ amount: -50, method: 'Bank Transfer' }),
    }
  );
  assert.equal(negativeRes.status, 400);
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Valid partial payment -> 1 payment.received event
  const pay1Res = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${inv.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({
        amount: 400,
        method: 'UPI',
        referenceNumber: 'UTR-SECRET-400',
      }),
    }
  );
  assert.equal(pay1Res.status, 201);

  // Valid remaining settlement -> 2nd payment.received event
  const pay2Res = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${inv.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ amount: 600, method: 'Wire Transfer' }),
    }
  );
  assert.equal(pay2Res.status, 201);

  // Already paid invoice payment attempt -> 400, zero new events
  const alreadyPaidRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${inv.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ amount: 10, method: 'Cash' }),
    }
  );
  assert.equal(alreadyPaidRes.status, 400);

  // Pending Razorpay checkout -> must NOT emit payment.received
  const checkoutRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ planKey: 'starter', billingCycle: 'monthly', provider: 'razorpay' }),
  });
  assert.equal(checkoutRes.status, 200);
  const checkout = await checkoutRes.json();
  assert.equal((await db.select().from(automationExecutions)).length, 2);

  // Tampered Razorpay signature -> 400, zero new events
  const forgedVerify = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/verify-payment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      transactionId: checkout.transactionId,
      providerOrderId: checkout.orderId,
      providerPaymentId: 'pay_forged_1',
      providerSignature: 'bad_sig_123',
    }),
  });
  assert.equal(forgedVerify.status, 400);
  assert.equal((await db.select().from(automationExecutions)).length, 2);

  // New checkout + valid Razorpay HMAC signature -> emits 3rd payment.received event
  const checkout2Res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ planKey: 'starter', billingCycle: 'monthly', provider: 'razorpay' }),
  });
  assert.equal(checkout2Res.status, 200);
  const checkout2 = await checkout2Res.json();
  const rzpPaymentId = `pay_valid_${Date.now()}`;
  const validSig = razorpayProvider.generateSandboxSignature(checkout2.orderId, rzpPaymentId);

  const validVerify = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/verify-payment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      transactionId: checkout2.transactionId,
      providerOrderId: checkout2.orderId,
      providerPaymentId: rzpPaymentId,
      providerSignature: validSig,
    }),
  });
  assert.equal(validVerify.status, 200);

  // Immediate paid invoice via POST /invoices (total > 0) -> emits 4th payment.received event
  const prePaidInvRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/invoices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      clientName: 'Immediate Pay Corp',
      status: 'paid',
      dueDate: '2026-12-31',
      paymentMethod: 'NEFT',
      items: [{ description: 'License', quantity: 1, unitPrice: 250 }],
    }),
  });
  assert.equal(prePaidInvRes.status, 201);

  const execs = await db.select().from(automationExecutions).orderBy(asc(automationExecutions.id));
  assert.equal(execs.length, 4);
  for (const ex of execs) {
    assert.equal(ex.triggerEvent, 'payment.received');
    const p = JSON.parse(ex.payloadJson);
    assert.equal(p.providerSignature, undefined);
    assert.equal(p.referenceNumber, undefined);
  }

  const tick = await runBoundedWorkerTick({
    workerId: 'worker-4e3b2-pay-test',
    maxJobs: 10,
    maxDurationMs: 8000,
    maxScheduleTriggers: 0,
  });
  assert.equal(tick.queue.completedCount, 4);

  const createdTasks = await db.select().from(tasks).where(eq(tasks.organizationId, orgAId));
  assert.equal(createdTasks.length, 4);
});

// ============================================================================
// 6. Webhook retries, payment.failed webhooks, invalid signatures, and verify/webhook overlap are idempotent
// ============================================================================
test('Phase 4E-3B2 #6: Razorpay webhook retries and /verify-payment overlap emit at most once, while failed/invalid webhooks emit zero events', async () => {
  await cleanPhase4e3b2Tables();

  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Webhook Payment Capture',
    eventType: 'payment.received',
    taskTitleTemplate: 'Sub payment {{amount}} ({{invoiceNumber}})',
  });

  const whSecret = process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_4e3b2_123456';

  // Checkout 1: test payment.failed webhook & invalid signature -> ZERO payment.received events
  const coFailedRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ planKey: 'starter', billingCycle: 'monthly', provider: 'razorpay' }),
  });
  assert.equal(coFailedRes.status, 200);
  const coFailed = await coFailedRes.json();

  const failedBody = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_failed_1',
          order_id: coFailed.orderId,
          error_code: 'BAD_REQUEST_ERROR',
          error_description: 'Card declined',
        },
      },
    },
  });
  const failedSig = crypto.createHmac('sha256', whSecret).update(failedBody).digest('hex');

  const badWhSigRes = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': 'tampered_sig',
      'x-razorpay-event-id': `evt_bad_${Date.now()}`,
    },
    body: failedBody,
  });
  assert.equal(badWhSigRes.status, 401);

  const failedWhRes = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': failedSig,
      'x-razorpay-event-id': `evt_fail_${Date.now()}`,
    },
    body: failedBody,
  });
  assert.equal(failedWhRes.status, 200);
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Checkout 2: valid payment.captured webhook, retried 3 times + different eventId order.paid + verify-payment replay
  const coOkRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ planKey: 'professional', billingCycle: 'monthly', provider: 'razorpay' }),
  });
  assert.equal(coOkRes.status, 200);
  const coOk = await coOkRes.json();

  const capturedPayId = `pay_wh_ok_${Date.now()}`;
  const capturedBody = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: capturedPayId,
          order_id: coOk.orderId,
          amount: coOk.amountInPaise,
          notes: { organizationId: String(orgAId) },
        },
      },
    },
  });
  const capturedSig = crypto.createHmac('sha256', whSecret).update(capturedBody).digest('hex');
  const evtCapturedId = `evt_cap_${Date.now()}`;

  const wh1 = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': capturedSig,
      'x-razorpay-event-id': evtCapturedId,
    },
    body: capturedBody,
  });
  assert.equal(wh1.status, 200);
  assert.equal((await wh1.json()).idempotent, false);

  // Retry exact same webhook twice
  const wh2 = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': capturedSig,
      'x-razorpay-event-id': evtCapturedId,
    },
    body: capturedBody,
  });
  assert.equal(wh2.status, 200);
  assert.equal((await wh2.json()).idempotent, true);

  // Different webhook event ID ('order.paid') for same already-captured transaction
  const orderPaidBody = JSON.stringify({
    event: 'order.paid',
    payload: {
      payment: {
        entity: {
          id: capturedPayId,
          order_id: coOk.orderId,
          amount: coOk.amountInPaise,
          notes: { organizationId: String(orgAId) },
        },
      },
    },
  });
  const orderPaidSig = crypto.createHmac('sha256', whSecret).update(orderPaidBody).digest('hex');
  const wh3 = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': orderPaidSig,
      'x-razorpay-event-id': `evt_ord_paid_${Date.now()}`,
    },
    body: orderPaidBody,
  });
  assert.equal(wh3.status, 200);

  // Also replay /verify-payment for same transaction -> idempotent, zero extra executions
  const verifySig = razorpayProvider.generateSandboxSignature(coOk.orderId, capturedPayId);
  const replayVerify = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/verify-payment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({
      transactionId: coOk.transactionId,
      providerOrderId: coOk.orderId,
      providerPaymentId: capturedPayId,
      providerSignature: verifySig,
    }),
  });
  assert.equal(replayVerify.status, 200);
  assert.equal((await replayVerify.json()).idempotent, true);

  const execs = await db.select().from(automationExecutions);
  assert.equal(execs.length, 1);
  assert.equal(execs[0].organizationId, orgAId);
  assert.equal(execs[0].triggerSourceId, `saas-tx:${coOk.transactionId}`);
});

// ============================================================================
// 7. Cross-tenant isolation across Org A & Org B invoices, payments, and webhooks
// ============================================================================
test('Phase 4E-3B2 #7: Cross-tenant invoice/payment/webhook tampering is rejected and never triggers foreign workflows', async () => {
  await cleanPhase4e3b2Tables();

  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Org A Invoice WF',
    eventType: 'invoice.issued',
    taskTitleTemplate: 'Org A Inv {{invoiceNumber}}',
  });
  await createFinanceEventTaskWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: 'owner.b@nexora-phase4e3b2.test',
    name: 'Org B Payment WF',
    eventType: 'payment.received',
    taskTitleTemplate: 'Org B Pay {{amount}}',
  });

  const invB = await createInvoiceWorkflow(orgBId, userBId, 'owner.b@nexora-phase4e3b2.test', {
    clientName: 'Org B Exclusive Client',
    status: 'draft',
    dueDate: '2026-12-31',
    items: [{ description: 'Beta Item', quantity: 1, unitPrice: 700 }],
  });

  // Org A owner tries to issue & pay Org B invoice -> 404, zero events
  const crossIssue = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${invB.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ status: 'issued' }),
    }
  );
  assert.equal(crossIssue.status, 404);

  const crossPay = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${invB.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-4e3b2-org-a',
      },
      body: JSON.stringify({ amount: 100, method: 'Cash' }),
    }
  );
  assert.equal(crossPay.status, 404);

  // Org A checkout hijacked via webhook notes targeting Org B -> rejected (400 WEBHOOK_TENANT_MISMATCH), zero events
  const coARes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b2-org-a',
    },
    body: JSON.stringify({ planKey: 'starter', billingCycle: 'monthly', provider: 'razorpay' }),
  });
  const coA = await coARes.json();
  const whSecret = process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_4e3b2_123456';
  const tamperedWhBody = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_tamper_org',
          order_id: coA.orderId,
          amount: coA.amountInPaise,
          notes: { organizationId: String(orgBId) },
        },
      },
    },
  });
  const tamperedWhSig = crypto.createHmac('sha256', whSecret).update(tamperedWhBody).digest('hex');
  const tamperedWhRes = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': tamperedWhSig,
      'x-razorpay-event-id': `evt_tamper_${Date.now()}`,
    },
    body: tamperedWhBody,
  });
  assert.equal(tamperedWhRes.status, 400);
  assert.equal((await tamperedWhRes.json()).code, 'WEBHOOK_TENANT_MISMATCH');
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Now Org B legitimately issues & pays invB -> triggers ONLY Org B's payment.received WF (Org A only listens to invoice.issued)
  await updateInvoiceStatusWorkflow(orgBId, userBId, 'owner.b@nexora-phase4e3b2.test', invB.id, 'issued');
  await recordInvoicePaymentWorkflow(orgBId, userBId, 'owner.b@nexora-phase4e3b2.test', invB.id, {
    amount: 700,
    method: 'Wire',
  });

  const execs = await db.select().from(automationExecutions);
  assert.equal(execs.length, 1);
  assert.equal(execs[0].organizationId, orgBId);
  assert.equal(execs[0].triggerEvent, 'payment.received');

  // Verify worker tick summary response stays sanitized without tenant payload leakage
  const prevSecret = process.env.WORKER_CRON_SECRET;
  process.env.WORKER_CRON_SECRET = 'phase4e3b2-cron-secret-test-value-123456';
  try {
    const tickRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.WORKER_CRON_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ maxJobs: 10 }),
    });
    assert.equal(tickRes.status, 200);
    const rawText = await tickRes.text();
    assert.equal(rawText.includes('Org B Exclusive Client'), false);
    assert.equal(rawText.includes(invB.invoiceNumber), false);
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
    else process.env.WORKER_CRON_SECRET = prevSecret;
  }
});

// ============================================================================
// 8. Transaction rollback leaves zero orphaned execution/job + payload sanitization
// ============================================================================
test('Phase 4E-3B2 #8: Failed transactions roll back cleanly with zero orphaned executions/jobs and unsafe keys are stripped', async () => {
  await cleanPhase4e3b2Tables();

  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Rollback Safety Invoice WF',
    eventType: 'invoice.issued',
    taskTitleTemplate: 'Invoice {{invoiceNumber}}',
  });
  await createFinanceEventTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b2.test',
    name: 'Rollback Safety Payment WF',
    eventType: 'payment.received',
    taskTitleTemplate: 'Payment {{amount}}',
  });

  // 1. Cross-tenant productId inside createInvoiceWorkflow rolls back
  const [prodB] = await db
    .insert(products)
    .values({
      organizationId: orgBId,
      sku: `SKU-ROLLBACK-B-${Date.now()}`,
      name: 'Foreign Product B',
      category: 'Hardware',
      unitPrice: '500.00',
      purchasePrice: '200.00',
      stockQuantity: 10,
      reorderLevel: 2,
    })
    .returning();

  await assert.rejects(
    async () =>
      createInvoiceWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', {
        clientName: 'Rollback Test Client',
        status: 'issued',
        dueDate: '2026-12-31',
        items: [{ productId: prodB.id, description: 'Foreign', quantity: 1, unitPrice: 500 }],
      }),
    (err: any) => err?.code === 'CROSS_TENANT_REFERENCE'
  );

  // 2. Cancelled invoice payment rejection rolls back
  const cancelledInv = await createInvoiceWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', {
    clientName: 'Cancelled Inv Client',
    status: 'draft',
    dueDate: '2026-12-31',
    items: [{ description: 'Item', quantity: 1, unitPrice: 300 }],
  });
  await updateInvoiceStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', cancelledInv.id, 'cancelled');

  await assert.rejects(
    async () =>
      recordInvoicePaymentWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b2.test', cancelledInv.id, {
        amount: 100,
        method: 'Cash',
      }),
    (err: any) => err?.code === 'INVOICE_CANCELLED'
  );

  // 3. Explicit rollback inside db.transaction with publishBusinessEvent(..., { tx }) leaves zero executions/jobs
  await assert.rejects(async () => {
    await db.transaction(async (tx) => {
      await publishBusinessEvent({
        organizationId: orgAId,
        eventType: 'payment.received',
        sourceId: 'rollback-sim-1',
        idempotencySalt: 'rollback',
        tx,
        executeImmediately: false,
        payload: { invoiceNumber: 'INV-RB-1', amount: 100, method: 'Cash' },
      });
      throw new Error('SIMULATED_TX_FAILURE');
    });
  }, /SIMULATED_TX_FAILURE/);

  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);

  // 4. Verify FORBIDDEN_EVENT_PAYLOAD_KEYS strips financial credentials & secrets
  const cleanRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'payment.received',
    sourceId: 'safe-fin-1',
    idempotencySalt: 'safe',
    executeImmediately: false,
    payload: {
      invoiceNumber: 'INV-SAFE-1',
      amount: 120,
      method: 'Razorpay',
      providerSignature: 'hmac_secret_sig',
      signature: 'raw_sig',
      rawBody: '{"secret":"payload"}',
      cardNumber: '4111111111111111',
      cvv: '999',
      gstin: '29ABCDE1234F1Z5',
      organizationId: orgBId,
    },
  });
  assert.equal(cleanRes.triggeredCount, 1);

  const [stored] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, cleanRes.executionIds[0]));
  const storedJson = JSON.parse(stored.payloadJson);
  assert.equal(storedJson.invoiceNumber, 'INV-SAFE-1');
  assert.equal(storedJson.providerSignature, undefined);
  assert.equal(storedJson.signature, undefined);
  assert.equal(storedJson.rawBody, undefined);
  assert.equal(storedJson.cardNumber, undefined);
  assert.equal(storedJson.cvv, undefined);
  assert.equal(storedJson.gstin, undefined);
  assert.equal(storedJson.organizationId, undefined);
  assert.equal(storedJson._organizationId, orgAId);
});
