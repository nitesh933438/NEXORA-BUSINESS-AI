import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp, ENTITY_REQUIRED_MODULE } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  organizationInvitations,
  organizationMemberships,
  organizations,
  rolesPermissions,
  saasPlans,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import { ensureDefaultSaaSPlansSeeded } from '../src/db/phase8BillingWorkflows.ts';

let server: Server;
let baseUrl = '';

interface MockTokenClaims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

const TEST_TOKENS: Record<string, MockTokenClaims> = {
  'f002-owner-a': {
    uid: 'f002-owner-a-uid',
    email: 'owner.a@nexora-f002.test',
    email_verified: true,
    name: 'Owner A',
  },
  'f002-admin-a': {
    uid: 'f002-admin-a-uid',
    email: 'admin.a@nexora-f002.test',
    email_verified: true,
    name: 'Admin A',
  },
  'f002-manager-a': {
    uid: 'f002-manager-a-uid',
    email: 'manager.a@nexora-f002.test',
    email_verified: true,
    name: 'Manager A',
  },
  'f002-employee-a': {
    uid: 'f002-employee-a-uid',
    email: 'employee.a@nexora-f002.test',
    email_verified: true,
    name: 'Employee A',
  },
  'f002-owner-b': {
    uid: 'f002-owner-b-uid',
    email: 'owner.b@nexora-f002.test',
    email_verified: true,
    name: 'Owner B',
  },
  'f002-invitee-verified': {
    uid: 'f002-invitee-verified-uid',
    email: '  New.Manager@Nexora-F002.Test  ',
    email_verified: true,
    name: 'Verified Invitee',
  },
  'f002-invitee-unverified': {
    uid: 'f002-invitee-unverified-uid',
    email: 'unverified.user@nexora-f002.test',
    email_verified: false,
    name: 'Unverified Invitee',
  },
  'f002-invitee-missing-verified-flag': {
    uid: 'f002-invitee-missing-flag-uid',
    email: 'unverified.user@nexora-f002.test',
    name: 'Missing Verified Claim Invitee',
  },
  'f002-wrong-user': {
    uid: 'f002-wrong-user-uid',
    email: 'attacker@evil-f002.test',
    email_verified: true,
    name: 'Wrong Authenticated User',
  },
  'f002-no-email-user': {
    uid: 'f002-no-email-uid',
    email_verified: true,
    name: 'No Email User',
  },
};

let orgAId = 0;
let orgBId = 0;
let employeeUserId = 0;

function authHeaders(tokenKey: string) {
  return {
    Authorization: `Bearer ${tokenKey}`,
    'Content-Type': 'application/json',
  };
}

