import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  organizationMemberships,
  organizations,
  platformSecurityAuditLogs,
  platformSettings,
  users,
} from '../src/db/schema.ts';
import { and, eq } from 'drizzle-orm';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-super-admin-p9': {
    uid: 'phase9-superadmin-uid',
    email: 'chief.admin@nexora-global.test',
    name: 'Alexandra Super Admin',
  },
  'token-owner-alpha': {
    uid: 'phase9-owner-alpha-uid',
    email: 'ceo.alpha@company-alpha.test',
    name: 'Arthur Alpha',
  },
  'token-emp-alpha': {
    uid: 'phase9-emp-alpha-uid',
    email: 'worker.alpha@company-alpha.test',
    name: 'Walter Worker',
  },
};

let superAdminId = 0;
let ownerAlphaId = 0;
let empAlphaId = 0;
let orgAlphaId = 0;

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

  // Seed Super Admin
  const [sAdmin] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-super-admin-p9'].uid,
      email: TEST_TOKENS['token-super-admin-p9'].email,
      fullName: TEST_TOKENS['token-super-admin-p9'].name,
      isSuperAdmin: true,
      isSuspended: false,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { isSuperAdmin: true, isSuspended: false },
    })
    .returning();
  superAdminId = sAdmin.id;

  // Seed Normal Owner & Employee
  const [oAlpha] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-owner-alpha'].uid,
      email: TEST_TOKENS['token-owner-alpha'].email,
      fullName: TEST_TOKENS['token-owner-alpha'].name,
      isSuperAdmin: false,
      isSuspended: false,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { isSuperAdmin: false, isSuspended: false },
    })
    .returning();
  ownerAlphaId = oAlpha.id;

  const [eAlpha] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-emp-alpha'].uid,
      email: TEST_TOKENS['token-emp-alpha'].email,
      fullName: TEST_TOKENS['token-emp-alpha'].name,
      isSuperAdmin: false,
      isSuspended: false,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { isSuperAdmin: false, isSuspended: false },
    })
    .returning();
  empAlphaId = eAlpha.id;

  // Create Organization Alpha
  const timestamp = Date.now();
  const [org] = await db
    .insert(organizations)
    .values({
      name: `Company Alpha Test ${timestamp}`,
      slug: `company-alpha-${timestamp}`,
      currency: 'INR',
      isSuspended: false,
    })
    .returning();
  orgAlphaId = org.id;

  // Add memberships
  await db.insert(organizationMemberships).values([
    { organizationId: orgAlphaId, userId: ownerAlphaId, role: 'owner', status: 'active' },
    { organizationId: orgAlphaId, userId: empAlphaId, role: 'employee', status: 'active' },
  ]);
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// PHASE 9 AUTOMATED INTEGRATION TESTS
// ============================================================================

test('Phase 9 - 1: Liveness (/healthz) probe returns 200 OK and x-request-id correlation header', async () => {
  const res = await fetch(`${baseUrl}/healthz`);
  assert.equal(res.status, 200);

  const data = await res.json();
  assert.equal(data.status, 'ok');
  assert.ok(typeof data.uptime === 'number');

  // Verify correlation ID
  const correlationId = res.headers.get('x-request-id');
  assert.ok(correlationId);
  assert.ok(correlationId.length > 5);

  // Verify security headers
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
});

test('Phase 9 - 2: Readiness (/readyz) probe verifies database connection and pool telemetry', async () => {
  const res = await fetch(`${baseUrl}/readyz`);
  assert.equal(res.status, 200);

  const data = await res.json();
  assert.equal(data.status, 'healthy');
  assert.ok(data.checks.database);
  assert.equal(data.checks.database.status, 'healthy');
  assert.ok(data.checks.database.pool);
  assert.ok(typeof data.checks.database.responseTimeMs === 'number');
});

test('Phase 9 - 3: Non-Super Admin access to platform metrics is blocked with 403 SUPER_ADMIN_REQUIRED', async () => {
  const res = await fetch(`${baseUrl}/api/super-admin/platform/metrics`, {
    headers: { Authorization: 'Bearer token-owner-alpha' },
  });

  assert.equal(res.status, 403);
  const data = await res.json();
  assert.equal(data.code, 'SUPER_ADMIN_REQUIRED');
});

