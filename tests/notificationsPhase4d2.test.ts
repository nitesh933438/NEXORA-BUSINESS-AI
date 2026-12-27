import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { sendSystemNotificationWorkflow } from '../src/db/phase6Workflows.ts';
import { assertNoForbiddenNotificationPayloadFields } from '../src/db/notificationsWorkflows.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  notificationPreferences,
  notifications,
  organizationMemberships,
  organizations,
  rolesPermissions,
  subscriptions,
  users,
} from '../src/db/schema.ts';

let server: Server;
let baseUrl = '';

const TOKENS = {
  ownerA: 'phase4d2-owner-a-token',
  empA1: 'phase4d2-emp-a1-token',
  empA2: 'phase4d2-emp-a2-token',
  superAdminA: 'phase4d2-superadmin-a-token',
  ownerB: 'phase4d2-owner-b-token',
} as const;

const TEST_USERS: Record<
  string,
  { uid: string; email: string; email_verified: boolean; name: string }
> = {
  [TOKENS.ownerA]: {
    uid: 'phase4d2-owner-a-uid',
    email: 'owner.a@nexora-phase4d2.test',
    email_verified: true,
    name: 'Phase4D2 Owner A',
  },
  [TOKENS.empA1]: {
    uid: 'phase4d2-emp-a1-uid',
    email: 'emp1.a@nexora-phase4d2.test',
    email_verified: true,
    name: 'Phase4D2 Employee One',
  },
  [TOKENS.empA2]: {
    uid: 'phase4d2-emp-a2-uid',
    email: 'emp2.a@nexora-phase4d2.test',
    email_verified: true,
    name: 'Phase4D2 Employee Two',
  },
  [TOKENS.superAdminA]: {
    uid: 'phase4d2-superadmin-a-uid',
    email: 'superadmin.a@nexora-phase4d2.test',
    email_verified: true,
    name: 'Phase4D2 Super Admin',
  },
  [TOKENS.ownerB]: {
    uid: 'phase4d2-owner-b-uid',
    email: 'owner.b@nexora-phase4d2.test',
    email_verified: true,
    name: 'Phase4D2 Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAUserId = 0;
let empA1UserId = 0;
let empA2UserId = 0;
let superAdminAUserId = 0;
let ownerBUserId = 0;

// Seeded notification IDs
let emp1UnreadOrderId = 0;
let emp1UnreadInvoiceId = 0;
let emp1ReadAutomationId = 0;
let emp1DismissTargetId = 0;
let emp1BulkId1 = 0;
let emp1BulkId2 = 0;
let emp2PrivateId = 0;
let broadcastAllowedId = 0;
let broadcastRestrictedBillingId = 0;
let orgBPrivateId = 0;

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function apiJson<T = any>(
  pathUrl: string,
  options: { method?: string; token?: string; body?: any } = {}
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method: options.method || 'GET',
    headers: options.token
      ? authHeaders(options.token)
      : { 'Content-Type': 'application/json' },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

before(async () => {
  process.env.NODE_ENV = 'test';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_USERS[token];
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

  // Bootstrap Org A (Owner A) & Org B (Owner B)
  const meOwnerA = await apiJson('/api/me', { token: TOKENS.ownerA });
  assert.equal(meOwnerA.status, 200);
  orgAId = meOwnerA.data.workspaces[0].organization.id;
  ownerAUserId = meOwnerA.data.user.id;

  const meOwnerB = await apiJson('/api/me', { token: TOKENS.ownerB });
  assert.equal(meOwnerB.status, 200);
  orgBId = meOwnerB.data.workspaces[0].organization.id;
  ownerBUserId = meOwnerB.data.user.id;

  // Bootstrap Employee 1, Employee 2, and SuperAdmin (admin in Org A)
  for (const [token, role] of [
    [TOKENS.empA1, 'employee'],
    [TOKENS.empA2, 'employee'],
    [TOKENS.superAdminA, 'admin'],
  ] as const) {
    const res = await apiJson('/api/me', { token });
    assert.equal(res.status, 200);
    const uid = res.data.user.id;
    if (token === TOKENS.empA1) empA1UserId = uid;
    if (token === TOKENS.empA2) empA2UserId = uid;
    if (token === TOKENS.superAdminA) {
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

  // Seed deterministic test notifications in Org A and Org B
  const now = Date.now();
  const inserted = await db
    .insert(notifications)
    .values([
      {
        organizationId: orgAId,
        userId: empA1UserId,
        title: 'Order Status Updated',
        message: 'Order ORD-2026-4410 is now CONFIRMED.',
        isRead: false,
        createdAt: new Date(now - 60_000),
      },
      {
        organizationId: orgAId,
        userId: empA1UserId,
        title: 'Payment Received',
        message: 'Received 18000.00 for Invoice INV-2026-8820.',
        isRead: false,
        createdAt: new Date(now - 120_000),
      },
      {
        organizationId: orgAId,
        userId: empA1UserId,
        title: 'Automation Rule Executed',
        message: 'Scheduled reminder automation rule completed cleanly.',
        isRead: true,
        createdAt: new Date(now - 180_000),
      },
      {
        organizationId: orgAId,
        userId: empA1UserId,
        title: 'Order Draft Follow-up',
        message: 'Personal alert queued for dismissal test.',
        isRead: false,
        createdAt: new Date(now - 240_000),
      },
      {
        organizationId: orgAId,
        userId: empA1UserId,
        title: 'Bulk Cleanup One',
        message: 'First item for atomic bulk dismiss test.',
        isRead: true,
        createdAt: new Date(now - 300_000),
      },
      {
        organizationId: orgAId,
        userId: empA1UserId,
        title: 'Bulk Cleanup Two',
        message: 'Second item for atomic bulk dismiss test.',
        isRead: false,
        createdAt: new Date(now - 360_000),
      },
      {
        organizationId: orgAId,
        userId: empA2UserId,
        title: 'Private Emp2 Salary Alert',
        message: 'Confidential alert belonging only to Employee Two.',
        isRead: false,
        createdAt: new Date(now - 30_000),
      },
      {
        organizationId: orgAId,
        userId: null, // Workspace-wide general broadcast (visible to employee)
        title: 'Workspace Provisioned',
        message: 'Nexora Retail workspace security controls are active.',
        isRead: false,
        createdAt: new Date(now - 420_000),
      },
      {
        organizationId: orgAId,
        userId: null, // Workspace-wide billing broadcast (restricted from employee)
        title: 'Subscription Billing Renewal Notice',
        message: 'Razorpay subscription billing renewal notice for workspace plan.',
        isRead: false,
        createdAt: new Date(now - 480_000),
      },
      {
        organizationId: orgBId,
        userId: ownerBUserId,
        title: 'Org B Private Invoice',
        message: 'Foreign workspace notification INV-ORG-B-999.',
        isRead: false,
        createdAt: new Date(now - 15_000),
      },
    ])
    .returning();

  emp1UnreadOrderId = inserted[0].id;
  emp1UnreadInvoiceId = inserted[1].id;
  emp1ReadAutomationId = inserted[2].id;
  emp1DismissTargetId = inserted[3].id;
  emp1BulkId1 = inserted[4].id;
  emp1BulkId2 = inserted[5].id;
  emp2PrivateId = inserted[6].id;
  broadcastAllowedId = inserted[7].id;
  broadcastRestrictedBillingId = inserted[8].id;
  orgBPrivateId = inserted[9].id;
});

after(async () => {
  const createdUserIds = [
    ownerAUserId,
    empA1UserId,
    empA2UserId,
    superAdminAUserId,
    ownerBUserId,
  ].filter((id) => id > 0);
  const createdOrgIds = [orgAId, orgBId].filter((id) => id > 0);

  // Also clean up any auto-created orgs for test users
  if (createdUserIds.length > 0) {
    const memberships = await db
      .select({ orgId: organizationMemberships.organizationId })
      .from(organizationMemberships)
      .where(inArray(organizationMemberships.userId, createdUserIds));
    for (const m of memberships) {
      if (!createdOrgIds.includes(m.orgId)) {
        createdOrgIds.push(m.orgId);
      }
    }
  }

  if (createdOrgIds.length > 0) {
    await db
      .delete(notificationPreferences)
      .where(inArray(notificationPreferences.organizationId, createdOrgIds));
    await db.delete(notifications).where(inArray(notifications.organizationId, createdOrgIds));
    await db.delete(auditLogs).where(inArray(auditLogs.organizationId, createdOrgIds));
    await db
      .delete(rolesPermissions)
      .where(inArray(rolesPermissions.organizationId, createdOrgIds));
    await db.delete(subscriptions).where(inArray(subscriptions.organizationId, createdOrgIds));
    await db
      .delete(organizationMemberships)
      .where(inArray(organizationMemberships.organizationId, createdOrgIds));
    await db.delete(organizations).where(inArray(organizations.id, createdOrgIds));
  }

  if (createdUserIds.length > 0) {
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }

  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Unauthenticated requests to all notification endpoints are rejected with 401', async () => {
  const endpoints: Array<[string, string, any?]> = [
    ['GET', `/api/organizations/${orgAId}/notifications`],
    ['GET', `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}`],
    ['PATCH', `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}/read`, {}],
    ['PATCH', `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}/unread`, {}],
    ['POST', `/api/organizations/${orgAId}/notifications/mark-all-read`, {}],
    ['DELETE', `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}`],
    ['POST', `/api/organizations/${orgAId}/notifications/bulk-dismiss`, { notificationIds: [emp1UnreadOrderId] }],
    ['GET', `/api/organizations/${orgAId}/notifications/preferences`],
    ['PUT', `/api/organizations/${orgAId}/notifications/preferences`, { notificationType: 'sales_order', channel: 'in_app', isEnabled: true }],
  ];

  for (const [method, url, body] of endpoints) {
    const res = await apiJson(url, { method, body });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${url}`);
  }
});

test('2. List notifications supports pagination, filters, search, sorting, and rejects invalid query bounds', async () => {
  const listRes = await apiJson(`/api/organizations/${orgAId}/notifications?page=1&limit=2`, {
    token: TOKENS.empA1,
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.page, 1);
  assert.equal(listRes.data.limit, 2);
  assert.equal(listRes.data.notifications.length, 2);
  // emp1 has 6 personal notifications + 1 allowed broadcast (broadcastRestrictedBillingId is hidden from employee)
  assert.equal(listRes.data.total, 7);
  assert.equal(listRes.data.totalPages, 4);
  assert.equal(listRes.data.summary.personalTotal, 6);
  assert.equal(listRes.data.summary.broadcastTotal, 1);

  // Filter unread + category finance_payments
  const financeUnread = await apiJson(
    `/api/organizations/${orgAId}/notifications?status=unread&category=finance_payments&search=INV-2026-8820`,
    { token: TOKENS.empA1 }
  );
  assert.equal(financeUnread.status, 200);
  assert.equal(financeUnread.data.notifications.length, 1);
  assert.equal(financeUnread.data.notifications[0].id, emp1UnreadInvoiceId);

  // Type filter + sortBy title_asc
  const sortedRes = await apiJson(
    `/api/organizations/${orgAId}/notifications?sortBy=title_asc&limit=10`,
    { token: TOKENS.empA1 }
  );
  assert.equal(sortedRes.status, 200);
  const titles: string[] = sortedRes.data.notifications.map((n: any) => n.title);
  const sortedTitles = [...titles].sort((a, b) => a.localeCompare(b));
  assert.deepEqual(titles, sortedTitles);

  // Reject out-of-range pagination & invalid filters
  for (const badQuery of [
    'limit=101',
    'limit=0',
    'page=0',
    'page=abc',
    'status=archived',
    'category=nonexistent_cat',
    'sortBy=random_order',
  ]) {
    const badRes = await apiJson(`/api/organizations/${orgAId}/notifications?${badQuery}`, {
      token: TOKENS.empA1,
    });
    assert.equal(badRes.status, 400, `Expected 400 for query '${badQuery}'`);
  }
});

test('3. Personal isolation, Super Admin boundary, and cross-tenant isolation prevent cross-user and cross-org access', async () => {
  // Employee 1 list NEVER sees Employee 2 private notification or Org B notification
  const emp1List = await apiJson(`/api/organizations/${orgAId}/notifications?limit=100`, {
    token: TOKENS.empA1,
  });
  assert.equal(emp1List.status, 200);
  const emp1Ids = new Set(emp1List.data.notifications.map((n: any) => n.id));
  assert.equal(emp1Ids.has(emp2PrivateId), false);
  assert.equal(emp1Ids.has(orgBPrivateId), false);

  // Employee 1 CANNOT view, mark read, mark unread, or dismiss Employee 2's private notification
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}`, { token: TOKENS.empA1 })).status,
    403
  );
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}/read`, { method: 'PATCH', token: TOKENS.empA1, body: {} })).status,
    403
  );
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}/unread`, { method: 'PATCH', token: TOKENS.empA1, body: {} })).status,
    403
  );
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}`, { method: 'DELETE', token: TOKENS.empA1 })).status,
    403
  );

  // Even Workspace Owner & Platform Super Admin CANNOT view or mutate Employee 2's private notifications
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}`, { token: TOKENS.ownerA })).status,
    403
  );
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}`, { token: TOKENS.superAdminA })).status,
    403
  );
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${emp2PrivateId}/read`, { method: 'PATCH', token: TOKENS.superAdminA, body: {} })).status,
    403
  );

  // Cross-tenant: Employee 1 (non-member of Org B) receives 403 on Org B routes
  assert.equal(
    (await apiJson(`/api/organizations/${orgBId}/notifications`, { token: TOKENS.empA1 })).status,
    403
  );
  // Querying Org B notification ID under Org A returns 404 (no existence leak)
  assert.equal(
    (await apiJson(`/api/organizations/${orgAId}/notifications/${orgBPrivateId}`, { token: TOKENS.ownerA })).status,
    404
  );
});

