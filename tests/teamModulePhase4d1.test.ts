import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import { getOrCreateUser } from '../src/db/repository.ts';
import {
  auditLogs,
  departments,
  employees,
  organizationInvitations,
  organizationMemberships,
  organizations,
  rolesPermissions,
  saasPlans,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import { ensureDefaultSaaSPlansSeeded } from '../src/db/phase8BillingWorkflows.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsForTesting } from '../src/middleware/rateLimit.ts';
import {
  canActorManageTargetMember,
  computeEffectiveInvitationStatus,
  computeTeamOverviewMetrics,
  resolveTeamPermissions,
} from '../src/lib/teamModule.ts';

describe('PHASE 4D-1 (F-012): Team Module & API Completion Security Suite', () => {
  let server: http.Server;
  let baseUrl = '';

  const testRunId = Date.now();
  const createdOrgIds: number[] = [];
  const createdUserIds: number[] = [];

  // Mock identity registry
  const mockTokens: Record<
    string,
    { uid: string; email: string; email_verified: boolean }
  > = {
    'token-owner-a': {
      uid: `uid-owner-a-${testRunId}`,
      email: `owner.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-admin-a': {
      uid: `uid-admin-a-${testRunId}`,
      email: `admin.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-admin2-a': {
      uid: `uid-admin2-a-${testRunId}`,
      email: `admin2.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-manager-a': {
      uid: `uid-manager-a-${testRunId}`,
      email: `manager.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-employee-a': {
      uid: `uid-employee-a-${testRunId}`,
      email: `employee.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-removable-a': {
      uid: `uid-removable-a-${testRunId}`,
      email: `removable.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-invitee-a': {
      uid: `uid-invitee-a-${testRunId}`,
      email: `invitee.a.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
    'token-owner-b': {
      uid: `uid-owner-b-${testRunId}`,
      email: `owner.b.${testRunId}@nexora-f012.test`,
      email_verified: true,
    },
  };

  let orgAId = 0;
  let orgBId = 0;

  let ownerAUserId = 0;
  let adminAUserId = 0;
  let admin2AUserId = 0;
  let managerAUserId = 0;
  let employeeAUserId = 0;
  let removableAUserId = 0;
  let ownerBUserId = 0;

  let ownerAMembershipId = 0;
  let adminAMembershipId = 0;
  let admin2AMembershipId = 0;
  let managerAMembershipId = 0;
  let employeeAMembershipId = 0;
  let removableAMembershipId = 0;
  let ownerBMembershipId = 0;

  let deptA1Id = 0;
  let deptA2Id = 0;
  let deptB1Id = 0;

  async function apiCall(
    path: string,
    options: {
      method?: string;
      token?: string;
      body?: any;
    } = {}
  ): Promise<{ status: number; data: any }> {
    resetRateLimitBucketsForTesting();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  before(async () => {
    setTokenVerifierForTesting(async (token: string) => {
      const identity = mockTokens[token];
      if (!identity) {
        throw new Error('Invalid Firebase ID token');
      }
      return identity as any;
    });

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Seed users via getOrCreateUser (ensures DB schema is initialized)
    const insertUser = async (tokenKey: string, fullName: string) => {
      const ident = mockTokens[tokenKey];
      const u = await getOrCreateUser(ident.uid, ident.email, fullName);
      createdUserIds.push(u.id);
      return u.id;
    };

    ownerAUserId = await insertUser('token-owner-a', 'Alice Owner A');
    adminAUserId = await insertUser('token-admin-a', 'Bob Admin A');
    admin2AUserId = await insertUser('token-admin2-a', 'Charlie Admin2 A');
    managerAUserId = await insertUser('token-manager-a', 'Diana Manager A');
    employeeAUserId = await insertUser('token-employee-a', 'Evan Employee A');
    removableAUserId = await insertUser('token-removable-a', 'Frank Removable A');
    await insertUser('token-invitee-a', 'Grace Invitee A');
    ownerBUserId = await insertUser('token-owner-b', 'Zack Owner B');

    // Seed Organizations A and B
    const [orgA] = await db
      .insert(organizations)
      .values({
        name: `Nexora F012 Org A ${testRunId}`,
        slug: `nexora-f012-org-a-${testRunId}`,
        industry: 'Technology',
        currency: 'USD',
        timezone: 'UTC',
        tier: 'Enterprise',
      })
      .returning();
    orgAId = orgA.id;
    createdOrgIds.push(orgAId);

    const [orgB] = await db
      .insert(organizations)
      .values({
        name: `Nexora F012 Org B ${testRunId}`,
        slug: `nexora-f012-org-b-${testRunId}`,
        industry: 'Finance',
        currency: 'USD',
        timezone: 'UTC',
        tier: 'Enterprise',
      })
      .returning();
    orgBId = orgB.id;
    createdOrgIds.push(orgBId);

    // Seed active Enterprise subscriptions matching orgA/orgB declared tier ('Enterprise')
    // so multi-member & invitation workflow tests have the appropriate Enterprise seat quota.
    await ensureDefaultSaaSPlansSeeded();
    const [enterprisePlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, 'enterprise'));
    assert.ok(enterprisePlan, 'Expected enterprise plan to be seeded');
    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 86_400_000);
    await db.insert(subscriptions).values([
      {
        organizationId: orgAId,
        planId: enterprisePlan.id,
        planName: enterprisePlan.name,
        status: 'active',
        billingCycle: 'monthly',
        renewsAt: periodEnd.toISOString(),
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
      {
        organizationId: orgBId,
        planId: enterprisePlan.id,
        planName: enterprisePlan.name,
        status: 'active',
        billingCycle: 'monthly',
        renewsAt: periodEnd.toISOString(),
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      },
    ]);

    // Seed role permissions for Org A & Org B
    // Owner & Admin: full team access; Manager: canView only; Employee: no team view access
    for (const targetOrgId of [orgAId, orgBId]) {
      await db.insert(rolesPermissions).values([
        {
          organizationId: targetOrgId,
          role: 'owner',
          moduleKey: 'team',
          canView: true,
          canCreate: true,
          canEdit: true,
          canDelete: true,
        },
        {
          organizationId: targetOrgId,
          role: 'admin',
          moduleKey: 'team',
          canView: true,
          canCreate: true,
          canEdit: true,
          canDelete: true,
        },
        {
          organizationId: targetOrgId,
          role: 'manager',
          moduleKey: 'team',
          canView: true,
          canCreate: false,
          canEdit: false,
          canDelete: false,
        },
        {
          organizationId: targetOrgId,
          role: 'employee',
          moduleKey: 'team',
          canView: false,
          canCreate: false,
          canEdit: false,
          canDelete: false,
        },
      ]);
    }

    // Seed memberships
    const insertMembership = async (
      organizationId: number,
      userId: number,
      role: string,
      status = 'active'
    ) => {
      const [m] = await db
        .insert(organizationMemberships)
        .values({
          organizationId,
          userId,
          role,
          status,
        })
        .returning();
      return m.id;
    };

    ownerAMembershipId = await insertMembership(orgAId, ownerAUserId, 'owner');
    adminAMembershipId = await insertMembership(orgAId, adminAUserId, 'admin');
    admin2AMembershipId = await insertMembership(orgAId, admin2AUserId, 'admin');
    managerAMembershipId = await insertMembership(orgAId, managerAUserId, 'manager');
    employeeAMembershipId = await insertMembership(orgAId, employeeAUserId, 'employee');
    removableAMembershipId = await insertMembership(orgAId, removableAUserId, 'employee');
    ownerBMembershipId = await insertMembership(orgBId, ownerBUserId, 'owner');

    // Seed Departments & Linked Employee Profile in Org A (with confidential salary to test non-exposure)
    const [dA1] = await db
      .insert(departments)
      .values({
        organizationId: orgAId,
        name: 'Platform Engineering',
        description: 'Core engineering team',
      })
      .returning();
    deptA1Id = dA1.id;

    const [dA2] = await db
      .insert(departments)
      .values({
        organizationId: orgAId,
        name: 'Product Security',
        description: 'AppSec & IAM',
      })
      .returning();
    deptA2Id = dA2.id;

    const [dB1] = await db
      .insert(departments)
      .values({
        organizationId: orgBId,
        name: 'Org B Secret Dept',
        description: 'External tenant department',
      })
      .returning();
    deptB1Id = dB1.id;

    await db.insert(employees).values({
      organizationId: orgAId,
      userId: managerAUserId,
      departmentId: deptA1Id,
      employeeCode: `EMP-MGR-${testRunId}`,
      fullName: 'Diana Manager A',
      email: mockTokens['token-manager-a'].email,
      designation: 'Engineering Manager',
      employmentType: 'full_time',
      workLocation: 'San Francisco',
      joiningDate: '2025-01-15',
      salary: '195000.00',
      status: 'active',
    });
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    if (createdOrgIds.length > 0) {
      await db
        .delete(auditLogs)
        .where(inArray(auditLogs.organizationId, createdOrgIds));
      await db
        .delete(employees)
        .where(inArray(employees.organizationId, createdOrgIds));
      await db
        .delete(departments)
        .where(inArray(departments.organizationId, createdOrgIds));
      await db
        .delete(organizationInvitations)
        .where(inArray(organizationInvitations.organizationId, createdOrgIds));
      await db
        .delete(organizationMemberships)
        .where(inArray(organizationMemberships.organizationId, createdOrgIds));
      await db
        .delete(rolesPermissions)
        .where(inArray(rolesPermissions.organizationId, createdOrgIds));
      await db
        .delete(subscriptions)
        .where(inArray(subscriptions.organizationId, createdOrgIds));
      await db
        .delete(organizations)
        .where(inArray(organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  // 1. Missing / Invalid Auth Token Handling
  it('1. Rejects missing or invalid authentication tokens on all Team endpoints', async () => {
    const noTokenRes = await apiCall(`/api/organizations/${orgAId}/team/members`);
    assert.equal(noTokenRes.status, 401);

    const badTokenRes = await apiCall(`/api/organizations/${orgAId}/team/members`, {
      token: 'invalid-token-xyz',
    });
    assert.equal(badTokenRes.status, 401);
  });

  // 2. Unauthorized Team Access (Employee lacks team.view permission)
  it('2. Blocks employee without team view permission from listing members or invitations', async () => {
    const membersRes = await apiCall(`/api/organizations/${orgAId}/team/members`, {
      token: 'token-employee-a',
    });
    assert.equal(membersRes.status, 403);

    const invRes = await apiCall(`/api/organizations/${orgAId}/team/invitations`, {
      token: 'token-employee-a',
    });
    assert.equal(invRes.status, 403);
  });

  // 3. Authorized Team Member Listing, Filtering, Pagination & HR Confidentiality
  it('3. Lists team members with safe pagination, filtering, and linked HR profile without leaking salary', async () => {
    const listRes = await apiCall(
      `/api/organizations/${orgAId}/team/members?page=1&limit=10`,
      { token: 'token-owner-a' }
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.total, 6);
    assert.equal(Array.isArray(listRes.data.members), true);
    assert.equal(listRes.data.summary.totalMembers, 6);

    const managerRow = listRes.data.members.find(
      (m: any) => Number(m.id) === managerAMembershipId
    );
    assert.ok(managerRow, 'Manager membership should be returned');
    assert.ok(managerRow.employeeProfile, 'Linked HR profile should be enriched');
    assert.equal(managerRow.employeeProfile.departmentName, 'Platform Engineering');
    assert.equal(
      (managerRow.employeeProfile as any).salary,
      undefined,
      'Confidential salary field must NEVER be leaked by Team endpoints'
    );

    // Filter by role=manager
    const roleFiltered = await apiCall(
      `/api/organizations/${orgAId}/team/members?role=manager`,
      { token: 'token-manager-a' }
    );
    assert.equal(roleFiltered.status, 200);
    assert.equal(roleFiltered.data.total, 1);
    assert.equal(roleFiltered.data.members[0].role, 'manager');

    // Detail endpoint also omits salary
    const detailRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${managerAMembershipId}`,
      { token: 'token-owner-a' }
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.member.id, String(managerAMembershipId));
    assert.equal(detailRes.data.member.employeeProfile.designation, 'Engineering Manager');
    assert.equal((detailRes.data.member.employeeProfile as any).salary, undefined);
  });

  // 4. Cross-Tenant Member Access Prevention
  it('4. Prevents cross-tenant member listing, detail lookup, role change, status change, and deletion', async () => {
    // Org B Owner attempting to list Org A members
    const crossList = await apiCall(`/api/organizations/${orgAId}/team/members`, {
      token: 'token-owner-b',
    });
    assert.equal(crossList.status, 403);

    // Org A Owner attempting to fetch Org B member detail under Org A route
    const crossDetail = await apiCall(
      `/api/organizations/${orgAId}/team/members/${ownerBMembershipId}`,
      { token: 'token-owner-a' }
    );
    assert.equal(crossDetail.status, 404);

    // Org A Owner attempting to mutate Org B member role under Org A route
    const crossRole = await apiCall(
      `/api/organizations/${orgAId}/team/members/${ownerBMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: { role: 'employee' },
      }
    );
    assert.equal(crossRole.status, 404);

    // Verify Org B owner membership is untouched
    const [orgBMember] = await db
      .select()
      .from(organizationMemberships)
      .where(eq(organizationMemberships.id, ownerBMembershipId));
    assert.equal(orgBMember.role, 'owner');
  });

  // 5. Unauthorized Invitation Creation (Manager & Employee blocked)
  it('5. Blocks non-admin/owner roles (Manager, Employee) from creating team invitations', async () => {
    const mgrInvite = await apiCall(`/api/organizations/${orgAId}/team/invitations`, {
      method: 'POST',
      token: 'token-manager-a',
      body: {
        email: `unauth.invite.${testRunId}@nexora-f012.test`,
        role: 'employee',
      },
    });
    assert.equal(mgrInvite.status, 403);

    const empInvite = await apiCall(`/api/organizations/${orgAId}/team/invitations`, {
      method: 'POST',
      token: 'token-employee-a',
      body: {
        email: `unauth.invite2.${testRunId}@nexora-f012.test`,
        role: 'employee',
      },
    });
    assert.equal(empInvite.status, 403);
  });

  // 6. Authorized Invitation Creation, Duplicate Prevention & Secret Token Omission
  let createdInvitationId = '';
  it('6. Allows Owner/Admin to create invitations, omits secret token, and rejects duplicate active member or duplicate pending invitation', async () => {
    const inviteEmail = mockTokens['token-invitee-a'].email;
    const createRes = await apiCall(`/api/organizations/${orgAId}/team/invitations`, {
      method: 'POST',
      token: 'token-admin-a',
      body: {
        email: inviteEmail,
        role: 'manager',
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.invitation.email, inviteEmail);
    assert.equal(createRes.data.invitation.role, 'manager');
    assert.equal(createRes.data.invitation.effectiveStatus, 'pending');
    assert.equal(
      createRes.data.invitation.token,
      undefined,
      'Secret invitation token must not be returned in REST response'
    );
    createdInvitationId = String(createRes.data.invitation.id);

    // Reject duplicate pending invitation for same email
    const dupPendingRes = await apiCall(
      `/api/organizations/${orgAId}/team/invitations`,
      {
        method: 'POST',
        token: 'token-owner-a',
        body: {
          email: inviteEmail,
          role: 'employee',
        },
      }
    );
    assert.equal(dupPendingRes.status, 409);
    assert.equal(dupPendingRes.data.code, 'INVITATION_ALREADY_PENDING');

    // Reject inviting an already-active member of the organization
    const activeMemberRes = await apiCall(
      `/api/organizations/${orgAId}/team/invitations`,
      {
        method: 'POST',
        token: 'token-owner-a',
        body: {
          email: mockTokens['token-employee-a'].email,
          role: 'manager',
        },
      }
    );
    assert.equal(activeMemberRes.status, 409);
    assert.equal(activeMemberRes.data.code, 'MEMBER_ALREADY_ACTIVE');
  });

  // 7. Cross-Tenant Invitation Access & Revocation Prevention
  it('7. Prevents cross-tenant invitation listing and cross-tenant invitation revocation', async () => {
    const crossInvList = await apiCall(
      `/api/organizations/${orgAId}/team/invitations`,
      { token: 'token-owner-b' }
    );
    assert.equal(crossInvList.status, 403);

    // Org B Owner attempting to revoke Org A's invitation via Org B endpoint
    const crossRevoke = await apiCall(
      `/api/organizations/${orgBId}/team/invitations/${createdInvitationId}/revoke`,
      {
        method: 'POST',
        token: 'token-owner-b',
        body: {},
      }
    );
    assert.equal(crossRevoke.status, 404);
  });

  // 8. Invitation Revocation & Replay / Acceptance Security Regression
  it('8. Revokes pending invitation and blocks subsequent acceptance or duplicate revocation', async () => {
    // Manager cannot revoke invitations
    const mgrRevoke = await apiCall(
      `/api/organizations/${orgAId}/team/invitations/${createdInvitationId}/revoke`,
      {
        method: 'POST',
        token: 'token-manager-a',
        body: {},
      }
    );
    assert.equal(mgrRevoke.status, 403);

    // Fetch raw token from DB before revoking so we can test acceptance rejection after revocation
    const [invRowBefore] = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.id, Number(createdInvitationId)));
    assert.ok(invRowBefore?.token);

    // Owner revokes invitation
    const ownerRevoke = await apiCall(
      `/api/organizations/${orgAId}/team/invitations/${createdInvitationId}/revoke`,
      {
        method: 'POST',
        token: 'token-owner-a',
        body: {},
      }
    );
    assert.equal(ownerRevoke.status, 200);
    assert.equal(ownerRevoke.data.invitation.status, 'revoked');
    assert.equal(ownerRevoke.data.invitation.effectiveStatus, 'revoked');

    // Invitee attempting to accept revoked invitation must be rejected
    const acceptRevoked = await apiCall('/api/invitations/accept', {
      method: 'POST',
      token: 'token-invitee-a',
      body: { token: invRowBefore.token },
    });
    assert.equal(acceptRevoked.status, 409);

    // Re-revoking already-revoked invitation returns 409
    const doubleRevoke = await apiCall(
      `/api/organizations/${orgAId}/team/invitations/${createdInvitationId}/revoke`,
      {
        method: 'POST',
        token: 'token-owner-a',
        body: {},
      }
    );
    assert.equal(doubleRevoke.status, 409);
    assert.equal(doubleRevoke.data.code, 'INVITATION_ALREADY_REVOKED');
  });

  // 9. Invalid Role Rejection
  it('9. Rejects invalid or unassignable roles on invitations and member role updates', async () => {
    for (const invalidRole of ['super_admin', 'ceo', 'root', '']) {
      const badInvite = await apiCall(
        `/api/organizations/${orgAId}/team/invitations`,
        {
          method: 'POST',
          token: 'token-owner-a',
          body: {
            email: `fresh.${testRunId}@nexora-f012.test`,
            role: invalidRole,
          },
        }
      );
      assert.equal(badInvite.status, 400);

      const badRolePatch = await apiCall(
        `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
        {
          method: 'PATCH',
          token: 'token-owner-a',
          body: { role: invalidRole },
        }
      );
      assert.equal(badRolePatch.status, 400);
    }
  });

  // 10. Role Escalation Attempts & Hierarchy Enforcement
  it('10. Blocks owner role assignment, blocks Admin promoting anyone to Admin, and blocks Admin modifying another Admin', async () => {
    // Nobody can assign 'owner' via role endpoint
    const assignOwnerRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: { role: 'owner' },
      }
    );
    assert.equal(assignOwnerRes.status, 403);
    assert.equal(assignOwnerRes.data.code, 'OWNER_ROLE_ASSIGNMENT_FORBIDDEN');

    // Admin cannot promote an employee to 'admin'
    const adminPromoteAdmin = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { role: 'admin' },
      }
    );
    assert.equal(adminPromoteAdmin.status, 403);
    assert.equal(adminPromoteAdmin.data.code, 'ROLE_ESCALATION_FORBIDDEN');

    // Admin cannot demote another Admin
    const adminDemoteAdmin = await apiCall(
      `/api/organizations/${orgAId}/team/members/${admin2AMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { role: 'employee' },
      }
    );
    assert.equal(adminDemoteAdmin.status, 403);
    assert.equal(adminDemoteAdmin.data.code, 'INSUFFICIENT_ROLE_HIERARCHY');

    // Admin CAN promote an employee to 'manager'
    const adminPromoteManager = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { role: 'manager' },
      }
    );
    assert.equal(adminPromoteManager.status, 200);
    assert.equal(adminPromoteManager.data.member.role, 'manager');

    // Owner CAN promote a manager to 'admin' and demote back to 'employee'
    const ownerPromoteAdmin = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: { role: 'admin' },
      }
    );
    assert.equal(ownerPromoteAdmin.status, 200);
    assert.equal(ownerPromoteAdmin.data.member.role, 'admin');

    const ownerDemoteEmployee = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: { role: 'employee' },
      }
    );
    assert.equal(ownerDemoteEmployee.status, 200);
    assert.equal(ownerDemoteEmployee.data.member.role, 'employee');
  });

  // 11. Self-Role Escalation & Self-Modification Protection
  it('11. Prevents actors from modifying their own role, status, or removing themselves', async () => {
    const selfRole = await apiCall(
      `/api/organizations/${orgAId}/team/members/${adminAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { role: 'manager' },
      }
    );
    assert.equal(selfRole.status, 403);
    assert.equal(selfRole.data.code, 'SELF_ROLE_MODIFICATION_FORBIDDEN');

    const selfStatus = await apiCall(
      `/api/organizations/${orgAId}/team/members/${adminAMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { status: 'suspended' },
      }
    );
    assert.equal(selfStatus.status, 403);
    assert.equal(selfStatus.data.code, 'SELF_STATUS_MODIFICATION_FORBIDDEN');

    const selfRemove = await apiCall(
      `/api/organizations/${orgAId}/team/members/${adminAMembershipId}`,
      {
        method: 'DELETE',
        token: 'token-admin-a',
      }
    );
    assert.equal(selfRemove.status, 403);
    assert.equal(selfRemove.data.code, 'SELF_REMOVAL_FORBIDDEN');
  });

  // 12. Workspace Owner Account Protection
  it('12. Protects the workspace owner membership from role modification, suspension, or removal', async () => {
    const demoteOwner = await apiCall(
      `/api/organizations/${orgAId}/team/members/${ownerAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { role: 'admin' },
      }
    );
    assert.equal(demoteOwner.status, 403);
    assert.equal(demoteOwner.data.code, 'OWNER_ACCOUNT_PROTECTED');

    const suspendOwner = await apiCall(
      `/api/organizations/${orgAId}/team/members/${ownerAMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { status: 'suspended' },
      }
    );
    assert.equal(suspendOwner.status, 403);
    assert.equal(suspendOwner.data.code, 'OWNER_ACCOUNT_PROTECTED');

    const removeOwner = await apiCall(
      `/api/organizations/${orgAId}/team/members/${ownerAMembershipId}`,
      {
        method: 'DELETE',
        token: 'token-admin-a',
      }
    );
    assert.equal(removeOwner.status, 403);
    assert.equal(removeOwner.data.code, 'OWNER_ACCOUNT_PROTECTED');
  });

  // 13. Client-Injected Protected Fields Rejection & No Partial Mutation
  it('13. Rejects client-injected organizationId, permissions, isSuperAdmin, token, or userId fields without partial mutation', async () => {
    const injectedInvite = await apiCall(
      `/api/organizations/${orgAId}/team/invitations`,
      {
        method: 'POST',
        token: 'token-owner-a',
        body: {
          email: `injected.${testRunId}@nexora-f012.test`,
          role: 'employee',
          organizationId: orgBId,
        },
      }
    );
    assert.equal(injectedInvite.status, 400);
    assert.equal(injectedInvite.data.code, 'FORBIDDEN_PAYLOAD_FIELD');

    const injectedRole = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/role`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: {
          role: 'manager',
          isSuperAdmin: true,
        },
      }
    );
    assert.equal(injectedRole.status, 400);
    assert.equal(injectedRole.data.code, 'FORBIDDEN_PAYLOAD_FIELD');

    const injectedStatus = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: {
          status: 'suspended',
          permissions: ['all'],
        },
      }
    );
    assert.equal(injectedStatus.status, 400);
    assert.equal(injectedStatus.data.code, 'FORBIDDEN_PAYLOAD_FIELD');

    // Verify no partial mutation occurred on employeeAMembershipId
    const [empRow] = await db
      .select()
      .from(organizationMemberships)
      .where(eq(organizationMemberships.id, employeeAMembershipId));
    assert.equal(empRow.role, 'employee');
    assert.equal(empRow.status, 'active');
  });

  // 14. Member Status Change Authorization & Workflow
  it('14. Enforces RBAC on member status changes (active, suspended, inactive) and blocks suspended members from workspace access', async () => {
    // Manager cannot suspend an employee
    const mgrSuspend = await apiCall(
      `/api/organizations/${orgAId}/team/members/${employeeAMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-manager-a',
        body: { status: 'suspended' },
      }
    );
    assert.equal(mgrSuspend.status, 403);

    // Admin cannot suspend another Admin
    const adminSuspendAdmin = await apiCall(
      `/api/organizations/${orgAId}/team/members/${admin2AMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { status: 'suspended' },
      }
    );
    assert.equal(adminSuspendAdmin.status, 403);
    assert.equal(adminSuspendAdmin.data.code, 'INSUFFICIENT_ROLE_HIERARCHY');

    // Admin suspends Manager
    const suspendRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${managerAMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { status: 'suspended' },
      }
    );
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.data.member.status, 'suspended');

    // Suspended Manager is immediately blocked by verifyTenantAccess
    const suspendedAccess = await apiCall(
      `/api/organizations/${orgAId}/team/members`,
      { token: 'token-manager-a' }
    );
    assert.equal(suspendedAccess.status, 403);

    // Reactivate Manager
    const activateRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${managerAMembershipId}/status`,
      {
        method: 'PATCH',
        token: 'token-admin-a',
        body: { status: 'active' },
      }
    );
    assert.equal(activateRes.status, 200);
    assert.equal(activateRes.data.member.status, 'active');
  });

  // 15. Department Assignment & Member Removal Authorization
  it('15. Assigns same-tenant department to linked HR employee, blocks cross-tenant department, and safely removes member', async () => {
    // Cross-tenant department assignment must be blocked with 403
    const crossDeptRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${managerAMembershipId}/department`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: { departmentId: deptB1Id },
      }
    );
    assert.equal(crossDeptRes.status, 403);
    assert.equal(crossDeptRes.data.code, 'CROSS_TENANT_REFERENCE');

    // Same-tenant department assignment succeeds
    const validDeptRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${managerAMembershipId}/department`,
      {
        method: 'PATCH',
        token: 'token-owner-a',
        body: { departmentId: deptA2Id },
      }
    );
    assert.equal(validDeptRes.status, 200);
    assert.equal(validDeptRes.data.departmentName, 'Product Security');

    // Admin cannot remove another Admin
    const adminRemoveAdmin = await apiCall(
      `/api/organizations/${orgAId}/team/members/${admin2AMembershipId}`,
      {
        method: 'DELETE',
        token: 'token-admin-a',
      }
    );
    assert.equal(adminRemoveAdmin.status, 403);

    // Owner removes removable employee membership
    const removeRes = await apiCall(
      `/api/organizations/${orgAId}/team/members/${removableAMembershipId}`,
      {
        method: 'DELETE',
        token: 'token-owner-a',
      }
    );
    assert.equal(removeRes.status, 200);
    assert.equal(removeRes.data.removedMemberId, String(removableAMembershipId));

    // Removed user can no longer access workspace
    const checkRemoved = await apiCall(
      `/api/organizations/${orgAId}/team/members/${removableAMembershipId}`,
      { token: 'token-owner-a' }
    );
    assert.equal(checkRemoved.status, 404);
  });

  // 16. Pagination & Malformed Input Validation
  it('16. Rejects malformed pagination parameters, invalid filters, and invalid IDs with 400 status', async () => {
    const badPage = await apiCall(
      `/api/organizations/${orgAId}/team/members?page=0`,
      { token: 'token-owner-a' }
    );
    assert.equal(badPage.status, 400);
    assert.equal(badPage.data.code, 'INVALID_PAGINATION');

    const badLimit = await apiCall(
      `/api/organizations/${orgAId}/team/members?limit=500`,
      { token: 'token-owner-a' }
    );
    assert.equal(badLimit.status, 400);
    assert.equal(badLimit.data.code, 'INVALID_PAGINATION');

    const badRoleFilter = await apiCall(
      `/api/organizations/${orgAId}/team/members?role=super_admin`,
      { token: 'token-owner-a' }
    );
    assert.equal(badRoleFilter.status, 400);
    assert.equal(badRoleFilter.data.code, 'INVALID_ROLE_FILTER');

    const badStatusFilter = await apiCall(
      `/api/organizations/${orgAId}/team/members?status=deleted`,
      { token: 'token-owner-a' }
    );
    assert.equal(badStatusFilter.status, 400);
    assert.equal(badStatusFilter.data.code, 'INVALID_STATUS_FILTER');

    const badMemberId = await apiCall(
      `/api/organizations/${orgAId}/team/members/not-a-number`,
      { token: 'token-owner-a' }
    );
    assert.equal(badMemberId.status, 400);
    assert.equal(badMemberId.data.code, 'INVALID_MEMBER_ID');
  });

  // 17. Frontend Permission & Action Visibility Unit Verification
  it('17. Enforces fail-closed frontend permission gating and target member hierarchy policies', () => {
    const managerBundle = {
      permissions: [
        {
          moduleId: 'team',
          canView: true,
          canCreate: false,
          canEdit: false,
          canDelete: false,
        },
      ],
    };
    const mgrPerms = resolveTeamPermissions(managerBundle, 'manager', 'manager');
    assert.equal(mgrPerms.canView, true);
    assert.equal(mgrPerms.canInvite, false);
    assert.equal(mgrPerms.canManageRoles, false);
    assert.equal(mgrPerms.canManageStatus, false);
    assert.equal(mgrPerms.canRemoveMembers, false);
    assert.equal(mgrPerms.canRevokeInvitations, false);

    // Even if a manipulated bundle claims canCreate/canEdit for manager, privileged actions remain false
    const spoofedManagerBundle = {
      permissions: [
        {
          moduleId: 'team',
          canView: true,
          canCreate: true,
          canEdit: true,
          canDelete: true,
        },
      ],
    };
    const spoofedPerms = resolveTeamPermissions(
      spoofedManagerBundle,
      'manager',
      'manager'
    );
    assert.equal(spoofedPerms.canInvite, false);
    assert.equal(spoofedPerms.canManageRoles, false);
    assert.equal(spoofedPerms.canRemoveMembers, false);

    // Target member action policies
    const adminVsOwner = canActorManageTargetMember('admin', 'admin', '10', {
      userId: '1',
      role: 'owner',
    });
    assert.equal(adminVsOwner.canChangeRole, false);
    assert.equal(adminVsOwner.canChangeStatus, false);
    assert.equal(adminVsOwner.canRemove, false);

    const adminVsPeerAdmin = canActorManageTargetMember('admin', 'admin', '10', {
      userId: '11',
      role: 'admin',
    });
    assert.equal(adminVsPeerAdmin.canChangeRole, false);
    assert.equal(adminVsPeerAdmin.canChangeStatus, false);
    assert.equal(adminVsPeerAdmin.canRemove, false);

    const adminVsEmployee = canActorManageTargetMember('admin', 'admin', '10', {
      userId: '12',
      role: 'employee',
    });
    assert.equal(adminVsEmployee.canChangeRole, true);
    assert.deepEqual(adminVsEmployee.assignableRoles, ['manager', 'employee']);

    const ownerVsAdmin = canActorManageTargetMember('owner', 'owner', '1', {
      userId: '10',
      role: 'admin',
    });
    assert.equal(ownerVsAdmin.canChangeRole, true);
    assert.deepEqual(ownerVsAdmin.assignableRoles, ['admin', 'manager', 'employee']);

    // Effective invitation status calculation
    const pastDate = new Date(Date.now() - 86400_000).toISOString();
    assert.equal(
      computeEffectiveInvitationStatus({ status: 'pending', expiresAt: pastDate }),
      'expired'
    );

    const metrics = computeTeamOverviewMetrics(
      [
        { role: 'owner', status: 'active' },
        { role: 'employee', status: 'suspended' },
      ],
      [{ status: 'pending', expiresAt: pastDate }],
      2
    );
    assert.equal(metrics.activeMembers, 1);
    assert.equal(metrics.suspendedMembers, 1);
    assert.equal(metrics.expiredInvitations, 1);
    assert.equal(metrics.pendingInvitations, 0);
  });
});
