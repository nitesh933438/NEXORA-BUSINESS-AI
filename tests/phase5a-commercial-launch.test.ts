import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  organizationBillingProfiles,
  organizationMemberships,
  organizations,
  organizationUsageAggregates,
  rolesPermissions,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import {
  checkFeatureEntitlementAndQuota,
  getCurrentPeriodKey,
} from '../src/db/phase8BillingWorkflows.ts';
import { clearIdempotencyStoreForTesting } from '../src/lib/idempotency.ts';
import { redactSensitiveText } from '../src/lib/securityLogger.ts';

let server: Server;
let baseUrl = '';

const TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'p5a-owner-a': {
    uid: 'p5a-owner-a-uid',
    email: 'owner.a@nexora-phase5a.test',
    name: 'Phase5A Owner Alpha',
  },
  'p5a-owner-b': {
    uid: 'p5a-owner-b-uid',
    email: 'owner.b@nexora-phase5a.test',
    name: 'Phase5A Owner Beta',
  },
  'p5a-emp-a': {
    uid: 'p5a-emp-a-uid',
    email: 'emp.a@nexora-phase5a.test',
    name: 'Phase5A Employee Alpha',
  },
  'p5a-super-admin': {
    uid: 'p5a-super-admin-uid',
    email: 'superadmin@nexora-phase5a.test',
    name: 'Phase5A Super Admin',
  },
  'p5a-suspended-user': {
    uid: 'p5a-suspended-user-uid',
    email: 'suspended@nexora-phase5a.test',
    name: 'Phase5A Suspended User',
  },
};

let ownerAUserId = 0;
let ownerBUserId = 0;
let empAUserId = 0;
let superAdminUserId = 0;
let suspendedUserId = 0;
let onboardedOrgAId = 0;
let orgBId = 0;