test('4. Broadcast RBAC visibility and shared broadcast immutability enforcement', async () => {
  // Restricted subscription-billing broadcast is visible to Owner A, hidden from Employee A1
  const ownerDetail = await apiJson(
    `/api/organizations/${orgAId}/notifications/${broadcastRestrictedBillingId}`,
    { token: TOKENS.ownerA }
  );
  assert.equal(ownerDetail.status, 200);
  assert.equal(ownerDetail.data.notification.scope, 'workspace');
  assert.equal(ownerDetail.data.notification.canMarkRead, false);
  assert.equal(ownerDetail.data.notification.canDismiss, false);

  const empDetail = await apiJson(
    `/api/organizations/${orgAId}/notifications/${broadcastRestrictedBillingId}`,
    { token: TOKENS.empA1 }
  );
  assert.equal(empDetail.status, 403);

  // Allowed overview broadcast IS viewable by Employee A1
  const empAllowedDetail = await apiJson(
    `/api/organizations/${orgAId}/notifications/${broadcastAllowedId}`,
    { token: TOKENS.empA1 }
  );
  assert.equal(empAllowedDetail.status, 200);

  // Broadcast notifications CANNOT be individually marked read, unread, or dismissed (shared single DB row)
  const markReadBroadcast = await apiJson(
    `/api/organizations/${orgAId}/notifications/${broadcastAllowedId}/read`,
    { method: 'PATCH', token: TOKENS.ownerA, body: {} }
  );
  assert.equal(markReadBroadcast.status, 403);
  assert.equal(markReadBroadcast.data.code, 'BROADCAST_MUTATION_UNSUPPORTED');

  const markUnreadBroadcast = await apiJson(
    `/api/organizations/${orgAId}/notifications/${broadcastAllowedId}/unread`,
    { method: 'PATCH', token: TOKENS.ownerA, body: {} }
  );
  assert.equal(markUnreadBroadcast.status, 403);

  const dismissBroadcast = await apiJson(
    `/api/organizations/${orgAId}/notifications/${broadcastAllowedId}`,
    { method: 'DELETE', token: TOKENS.ownerA }
  );
  assert.equal(dismissBroadcast.status, 403);
});