test('Phase 9 - 4: Authenticated Super Admin retrieves live platform metrics from Cloud SQL', async () => {
  const res = await fetch(`${baseUrl}/api/super-admin/platform/metrics`, {
    headers: { Authorization: 'Bearer token-super-admin-p9' },
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.totalOrganizations >= 1);
  assert.ok(data.totalUsers >= 3);
  assert.equal(data.currency, 'INR');
  assert.ok(typeof data.mrr === 'number');
  assert.ok(Array.isArray(data.recentActivity));
});

test('Phase 9 - 5: Super Admin can suspend and reactivate an organization workspace', async () => {
  // 1. Suspend organization
  const suspendRes = await fetch(
    `${baseUrl}/api/super-admin/platform/organizations/${orgAlphaId}/suspension`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-super-admin-p9',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isSuspended: true,
        reason: 'Payment default on enterprise tier',
      }),
    }
  );

  assert.equal(suspendRes.status, 200);
  const suspendData = await suspendRes.json();
  assert.equal(suspendData.organization.isSuspended, true);
  assert.equal(suspendData.organization.suspendedReason, 'Payment default on enterprise tier');

  // 2. Critical Security Test: Verify tenant access is immediately blocked for members
  const memberAccessRes = await fetch(`${baseUrl}/api/organizations/${orgAlphaId}/billing/bundle`, {
    headers: { Authorization: 'Bearer token-owner-alpha' },
  });
  assert.equal(memberAccessRes.status, 403);
  const accessErr = await memberAccessRes.json();
  assert.ok(accessErr.error.includes('Organization suspended'));

  // 3. Reactivate organization
  const reactivateRes = await fetch(
    `${baseUrl}/api/super-admin/platform/organizations/${orgAlphaId}/suspension`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-super-admin-p9',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isSuspended: false,
      }),
    }
  );

  assert.equal(reactivateRes.status, 200);
  const reactivateData = await reactivateRes.json();
  assert.equal(reactivateData.organization.isSuspended, false);

  // 4. Verify member access is restored
  const restoredRes = await fetch(`${baseUrl}/api/organizations/${orgAlphaId}/billing/bundle`, {
    headers: { Authorization: 'Bearer token-owner-alpha' },
  });
  assert.equal(restoredRes.status, 200);
});

test('Phase 9 - 6: Super Admin can suspend and reactivate a user account', async () => {
  // 1. Self-suspension guard check
  const selfRes = await fetch(
    `${baseUrl}/api/super-admin/platform/users/${superAdminId}/suspension`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-super-admin-p9',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isSuspended: true,
      }),
    }
  );
  assert.equal(selfRes.status, 400);

  // 2. Suspend employee
  const suspendRes = await fetch(
    `${baseUrl}/api/super-admin/platform/users/${empAlphaId}/suspension`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-super-admin-p9',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isSuspended: true,
        reason: 'Compromised credential investigation',
      }),
    }
  );
  assert.equal(suspendRes.status, 200);

  // 3. Verify suspended user is blocked from workspace access
  const blockedRes = await fetch(`${baseUrl}/api/organizations/${orgAlphaId}/billing/bundle`, {
    headers: { Authorization: 'Bearer token-emp-alpha' },
  });
  assert.equal(blockedRes.status, 403);
  const blockedData = await blockedRes.json();
  assert.ok(blockedData.error.includes('Account suspended'));

  // 4. Reactivate employee
  const reactivateRes = await fetch(
    `${baseUrl}/api/super-admin/platform/users/${empAlphaId}/suspension`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-super-admin-p9',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isSuspended: false,
      }),
    }
  );
  assert.equal(reactivateRes.status, 200);
});

test('Phase 9 - 7: Super Admin can read and update centralized platform settings', async () => {
  // 1. Read default settings
  const getRes = await fetch(`${baseUrl}/api/super-admin/platform/settings`, {
    headers: { Authorization: 'Bearer token-super-admin-p9' },
  });
  assert.equal(getRes.status, 200);
  const getData = await getRes.json();
  assert.ok(getData.settings.general.platformName);

  // 2. Update platform setting
  const updateRes = await fetch(`${baseUrl}/api/super-admin/platform/settings`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer token-super-admin-p9',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      general: {
        platformName: 'NEXORA ENTERPRISE AI',
        supportEmail: 'escalations@nexora-os.io',
      },
    }),
  });

  assert.equal(updateRes.status, 200);
  const updateData = await updateRes.json();
  assert.equal(updateData.settings.general.platformName, 'NEXORA ENTERPRISE AI');
  assert.equal(updateData.settings.general.supportEmail, 'escalations@nexora-os.io');
});

test('Phase 9 - 8: Platform Security Audit Center records administrative actions with severity', async () => {
  const res = await fetch(`${baseUrl}/api/super-admin/platform/audit-logs?limit=10`, {
    headers: { Authorization: 'Bearer token-super-admin-p9' },
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.logs));
  assert.ok(data.total >= 1);

  // Verify recorded action keys
  const actions = data.logs.map((l: any) => l.action);
  assert.ok(
    actions.includes('org.suspended') ||
    actions.includes('user.suspended') ||
    actions.includes('settings.updated')
  );
});

test('Phase 9 - 9: Production Launch Readiness Checklist evaluates live system configuration', async () => {
  const res = await fetch(`${baseUrl}/api/super-admin/platform/launch-checklist`, {
    headers: { Authorization: 'Bearer token-super-admin-p9' },
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.categories));
  assert.ok(data.categories.length >= 4);

  // Verify categories
  const catNames = data.categories.map((c: any) => c.category);
  assert.ok(catNames.some((c: string) => c.includes('Database')));
  assert.ok(catNames.some((c: string) => c.includes('Authentication')));
  assert.ok(catNames.some((c: string) => c.includes('Payments')));
  assert.ok(catNames.some((c: string) => c.includes('Monitoring')));
});