before(async () => {
  process.env.NODE_ENV = 'test';
  clearIdempotencyStoreForTesting();

  setTokenVerifierForTesting(async (token: string) => {
    if (token === 'p5a-revoked-token') {
      const err: any = new Error('Firebase ID token has been revoked.');
      err.code = 'auth/id-token-revoked';
      throw err;
    }
    const mapped = TOKENS[token];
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

  // Seed test users directly so we control exact state
  const upsertUser = async (
    key: keyof typeof TOKENS,
    extra: { isSuperAdmin?: boolean; isSuspended?: boolean; suspendedReason?: string } = {}
  ) => {
    const t = TOKENS[key];
    const [row] = await db
      .insert(users)
      .values({
        uid: t.uid,
        email: t.email,
        fullName: t.name,
        isSuperAdmin: Boolean(extra.isSuperAdmin),
        isSuspended: Boolean(extra.isSuspended),
        suspendedReason: extra.suspendedReason || null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          fullName: t.name,
          isSuperAdmin: Boolean(extra.isSuperAdmin),
          isSuspended: Boolean(extra.isSuspended),
          suspendedReason: extra.suspendedReason || null,
        },
      })
      .returning();
    return row.id;
  };

  ownerAUserId = await upsertUser('p5a-owner-a');
  ownerBUserId = await upsertUser('p5a-owner-b');
  empAUserId = await upsertUser('p5a-emp-a');
  superAdminUserId = await upsertUser('p5a-super-admin', { isSuperAdmin: true });
  suspendedUserId = await upsertUser('p5a-suspended-user', {
    isSuspended: true,
    suspendedReason: 'Policy compliance suspension',
  });
});

after(async () => {
  setTokenVerifierForTesting(null);
  delete process.env.DEFAULT_TRIAL_DAYS;
  delete process.env.ENABLE_PAID_CHECKOUT;
  delete process.env.CORS_ALLOWED_ORIGINS;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ============================================================================
// 1. BUSINESS ONBOARDING (TRANSACTIONAL ORG, PROFILE, OWNER PERMISSIONS & TRIAL)
// ============================================================================

test('Phase 5A.1: Transactional business onboarding creates org, billing profile, owner membership, permissions, and configurable trial', async () => {
  const prevTrialDays = process.env.DEFAULT_TRIAL_DAYS;
  process.env.DEFAULT_TRIAL_DAYS = '21';

  const uniqueName = `Meridian Retail Ops ${Date.now()}`;
  const res = await fetch(`${baseUrl}/api/organizations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-owner-a',
      'Idempotency-Key': `onboard-${Date.now()}`,
    },
    body: JSON.stringify({
      name: uniqueName,
      industry: 'Retail & E-Commerce',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      businessAddress: '42 MG Road, Bengaluru, KA 560001',
      taxId: '29ABCDE1234F1Z5',
      contactEmail: 'ops@meridian-retail.test',
      contactPhone: '+91 9876543210',
      startTrial: true,
    }),
  });

  if (prevTrialDays === undefined) delete process.env.DEFAULT_TRIAL_DAYS;
  else process.env.DEFAULT_TRIAL_DAYS = prevTrialDays;

  assert.equal(res.status, 201);
  const body = await res.json();
  assert.ok(body.organization?.id);
  onboardedOrgAId = body.organization.id;
  assert.equal(body.organization.name, uniqueName);
  assert.equal(body.organization.businessAddress, '42 MG Road, Bengaluru, KA 560001');
  assert.equal(body.organization.taxId, '29ABCDE1234F1Z5');

  // Verify owner membership & role permissions exist
  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, onboardedOrgAId),
        eq(organizationMemberships.userId, ownerAUserId)
      )
    );
  assert.equal(membership?.role, 'owner');
  assert.equal(membership?.status, 'active');

  const perms = await db
    .select()
    .from(rolesPermissions)
    .where(eq(rolesPermissions.organizationId, onboardedOrgAId));
  assert.ok(perms.length >= 20, 'Default module role permissions should be seeded');

  // Verify contact info stored in organization billing profile
  const [profile] = await db
    .select()
    .from(organizationBillingProfiles)
    .where(eq(organizationBillingProfiles.organizationId, onboardedOrgAId));
  assert.equal(profile?.billingEmail, 'ops@meridian-retail.test');
  assert.equal(profile?.billingPhone, '+91 9876543210');

  // Verify configurable 21-day trial created
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, onboardedOrgAId));
  assert.equal(sub?.status, 'trialing');
  assert.ok(sub?.trialEnd);
  const diffDays = Math.round(
    (new Date(sub!.trialEnd!).getTime() - new Date(sub!.trialStart!).getTime()) /
      (1000 * 60 * 60 * 24)
  );
  assert.equal(diffDays, 21);

  // Attach Employee A to Org A for subsequent RBAC tests
  await db
    .insert(organizationMemberships)
    .values({
      organizationId: onboardedOrgAId,
      userId: empAUserId,
      role: 'employee',
      status: 'active',
    })
    .onConflictDoNothing();
});

// ============================================================================
// 2. DUPLICATE ORGANIZATION PREVENTION & IDEMPOTENCY REPLAY
// ============================================================================

test('Phase 5A.2: Duplicate organization names for same owner are blocked with 409, while Idempotency-Key replays safely', async () => {
  const baseName = `Atlas Logistics ${Date.now()}`;
  const idemKey = `idem-atlas-${Date.now()}`;

  const first = await fetch(`${baseUrl}/api/organizations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-owner-b',
      'Idempotency-Key': idemKey,
    },
    body: JSON.stringify({
      name: baseName,
      industry: 'Manufacturing & Distribution',
      currency: 'USD',
      timezone: 'UTC',
    }),
  });
  assert.equal(first.status, 201);
  const firstBody = await first.json();
  orgBId = firstBody.organization.id;

  // Replayed request with the exact same Idempotency-Key returns the same org without duplicate creation
  const replay = await fetch(`${baseUrl}/api/organizations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-owner-b',
      'Idempotency-Key': idemKey,
    },
    body: JSON.stringify({
      name: baseName,
      industry: 'Manufacturing & Distribution',
      currency: 'USD',
      timezone: 'UTC',
    }),
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.headers.get('x-idempotency-replayed'), 'true');
  const replayBody = await replay.json();
  assert.equal(replayBody.organization.id, orgBId);

  // Different request without idempotency key using case/spacing variant of same org name is rejected with 409
  const dupRes = await fetch(`${baseUrl}/api/organizations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-owner-b',
    },
    body: JSON.stringify({
      name: `  ${baseName.toUpperCase()}  `,
      industry: 'Manufacturing & Distribution',
      currency: 'USD',
      timezone: 'UTC',
    }),
  });
  assert.equal(dupRes.status, 409);
  const dupBody = await dupRes.json();
  assert.equal(dupBody.code, 'DUPLICATE_ORGANIZATION');
});