before(async () => {
  process.env.NODE_ENV = 'test';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) {
      throw new Error('Invalid Firebase ID token');
    }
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

  // Provision Org A via Owner A
  const sessionA = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer f002-owner-a' },
  });
  assert.equal(sessionA.status, 200);
  const dataA: any = await sessionA.json();
  orgAId = dataA.workspaces[0].organization.id;

  // Provision Org B via Owner B
  const sessionB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer f002-owner-b' },
  });
  assert.equal(sessionB.status, 200);
  const dataB: any = await sessionB.json();
  orgBId = dataB.workspaces[0].organization.id;

  // Provision Admin A, Manager A, Employee A users and add them to Org A with explicit roles
  for (const [tokenKey, role] of [
    ['f002-admin-a', 'admin'],
    ['f002-manager-a', 'manager'],
    ['f002-employee-a', 'employee'],
  ] as const) {
    const sRes = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${tokenKey}` },
    });
    assert.equal(sRes.status, 200);
    const sBody: any = await sRes.json();
    const uid = sBody.user.id;
    if (role === 'employee') employeeUserId = uid;

    await db.insert(organizationMemberships).values({
      organizationId: orgAId,
      userId: uid,
      role,
      status: 'active',
    });
  }

  // Provision active Enterprise subscription for Org A so security tests with 4+ active
  // members & multiple test invitations focus on authorization/token security rather than Free's 2-seat cap.
  await ensureDefaultSaaSPlansSeeded();
  const [enterprisePlan] = await db
    .select()
    .from(saasPlans)
    .where(eq(saasPlans.key, 'enterprise'));
  assert.ok(enterprisePlan, 'Expected enterprise plan to be seeded');
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 86_400_000);
  await db
    .update(organizations)
    .set({ tier: enterprisePlan.name })
    .where(eq(organizations.id, orgAId));
  await db
    .insert(subscriptions)
    .values({
      organizationId: orgAId,
      planId: enterprisePlan.id,
      planName: enterprisePlan.name,
      status: 'active',
      billingCycle: 'monthly',
      renewsAt: periodEnd.toISOString(),
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
    })
    .onConflictDoUpdate({
      target: subscriptions.organizationId,
      set: {
        planId: enterprisePlan.id,
        planName: enterprisePlan.name,
        status: 'active',
        billingCycle: 'monthly',
        renewsAt: periodEnd.toISOString(),
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
    });
});

after(async () => {
  setTokenVerifierForTesting(null);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

test('F-002.1: ENTITY_REQUIRED_MODULE maps every supported entity type including invitation -> team and rejects unmapped entity types', async () => {
  const expectedEntities = [
    'customer',
    'lead',
    'product',
    'order',
    'invoice',
    'payment',
    'expense',
    'employee',
    'department',
    'shift',
    'attendance',
    'holiday',
    'leave_type',
    'leave_application',
    'project',
    'task',
    'invitation',
  ];

  for (const entity of expectedEntities) {
    assert.ok(
      typeof ENTITY_REQUIRED_MODULE[entity] === 'string' && ENTITY_REQUIRED_MODULE[entity].length > 0,
      `Expected ENTITY_REQUIRED_MODULE['${entity}'] to be mapped`
    );
  }
  assert.equal(ENTITY_REQUIRED_MODULE.invitation, 'team');

  // Unmapped entityType must be rejected with 400 even when client supplies a valid moduleKey
  const unknownRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-owner-a'),
    body: JSON.stringify({
      entityType: 'unknown_privileged_entity',
      moduleKey: 'projects-tasks',
      payload: { name: 'test' },
    }),
  });
  assert.equal(unknownRes.status, 400);
  const unknownBody: any = await unknownRes.json();
  assert.equal(unknownBody.code, 'UNSUPPORTED_ENTITY');
});

test('F-002.2: Employee cannot mint an Admin invitation by spoofing moduleKey (projects-tasks / leads / attendance / omitted)', async () => {
  const spoofedModuleKeys = ['projects-tasks', 'leads', 'attendance', 'overview', undefined];

  for (const moduleKey of spoofedModuleKeys) {
    const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
      method: 'POST',
      headers: authHeaders('f002-employee-a'),
      body: JSON.stringify({
        entityType: 'invitation',
        ...(moduleKey !== undefined ? { moduleKey } : {}),
        payload: {
          email: 'attacker.admin@evil-f002.test',
          role: 'admin',
        },
      }),
    });

    assert.equal(
      res.status,
      403,
      `Employee invitation creation with moduleKey=${String(moduleKey)} must return 403`
    );
  }

  // Confirm no invitation was persisted
  const leaked = await db
    .select()
    .from(organizationInvitations)
    .where(eq(organizationInvitations.email, 'attacker.admin@evil-f002.test'));
  assert.equal(leaked.length, 0);
});

test('F-002.3: Manager cannot create invitations and non-admin roles remain blocked even if roles_permissions team:create is tampered', async () => {
  // Normal manager attempt
  const managerRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-manager-a'),
    body: JSON.stringify({
      entityType: 'invitation',
      moduleKey: 'team',
      payload: {
        email: 'manager.invite@nexora-f002.test',
        role: 'admin',
      },
    }),
  });
  assert.equal(managerRes.status, 403);

  // Defense-in-depth: temporarily grant team:create to employee in roles_permissions and verify server still blocks
  await db
    .update(rolesPermissions)
    .set({ canCreate: true })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'team')
      )
    );

  try {
    const tamperedRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
      method: 'POST',
      headers: authHeaders('f002-employee-a'),
      body: JSON.stringify({
        entityType: 'invitation',
        moduleKey: 'team',
        payload: {
          email: 'tampered.admin@evil-f002.test',
          role: 'admin',
        },
      }),
    });
    assert.equal(tamperedRes.status, 403);
    const body: any = await tamperedRes.json();
    assert.equal(body.code, 'INVITATION_CREATE_FORBIDDEN');
  } finally {
    await db
      .update(rolesPermissions)
      .set({ canCreate: false })
      .where(
        and(
          eq(rolesPermissions.organizationId, orgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'team')
        )
      );
  }
});

test('F-002.4: Invitation creation rejects owner/super-admin roles, payload overrides, and cross-tenant requests', async () => {
  // Disallowed roles must fail explicitly with 400 (never coerced silently)
  for (const disallowedRole of ['owner', 'super-admin', 'super_admin', 'root']) {
    const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
      method: 'POST',
      headers: authHeaders('f002-owner-a'),
      body: JSON.stringify({
        entityType: 'invitation',
        moduleKey: 'team',
        payload: {
          email: 'elevated@nexora-f002.test',
          role: disallowedRole,
        },
      }),
    });
    assert.equal(res.status, 400, `Role '${disallowedRole}' must be rejected with 400`);
    const body: any = await res.json();
    assert.equal(body.code, 'INVALID_INVITATION_ROLE');
  }

  // Payload override fields must be rejected
  for (const overridePayload of [
    { email: 'ok@nexora-f002.test', role: 'employee', status: 'accepted' },
    { email: 'ok@nexora-f002.test', role: 'employee', token: 'forged-token-1234567890' },
    { email: 'ok@nexora-f002.test', role: 'employee', organizationId: orgBId },
    { email: 'ok@nexora-f002.test', role: 'employee', permissions: { team: { create: true } } },
  ]) {
    const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
      method: 'POST',
      headers: authHeaders('f002-owner-a'),
      body: JSON.stringify({
        entityType: 'invitation',
        moduleKey: 'team',
        payload: overridePayload,
      }),
    });
    assert.equal(res.status, 400);
  }

  // Cross-tenant: Owner B cannot create invitations in Org A
  const crossTenantRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-owner-b'),
    body: JSON.stringify({
      entityType: 'invitation',
      moduleKey: 'team',
      payload: {
        email: 'cross.tenant@nexora-f002.test',
        role: 'admin',
      },
    }),
  });
  assert.equal(crossTenantRes.status, 403);
});

test('F-002.5: Wrong authenticated email, missing email, unverified email, and client override payloads are rejected on /api/invitations/accept without consuming token', async () => {
  // Admin A legitimately invites new.manager@nexora-f002.test as manager
  const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-admin-a'),
    body: JSON.stringify({
      entityType: 'invitation',
      payload: {
        email: 'New.Manager@Nexora-F002.Test',
        role: 'manager',
      },
    }),
  });
  assert.equal(createRes.status, 201);
  const createdBody: any = await createRes.json();
  const inviteToken = createdBody.record.token;
  assert.ok(typeof inviteToken === 'string' && inviteToken.length >= 32);

  // 1. Wrong authenticated email rejected with 403 and invitation remains pending
  const wrongUserRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: authHeaders('f002-wrong-user'),
    body: JSON.stringify({ token: inviteToken }),
  });
  assert.equal(wrongUserRes.status, 403);
  const wrongBody: any = await wrongUserRes.json();
  assert.equal(wrongBody.code, 'INVITATION_EMAIL_MISMATCH');

  // Verify wrong user received NO membership in Org A and token is still pending
  const [wrongUserRow] = await db
    .select()
    .from(users)
    .where(eq(users.uid, 'f002-wrong-user-uid'));
  if (wrongUserRow) {
    const wrongMemberships = await db
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgAId),
          eq(organizationMemberships.userId, wrongUserRow.id)
        )
      );
    assert.equal(wrongMemberships.length, 0);
  }
  const [stillPending] = await db
    .select()
    .from(organizationInvitations)
    .where(eq(organizationInvitations.token, inviteToken));
  assert.equal(stillPending.status, 'pending');

  // 2. Missing email in Firebase token rejected with 403 (never falls back to user@nexora-os.io)
  const noEmailRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: authHeaders('f002-no-email-user'),
    body: JSON.stringify({ token: inviteToken }),
  });
  assert.equal(noEmailRes.status, 403);
  const noEmailBody: any = await noEmailRes.json();
  assert.equal(noEmailBody.code, 'INVITATION_EMAIL_REQUIRED');

  // 3. Unverified email rejected with 403 even when email matches
  const unverifiedCreateRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-owner-a'),
    body: JSON.stringify({
      entityType: 'invitation',
      payload: {
        email: 'unverified.user@nexora-f002.test',
        role: 'employee',
      },
    }),
  });
  assert.equal(unverifiedCreateRes.status, 201);
  const unverifiedToken = ((await unverifiedCreateRes.json()) as any).record.token;

  for (const tokenKey of ['f002-invitee-unverified', 'f002-invitee-missing-verified-flag']) {
    const unverifiedAcceptRes = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: authHeaders(tokenKey),
      body: JSON.stringify({ token: unverifiedToken }),
    });
    assert.equal(unverifiedAcceptRes.status, 403);
    const unverifiedBody: any = await unverifiedAcceptRes.json();
    assert.equal(unverifiedBody.code, 'INVITATION_EMAIL_UNVERIFIED');
  }

  // 4. Client role/org/permission/email override fields rejected with 400
  for (const maliciousBody of [
    { token: inviteToken, role: 'admin' },
    { token: inviteToken, organizationId: orgBId },
    { token: inviteToken, organization_id: orgBId },
    { token: inviteToken, permissions: { team: { create: true } } },
    { token: inviteToken, moduleKey: 'team' },
    { token: inviteToken, email: 'New.Manager@Nexora-F002.Test' },
  ]) {
    const overrideRes = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: authHeaders('f002-invitee-verified'),
      body: JSON.stringify(maliciousBody),
    });
    assert.equal(overrideRes.status, 400);
    const overrideData: any = await overrideRes.json();
    assert.equal(overrideData.code, 'INVITATION_OVERRIDE_FORBIDDEN');
  }

  // 5. Legitimate invited verified user (mixed case + surrounding whitespace) succeeds with exact role 'manager'
  const acceptRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: authHeaders('f002-invitee-verified'),
    body: JSON.stringify({ token: inviteToken }),
  });
  assert.equal(acceptRes.status, 200);
  const acceptBody: any = await acceptRes.json();
  assert.equal(acceptBody.success, true);
  assert.equal(acceptBody.organizationId, orgAId);
  assert.equal(acceptBody.role, 'manager');

  const [inviteeRow] = await db
    .select()
    .from(users)
    .where(eq(users.uid, 'f002-invitee-verified-uid'));
  assert.ok(inviteeRow);
  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgAId),
        eq(organizationMemberships.userId, inviteeRow.id)
      )
    );
  assert.ok(membership);
  assert.equal(membership.role, 'manager');
  assert.equal(membership.status, 'active');

  // 6. Replaying the already-consumed token is rejected with 409
  const replayRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: authHeaders('f002-invitee-verified'),
    body: JSON.stringify({ token: inviteToken }),
  });
  assert.equal(replayRes.status, 409);
  const replayBody: any = await replayRes.json();
  assert.equal(replayBody.code, 'INVITATION_ALREADY_PROCESSED');
});

test('F-002.6: Existing Employee cannot escalate role via re-invitation and expired invitations are rejected', async () => {
  // Even if an admin invitation exists matching Employee A's own email, accepting it must NOT elevate Employee A to Admin
  const empAdminInviteRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-owner-a'),
    body: JSON.stringify({
      entityType: 'invitation',
      payload: {
        email: 'employee.a@nexora-f002.test',
        role: 'admin',
      },
    }),
  });
  assert.equal(empAdminInviteRes.status, 201);
  const empAdminToken = ((await empAdminInviteRes.json()) as any).record.token;

  const acceptExistingRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: authHeaders('f002-employee-a'),
    body: JSON.stringify({ token: empAdminToken }),
  });
  assert.equal(acceptExistingRes.status, 200);
  const acceptExistingBody: any = await acceptExistingRes.json();
  assert.equal(acceptExistingBody.alreadyMember, true);
  assert.equal(acceptExistingBody.role, 'employee');

  const [empMembership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgAId),
        eq(organizationMemberships.userId, employeeUserId)
      )
    );
  assert.equal(empMembership.role, 'employee', 'Existing employee role must not be elevated to admin');

  // Expired invitation must be rejected with 400 INVITATION_EXPIRED
  const expInviteRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: authHeaders('f002-owner-a'),
    body: JSON.stringify({
      entityType: 'invitation',
      payload: {
        email: 'new.manager@nexora-f002.test',
        role: 'employee',
      },
    }),
  });
  assert.equal(expInviteRes.status, 201);
  const expRecord = ((await expInviteRes.json()) as any).record;

  await db
    .update(organizationInvitations)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(organizationInvitations.id, expRecord.id));

  const acceptExpiredRes = await fetch(`${baseUrl}/api/invitations/accept`, {
    method: 'POST',
    headers: authHeaders('f002-invitee-verified'),
    body: JSON.stringify({ token: expRecord.token }),
  });
  assert.equal(acceptExpiredRes.status, 400);
  const expBody: any = await acceptExpiredRes.json();
  assert.equal(expBody.code, 'INVITATION_EXPIRED');
});