test('5. Mark read, mark unread, idempotency, and accurate unread counters', async () => {
  // Mark unread notification as read
  const firstRead = await apiJson(
    `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}/read`,
    { method: 'PATCH', token: TOKENS.empA1, body: {} }
  );
  assert.equal(firstRead.status, 200);
  assert.equal(firstRead.data.notification.isRead, true);
  assert.equal(firstRead.data.changed, true);

  // Repeat mark read -> idempotent (changed: false)
  const repeatRead = await apiJson(
    `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}/read`,
    { method: 'PATCH', token: TOKENS.empA1, body: {} }
  );
  assert.equal(repeatRead.status, 200);
  assert.equal(repeatRead.data.notification.isRead, true);
  assert.equal(repeatRead.data.changed, false);

  // Mark as unread -> reverts isRead cleanly & restores unread count
  const markUnread = await apiJson(
    `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}/unread`,
    { method: 'PATCH', token: TOKENS.empA1, body: {} }
  );
  assert.equal(markUnread.status, 200);
  assert.equal(markUnread.data.notification.isRead, false);
  assert.equal(markUnread.data.changed, true);

  // Repeat mark unread -> idempotent
  const repeatUnread = await apiJson(
    `/api/organizations/${orgAId}/notifications/${emp1UnreadOrderId}/unread`,
    { method: 'PATCH', token: TOKENS.empA1, body: {} }
  );
  assert.equal(repeatUnread.status, 200);
  assert.equal(repeatUnread.data.changed, false);
});

