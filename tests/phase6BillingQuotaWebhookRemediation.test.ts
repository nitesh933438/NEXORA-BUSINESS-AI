import 'dotenv/config';
process.env.RAZORPAY_KEY_SECRET =
  process.env.RAZORPAY_KEY_SECRET || 'test_razorpay_secret_key_phase6_123456';
process.env.RAZORPAY_WEBHOOK_SECRET =
  process.env.RAZORPAY_WEBHOOK_SECRET || 'test_webhook_secret_phase6_123456';

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  organizationBillingProfiles,
  organizationInvitations,
  organizationMemberships,
  organizations,
  rolesPermissions,
  saasBillingInvoiceItems,
  saasBillingInvoices,
  saasPaymentTransactions,
  saasPlans,
  saasSubscriptionAuditLogs,
  saasWebhookEvents,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import {
  checkFeatureEntitlementAndQuota,
  deriveDeterministicWebhookEventId,
  ensureDefaultSaaSPlansSeeded,
  superAdminManageOrgSubscriptionWorkflow,
} from '../src/db/phase8BillingWorkflows.ts';
import { createOrUpdateWorkflow } from '../src/db/phase7AutomationEngine.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsForTesting } from '../src/middleware/rateLimit.ts';

describe('Phase 6: Team Seat Quota Enforcement & Payment Webhook Idempotency Remediation', () => {
  let server: Server;
  let baseUrl = '';

  const runId = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdOrgIds: number[] = [];
  const createdUserIds: number[] = [];

  const TOKENS: Record<
    string,
    { uid: string; email: string; email_verified: boolean; name: string }
  > = {
    'p6-owner-1': {
      uid: `p6-owner-1-${runId}`,
      email: `owner1.${runId}@nexora-phase6.test`,
      email_verified: true,
      name: 'Phase 6 Owner One',
    },
    'p6-owner-2': {
      uid: `p6-owner-2-${runId}`,
      email: `owner2.${runId}@nexora-phase6.test`,
      email_verified: true,
      name: 'Phase 6 Owner Two',
    },
    'p6-owner-3': {
      uid: `p6-owner-3-${runId}`,
      email: `owner3.${runId}@nexora-phase6.test`,
      email_verified: true,
      name: 'Phase 6 Owner Three',
    },
    'p6-invitee-accept': {
      uid: `p6-invitee-accept-${runId}`,
      email: `accepted.seat.${runId}@nexora-phase6.test`,
      email_verified: true,
      name: 'Phase 6 Invitee Accepted',
    },
    'p6-super-admin': {
      uid: `p6-super-admin-${runId}`,
      email: `superadmin.${runId}@nexora-phase6.test`,
      email_verified: true,
      name: 'Phase 6 Super Admin',
    },
  };

  let superAdminUserId = 0;

  async function api(
    routePath: string,
    options: {
      method?: string;
      token?: string;
      headers?: Record<string, string>;
      body?: unknown;
    } = {}
  ) {
    resetRateLimitBucketsForTesting();
    const headers: Record<string, string> = { ...(options.headers || {}) };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const rawBody =
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
        ? options.body
        : JSON.stringify(options.body);

    const res = await fetch(`${baseUrl}${routePath}`, {
      method: options.method || 'GET',
      headers,
      body: rawBody,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }

  function signWebhookBody(rawBody: string): string {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || 'nexora_whsec_2026';
    return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  }

  async function provisionFreeWorkspace(tokenKey: string, orgName: string) {
    const meRes = await api('/api/me', { token: tokenKey });
    assert.equal(meRes.status, 200);
    const ownerUserId = Number(meRes.data.user.id);
    if (!createdUserIds.includes(ownerUserId)) {
      createdUserIds.push(ownerUserId);
    }

    const createOrgRes = await api('/api/organizations', {
      method: 'POST',
      token: tokenKey,
      headers: { 'Idempotency-Key': `p6-org-${tokenKey}-${runId}-${Math.random()}` },
      body: {
        name: orgName,
        currency: 'INR',
        startTrial: false,
      },
    });
    assert.equal(createOrgRes.status, 201);
    const orgId = Number(createOrgRes.data.organization.id);
    createdOrgIds.push(orgId);
    return { orgId, ownerUserId };
  }

  before(async () => {
    process.env.NODE_ENV = 'test';
    await ensureDefaultSaaSPlansSeeded();

    setTokenVerifierForTesting(async (token: string) => {
      const mapped = TOKENS[token];
      if (!mapped) throw new Error('Invalid Firebase ID token');
      return mapped as any;
    });

    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Ensure Super Admin exists
    const saMe = await api('/api/me', { token: 'p6-super-admin' });
    assert.equal(saMe.status, 200);
    superAdminUserId = Number(saMe.data.user.id);
    createdUserIds.push(superAdminUserId);
    await db
      .update(users)
      .set({ isSuperAdmin: true })
      .where(eq(users.id, superAdminUserId));

    // Register invitee user early so we can clean it up on teardown
    const invMe = await api('/api/me', { token: 'p6-invitee-accept' });
    assert.equal(invMe.status, 200);
    createdUserIds.push(Number(invMe.data.user.id));
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    if (createdOrgIds.length > 0) {
      await db.delete(automationJobs).where(inArray(automationJobs.organizationId, createdOrgIds));
      await db
        .delete(automationExecutions)
        .where(inArray(automationExecutions.organizationId, createdOrgIds));
      await db
        .delete(automationTriggers)
        .where(inArray(automationTriggers.organizationId, createdOrgIds));
      await db
        .delete(automationWorkflows)
        .where(inArray(automationWorkflows.organizationId, createdOrgIds));
      await db
        .delete(saasSubscriptionAuditLogs)
        .where(inArray(saasSubscriptionAuditLogs.organizationId, createdOrgIds));
      await db
        .delete(saasPaymentTransactions)
        .where(inArray(saasPaymentTransactions.organizationId, createdOrgIds));
      const invRows = await db
        .select({ id: saasBillingInvoices.id })
        .from(saasBillingInvoices)
        .where(inArray(saasBillingInvoices.organizationId, createdOrgIds));
      const invIds = invRows.map((r) => r.id);
      if (invIds.length > 0) {
        await db
          .delete(saasBillingInvoiceItems)
          .where(inArray(saasBillingInvoiceItems.invoiceId, invIds));
      }
      await db
        .delete(saasBillingInvoices)
        .where(inArray(saasBillingInvoices.organizationId, createdOrgIds));
      await db
        .delete(organizationBillingProfiles)
        .where(inArray(organizationBillingProfiles.organizationId, createdOrgIds));
      await db.delete(subscriptions).where(inArray(subscriptions.organizationId, createdOrgIds));
      await db.delete(auditLogs).where(inArray(auditLogs.organizationId, createdOrgIds));
      await db
        .delete(organizationInvitations)
        .where(inArray(organizationInvitations.organizationId, createdOrgIds));
      await db
        .delete(organizationMemberships)
        .where(inArray(organizationMemberships.organizationId, createdOrgIds));
      await db
        .delete(rolesPermissions)
        .where(inArray(rolesPermissions.organizationId, createdOrgIds));
      await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  // ============================================================================
  // TASK 1: TEAM SEAT QUOTA ENFORCEMENT
  // ============================================================================

  it('1.1 Enforces Free plan 2-seat cap across /team/invitations and /records, including pending invitations and billing bundle parity', async () => {
    const { orgId } = await provisionFreeWorkspace('p6-owner-1', `Free Quota Org ${runId}`);

    // Initial bundle: 1 active owner, limit 2
    const bundle1 = await api(`/api/organizations/${orgId}/billing/bundle`, {
      token: 'p6-owner-1',
    });
    assert.equal(bundle1.status, 200);
    const seatQuota1 = bundle1.data.usage.quotas.find((q: any) => q.metric === 'team_members');
    assert.equal(seatQuota1.used, 1);
    assert.equal(seatQuota1.limit, 2);
    assert.equal(seatQuota1.isExceeded, false);

    // 1st invitation succeeds (consumes 2nd seat)
    const firstInvite = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-1',
      body: {
        email: TOKENS['p6-invitee-accept'].email,
        role: 'manager',
      },
    });
    assert.equal(firstInvite.status, 201);

    // Bundle now reports 2/2 seats occupied & exceeded
    const bundle2 = await api(`/api/organizations/${orgId}/billing/bundle`, {
      token: 'p6-owner-1',
    });
    assert.equal(bundle2.status, 200);
    const seatQuota2 = bundle2.data.usage.quotas.find((q: any) => q.metric === 'team_members');
    assert.equal(seatQuota2.used, 2);
    assert.equal(seatQuota2.limit, 2);
    assert.equal(seatQuota2.isExceeded, true);

    // 2nd distinct invitation on /team/invitations rejected with 403 QUOTA_EXCEEDED
    const secondInvite = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-1',
      body: {
        email: `blocked.second.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(secondInvite.status, 403);
    assert.equal(secondInvite.data.code, 'QUOTA_EXCEEDED');

    // Alternate /records invitation creation path also enforces seat quota
    const bypassAttempt = await api(`/api/organizations/${orgId}/records`, {
      method: 'POST',
      token: 'p6-owner-1',
      body: {
        entityType: 'invitation',
        moduleKey: 'team',
        payload: {
          email: `blocked.bypass.${runId}@nexora-phase6.test`,
          role: 'employee',
        },
      },
    });
    assert.equal(bypassAttempt.status, 403);
    assert.equal(bypassAttempt.data.code, 'QUOTA_EXCEEDED');

    // Re-inviting already pending email returns 409 INVITATION_ALREADY_PENDING (not QUOTA_EXCEEDED)
    const dupPending = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-1',
      body: {
        email: TOKENS['p6-invitee-accept'].email,
        role: 'employee',
      },
    });
    assert.equal(dupPending.status, 409);
    assert.equal(dupPending.data.code, 'INVITATION_ALREADY_PENDING');

    // Re-inviting active owner returns 409 MEMBER_ALREADY_ACTIVE (not QUOTA_EXCEEDED)
    const dupMember = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-1',
      body: {
        email: TOKENS['p6-owner-1'].email,
        role: 'employee',
      },
    });
    assert.equal(dupMember.status, 409);
    assert.equal(dupMember.data.code, 'MEMBER_ALREADY_ACTIVE');

    // DB contains strictly 1 pending invitation
    const invRows = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.organizationId, orgId));
    assert.equal(invRows.length, 1);

    // Accepting the valid existing pending invitation at 2/2 capacity MUST succeed
    // because the pending invite already holds the reserved seat.
    const acceptRes = await api('/api/invitations/accept', {
      method: 'POST',
      token: 'p6-invitee-accept',
      body: { token: invRows[0].token },
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.success, true);

    // After acceptance: 2 active members + 0 pending -> still 2/2, 3rd invite still blocked
    const quotaAfterAccept = await checkFeatureEntitlementAndQuota(orgId, 'basic', 'team_members');
    assert.equal(quotaAfterAccept.allowed, false);
    assert.equal(quotaAfterAccept.code, 'QUOTA_EXCEEDED');
    assert.equal(quotaAfterAccept.currentUsage, 2);
  });

  it('1.2 Expired/revoked invitations release seats, upgrading plan unlocks seats, and suspended workspace blocks invitations', async () => {
    const { orgId } = await provisionFreeWorkspace('p6-owner-2', `Lifecycle Quota Org ${runId}`);

    // Create 1st pending invite (2/2 seats)
    const inv1 = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `temp.seat.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(inv1.status, 201);
    const inv1Id = Number(inv1.data.invitation.id);

    // Verify 2nd invite is blocked
    const blocked = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `replacement1.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'QUOTA_EXCEEDED');

    // Revoke 1st invite -> frees seat -> replacement1 succeeds
    const revokeRes = await api(`/api/organizations/${orgId}/team/invitations/${inv1Id}/revoke`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {},
    });
    assert.equal(revokeRes.status, 200);

    const inv2 = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `replacement1.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(inv2.status, 201);
    const inv2Id = Number(inv2.data.invitation.id);

    // Expire 2nd pending invite directly in DB -> frees seat -> re-inviting same email succeeds
    await db
      .update(organizationInvitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(organizationInvitations.id, inv2Id));

    const reinviteExpired = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `replacement1.${runId}@nexora-phase6.test`,
        role: 'manager',
      },
    });
    assert.equal(reinviteExpired.status, 201);

    // Now back at 2/2 seats -> next invite blocked until upgraded
    const blockedBeforeUpgrade = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `after.upgrade.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(blockedBeforeUpgrade.status, 403);
    assert.equal(blockedBeforeUpgrade.data.code, 'QUOTA_EXCEEDED');

    // Super Admin assigns Starter plan (maxUsers = 10) -> previously blocked invite now succeeds
    await superAdminManageOrgSubscriptionWorkflow(superAdminUserId, orgId, {
      action: 'assign_plan',
      planKey: 'starter',
      reason: 'Phase 6 seat upgrade verification',
    });

    const allowedAfterUpgrade = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `after.upgrade.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(allowedAfterUpgrade.status, 201);

    // Suspending subscription blocks invitations immediately even with open seats
    await superAdminManageOrgSubscriptionWorkflow(superAdminUserId, orgId, {
      action: 'suspend_subscription',
      reason: 'Test suspension guard',
    });

    const blockedWhenSuspended = await api(`/api/organizations/${orgId}/team/invitations`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        email: `while.suspended.${runId}@nexora-phase6.test`,
        role: 'employee',
      },
    });
    assert.equal(blockedWhenSuspended.status, 403);
    assert.equal(blockedWhenSuspended.data.code, 'SUBSCRIPTION_SUSPENDED');
  });

  it('1.3 Serializes concurrent invitation requests per organization so parallel burst cannot exceed maxUsers', async () => {
    const { orgId } = await provisionFreeWorkspace('p6-owner-3', `Concurrent Quota Org ${runId}`);

    // Free org has 1 owner + 1 remaining seat. Launch 5 parallel invitations simultaneously.
    const responses = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        api(`/api/organizations/${orgId}/team/invitations`, {
          method: 'POST',
          token: 'p6-owner-3',
          body: {
            email: `race.${idx}.${runId}@nexora-phase6.test`,
            role: 'employee',
          },
        })
      )
    );

    const created = responses.filter((r) => r.status === 201);
    const rejected = responses.filter((r) => r.status === 403 && r.data?.code === 'QUOTA_EXCEEDED');

    assert.equal(created.length, 1, 'Strictly 1 concurrent invitation may claim the final seat');
    assert.equal(rejected.length, 4, 'All remaining 4 concurrent invitations must be rejected');

    const pendingRows = await db
      .select()
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.organizationId, orgId),
          eq(organizationInvitations.status, 'pending')
        )
      );
    assert.equal(pendingRows.length, 1);
  });

  // ============================================================================
  // TASK 3: PAYMENT WEBHOOK IDEMPOTENCY REMEDIATION
  // ============================================================================

  it('3.1 Derives deterministic SHA-256 fallback keys when explicit eventId/id/event_id are missing or whitespace', () => {
    const payloadA = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_unit_1',
            order_id: 'order_unit_1',
            amount: 49900,
          },
        },
      },
    };
    const payloadAReordered = {
      payload: {
        payment: {
          entity: {
            amount: 49900,
            order_id: 'order_unit_1',
            id: 'pay_unit_1',
          },
        },
      },
      event: 'payment.captured',
    };
    const payloadDifferentEventType = {
      ...payloadA,
      event: 'refund.processed',
    };

    const keyFromExplicit = deriveDeterministicWebhookEventId('razorpay', '  evt_explicit_123 ', payloadA);
    assert.equal(keyFromExplicit, 'evt_explicit_123');

    const keyFromPayloadId = deriveDeterministicWebhookEventId('razorpay', undefined, {
      id: 'evt_payload_id_1',
      ...payloadA,
    });
    assert.equal(keyFromPayloadId, 'evt_payload_id_1');

    const keyFromPayloadEventId = deriveDeterministicWebhookEventId('razorpay', '   ', {
      event_id: 'evt_payload_event_id_2',
      ...payloadA,
    });
    assert.equal(keyFromPayloadEventId, 'evt_payload_event_id_2');

    const fallback1 = deriveDeterministicWebhookEventId('razorpay', undefined, payloadA);
    const fallback2 = deriveDeterministicWebhookEventId('razorpay', '   ', payloadAReordered);
    const fallbackDiff = deriveDeterministicWebhookEventId('razorpay', undefined, payloadDifferentEventType);

    assert.ok(fallback1.startsWith('razorpay_sha256_'));
    assert.equal(fallback1.length, 'razorpay_sha256_'.length + 64);
    assert.equal(fallback1, fallback2, 'Canonical SHA-256 must match across key ordering & whitespace');
    assert.notEqual(fallback1, fallbackDiff, 'Distinct event types must produce distinct keys');
  });

  it('3.2 Deduplicates duplicate webhooks missing eventId across exact retries, reordered JSON, and concurrent races with single business effect', async () => {
    const { orgId, ownerUserId } = await provisionFreeWorkspace(
      'p6-owner-1',
      `Webhook Fallback Org ${runId}`
    );

    // Attach an active automation workflow listening for payment.received
    const { workflow: wf } = await createOrUpdateWorkflow(
      orgId,
      ownerUserId,
      TOKENS['p6-owner-1'].email,
      {
        name: `Phase 6 Webhook Payment Listener ${runId}`,
        triggerEvent: 'payment.received',
        actionSummary: 'Notify workspace owner on payment received',
        status: 'active',
        isActive: true,
      }
    );
    assert.ok(wf.id > 0);

    // Create real Razorpay checkout order + GST invoice + pending transaction
    const checkoutRes = await api(`/api/organizations/${orgId}/billing/checkout`, {
      method: 'POST',
      token: 'p6-owner-1',
      body: {
        planKey: 'starter',
        billingCycle: 'monthly',
        provider: 'razorpay',
      },
    });
    assert.equal(checkoutRes.status, 200);
    const { orderId, transactionId, invoiceId, amount } = checkoutRes.data;
    const expectedPaise = Math.round(Number(amount) * 100);

    // 1. Invalid signature must fail 401 before writing any webhook event row
    const rawValid = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_p6_${runId}_1`,
            order_id: orderId,
            amount: expectedPaise,
            notes: { organizationId: orgId },
          },
        },
      },
    });

    const badSigRes = await api('/api/billing/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'tampered_invalid_signature_0000',
      },
      body: rawValid,
    });
    assert.equal(badSigRes.status, 401);
    assert.equal(badSigRes.data.code, 'INVALID_WEBHOOK_SIGNATURE');

    // 2. Concurrent burst (5 identical deliveries WITHOUT eventId / payload.id / payload.event_id)
    const sig1 = signWebhookBody(rawValid);
    const raceResults = await Promise.all(
      [1, 2, 3, 4, 5].map(() =>
        api('/api/billing/webhooks/razorpay', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-razorpay-signature': sig1,
          },
          body: rawValid,
        })
      )
    );

    for (const r of raceResults) {
      assert.equal(r.status, 200);
    }
    const firstProcessed = raceResults.filter(
      (r) => r.data.status === 'processed' && r.data.idempotent === false
    );
    const duplicates = raceResults.filter(
      (r) => r.data.status === 'already_processed' && r.data.idempotent === true
    );
    assert.equal(firstProcessed.length, 1, 'Strictly 1 concurrent webhook without eventId should process');
    assert.equal(duplicates.length, 4, 'All 4 remaining concurrent duplicates must return already_processed');
    const derivedEventId = firstProcessed[0].data.eventId;
    assert.ok(derivedEventId.startsWith('razorpay_sha256_'));

    // 3. Reordered JSON keys + whitespace-only header must map to the EXACT same derived key
    const reorderedRaw = JSON.stringify(
      {
        payload: {
          payment: {
            entity: {
              notes: { organizationId: orgId },
              amount: expectedPaise,
              order_id: orderId,
              id: `pay_p6_${runId}_1`,
            },
          },
        },
        event: 'payment.captured',
      },
      null,
      2
    );
    const reorderedRes = await api('/api/billing/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(reorderedRaw),
        'x-razorpay-event-id': '   ',
      },
      body: reorderedRaw,
    });
    assert.equal(reorderedRes.status, 200);
    assert.equal(reorderedRes.data.status, 'already_processed');
    assert.equal(reorderedRes.data.idempotent, true);
    assert.equal(reorderedRes.data.eventId, derivedEventId);

    // 4. Different event type (refund.processed) for same payment without eventId must NOT collide
    const refundRaw = JSON.stringify({
      event: 'refund.processed',
      payload: {
        payment: {
          entity: {
            id: `pay_p6_${runId}_1`,
            order_id: orderId,
            amount: expectedPaise,
            notes: { organizationId: orgId },
          },
        },
      },
    });
    const refundRes1 = await api('/api/billing/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(refundRaw),
      },
      body: refundRaw,
    });
    assert.equal(refundRes1.status, 200);
    assert.equal(refundRes1.data.status, 'processed');
    assert.equal(refundRes1.data.idempotent, false);
    assert.notEqual(refundRes1.data.eventId, derivedEventId);

    // Delayed/out-of-order payment.failed must NOT overwrite already-captured transaction or active subscription
    const staleFailRaw = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: `pay_p6_${runId}_1`,
            order_id: orderId,
            amount: expectedPaise,
            error_code: 'GATEWAY_TIMEOUT',
            error_description: 'Stale late failure notification',
          },
        },
      },
    });
    const staleFailRes = await api('/api/billing/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(staleFailRaw),
        'x-razorpay-event-id': `evt_stale_fail_${runId}`,
      },
      body: staleFailRaw,
    });
    assert.equal(staleFailRes.status, 200);

    // 5. Verify final DB state: 1 webhook row per unique event, transaction captured, invoice paid,
    // subscription active (NOT past_due), strictly 1 payment.received automation execution!
    const webhookRows = await db
      .select()
      .from(saasWebhookEvents)
      .where(eq(saasWebhookEvents.eventId, derivedEventId));
    assert.equal(webhookRows.length, 1);
    assert.equal(webhookRows[0].status, 'processed');

    const [txRow] = await db
      .select()
      .from(saasPaymentTransactions)
      .where(eq(saasPaymentTransactions.id, transactionId));
    assert.equal(txRow.status, 'captured');

    const [invRow] = await db
      .select()
      .from(saasBillingInvoices)
      .where(eq(saasBillingInvoices.id, invoiceId));
    assert.equal(invRow.status, 'paid');

    const [subRow] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId));
    assert.equal(subRow.status, 'active');
    assert.equal(subRow.planName, 'Starter');

    const execRows = await db
      .select()
      .from(automationExecutions)
      .where(
        and(
          eq(automationExecutions.organizationId, orgId),
          eq(automationExecutions.triggerEvent, 'payment.received')
        )
      );
    assert.equal(execRows.length, 1, 'payment.received must fire strictly once despite concurrent duplicates');
  });

  it('3.3 Prevents double-activation across concurrent payment.captured + order.paid, and supports clean retries after failed attempts', async () => {
    const { orgId, ownerUserId } = await provisionFreeWorkspace(
      'p6-owner-2',
      `Webhook Retry & CrossEvent Org ${runId}`
    );

    await createOrUpdateWorkflow(
      orgId,
      ownerUserId,
      TOKENS['p6-owner-2'].email,
      {
        name: `Phase 6 CrossEvent Listener ${runId}`,
        triggerEvent: 'payment.received',
        actionSummary: 'Notify workspace owner on payment received',
        status: 'active',
        isActive: true,
      }
    );

    const checkoutRes = await api(`/api/organizations/${orgId}/billing/checkout`, {
      method: 'POST',
      token: 'p6-owner-2',
      body: {
        planKey: 'professional',
        billingCycle: 'monthly',
        provider: 'razorpay',
      },
    });
    assert.equal(checkoutRes.status, 200);
    const { orderId, transactionId, amount } = checkoutRes.data;
    const expectedPaise = Math.round(Number(amount) * 100);
    const retryEvtId = `evt_retryable_${runId}`;

    // 1. Validation error (amount mismatch) must NOT persist a false 'processed' row
    const badAmountRaw = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_bad_${runId}`,
            order_id: orderId,
            amount: expectedPaise + 999,
            notes: { organizationId: orgId },
          },
        },
      },
    });
    const badAmountRes = await api('/api/billing/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(badAmountRaw),
        'x-razorpay-event-id': retryEvtId,
      },
      body: badAmountRaw,
    });
    assert.equal(badAmountRes.status, 400);
    assert.equal(badAmountRes.data.code, 'WEBHOOK_AMOUNT_MISMATCH');

    const rowsAfterFail = await db
      .select()
      .from(saasWebhookEvents)
      .where(eq(saasWebhookEvents.eventId, retryEvtId));
    assert.equal(rowsAfterFail.length, 0);

    // 2. Seed an explicit 'failed' webhook row for the same eventId -> retry MUST process it
    await db.insert(saasWebhookEvents).values({
      provider: 'razorpay',
      eventId: retryEvtId,
      eventType: 'payment.captured',
      payloadJson: '{}',
      signature: 'prev_failed',
      status: 'failed',
      errorMessage: 'Simulated transient error',
    });

    const validCapturedRaw = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_good_${runId}`,
            order_id: orderId,
            amount: expectedPaise,
            notes: { organizationId: orgId },
          },
        },
      },
    });
    const orderPaidRaw = JSON.stringify({
      event: 'order.paid',
      payload: {
        order: {
          entity: {
            id: orderId,
            amount: expectedPaise,
            notes: { organizationId: orgId },
          },
        },
      },
    });

    // Fire concurrent payment.captured (retry of failed eventId) + order.paid (different eventId) simultaneously
    const [capRes, ordRes] = await Promise.all([
      api('/api/billing/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': signWebhookBody(validCapturedRaw),
          'x-razorpay-event-id': retryEvtId,
        },
        body: validCapturedRaw,
      }),
      api('/api/billing/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': signWebhookBody(orderPaidRaw),
          'x-razorpay-event-id': `evt_order_paid_${runId}`,
        },
        body: orderPaidRaw,
      }),
    ]);

    assert.equal(capRes.status, 200);
    assert.equal(capRes.data.status, 'processed');
    assert.equal(capRes.data.idempotent, false);

    assert.equal(ordRes.status, 200);
    assert.equal(ordRes.data.status, 'processed');

    // Subsequent delivery of retryEvtId must now be idempotently deduplicated
    const replayRetryRes = await api('/api/billing/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(validCapturedRaw),
        'x-razorpay-event-id': retryEvtId,
      },
      body: validCapturedRaw,
    });
    assert.equal(replayRetryRes.status, 200);
    assert.equal(replayRetryRes.data.status, 'already_processed');
    assert.equal(replayRetryRes.data.idempotent, true);

    const [txAfter] = await db
      .select()
      .from(saasPaymentTransactions)
      .where(eq(saasPaymentTransactions.id, transactionId));
    assert.equal(txAfter.status, 'captured');

    const [subAfter] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId));
    assert.equal(subAfter.status, 'active');
    assert.equal(subAfter.planName, 'Professional');

    const execs = await db
      .select()
      .from(automationExecutions)
      .where(
        and(
          eq(automationExecutions.organizationId, orgId),
          eq(automationExecutions.triggerEvent, 'payment.received')
        )
      );
    assert.equal(
      execs.length,
      1,
      'Concurrent payment.captured + order.paid must trigger payment.received strictly once'
    );
  });
});
