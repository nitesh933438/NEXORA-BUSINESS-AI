import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { filterBundleByRolePermissions } from '../src/lib/crmModule.ts';
import { db } from '../src/db/index.ts';
import {
  aiConversations,
  aiMessages,
  attendance,
  auditLogs,
  campaigns,
  conversationMessages,
  conversations,
  employeeDocuments,
  employees,
  expenses,
  incomes,
  leaveApplications,
  leaveTypes,
  notificationPreferences,
  notifications,
  organizationInvitations,
  organizationMemberships,
  organizations,
  rolesPermissions,
  subscriptions,
  users,
  whatsappAccounts,
  whatsappTemplates,
} from '../src/db/schema.ts';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<
  string,
  { uid: string; email: string; email_verified: boolean; name: string }
> = {
  'f003-owner-a': {
    uid: 'f003-owner-a-uid',
    email: 'owner.a@nexora-f003.test',
    email_verified: true,
    name: 'Owner A',
  },
  'f003-manager-a': {
    uid: 'f003-manager-a-uid',
    email: 'manager.a@nexora-f003.test',
    email_verified: true,
    name: 'Manager A',
  },
  'f003-employee-a': {
    uid: 'f003-employee-a-uid',
    email: 'employee.a@nexora-f003.test',
    email_verified: true,
    name: 'Employee A',
  },
  'f003-superadmin-a': {
    uid: 'f003-superadmin-a-uid',
    email: 'superadmin.a@nexora-f003.test',
    email_verified: true,
    name: 'Super Admin A',
  },
  'f003-owner-b': {
    uid: 'f003-owner-b-uid',
    email: 'owner.b@nexora-f003.test',
    email_verified: true,
    name: 'Owner B',
  },
};

const SECRET_INVITE_TOKEN = 'f003_raw_secret_invitation_token_998877665544332211';
const SECRET_WA_ACCESS_TOKEN = 'EAAG_SUPER_SECRET_WHATSAPP_ENCRYPTED_BLOB_123456';
const SECRET_WA_VERIFY_TOKEN = 'WA_WEBHOOK_VERIFY_SECRET_987654321';

let orgAId = 0;
let orgBId = 0;
let ownerAUserId = 0;
let managerAUserId = 0;
let employeeAUserId = 0;
let superAdminAUserId = 0;

let ownerEmpId = 0;
let employeeAEmpId = 0;
let ownerAiConvId = 0;
let employeeAiConvId = 0;