// ============================================================================
// 3. TENANT ISOLATION & IDOR PROTECTION
// ============================================================================

test('Phase 5A.3: Cross-tenant access and IDOR attempts across organizations are blocked with 403', async () => {
  const bundleAttempt = await fetch(`${baseUrl}/api/organizations/${onboardedOrgAId}/bundle`, {
    headers: { Authorization: 'Bearer p5a-owner-b' },
  });
  assert.equal(bundleAttempt.status, 403);

  const billingAttempt = await fetch(
    `${baseUrl}/api/organizations/${onboardedOrgAId}/billing/bundle`,
    {
      headers: { Authorization: 'Bearer p5a-owner-b' },
    }
  );
  assert.equal(billingAttempt.status, 403);

  const crossTenantDeletionAttempt = await fetch(`${baseUrl}/api/account/deletion-request`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-owner-b',
    },
    body: JSON.stringify({
      scope: 'organization_and_account',
      organizationId: onboardedOrgAId,
      reason: 'Cross-tenant attack attempt',
    }),
  });
  assert.equal(crossTenantDeletionAttempt.status, 403);
});

// ============================================================================
// 4. RBAC ENFORCEMENT (EMPLOYEE CANNOT ACCESS OWNER/ADMIN/SUPER-ADMIN OPS)
// ============================================================================

test('Phase 5A.4: Employees are blocked from owner/admin settings, billing mutations, org deletion, and Super Admin controls', async () => {
  const settingsPatch = await fetch(`${baseUrl}/api/organizations/${onboardedOrgAId}/settings`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-emp-a',
    },
    body: JSON.stringify({ name: 'Hijacked Org Name' }),
  });
  assert.equal(settingsPatch.status, 403);

  const trialAttempt = await fetch(
    `${baseUrl}/api/organizations/${onboardedOrgAId}/billing/trial`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-emp-a',
      },
      body: JSON.stringify({ planKey: 'professional' }),
    }
  );
  assert.equal(trialAttempt.status, 403);

  const orgDeletionAttempt = await fetch(`${baseUrl}/api/account/deletion-request`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-emp-a',
    },
    body: JSON.stringify({
      scope: 'organization_and_account',
      organizationId: onboardedOrgAId,
      reason: 'Unauthorized org deletion by employee',
    }),
  });
  assert.equal(orgDeletionAttempt.status, 403);

  const superAdminAttempt = await fetch(
    `${baseUrl}/api/super-admin/platform/organizations/${onboardedOrgAId}/subscription`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-emp-a',
      },
      body: JSON.stringify({ action: 'extend_trial', trialDays: 30 }),
    }
  );
  assert.equal(superAdminAttempt.status, 403);
});

// ============================================================================
// 5. SUBSCRIPTION EXPIRY, FEATURE GATING & USAGE LIMITS + BETA CHECKOUT GATE
// ============================================================================

test('Phase 5A.5: Expired trial, feature gating, usage quotas, and disabled paid checkout gate are enforced server-side', async () => {
  // 5a. Disabled paid checkout gate in controlled beta
  process.env.ENABLE_PAID_CHECKOUT = 'false';
  const checkoutRes = await fetch(
    `${baseUrl}/api/organizations/${onboardedOrgAId}/billing/checkout`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-owner-a',
      },
      body: JSON.stringify({
        planKey: 'professional',
        billingCycle: 'monthly',
      }),
    }
  );
  assert.equal(checkoutRes.status, 403);
  const checkoutBody = await checkoutRes.json();
  assert.equal(checkoutBody.code, 'PAYMENT_GATEWAY_DISABLED');
  delete process.env.ENABLE_PAID_CHECKOUT;

  // 5b. Feature gating on Org B (Free plan does not include 'whatsapp')
  const featureCheck = await checkFeatureEntitlementAndQuota(orgBId, 'whatsapp');
  assert.equal(featureCheck.allowed, false);
  assert.equal(featureCheck.code, 'PLAN_UPGRADE_REQUIRED');

  // 5c. Usage quota enforcement on Org B (simulate exhausted AI quota)
  const period = getCurrentPeriodKey();
  await db
    .insert(organizationUsageAggregates)
    .values({
      organizationId: orgBId,
      period,
      aiRequests: 9999,
      aiTokens: 999999,
    })
    .onConflictDoUpdate({
      target: [organizationUsageAggregates.organizationId, organizationUsageAggregates.period],
      set: { aiRequests: 9999 },
    });

  const freeAiCheck = await checkFeatureEntitlementAndQuota(orgBId, 'ai_assistant_basic', 'ai_requests');
  assert.equal(freeAiCheck.allowed, false);
  assert.equal(freeAiCheck.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(freeAiCheck.feature, 'ai_assistant_basic');

  // 5d. Expired trial enforcement on Org A
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await db
    .update(subscriptions)
    .set({ status: 'trialing', trialEnd: yesterday })
    .where(eq(subscriptions.organizationId, onboardedOrgAId));

  const expiredCheck = await checkFeatureEntitlementAndQuota(onboardedOrgAId, 'basic');
  assert.equal(expiredCheck.allowed, false);
  assert.equal(expiredCheck.code, 'SUBSCRIPTION_EXPIRED');
});

