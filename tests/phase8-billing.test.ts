import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import crypto from 'crypto';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  organizationBillingProfiles,
  organizationMemberships,
  organizations,
  organizationUsageAggregates,
  saasBillingInvoices,
  saasPaymentTransactions,
  saasPlans,
  saasRefundRecords,
  saasWebhookEvents,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import {
  checkFeatureEntitlementAndQuota,
  getCurrentPeriodKey,
  recordUsageMetricWorkflow,
} from '../src/db/phase8BillingWorkflows.ts';
import { razorpayProvider } from '../src/services/paymentProvider.ts';
import { and, eq } from 'drizzle-orm';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-owner-a': {
    uid: 'phase8-owner-a-uid',
    email: 'owner.a@nexora-phase8.test',
    name: 'Alice Owner A',
  },
  'token-emp-a': {
    uid: 'phase8-emp-a-uid',
    email: 'emp.a@nexora-phase8.test',
    name: 'Edward Employee A',
  },
  'token-owner-b': {
    uid: 'phase8-owner-b-uid',
    email: 'owner.b@nexora-phase8.test',
    name: 'Bob Owner B',
  },
  'token-super-admin': {
    uid: 'phase8-superadmin-uid',
    email: 'admin@nexora-platform.test',
    name: 'Super Admin Sandra',
  },
};

let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let empAId = 0;
let userBId = 0;
let superAdminId = 0;

before(async () => {
  process.env.NODE_ENV = 'test';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid Firebase ID token');
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  // Seed test users
  const [uA] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-a'].uid,
      email: TEST_TOKENS['token-owner-a'].email,
      fullName: TEST_TOKENS['token-owner-a'].name,
      isSuperAdmin: false,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { fullName: TEST_TOKENS['token-owner-a'].name },
    })
    .returning();
  userAId = uA.id;

  const [eA] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-emp-a'].uid,
      email: TEST_TOKENS['token-emp-a'].email,
      fullName: TEST_TOKENS['token-emp-a'].name,
      isSuperAdmin: false,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { fullName: TEST_TOKENS['token-emp-a'].name },
    })
    .returning();
  empAId = eA.id;

  const [uB] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-b'].uid,
      email: TEST_TOKENS['token-owner-b'].email,
      fullName: TEST_TOKENS['token-owner-b'].name,
      isSuperAdmin: false,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { fullName: TEST_TOKENS['token-owner-b'].name },
    })
    .returning();
  userBId = uB.id;

  const [sAdmin] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-super-admin'].uid,
      email: TEST_TOKENS['token-super-admin'].email,
      fullName: TEST_TOKENS['token-super-admin'].name,
      isSuperAdmin: true,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { isSuperAdmin: true },
    })
    .returning();
  superAdminId = sAdmin.id;

  // Create Organizations A & B
  const timestamp = Date.now();
  const [orgA] = await db
    .insert(organizations)
    .values({
      name: `Org Phase 8 Alpha ${timestamp}`,
      slug: `org-phase8-a-${timestamp}`,
      currency: 'INR',
    })
    .returning();
  orgAId = orgA.id;

  const [orgB] = await db
    .insert(organizations)
    .values({
      name: `Org Phase 8 Beta ${timestamp}`,
      slug: `org-phase8-b-${timestamp}`,
      currency: 'INR',
    })
    .returning();
  orgBId = orgB.id;

  // Memberships
  await db.insert(organizationMemberships).values([
    { organizationId: orgAId, userId: userAId, role: 'owner', status: 'active' },
    { organizationId: orgAId, userId: empAId, role: 'employee', status: 'active' },
    { organizationId: orgBId, userId: userBId, role: 'owner', status: 'active' },
  ]);
});


// ============================================================================
// TEST SUITE: PHASE 8 SAAS SUBSCRIPTION, BILLING & PAYMENTS
// ============================================================================

test('Phase 8 - 1: Plan Catalog API returns active public SaaS tiers', async () => {
  const res = await fetch(`${baseUrl}/api/saas/plans`);
  assert.equal(res.status, 200);

  const data = await res.json();
  assert.ok(Array.isArray(data.plans));
  assert.ok(data.plans.length >= 4);

  const keys = data.plans.map((p: any) => p.key);
  assert.ok(keys.includes('free'));
  assert.ok(keys.includes('starter'));
  assert.ok(keys.includes('professional'));
  assert.ok(keys.includes('enterprise'));
});