function authHeaders(tokenKey: string, extra: Record<string, string> = {}) {
  return {
    Authorization: `Bearer ${tokenKey}`,
    'Content-Type': 'application/json',
    ...extra,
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

  // Bootstrap Org A (Owner A) and Org B (Owner B)
  const meOwnerA = await fetch(`${baseUrl}/api/me`, { headers: authHeaders('f003-owner-a') });
  assert.equal(meOwnerA.status, 200);
  const ownerABody: any = await meOwnerA.json();
  orgAId = ownerABody.workspaces[0].organization.id;
  ownerAUserId = ownerABody.user.id;

  const meOwnerB = await fetch(`${baseUrl}/api/me`, { headers: authHeaders('f003-owner-b') });
  assert.equal(meOwnerB.status, 200);
  const ownerBBody: any = await meOwnerB.json();
  orgBId = ownerBBody.workspaces[0].organization.id;

  // Bootstrap Manager A, Employee A, SuperAdmin A in Org A
  for (const [tokenKey, role] of [
    ['f003-manager-a', 'manager'],
    ['f003-employee-a', 'employee'],
    ['f003-superadmin-a', 'admin'],
  ] as const) {
    const meRes = await fetch(`${baseUrl}/api/me`, { headers: authHeaders(tokenKey) });
    assert.equal(meRes.status, 200);
    const body: any = await meRes.json();
    const uid = body.user.id;
    if (role === 'manager') managerAUserId = uid;
    if (role === 'employee') employeeAUserId = uid;
    if (tokenKey === 'f003-superadmin-a') {
      superAdminAUserId = uid;
      await db.update(users).set({ isSuperAdmin: true }).where(eq(users.id, uid));
    }
    await db.insert(organizationMemberships).values({
      organizationId: orgAId,
      userId: uid,
      role,
      status: 'active',
    });
  }

  // Seed sensitive invitation in Org A
  await db.insert(organizationInvitations).values({
    organizationId: orgAId,
    email: 'secret.invitee@nexora-f003.test',
    role: 'admin',
    token: SECRET_INVITE_TOKEN,
    status: 'pending',
    invitedByEmail: 'owner.a@nexora-f003.test',
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
  });

  // Seed WhatsApp account with secrets + template join + conversation + message
  const [waAcc] = await db
    .insert(whatsappAccounts)
    .values({
      organizationId: orgAId,
      phoneNumberId: '100200300400',
      wabaId: 'WABA-F003-01',
      accessTokenEncrypted: SECRET_WA_ACCESS_TOKEN,
      webhookVerificationToken: SECRET_WA_VERIFY_TOKEN,
      status: 'connected',
      healthStatus: 'healthy',
    })
    .returning();

  await db.insert(whatsappTemplates).values({
    whatsappAccountId: waAcc.id,
    templateName: 'order_confirmed_f003',
    category: 'UTILITY',
    language: 'en_US',
    status: 'approved',
    componentsJson: '[]',
  });

  const [waConv] = await db
    .insert(conversations)
    .values({
      organizationId: orgAId,
      channel: 'whatsapp',
      status: 'open',
    })
    .returning();

  await db.insert(conversationMessages).values({
    conversationId: waConv.id,
    senderRole: 'customer',
    content: 'Confidential customer WhatsApp message',
    messageType: 'text',
  });

  // Seed HR employees (Owner + Employee A) with salary, emergency contact, private documents, attendance, leave
  const [empOwner] = await db
    .insert(employees)
    .values({
      organizationId: orgAId,
      userId: ownerAUserId,
      employeeCode: 'EMP-OWN-001',
      fullName: 'Alice Owner HR',
      email: 'owner.a@nexora-f003.test',
      phone: '+1-555-0101',
      designation: 'CEO',
      employmentType: 'full_time',
      workLocation: 'Executive Floor',
      joiningDate: '2023-01-01',
      status: 'active',
      emergencyContactJson: JSON.stringify({ name: 'Spouse Owner', phone: '+1-555-9999' }),
      salary: '250000.00',
    })
    .returning();
  ownerEmpId = empOwner.id;

  const [empA] = await db
    .insert(employees)
    .values({
      organizationId: orgAId,
      userId: employeeAUserId,
      employeeCode: 'EMP-STF-002',
      fullName: 'Evan Employee HR',
      email: 'employee.a@nexora-f003.test',
      phone: '+1-555-0202',
      designation: 'Associate',
      employmentType: 'full_time',
      workLocation: 'Remote',
      joiningDate: '2024-06-01',
      status: 'active',
      emergencyContactJson: JSON.stringify({ name: 'Mom Employee', phone: '+1-555-8888' }),
      salary: '65000.00',
    })
    .returning();
  employeeAEmpId = empA.id;

  await db.insert(employeeDocuments).values([
    {
      organizationId: orgAId,
      employeeId: ownerEmpId,
      title: 'CEO Compensation Agreement',
      fileUrl: 'https://r2.internal/orgA/ceo-salary-contract.pdf',
      fileType: 'application/pdf',
    },
    {
      organizationId: orgAId,
      employeeId: employeeAEmpId,
      title: 'Employee Offer Letter',
      fileUrl: 'https://r2.internal/orgA/emp-offer.pdf',
      fileType: 'application/pdf',
    },
  ]);

  const [lt] = await db
    .insert(leaveTypes)
    .values({
      organizationId: orgAId,
      name: 'Annual Leave',
      annualLimit: 18,
      isPaid: true,
    })
    .returning();

  await db.insert(attendance).values([
    { organizationId: orgAId, employeeId: ownerEmpId, date: '2026-11-28', status: 'present' },
    { organizationId: orgAId, employeeId: employeeAEmpId, date: '2026-11-28', status: 'present' },
  ]);

  await db.insert(leaveApplications).values([
    {
      organizationId: orgAId,
      employeeId: ownerEmpId,
      leaveTypeId: lt.id,
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      totalDays: 3,
      reason: 'Owner Private Medical Procedure',
      status: 'pending',
    },
    {
      organizationId: orgAId,
      employeeId: employeeAEmpId,
      leaveTypeId: lt.id,
      startDate: '2026-12-10',
      endDate: '2026-12-11',
      totalDays: 2,
      reason: 'Employee Family Event',
      status: 'pending',
    },
  ]);

  // Seed AI conversations owned by Owner A and Employee A (plus messages)
  const [convOwner] = await db
    .insert(aiConversations)
    .values({
      organizationId: orgAId,
      userId: ownerAUserId,
      title: 'CONFIDENTIAL M&A Acquisition Strategy',
    })
    .returning();
  ownerAiConvId = convOwner.id;

  await db.insert(aiMessages).values({
    conversationId: ownerAiConvId,
    role: 'user',
    content: 'Private board discussion about acquisition target X',
  });

  const [convEmp] = await db
    .insert(aiConversations)
    .values({
      organizationId: orgAId,
      userId: employeeAUserId,
      title: 'Employee Daily Task Summary',
    })
    .returning();
  employeeAiConvId = convEmp.id;

  await db.insert(aiMessages).values({
    conversationId: employeeAiConvId,
    role: 'user',
    content: 'Help me prioritize my sprint tasks today',
  });

  // Seed personal notifications, general org broadcast, restricted-module org broadcast, and preferences
  await db.insert(notifications).values([
    {
      organizationId: orgAId,
      userId: ownerAUserId,
      title: 'Owner Private Alert',
      message: 'Confidential personal alert for Owner A only',
      isRead: false,
    },
    {
      organizationId: orgAId,
      userId: employeeAUserId,
      title: 'Employee Private Alert',
      message: 'Confidential personal alert for Employee A only',
      isRead: false,
    },
    {
      organizationId: orgAId,
      userId: null,
      title: 'General Office Announcement',
      message: 'Welcome to the Q4 town hall on Friday at 3 PM.',
      isRead: false,
    },
    {
      organizationId: orgAId,
      userId: null,
      title: 'Subscription Billing Renewal Alert',
      message: 'Razorpay plan renewal payment failed for Enterprise subscription.',
      isRead: false,
    },
    {
      organizationId: orgAId,
      userId: null,
      title: 'HR Payroll Run Scheduled',
      message: 'Employee payroll batch review opens for HR managers.',
      isRead: false,
    },
  ]);

  await db.insert(notificationPreferences).values([
    {
      organizationId: orgAId,
      userId: ownerAUserId,
      notificationType: 'financial_alert',
      channel: 'in_app',
      isEnabled: true,
    },
    {
      organizationId: orgAId,
      userId: employeeAUserId,
      notificationType: 'task_assigned',
      channel: 'in_app',
      isEnabled: true,
    },
  ]);

  // Seed restricted finance, marketing, subscription provider IDs, and secret-bearing audit logs
  await db.insert(expenses).values({
    organizationId: orgAId,
    category: 'Executive Retainer',
    vendor: 'Board Legal LLP',
    amount: '42000.00',
    status: 'approved',
  });

  await db.insert(incomes).values({
    organizationId: orgAId,
    incomeNumber: 'INC-F003-001',
    category: 'Strategic Licensing',
    sourceName: 'Enterprise Partner',
    amount: '185000.00',
    status: 'paid',
    incomeDate: '2026-11-28',
  });

  await db.insert(campaigns).values({
    organizationId: orgAId,
    name: 'VIP Q4 Campaign',
    channel: 'email',
    status: 'draft',
  });

  await db
    .update(subscriptions)
    .set({
      providerSubscriptionId: 'sub_razorpay_secret_internal_123',
      providerCustomerId: 'cust_razorpay_secret_internal_456',
    })
    .where(eq(subscriptions.organizationId, orgAId));

  await db.insert(auditLogs).values([
    {
      organizationId: orgAId,
      actorUserId: ownerAUserId,
      actorEmail: 'owner.a@nexora-f003.test',
      action: 'INVITATION_CREATED',
      entityType: 'invitation',
      entityId: '1',
      metadataJson: JSON.stringify({
        email: 'secret.invitee@nexora-f003.test',
        role: 'admin',
        token: SECRET_INVITE_TOKEN,
      }),
    },
    {
      organizationId: orgAId,
      actorUserId: ownerAUserId,
      actorEmail: 'owner.a@nexora-f003.test',
      action: 'WHATSAPP_CONFIG_UPDATED',
      entityType: 'whatsapp_account',
      entityId: String(waAcc.id),
      metadataJson: JSON.stringify({
        phoneNumberId: '100200300400',
        accessTokenEncrypted: SECRET_WA_ACCESS_TOKEN,
        webhookVerificationToken: SECRET_WA_VERIFY_TOKEN,
      }),
    },
    {
      organizationId: orgAId,
      actorUserId: ownerAUserId,
      actorEmail: 'owner.a@nexora-f003.test',
      action: 'EMPLOYEE_UPDATED',
      entityType: 'employee',
      entityId: String(ownerEmpId),
      metadataJson: JSON.stringify({
        fullName: 'Alice Owner HR',
        salary: '250000.00',
        emergencyContactJson: '{"name":"Spouse Owner"}',
      }),
    },
  ]);
});