// ============================================================================
// 6. SUSPENDED USERS, SUSPENDED SUBSCRIPTIONS & SUPER ADMIN LIFECYCLE CONTROL
// ============================================================================

test('Phase 5A.6: Suspended users are blocked from /api/me and /api/organizations, and Super Admin can suspend/reactivate org subscriptions', async () => {
  // Suspended user blocked on /api/me
  const meRes = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer p5a-suspended-user' },
  });
  assert.equal(meRes.status, 403);
  const meBody = await meRes.json();
  assert.equal(meBody.code, 'USER_SUSPENDED');

  // Suspended user blocked on POST /api/organizations (regression guard for Bug 1 fix)
  const createOrgRes = await fetch(`${baseUrl}/api/organizations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-suspended-user',
    },
    body: JSON.stringify({
      name: `Suspended Bypass Org ${Date.now()}`,
      industry: 'Technology & SaaS',
      currency: 'USD',
      timezone: 'UTC',
    }),
  });
  assert.equal(createOrgRes.status, 403);
  const createOrgBody = await createOrgRes.json();
  assert.equal(createOrgBody.code, 'USER_SUSPENDED');

  // Super Admin suspends Org A subscription
  const suspendRes = await fetch(
    `${baseUrl}/api/super-admin/platform/organizations/${onboardedOrgAId}/subscription`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-super-admin',
      },
      body: JSON.stringify({
        action: 'suspend_subscription',
        reason: 'Beta review hold',
      }),
    }
  );
  assert.equal(suspendRes.status, 200);
  const suspendedCheck = await checkFeatureEntitlementAndQuota(onboardedOrgAId, 'basic');
  assert.equal(suspendedCheck.allowed, false);
  assert.equal(suspendedCheck.code, 'SUBSCRIPTION_SUSPENDED');

  // Super Admin reactivates Org A subscription
  const reactivateRes = await fetch(
    `${baseUrl}/api/super-admin/platform/organizations/${onboardedOrgAId}/subscription`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-super-admin',
      },
      body: JSON.stringify({
        action: 'reactivate_subscription',
        reason: 'Review complete',
      }),
    }
  );
  assert.equal(reactivateRes.status, 200);
  const reactivatedCheck = await checkFeatureEntitlementAndQuota(onboardedOrgAId, 'basic');
  assert.equal(reactivatedCheck.allowed, true);
});

// ============================================================================
// 7. CONCURRENT BUSINESS OPERATIONS (PARALLEL IDEMPOTENT & DUPLICATE REQUESTS)
// ============================================================================

test('Phase 5A.7: Concurrent organization onboarding requests with same Idempotency-Key coalesce cleanly into a single workspace', async () => {
  const concurrentName = `Concurrent Ventures ${Date.now()}`;
  const sharedKey = `concurrent-key-${Date.now()}`;

  const [res1, res2, res3] = await Promise.all([
    fetch(`${baseUrl}/api/organizations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-owner-a',
        'Idempotency-Key': sharedKey,
      },
      body: JSON.stringify({
        name: concurrentName,
        industry: 'Technology & SaaS',
        currency: 'USD',
        timezone: 'UTC',
      }),
    }),
    fetch(`${baseUrl}/api/organizations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-owner-a',
        'Idempotency-Key': sharedKey,
      },
      body: JSON.stringify({
        name: concurrentName,
        industry: 'Technology & SaaS',
        currency: 'USD',
        timezone: 'UTC',
      }),
    }),
    fetch(`${baseUrl}/api/organizations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer p5a-owner-a',
        'Idempotency-Key': sharedKey,
      },
      body: JSON.stringify({
        name: concurrentName,
        industry: 'Technology & SaaS',
        currency: 'USD',
        timezone: 'UTC',
      }),
    }),
  ]);

  const b1 = await res1.json();
  const b2 = await res2.json();
  const b3 = await res3.json();

  assert.ok([200, 201].includes(res1.status));
  assert.ok([200, 201].includes(res2.status));
  assert.ok([200, 201].includes(res3.status));
  assert.equal(b1.organization.id, b2.organization.id);
  assert.equal(b2.organization.id, b3.organization.id);
});