test('6. Dismiss and atomic bulk-dismiss enforce strict all-or-nothing ownership checks', async () => {
  // Dismiss single personal notification
  const dismissRes = await apiJson(
    `/api/organizations/${orgAId}/notifications/${emp1DismissTargetId}`,
    { method: 'DELETE', token: TOKENS.empA1 }
  );
  assert.equal(dismissRes.status, 200);
  assert.equal(dismissRes.data.dismissedId, emp1DismissTargetId);

  // Confirm deleted in PostgreSQL
  const [deletedCheck] = await db
    .select()
    .from(notifications)
    .where(eq(notifications.id, emp1DismissTargetId));
  assert.equal(deletedCheck, undefined);

  // Mixed-owner bulk dismiss MUST fail atomically with ZERO partial deletions
  const mixedOwnerRes = await apiJson(
    `/api/organizations/${orgAId}/notifications/bulk-dismiss`,
    {
      method: 'POST',
      token: TOKENS.empA1,
      body: { notificationIds: [emp1BulkId1, emp2PrivateId] },
    }
  );
  assert.equal(mixedOwnerRes.status, 403);

  // Verify emp1BulkId1 STILL exists in DB
  const [stillPresent1] = await db
    .select()
    .from(notifications)
    .where(eq(notifications.id, emp1BulkId1));
  assert.ok(stillPresent1, 'Atomic bulk-dismiss must NOT delete owned rows when batch has unauthorized ID');

  // Bulk dismiss containing a broadcast ID MUST fail atomically with ZERO partial deletions
  const mixedBroadcastRes = await apiJson(
    `/api/organizations/${orgAId}/notifications/bulk-dismiss`,
    {
      method: 'POST',
      token: TOKENS.empA1,
      body: { notificationIds: [emp1BulkId1, broadcastAllowedId] },
    }
  );
  assert.equal(mixedBroadcastRes.status, 403);
  assert.equal(mixedBroadcastRes.data.code, 'BROADCAST_MUTATION_UNSUPPORTED');

  // Bulk dismiss containing malformed/oversized IDs rejected with 400
  const invalidIdsRes = await apiJson(
    `/api/organizations/${orgAId}/notifications/bulk-dismiss`,
    {
      method: 'POST',
      token: TOKENS.empA1,
      body: { notificationIds: ['not-an-id'] },
    }
  );
  assert.equal(invalidIdsRes.status, 400);

  // Valid bulk dismiss deletes all specified personal items atomically
  const validBulkRes = await apiJson(
    `/api/organizations/${orgAId}/notifications/bulk-dismiss`,
    {
      method: 'POST',
      token: TOKENS.empA1,
      body: { notificationIds: [emp1BulkId1, emp1BulkId2] },
    }
  );
  assert.equal(validBulkRes.status, 200);
  assert.equal(validBulkRes.data.dismissedCount, 2);

  const remainingBulkRows = await db
    .select()
    .from(notifications)
    .where(inArray(notifications.id, [emp1BulkId1, emp1BulkId2]));
  assert.equal(remainingBulkRows.length, 0);
});