after(async () => {
  setTokenVerifierForTesting(null);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

test('F-003.1 & 2 & 3: Rejects unauthenticated requests, cross-tenant access, and client override query params on /bundle', async () => {
  // 1. Unauthenticated request rejected
  const unauthRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`);
  assert.equal(unauthRes.status, 401);

  // 2. Cross-tenant access rejected
  const crossTenantRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: authHeaders('f003-owner-b'),
  });
  assert.equal(crossTenantRes.status, 403);

  // 3. Client override query params rejected with 400 BUNDLE_OVERRIDE_FORBIDDEN
  for (const qs of [
    `organizationId=${orgBId}`,
    `orgId=${orgBId}`,
    `userId=${ownerAUserId}`,
    'role=owner',
    'isSuperAdmin=true',
    'permissions=all',
  ]) {
    const overrideRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle?${qs}`, {
      headers: authHeaders('f003-employee-a'),
    });
    assert.equal(overrideRes.status, 400, `Query param '${qs}' must be rejected with 400`);
    const body: any = await overrideRes.json();
    assert.equal(body.code, 'BUNDLE_OVERRIDE_FORBIDDEN');
  }

  // Invalid module key rejected with 400
  const invalidModRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/bundle?module=nonexistent_module`,
    { headers: authHeaders('f003-employee-a') }
  );
  assert.equal(invalidModRes.status, 400);

  // Suspended organization rejected
  await db.update(organizations).set({ isSuspended: true }).where(eq(organizations.id, orgBId));
  try {
    const suspOrgRes = await fetch(`${baseUrl}/api/organizations/${orgBId}/bundle`, {
      headers: authHeaders('f003-owner-b'),
    });
    assert.equal(suspOrgRes.status, 403);
  } finally {
    await db.update(organizations).set({ isSuspended: false }).where(eq(organizations.id, orgBId));
  }
});

test('F-003.4 & 5: Raw invitation tokens and WhatsApp secrets NEVER appear anywhere in /bundle (top-level, nested joins, or audit logs) for any role', async () => {
  for (const tokenKey of ['f003-owner-a', 'f003-manager-a', 'f003-employee-a', 'f003-superadmin-a']) {
    const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
      headers: authHeaders(tokenKey),
    });
    assert.equal(res.status, 200);
    const rawText = await res.text();
    const bundle = JSON.parse(rawText);

    // Zero secret leakage anywhere in the serialized JSON payload
    assert.equal(
      rawText.includes(SECRET_INVITE_TOKEN),
      false,
      `Raw invitation token leaked to ${tokenKey}`
    );
    assert.equal(
      rawText.includes(SECRET_WA_ACCESS_TOKEN),
      false,
      `WhatsApp accessTokenEncrypted leaked to ${tokenKey}`
    );
    assert.equal(
      rawText.includes(SECRET_WA_VERIFY_TOKEN),
      false,
      `WhatsApp webhookVerificationToken leaked to ${tokenKey}`
    );
    assert.equal(
      rawText.includes('sub_razorpay_secret_internal_123'),
      false,
      `Provider subscription ID leaked to ${tokenKey}`
    );

    // Invitation visibility strictly limited to Owner/Admin/SuperAdmin
    if (tokenKey === 'f003-employee-a' || tokenKey === 'f003-manager-a') {
      assert.deepEqual(bundle.invitations, [], `${tokenKey} must not see invitation list`);
    } else {
      assert.equal(bundle.invitations.length, 1);
      assert.equal(bundle.invitations[0].email, 'secret.invitee@nexora-f003.test');
      assert.equal('token' in bundle.invitations[0], false, 'Invitation row must omit token key');
    }

    // WhatsApp config visibility & nested template join sanitization
    if (tokenKey === 'f003-employee-a') {
      assert.deepEqual(bundle.whatsappAccounts, []);
      assert.deepEqual(bundle.whatsappTemplates, []);
      assert.deepEqual(bundle.conversations, []);
      assert.deepEqual(bundle.messages, []);
    } else {
      assert.equal(bundle.whatsappAccounts.length, 1);
      assert.equal(bundle.whatsappAccounts[0].phoneNumberId, '100200300400');
      assert.equal('accessTokenEncrypted' in bundle.whatsappAccounts[0], false);
      assert.equal('webhookVerificationToken' in bundle.whatsappAccounts[0], false);

      assert.equal(bundle.whatsappTemplates.length, 1);
      const nestedAcc = bundle.whatsappTemplates[0].whatsapp_accounts;
      assert.ok(nestedAcc);
      assert.equal(nestedAcc.wabaId, 'WABA-F003-01');
      assert.equal('accessTokenEncrypted' in nestedAcc, false);
      assert.equal('webhookVerificationToken' in nestedAcc, false);
    }
  }
});

test('F-003.6 & 7: Employee cannot access salary, private HR fields, coworker documents, or coworker attendance/leave — while authorized HR roles retain access', async () => {
  const empRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: authHeaders('f003-employee-a'),
  });
  assert.equal(empRes.status, 200);
  const empText = await empRes.text();
  const empBundle = JSON.parse(empText);

  // Salary & emergency contact must NEVER leak to employee
  assert.equal(empText.includes('250000.00'), false, 'Owner salary leaked to employee');
  assert.equal(empText.includes('65000.00'), false, 'Salary field leaked to employee');
  assert.equal(empText.includes('Spouse Owner'), false, 'Owner emergency contact leaked');
  assert.equal(empText.includes('CEO Compensation Agreement'), false, 'Owner HR document leaked');
  assert.equal(empText.includes('Owner Private Medical Procedure'), false, 'Owner leave reason leaked');
  assert.equal(empText.includes('Board Legal LLP'), false, 'Company expense leaked to employee');
  assert.equal(empText.includes('Strategic Licensing'), false, 'Company income leaked to employee');
  assert.equal(empText.includes('VIP Q4 Campaign'), false, 'Marketing campaign leaked to employee');

  // Verify safe directory projection on employees
  assert.equal(empBundle.employees.length, 2);
  for (const emp of empBundle.employees) {
    assert.equal('salary' in emp, false, 'salary key must be omitted for employee');
    assert.equal('emergencyContactJson' in emp, false, 'emergencyContactJson must be omitted');
    assert.equal('phone' in emp, false, 'private phone must be omitted');
    if (emp.id === ownerEmpId) {
      assert.equal('email' in emp, false, 'coworker email omitted from restricted directory');
    } else if (emp.id === employeeAEmpId) {
      assert.equal(emp.email, 'employee.a@nexora-f003.test', 'self email preserved for linking');
    }
  }

  // Employee without employees-hr:view receives no HR documents and only own attendance/leave
  assert.deepEqual(empBundle.employeeDocuments, []);
  assert.equal(empBundle.attendance.length, 1);
  assert.equal(empBundle.attendance[0].employeeId, employeeAEmpId);
  assert.equal(empBundle.leaveApplications.length, 1);
  assert.equal(empBundle.leaveApplications[0].employeeId, employeeAEmpId);
  assert.deepEqual(empBundle.subscriptions, []);
  assert.equal(empBundle.members.length, 1);
  assert.equal(empBundle.members[0].userId, employeeAUserId);

  // Even if employees-hr:view is temporarily granted to employee, salary & coworker docs remain blocked
  await db
    .update(rolesPermissions)
    .set({ canView: true })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'employees-hr')
      )
    );
  try {
    const empWithHrViewRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
      headers: authHeaders('f003-employee-a'),
    });
    assert.equal(empWithHrViewRes.status, 200);
    const empWithHrView = await empWithHrViewRes.json();
    for (const emp of empWithHrView.employees) {
      assert.equal('salary' in emp, false, 'Employee role must never receive salary');
      assert.equal('emergencyContactJson' in emp, false);
    }
    // Only own employee document allowed, never owner's CEO document
    assert.equal(empWithHrView.employeeDocuments.length, 1);
    assert.equal(empWithHrView.employeeDocuments[0].employeeId, employeeAEmpId);
  } finally {
    await db
      .update(rolesPermissions)
      .set({ canView: false })
      .where(
        and(
          eq(rolesPermissions.organizationId, orgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'employees-hr')
        )
      );
  }

  // Authorized HR role (Owner & Manager) retains full legitimate HR access
  for (const tokenKey of ['f003-owner-a', 'f003-manager-a']) {
    const hrRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
      headers: authHeaders(tokenKey),
    });
    assert.equal(hrRes.status, 200);
    const hrBundle: any = await hrRes.json();
    assert.equal(hrBundle.employees.length, 2);
    const ownerRow = hrBundle.employees.find((e: any) => e.id === ownerEmpId);
    assert.equal(ownerRow.salary, '250000.00');
    assert.equal(hrBundle.employeeDocuments.length, 2);
    assert.equal(hrBundle.attendance.length, 2);
    assert.equal(hrBundle.leaveApplications.length, 2);
  }
});

test('F-003.8 & 9 & 10 & 11: AI chats, personal notifications, and notificationPreferences enforce strict owner isolation (even for Super Admin) and explicit broadcast policy', async () => {
  // 1. Employee A sees ONLY own AI conversation, own personal notification, own prefs, and general org broadcast (NOT billing/HR broadcasts)
  const empRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: authHeaders('f003-employee-a'),
  });
  assert.equal(empRes.status, 200);
  const empBundle: any = await empRes.json();

  assert.equal(empBundle.aiConversations.length, 1);
  assert.equal(empBundle.aiConversations[0].id, employeeAiConvId);
  assert.equal(empBundle.aiConversations[0].userId, employeeAUserId);

  const empNotifTitles = empBundle.notifications.map((n: any) => n.title);
  assert.equal(empNotifTitles.includes('Employee Private Alert'), true);
  assert.equal(empNotifTitles.includes('General Office Announcement'), true);
  assert.equal(empNotifTitles.includes('Owner Private Alert'), false, 'Owner personal notification leaked');
  assert.equal(
    empNotifTitles.includes('Subscription Billing Renewal Alert'),
    false,
    'Restricted billing broadcast leaked to employee'
  );
  assert.equal(
    empNotifTitles.includes('HR Payroll Run Scheduled'),
    false,
    'Restricted HR broadcast leaked to employee'
  );

  assert.equal(empBundle.notificationPreferences.length, 1);
  assert.equal(empBundle.notificationPreferences[0].userId, employeeAUserId);

  // 2. Owner A sees own AI conversation, own personal notification, own prefs, AND all org broadcasts they have module access to (NOT Employee A's private items)
  const ownerRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: authHeaders('f003-owner-a'),
  });
  assert.equal(ownerRes.status, 200);
  const ownerBundle: any = await ownerRes.json();

  assert.equal(ownerBundle.aiConversations.length, 1);
  assert.equal(ownerBundle.aiConversations[0].id, ownerAiConvId);

  const ownerNotifTitles = ownerBundle.notifications.map((n: any) => n.title);
  assert.equal(ownerNotifTitles.includes('Owner Private Alert'), true);
  assert.equal(ownerNotifTitles.includes('General Office Announcement'), true);
  assert.equal(ownerNotifTitles.includes('Subscription Billing Renewal Alert'), true);
  assert.equal(ownerNotifTitles.includes('HR Payroll Run Scheduled'), true);
  assert.equal(
    ownerNotifTitles.includes('Employee Private Alert'),
    false,
    'Employee personal notification leaked to Owner'
  );

  assert.equal(ownerBundle.notificationPreferences.length, 1);
  assert.equal(ownerBundle.notificationPreferences[0].userId, ownerAUserId);

  // 3. Super Admin A does NOT bypass personal ownership boundaries for AI chats, personal notifications, or preferences
  const saRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: authHeaders('f003-superadmin-a'),
  });
  assert.equal(saRes.status, 200);
  const saBundle: any = await saRes.json();

  assert.deepEqual(
    saBundle.aiConversations,
    [],
    'Super Admin must not see other users private AI conversations'
  );
  const saNotifTitles = saBundle.notifications.map((n: any) => n.title);
  assert.equal(saNotifTitles.includes('Owner Private Alert'), false, 'Super Admin bypassed Owner personal notification');
  assert.equal(
    saNotifTitles.includes('Employee Private Alert'),
    false,
    'Super Admin bypassed Employee personal notification'
  );
  assert.equal(saNotifTitles.includes('General Office Announcement'), true);
  assert.deepEqual(
    saBundle.notificationPreferences,
    [],
    'Super Admin must not see other users notification preferences'
  );

  // 4. Direct AI conversation messages endpoint enforces owner isolation (blocks Employee, Owner, and Super Admin from reading another user's messages)
  const empReadOwnerMsgs = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/ai/conversations/${ownerAiConvId}/messages`,
    { headers: authHeaders('f003-employee-a') }
  );
  assert.equal(empReadOwnerMsgs.status, 404);

  const saReadOwnerMsgs = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/ai/conversations/${ownerAiConvId}/messages`,
    { headers: authHeaders('f003-superadmin-a') }
  );
  assert.equal(saReadOwnerMsgs.status, 404);

  const ownerReadOwnMsgs = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/ai/conversations/${ownerAiConvId}/messages`,
    { headers: authHeaders('f003-owner-a') }
  );
  assert.equal(ownerReadOwnMsgs.status, 200);
  const ownerMsgsBody: any = await ownerReadOwnMsgs.json();
  assert.equal(ownerMsgsBody.messages.length, 1);
  assert.equal(ownerMsgsBody.messages[0].content, 'Private board discussion about acquisition target X');
});