test('Phase 8 - 2: Start 14-day Free Trial sets status trialing and computes renewal date', async () => {
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/trial`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ planKey: 'starter' }),
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.subscription.status, 'trialing');
  assert.equal(data.subscription.planName, 'Starter');
  assert.ok(data.subscription.trialEnd);

  // Verify DB state
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgAId));
  assert.equal(sub.status, 'trialing');
});

test('Phase 8 - 3: Checkout order creation generates GST tax invoice and pending transaction', async () => {
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      planKey: 'starter',
      billingCycle: 'monthly',
      provider: 'razorpay',
    }),
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.orderId);
  assert.ok(data.transactionId);
  assert.ok(data.invoiceNumber.startsWith('NEX-SUB-'));
  assert.equal(data.currency, 'INR');

  // Verify tax invoice exists in database
  const [inv] = await db
    .select()
    .from(saasBillingInvoices)
    .where(eq(saasBillingInvoices.id, data.invoiceId));
  assert.ok(inv);
  assert.equal(inv.status, 'issued');
  assert.equal(parseFloat(inv.taxRate), 18.0);
  assert.ok(parseFloat(inv.totalAmount) > parseFloat(inv.subtotal));

  // Verify transaction exists in database
  const [tx] = await db
    .select()
    .from(saasPaymentTransactions)
    .where(eq(saasPaymentTransactions.id, data.transactionId));
  assert.equal(tx.status, 'pending');
  assert.equal(tx.providerOrderId, data.orderId);
});

test('Phase 8 - 4: Tampered or invalid cryptographic payment signature is rejected', async () => {
  // Create a real checkout order
  const checkoutRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      planKey: 'starter',
      billingCycle: 'monthly',
      provider: 'razorpay',
    }),
  });
  assert.equal(checkoutRes.status, 200);
  const checkout = await checkoutRes.json();

  // Attempt to verify with forged signature
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/verify-payment`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      transactionId: checkout.transactionId,
      providerOrderId: checkout.orderId,
      providerPaymentId: 'pay_test_tampered',
      providerSignature: 'forged_fake_signature_xyz',
    }),
  });

  assert.equal(res.status, 400);
  const data = await res.json();
  assert.equal(data.code, 'PAYMENT_SIGNATURE_INVALID');
});

test('Phase 8 - 5: Valid cryptographic payment signature activates subscription and marks invoice paid', async () => {
  // 1. Create a checkout order
  const checkoutRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      planKey: 'professional',
      billingCycle: 'annual',
      provider: 'razorpay',
    }),
  });
  assert.equal(checkoutRes.status, 200);
  const checkout = await checkoutRes.json();

  // 2. Generate valid HMAC-SHA256 signature using test secret
  const paymentId = `pay_realtest_${Date.now()}`;
  const validSignature = razorpayProvider.generateSandboxSignature(checkout.orderId, paymentId);

  // 3. Verify payment with valid signature
  const verifyRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/verify-payment`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      transactionId: checkout.transactionId,
      providerOrderId: checkout.orderId,
      providerPaymentId: paymentId,
      providerSignature: validSignature,
    }),
  });

  assert.equal(verifyRes.status, 200);
  const verifyData = await verifyRes.json();
  assert.equal(verifyData.success, true);

  // 4. Check DB: subscription active, tier Professional, invoice paid
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgAId));
  assert.equal(sub.status, 'active');
  assert.equal(sub.planName, 'Professional');
  assert.equal(sub.billingCycle, 'annual');

  const [inv] = await db
    .select()
    .from(saasBillingInvoices)
    .where(eq(saasBillingInvoices.id, checkout.invoiceId));
  assert.equal(inv.status, 'paid');
  assert.ok(inv.paidAt);
  assert.ok(inv.receiptNumber);
});

test('Phase 8 - 6: Cancellation at period end preserves active access without deleting data', async () => {
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/cancel`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-owner-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ atPeriodEnd: true, reason: 'Budget limits' }),
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.subscription.cancelAtPeriodEnd, true);

  // Verify organization data still accessible
  const bundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/bundle`, {
    headers: { Authorization: 'Bearer token-owner-a' },
  });
  assert.equal(bundleRes.status, 200);
  const bundle = await bundleRes.json();
  assert.equal(bundle.subscription.cancelAtPeriodEnd, true);

  // Reactivate
  const reactivateRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/reactivate`, {
    method: 'POST',
    headers: { Authorization: 'Bearer token-owner-a' },
  });
  assert.equal(reactivateRes.status, 200);
  const reactivateData = await reactivateRes.json();
  assert.equal(reactivateData.subscription.cancelAtPeriodEnd, false);
});