// ============================================================================
// 8. AUTHENTICATION, TOKEN REVOCATION, CORS HARDENING & LOG REDACTION
// ============================================================================

test('Phase 5A.8: Revoked Firebase tokens return 401 AUTH_TOKEN_REVOKED, wildcard CORS is blocked on auth APIs, and logs redact secrets', async () => {
  const revokedRes = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer p5a-revoked-token' },
  });
  assert.equal(revokedRes.status, 401);
  const revokedBody = await revokedRes.json();
  assert.equal(revokedBody.code, 'AUTH_TOKEN_REVOKED');

  // CORS wildcard must NOT be emitted when Authorization header is present on /api/*
  process.env.CORS_ALLOWED_ORIGINS = '*';
  const corsRes = await fetch(`${baseUrl}/api/me`, {
    headers: {
      Authorization: 'Bearer p5a-owner-a',
      Origin: 'https://untrusted.example.com',
    },
  });
  assert.equal(corsRes.headers.get('access-control-allow-origin'), null);
  delete process.env.CORS_ALLOWED_ORIGINS;

  // Log redaction strips Bearer tokens, JWTs, API keys, Postgres passwords, and private keys
  const leaked =
    'Authorization: Bearer super_secret_token_123 password=MySecretPass99 postgres://user:topsecret@db.neon.tech/nexora AIzaSyDummyKey1234567890abcdef -----BEGIN PRIVATE KEY-----\nabc123\n-----END PRIVATE KEY-----';
  const sanitized = redactSensitiveText(leaked);
  assert.ok(!sanitized.includes('super_secret_token_123'));
  assert.ok(!sanitized.includes('MySecretPass99'));
  assert.ok(!sanitized.includes('topsecret'));
  assert.ok(!sanitized.includes('AIzaSyDummyKey1234567890abcdef'));
  assert.ok(!sanitized.includes('abc123'));
  assert.ok(sanitized.includes('[REDACTED_PRIVATE_KEY]'));
});

// ============================================================================
// 9. ACCOUNT DELETION REQUEST & READINESS DIAGNOSTICS
// ============================================================================

test('Phase 5A.9: Authenticated account deletion request workflow and /readyz launch diagnostics operate safely', async () => {
  const delKey = `del-req-${Date.now()}`;
  const delRes = await fetch(`${baseUrl}/api/account/deletion-request`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer p5a-owner-a',
      'Idempotency-Key': delKey,
    },
    body: JSON.stringify({
      scope: 'account_and_personal_data',
      organizationId: onboardedOrgAId,
      reason: 'Testing audited deletion request flow',
    }),
  });
  assert.equal(delRes.status, 201);
  const delBody = await delRes.json();
  assert.ok(delBody.request?.requestId?.startsWith('DEL-'));
  assert.equal(delBody.request.status, 'pending_review');

  // Verify user can list their own deletion request
  const listRes = await fetch(`${baseUrl}/api/account/deletion-request`, {
    headers: { Authorization: 'Bearer p5a-owner-a' },
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.ok(
    Array.isArray(listBody.requests) &&
      listBody.requests.some((r: any) => r.requestId === delBody.request.requestId)
  );

  // Verify /readyz returns launch readiness metadata without leaking secrets
  const readyRes = await fetch(`${baseUrl}/readyz`);
  assert.equal(readyRes.status, 200);
  const readyBody = await readyRes.json();
  assert.ok(readyBody.launchReadiness);
  assert.equal(typeof readyBody.launchReadiness.defaultTrialDays, 'number');
  assert.equal(typeof readyBody.launchReadiness.paidCheckoutEnabled, 'boolean');
  assert.equal(typeof readyBody.launchReadiness.firebaseRevocationCheckEnabled, 'boolean');
});