test('7. Mark all read updates only caller personal notifications without touching broadcasts or other users', async () => {
  const markAllRes = await apiJson(`/api/organizations/${orgAId}/notifications/mark-all-read`, {
    method: 'POST',
    token: TOKENS.empA1,
    body: {},
  });
  assert.equal(markAllRes.status, 200);
  assert.equal(markAllRes.data.summary.personalUnread, 0);
  assert.ok(markAllRes.data.updatedCount >= 2); // emp1UnreadOrderId & emp1UnreadInvoiceId

  // Verify Employee 2's private notification & Org-wide broadcast remain UNREAD
  const [emp2Row] = await db
    .select()
    .from(notifications)
    .where(eq(notifications.id, emp2PrivateId));
  assert.equal(emp2Row.isRead, false);

  const [broadcastRow] = await db
    .select()
    .from(notifications)
    .where(eq(notifications.id, broadcastAllowedId));
  assert.equal(broadcastRow.isRead, false);
});

test('8. Notification preferences GET/PUT validate strict allowlist, enforce user isolation, and integrate with sendSystemNotificationWorkflow', async () => {
  // Initial preferences GET returns defaults
  const initPrefs = await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
    token: TOKENS.empA1,
  });
  assert.equal(initPrefs.status, 200);
  assert.equal(initPrefs.data.emailDeliveryActive, false);
  const initOrderRow = initPrefs.data.preferences.find((p: any) => p.typeKey === 'sales_order');
  assert.equal(initOrderRow.inAppEnabled, true);
  assert.equal(initOrderRow.emailEnabled, false);

  // Reject invalid channels, unknown notificationType, non-boolean isEnabled, duplicate entries, and injected fields
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
        method: 'PUT',
        token: TOKENS.empA1,
        body: { notificationType: 'sales_order', channel: 'whatsapp', isEnabled: true },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
        method: 'PUT',
        token: TOKENS.empA1,
        body: { notificationType: 'fake_type_injection', channel: 'in_app', isEnabled: false },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
        method: 'PUT',
        token: TOKENS.empA1,
        body: { notificationType: 'sales_order', channel: 'in_app', isEnabled: 'false' },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
        method: 'PUT',
        token: TOKENS.empA1,
        body: {
          preferences: [
            { notificationType: 'sales_order', channel: 'in_app', isEnabled: false },
            { notificationType: 'sales_order', channel: 'in_app', isEnabled: true },
          ],
        },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
        method: 'PUT',
        token: TOKENS.empA1,
        body: {
          userId: empA2UserId,
          notificationType: 'sales_order',
          channel: 'in_app',
          isEnabled: false,
        },
      })
    ).status,
    400
  );

  // Valid update persists for empA1 and enforces sendSystemNotificationWorkflow suppression
  const saveRes = await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
    method: 'PUT',
    token: TOKENS.empA1,
    body: {
      preferences: [
        { notificationType: 'sales_order', channel: 'in_app', isEnabled: false },
        { notificationType: 'invoice', channel: 'email', isEnabled: true },
      ],
    },
  });
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.data.updatedCount, 2);

  const updatedOrderRow = saveRes.data.preferences.find((p: any) => p.typeKey === 'sales_order');
  assert.equal(updatedOrderRow.inAppEnabled, false);
  assert.equal(updatedOrderRow.inAppPersisted, true);

  const updatedInvoiceRow = saveRes.data.preferences.find((p: any) => p.typeKey === 'invoice');
  assert.equal(updatedInvoiceRow.emailEnabled, true);
  assert.equal(updatedInvoiceRow.emailPersisted, true);

  // Employee 2's preferences MUST remain isolated and untouched
  const emp2Prefs = await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
    token: TOKENS.empA2,
  });
  assert.equal(emp2Prefs.status, 200);
  const emp2OrderRow = emp2Prefs.data.preferences.find((p: any) => p.typeKey === 'sales_order');
  assert.equal(emp2OrderRow.inAppEnabled, true);
  assert.equal(emp2OrderRow.inAppPersisted, false);

  // sendSystemNotificationWorkflow respects persisted sales_order in_app = false for empA1
  const suppressed = await sendSystemNotificationWorkflow(
    orgAId,
    empA1UserId,
    'Suppressed Order Alert',
    'Should not insert when disabled.',
    'sales_order'
  );
  assert.equal(suppressed, null);

  // Re-enable sales_order in_app and verify workflow inserts again
  const reEnableRes = await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
    method: 'PUT',
    token: TOKENS.empA1,
    body: {
      preferences: [{ notificationType: 'sales_order', channel: 'in_app', isEnabled: true }],
    },
  });
  assert.equal(reEnableRes.status, 200);

  const created = await sendSystemNotificationWorkflow(
    orgAId,
    empA1UserId,
    'Re-enabled Order Alert',
    'Order ORD-RE-101 restored.',
    'sales_order'
  );
  assert.ok(created && created.id > 0);
});