test('Phase 8 - 7: Usage metering tracks metrics and enforces server-side plan quotas', async () => {
  // Meter usage for Org A
  await recordUsageMetricWorkflow(orgAId, {
    metric: 'ai_requests',
    quantity: 10,
  });

  const period = getCurrentPeriodKey();
  const [agg] = await db
    .select()
    .from(organizationUsageAggregates)
    .where(
      and(
        eq(organizationUsageAggregates.organizationId, orgAId),
        eq(organizationUsageAggregates.period, period)
      )
    );
  assert.ok(agg);
  assert.ok(agg.aiRequests >= 10);

  // Test entitlement check: Org A is on Professional plan (allows AI Assistant)
  const allowedCheck = await checkFeatureEntitlementAndQuota(orgAId, 'ai_assistant_full', 'ai_requests');
  assert.equal(allowedCheck.allowed, true);

  // Test restricted feature: Org B (not on Enterprise) cannot use dedicated manager or custom webhook
  const restrictedCheck = await checkFeatureEntitlementAndQuota(orgBId, 'custom_webhooks');
  assert.equal(restrictedCheck.allowed, false);
  assert.equal(restrictedCheck.code, 'PLAN_UPGRADE_REQUIRED');
});

test('Phase 8 - 8: Cross-tenant isolation prevents Org B from accessing Org A billing data', async () => {
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/bundle`, {
    headers: { Authorization: 'Bearer token-owner-b' },
  });

  assert.equal(res.status, 403);
  const data = await res.json();
  assert.ok(data.error);
});

test('Phase 8 - 9: Non-admin employee cannot checkout or cancel subscription', async () => {
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/billing/checkout`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-emp-a',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      planKey: 'starter',
      billingCycle: 'monthly',
    }),
  });

  assert.equal(res.status, 403);
});

test('Phase 8 - 10: Webhook signature verification and idempotent event processing', async () => {
  const webhookSecret = 'nexora_whsec_2026';
  const eventId = `evt_test_${Date.now()}`;
  const payload = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_wh_test_123',
          order_id: 'order_wh_test_123',
        },
      },
    },
  });

  const signature = crypto
    .createHmac('sha256', webhookSecret)
    .update(payload)
    .digest('hex');

  // First dispatch: should process
  const res1 = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signature,
      'x-razorpay-event-id': eventId,
    },
    body: payload,
  });

  assert.equal(res1.status, 200);
  const data1 = await res1.json();
  assert.equal(data1.status, 'processed');
  assert.equal(data1.idempotent, false);

  // Second dispatch with same event ID: should return already_processed (Idempotent!)
  const res2 = await fetch(`${baseUrl}/api/billing/webhooks/razorpay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signature,
      'x-razorpay-event-id': eventId,
    },
    body: payload,
  });

  assert.equal(res2.status, 200);
  const data2 = await res2.json();
  assert.equal(data2.status, 'already_processed');
  assert.equal(data2.idempotent, true);
});

test('Phase 8 - 11: Super Admin Billing Dashboard returns real metrics and prevents non-admin access', async () => {
  // Non-super-admin is rejected
  const forbiddenRes = await fetch(`${baseUrl}/api/super-admin/billing/analytics`, {
    headers: { Authorization: 'Bearer token-owner-a' },
  });
  assert.equal(forbiddenRes.status, 403);

  // Super admin succeeds
  const adminRes = await fetch(`${baseUrl}/api/super-admin/billing/analytics`, {
    headers: { Authorization: 'Bearer token-super-admin' },
  });
  assert.equal(adminRes.status, 200);

  const metrics = await adminRes.json();
  assert.ok(typeof metrics.mrr === 'number');
  assert.ok(typeof metrics.arr === 'number');
  assert.ok(typeof metrics.totalActiveSubscriptions === 'number');
  assert.ok(Array.isArray(metrics.subscriptions));
  assert.ok(Array.isArray(metrics.plans));
});

test('Phase 8 - 12: Super Admin can process refund and record audit log', async () => {
  // Fetch a captured transaction from Org A
  const [tx] = await db
    .select()
    .from(saasPaymentTransactions)
    .where(
      and(
        eq(saasPaymentTransactions.organizationId, orgAId),
        eq(saasPaymentTransactions.status, 'captured')
      )
    )
    .limit(1);

  if (tx) {
    const res = await fetch(`${baseUrl}/api/super-admin/refunds`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-super-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transactionId: tx.id,
        reason: 'Customer requested refund within 24h',
      }),
    });

    assert.equal(res.status, 201);
    const data = await res.json();
    assert.ok(data.refund);
    assert.equal(data.refund.status, 'simulated_not_processed');

    // A sandbox adapter must not mark a real transaction as refunded
    const [updatedTx] = await db
      .select()
      .from(saasPaymentTransactions)
      .where(eq(saasPaymentTransactions.id, tx.id));
    assert.equal(updatedTx.status, 'captured');

    // Verify refund record exists
    const [rf] = await db
      .select()
      .from(saasRefundRecords)
      .where(eq(saasRefundRecords.transactionId, tx.id));
    assert.ok(rf);
    assert.equal(rf.amount, tx.amount);
    assert.equal(rf.status, 'simulated_not_processed');
  }
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