test('F-003.12: Defense-in-depth filterBundleByRolePermissions blocks cross-tenant rows and nested secret/PII fields even on raw synthetic inputs', () => {
  const syntheticRawBundle = {
    organization: { id: 10, name: 'Org Ten' },
    permissions: [
      { role: 'owner', moduleKey: 'team', canView: true },
      { role: 'owner', moduleKey: 'whatsapp', canView: true },
      { role: 'owner', moduleKey: 'crm', canView: false },
      { role: 'owner', moduleKey: 'leads', canView: false },
      { role: 'owner', moduleKey: 'ai-assistant', canView: true },
      { role: 'owner', moduleKey: 'notifications', canView: true },
      { role: 'owner', moduleKey: 'employees-hr', canView: true },
    ],
    invitations: [
      {
        id: 1,
        organizationId: 10,
        email: 'ok@org10.test',
        role: 'manager',
        token: 'raw_token_must_strip',
        status: 'pending',
        invitedByEmail: 'owner@org10.test',
        expiresAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
      {
        id: 2,
        organizationId: 99,
        email: 'leak@org99.test',
        role: 'admin',
        token: 'cross_tenant_token',
        status: 'pending',
        invitedByEmail: 'owner@org99.test',
        expiresAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    ],
    whatsappAccounts: [
      {
        id: 5,
        organizationId: 10,
        phoneNumberId: 'PN-10',
        wabaId: 'WABA-10',
        accessTokenEncrypted: 'SECRET_ENC',
        webhookVerificationToken: 'SECRET_HOOK',
        status: 'connected',
        healthStatus: 'healthy',
      },
      {
        id: 6,
        organizationId: 99,
        phoneNumberId: 'PN-99',
        wabaId: 'WABA-99',
        accessTokenEncrypted: 'SECRET_99',
        webhookVerificationToken: 'HOOK_99',
        status: 'connected',
        healthStatus: 'healthy',
      },
    ],
    whatsappTemplates: [
      {
        whatsapp_templates: {
          id: 50,
          whatsappAccountId: 5,
          templateName: 'welcome',
          status: 'approved',
        },
        whatsapp_accounts: {
          id: 5,
          organizationId: 10,
          phoneNumberId: 'PN-10',
          wabaId: 'WABA-10',
          accessTokenEncrypted: 'NESTED_SECRET_ENC',
          webhookVerificationToken: 'NESTED_SECRET_HOOK',
          status: 'connected',
          healthStatus: 'healthy',
        },
      },
    ],
    messages: [
      {
        conversation_messages: { id: 1, conversationId: 7, content: 'Hello' },
        conversations: { id: 7, organizationId: 10, customerId: 55, leadId: 77 },
      },
      {
        conversation_messages: { id: 2, conversationId: 8, content: 'Foreign Org Msg' },
        conversations: { id: 8, organizationId: 99, customerId: 99, leadId: 99 },
      },
    ],
    aiConversations: [
      { id: 1, organizationId: 10, userId: 101, title: 'My Chat' },
      { id: 2, organizationId: 10, userId: 202, title: 'Other User Chat' },
      { id: 3, organizationId: 99, userId: 101, title: 'Foreign Org Chat' },
    ],
    notifications: [
      { id: 1, organizationId: 10, userId: 101, title: 'Mine', message: 'Own', isRead: false },
      { id: 2, organizationId: 10, userId: 202, title: 'Theirs', message: 'Other', isRead: false },
      { id: 3, organizationId: 99, userId: 101, title: 'Foreign', message: 'Org99', isRead: false },
    ],
    auditLogs: [
      {
        id: 1,
        organizationId: 10,
        action: 'CUSTOM_SECRET_TEST',
        entityType: 'organization',
        metadataJson: JSON.stringify({
          safe: 'ok',
          token: 'secret_tok',
          nested: { webhookVerificationToken: 'secret_wh', ok: 1 },
        }),
      },
    ],
  };

  const filtered = filterBundleByRolePermissions(syntheticRawBundle, 'owner', true, {
    userId: 101,
    userEmail: 'u101@org10.test',
    organizationId: 10,
  });

  // Cross-tenant rows stripped everywhere
  assert.equal(filtered.invitations.length, 1);
  assert.equal('token' in filtered.invitations[0], false);

  assert.equal(filtered.whatsappAccounts.length, 1);
  assert.equal('accessTokenEncrypted' in filtered.whatsappAccounts[0], false);
  assert.equal('webhookVerificationToken' in filtered.whatsappAccounts[0], false);

  assert.equal(filtered.whatsappTemplates.length, 1);
  assert.equal('accessTokenEncrypted' in filtered.whatsappTemplates[0].whatsapp_accounts, false);
  assert.equal('webhookVerificationToken' in filtered.whatsappTemplates[0].whatsapp_accounts, false);

  // Nested message.conversations strips cross-tenant row and respects crm/leads denial for non-superadmin
  const filteredNonSa = filterBundleByRolePermissions(syntheticRawBundle, 'owner', false, {
    userId: 101,
    userEmail: 'u101@org10.test',
    organizationId: 10,
  });
  assert.equal(filteredNonSa.messages.length, 1);
  assert.equal(filteredNonSa.messages[0].conversations.customerId, null);
  assert.equal(filteredNonSa.messages[0].conversations.leadId, null);

  // Even with isSuperAdmin=true, personal AI chats and notifications stay scoped strictly to userId=101 in org 10
  assert.equal(filtered.aiConversations.length, 1);
  assert.equal(filtered.aiConversations[0].id, 1);
  assert.equal(filtered.notifications.length, 1);
  assert.equal(filtered.notifications[0].id, 1);

  // Nested audit metadata secrets scrubbed
  const parsedMeta = JSON.parse(filtered.auditLogs[0].metadataJson);
  assert.equal(parsedMeta.safe, 'ok');
  assert.equal('token' in parsedMeta, false);
  assert.equal('webhookVerificationToken' in parsedMeta.nested, false);
  assert.equal(parsedMeta.nested.ok, 1);
});