test('9. Payload field injection rejected on all notification lifecycle mutation endpoints', async () => {
  // Representative HTTP checks across every mutation route (staying safely under 40 req/min mutationApiLimiter)
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/${emp1ReadAutomationId}/read`, {
        method: 'PATCH',
        token: TOKENS.empA1,
        body: { userId: empA2UserId },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/mark-all-read`, {
        method: 'POST',
        token: TOKENS.empA1,
        body: { organizationId: orgBId },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/bulk-dismiss`, {
        method: 'POST',
        token: TOKENS.empA1,
        body: { notificationIds: [emp1ReadAutomationId], isSuperAdmin: true },
      })
    ).status,
    400
  );
  assert.equal(
    (
      await apiJson(`/api/organizations/${orgAId}/notifications/${emp1ReadAutomationId}`, {
        method: 'DELETE',
        token: TOKENS.empA1,
        body: { role: 'owner' },
      })
    ).status,
    400
  );

  // Exhaustive check of all protected field names via workflow validator
  for (const field of [
    'organizationId',
    'organization_id',
    'orgId',
    'org_id',
    'userId',
    'user_id',
    'actorUserId',
    'role',
    'permissions',
    'isSuperAdmin',
    'is_super_admin',
    'createdAt',
    'updatedAt',
    'id',
  ]) {
    assert.throws(
      () => assertNoForbiddenNotificationPayloadFields({ [field]: 1 }),
      (err: any) => err?.statusCode === 400 && err?.code === 'FORBIDDEN_PAYLOAD_FIELD'
    );
  }
});

test('10. Role RBAC denial enforced when notifications:canView is revoked', async () => {
  // Temporarily revoke notifications:canView for 'employee' in Org A
  await db
    .update(rolesPermissions)
    .set({ canView: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'notifications')
      )
    );

  try {
    assert.equal(
      (await apiJson(`/api/organizations/${orgAId}/notifications`, { token: TOKENS.empA1 })).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/organizations/${orgAId}/notifications/${emp1ReadAutomationId}/read`, {
          method: 'PATCH',
          token: TOKENS.empA1,
          body: {},
        })
      ).status,
      403
    );
    assert.equal(
      (
        await apiJson(`/api/organizations/${orgAId}/notifications/mark-all-read`, {
          method: 'POST',
          token: TOKENS.empA1,
          body: {},
        })
      ).status,
      403
    );
  } finally {
    await db
      .update(rolesPermissions)
      .set({ canView: true })
      .where(
        and(
          eq(rolesPermissions.organizationId, orgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'notifications')
        )
      );
  }
});
