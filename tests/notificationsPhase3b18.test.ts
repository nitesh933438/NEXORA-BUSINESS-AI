import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceContext, type WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { NotificationCenterView } from '../src/components/modules/NotificationCenterView.tsx';
import { NotificationPreferencesPanel } from '../src/components/modules/notifications/NotificationPreferencesPanel.tsx';
import { NotificationAnalyticsPanel } from '../src/components/modules/notifications/NotificationAnalyticsPanel.tsx';
import {
  buildNotificationsCsv,
  classifyNotificationCategory,
  computeNotificationAnalytics,
  filterAndSortNotifications,
  NOTIFICATION_BACKEND_CAPABILITIES,
  paginateNotifications,
  parseNotificationPreferences,
  parseNotificationRecord,
  resolveNotificationPermissions,
  scopeNotificationPreferencesForUserAndOrg,
  scopeNotificationsForUserAndOrg,
  UNSUPPORTED_PREFERENCE_CONTROLS,
  validateNotificationDeepLink,
  validateNotificationPreferenceDraft,
  type NotificationPermissionRecord,
  type RawNotificationPreferenceRecord,
  type RawNotificationRecord,
} from '../src/lib/notificationsModule.ts';
import type { RoleType, WorkspaceBundle } from '../src/types/nexora.ts';

function buildPermissionsForRole(role: RoleType, allowNotifications = true): NotificationPermissionRecord[] {
  const modules = [
    'overview',
    'ai-assistant',
    'crm',
    'leads',
    'sales-orders',
    'products-inventory',
    'quotations-invoices',
    'income-expenses',
    'employees-hr',
    'attendance',
    'projects-tasks',
    'marketing-campaigns',
    'whatsapp',
    'automation',
    'analytics-reports',
    'team',
    'subscription-billing',
    'notifications',
    'profile-settings',
  ];

  const employeeAllowed = new Set([
    'overview',
    'ai-assistant',
    'crm',
    'leads',
    'sales-orders',
    'products-inventory',
    'attendance',
    'projects-tasks',
    'notifications',
    'profile-settings',
  ]);

  return modules.map((mod) => {
    if (mod === 'notifications') {
      return {
        role,
        moduleKey: mod,
        canView: allowNotifications,
        canCreate: role !== 'employee' && allowNotifications,
        canEdit: role !== 'employee' && allowNotifications,
        canDelete: (role === 'owner' || role === 'admin') && allowNotifications,
      };
    }

    if (role === 'owner' || role === 'admin') {
      return { role, moduleKey: mod, canView: true, canCreate: true, canEdit: true, canDelete: true };
    }
    if (role === 'manager') {
      const restricted = mod === 'subscription-billing';
      return { role, moduleKey: mod, canView: !restricted, canCreate: !restricted, canEdit: !restricted, canDelete: false };
    }
    const allowed = employeeAllowed.has(mod);
    return { role, moduleKey: mod, canView: allowed, canCreate: false, canEdit: false, canDelete: false };
  });
}

function buildFixtureNotifications(): RawNotificationRecord[] {
  return [
    {
      id: 101,
      organizationId: 10,
      userId: 5,
      title: 'Order Status Updated',
      message: 'Order ORD-2026-0042 is now CONFIRMED.',
      isRead: false,
      createdAt: '2026-11-28T09:00:00.000Z',
    },
    {
      id: 102,
      organizationId: 10,
      userId: 5,
      title: 'Payment Received',
      message: 'Received 12500.00 for Invoice INV-2026-0018. Status: PAID.',
      isRead: false,
      createdAt: '2026-11-27T14:30:00.000Z',
    },
    {
      id: 103,
      organizationId: 10,
      userId: 5,
      title: 'Leave Request Approved',
      message: "Aarav Sharma's leave request (2026-12-01 to 2026-12-02) was approved.",
      isRead: true,
      createdAt: '2026-11-26T10:15:00.000Z',
    },
    {
      id: 104,
      organizationId: 10,
      userId: null, // Workspace-wide broadcast
      title: 'Workspace Provisioned',
      message: 'Nexora Retail is isolated and ready with role-based access controls enabled.',
      isRead: true,
      createdAt: '2026-11-20T08:00:00.000Z',
    },
    {
      id: 105,
      organizationId: 10,
      userId: 99, // User B's private notification (MUST be hidden from User 5)
      title: 'Private Payroll Adjustment',
      message: 'Confidential salary revision notice for another user.',
      isRead: false,
      createdAt: '2026-11-28T10:00:00.000Z',
    },
    {
      id: 106,
      organizationId: 20, // Foreign org (MUST be hidden from Org 10)
      userId: 5,
      title: 'Foreign Tenant Invoice Alert',
      message: 'Invoice INV-9999 overdue in Org 20.',
      isRead: false,
      createdAt: '2026-11-28T10:05:00.000Z',
    },
  ];
}

function buildWorkspaceBundle(
  permissions: NotificationPermissionRecord[],
  role: RoleType,
  notifications: RawNotificationRecord[],
  notificationPreferences: RawNotificationPreferenceRecord[] = []
): WorkspaceBundle {
  return {
    organization: {
      id: 10,
      name: 'Nexora Retail Pvt Ltd',
      slug: 'nexora-retail',
      industry: 'Retail',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      tier: 'Growth',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    effectiveRole: role,
    customers: [],
    leads: [],
    products: [],
    inventoryTransactions: [],
    orders: [],
    orderItems: [],
    quotations: [],
    quotationItems: [],
    invoices: [],
    invoiceItems: [],
    payments: [],
    expenses: [],
    employees: [],
    departments: [],
    employeeDocuments: [],
    shifts: [],
    attendance: [],
    attendanceBreaks: [],
    leaveTypes: [],
    leaveApplications: [],
    holidays: [],
    projects: [],
    projectMembers: [],
    tasks: [],
    taskComments: [],
    taskAttachments: [],
    taskDependencies: [],
    campaigns: [],
    automationWorkflows: [],
    notifications,
    notificationPreferences,
    subscriptions: [],
    auditLogs: [],
    permissions,
    members: [],
    invitations: [],
  };
}

function renderNotificationCenter(opts: {
  role: RoleType;
  permissions: NotificationPermissionRecord[];
  notifications?: RawNotificationRecord[];
  preferences?: RawNotificationPreferenceRecord[];
  userId?: number;
  loading?: boolean;
  error?: string | null;
  bundleNull?: boolean;
}): string {
  const wsBundle = opts.bundleNull
    ? null
    : buildWorkspaceBundle(
        opts.permissions,
        opts.role,
        opts.notifications ?? [],
        opts.preferences ?? []
      );

  const ctxValue: WorkspaceContextValue = {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'notifications',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: null,
    userProfile: {
      id: opts.userId ?? 5,
      uid: 'uid-user-5',
      email: 'owner@nexora-retail.in',
      fullName: 'Priya Nair',
      isSuperAdmin: false,
    },
    workspaces: [],
    activeOrg: wsBundle?.organization ?? null,
    switchOrganization: () => {},
    actualRole: opts.role,
    effectiveRole: opts.role,
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle: wsBundle,
    loading: Boolean(opts.loading),
    error: opts.error ?? null,
    sampleMode: false,
    setSampleMode: () => {},
    refreshWorkspace: async () => {},
    signInWithGoogle: async () => {},
    signInWithEmail: async () => {},
    registerWithEmail: async () => {},
    sendPasswordReset: async () => {},
    enterWorkspaceSandbox: async () => {},
    logoutWorkspace: async () => {},
    createOrganization: async () => {},
    createRecord: async () => {},
    updateOrgSettings: async () => {},
    apiRequest: async () => ({}) as any,
    joinWorkspaceWithToken: async () => {},
    formatCurrency: (val) => `₹${Number(val || 0).toFixed(2)}`,
  };

  return renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctxValue },
      React.createElement(NotificationCenterView)
    )
  );
}

test('1. Notification parsing and category mapping cover all 10 business categories', () => {
  const cases: Array<{ input: Parameters<typeof classifyNotificationCategory>[0]; expected: string }> = [
    { input: { title: 'Order Status Updated', message: 'Order ORD-101 is now SHIPPED.' }, expected: 'sales_orders' },
    { input: { title: 'New Lead Assigned', message: 'Follow-up due for enterprise lead.' }, expected: 'crm_leads' },
    { input: { title: 'Payment Received', message: 'Received 5000.00 for Invoice INV-202.' }, expected: 'finance_payments' },
    { input: { title: 'Employee Onboarding', message: 'HR team welcome checklist created.' }, expected: 'employees_hr' },
    { input: { title: 'Leave Request Submitted', message: 'Pending manager approval.' }, expected: 'attendance_leave' },
    { input: { title: 'Task Deadline Approaching', message: 'Project milestone due tomorrow.' }, expected: 'projects_tasks' },
    { input: { title: 'Campaign Result Summary', message: 'Audience segment broadcast finished.' }, expected: 'marketing' },
    { input: { title: 'Inbound WhatsApp Message', message: 'Customer replied in conversation.' }, expected: 'whatsapp' },
    { input: { type: 'automation', title: 'Workflow Triggered', message: 'Scheduled reminder executed.' }, expected: 'ai_automation' },
    { input: { title: 'Workspace Provisioned', message: 'Role-based access controls enabled.' }, expected: 'system_security' },
  ];

  for (const c of cases) {
    const res = classifyNotificationCategory(c.input);
    assert.equal(res.category, c.expected, `Expected ${c.expected} for ${c.input.title}`);
  }
});

test('2. Unknown and malformed notification types display safely without crashing', () => {
  const unknown = parseNotificationRecord({
    id: 500,
    organizationId: 10,
    userId: 5,
    type: 'mystery_custom_signal_v9',
    title: '  \u0000Custom Signal  ',
    message: '',
    isRead: undefined,
    createdAt: 'not-a-valid-date',
    priority: 'weird-priority',
  });

  assert.ok(unknown);
  assert.equal(unknown.category, 'general');
  assert.equal(unknown.categoryLabel, 'General');
  assert.equal(unknown.title, 'Custom Signal');
  assert.equal(unknown.message, 'No additional details provided.');
  assert.equal(unknown.isRead, false);
  assert.equal(unknown.createdAt, '');
  assert.equal(unknown.timestampMs, 0);
  assert.equal(unknown.priority, null);

  // Invalid IDs return null cleanly
  assert.equal(parseNotificationRecord({ id: null, organizationId: 10, title: 'Bad' }), null);
  assert.equal(parseNotificationRecord({ id: -1, organizationId: 10, title: 'Bad' }), null);
});

test('3. KPI and analytics calculations compute real counts and suppress trend when <2 days exist', () => {
  const scoped = scopeNotificationsForUserAndOrg(buildFixtureNotifications(), 10, 5);
  const nowMs = Date.parse('2026-11-28T12:00:00.000Z');
  const summary = computeNotificationAnalytics(scoped, nowMs);

  // Fixture has 4 notifications visible to User 5 in Org 10 (101, 102, 103, 104)
  assert.equal(summary.total, 4);
  assert.equal(summary.unread, 2);
  assert.equal(summary.read, 2);
  assert.equal(summary.readRatePercent, 50);
  assert.equal(summary.recent24hCount, 2); // 101 (3h ago) and 102 (21.5h ago)
  assert.equal(summary.recent7dCount, 3); // 101, 102, 103 (104 is 8 days ago)
  assert.equal(summary.activeCategoriesCount, 4);
  assert.equal(summary.hasSufficientTrendData, true);
  assert.equal(summary.dailyTrend.length, 4);

  // Single-day dataset must NOT fabricate multi-day trend data
  const singleDay = computeNotificationAnalytics(scoped.slice(0, 1), nowMs);
  assert.equal(singleDay.hasSufficientTrendData, false);
  assert.equal(singleDay.dailyTrend.length, 0);
});

test('4. Unread, read, category filtering, search, and sorting work accurately', () => {
  const scoped = scopeNotificationsForUserAndOrg(buildFixtureNotifications(), 10, 5);

  const unreadOnly = filterAndSortNotifications(scoped, {
    status: 'unread',
    category: 'all',
    search: '',
    sortBy: 'newest',
  });
  assert.deepEqual(unreadOnly.map((n) => n.id), [101, 102]);

  const readOnly = filterAndSortNotifications(scoped, {
    status: 'read',
    category: 'all',
    search: '',
    sortBy: 'oldest',
  });
  assert.deepEqual(readOnly.map((n) => n.id), [104, 103]);

  const financeSearch = filterAndSortNotifications(scoped, {
    status: 'all',
    category: 'finance_payments',
    search: 'INV-2026-0018',
    sortBy: 'newest',
  });
  assert.deepEqual(financeSearch.map((n) => n.id), [102]);
  assert.equal(financeSearch[0].relatedRecordLabel, 'INV-2026-0018');

  const titleSorted = filterAndSortNotifications(scoped, {
    status: 'all',
    category: 'all',
    search: '',
    sortBy: 'title_asc',
  });
  assert.deepEqual(
    titleSorted.map((n) => n.title),
    ['Leave Request Approved', 'Order Status Updated', 'Payment Received', 'Workspace Provisioned']
  );

  const unreadFirst = filterAndSortNotifications(scoped, {
    status: 'all',
    category: 'all',
    search: '',
    sortBy: 'unread_first',
  });
  assert.equal(unreadFirst[0].isRead, false);
  assert.equal(unreadFirst[1].isRead, false);
  assert.equal(unreadFirst[2].isRead, true);
});

test('5. Pagination slices cleanly and clamps out-of-range page numbers', () => {
  const many: RawNotificationRecord[] = Array.from({ length: 23 }, (_, idx) => ({
    id: idx + 1,
    organizationId: 10,
    userId: 5,
    title: `Alert ${idx + 1}`,
    message: `Message ${idx + 1}`,
    isRead: idx % 2 === 0,
    createdAt: new Date(Date.UTC(2026, 10, 1 + (idx % 20), 10, idx)).toISOString(),
  }));

  const scoped = scopeNotificationsForUserAndOrg(many, 10, 5);
  const p1 = paginateNotifications(scoped, 1, 10);
  assert.equal(p1.totalItems, 23);
  assert.equal(p1.totalPages, 3);
  assert.equal(p1.items.length, 10);
  assert.equal(p1.currentPage, 1);

  const p3 = paginateNotifications(scoped, 99, 10);
  assert.equal(p3.currentPage, 3);
  assert.equal(p3.items.length, 3);

  const pZero = paginateNotifications(scoped, -5, 10);
  assert.equal(pZero.currentPage, 1);
});

test('6. Verified backend capability guards match implemented notification lifecycle endpoints and non-live push boundaries', () => {
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canList, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canReadPreferences, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canMarkRead, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canMarkUnread, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canMarkAllRead, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canDeleteDismiss, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canBulkDismiss, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canSavePreferences, true);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.canRetryDelivery, false);
  assert.equal(NOTIFICATION_BACKEND_CAPABILITIES.realtimeMode, 'manual_refresh');
});

test('7. Deep-link validation enforces safe internal routes and blocks unauthorized modules and XSS URLs', () => {
  const employeePerms = resolveNotificationPermissions(buildPermissionsForRole('employee'), 'employee', false);
  const ownerPerms = resolveNotificationPermissions(buildPermissionsForRole('owner'), 'owner', false);

  // Valid module permitted for employee (sales-orders)
  const orderNotif = parseNotificationRecord({
    id: 1,
    organizationId: 10,
    userId: 5,
    title: 'Order Status Updated',
    message: 'Order ORD-100 confirmed.',
    isRead: false,
    createdAt: '2026-11-28T09:00:00.000Z',
  })!;
  const employeeOrderLink = validateNotificationDeepLink(orderNotif, employeePerms);
  assert.equal(employeeOrderLink.allowed, true);
  assert.equal(employeeOrderLink.targetModule, 'sales-orders');

  // Restricted module for employee (quotations-invoices) MUST be blocked
  const invoiceNotif = parseNotificationRecord({
    id: 2,
    organizationId: 10,
    userId: 5,
    title: 'Payment Received',
    message: 'Received 500 for Invoice INV-100.',
    isRead: false,
    createdAt: '2026-11-28T09:00:00.000Z',
  })!;
  const employeeInvLink = validateNotificationDeepLink(invoiceNotif, employeePerms);
  assert.equal(employeeInvLink.allowed, false);
  assert.equal(employeeInvLink.targetModule, null);
  assert.ok(employeeInvLink.reason?.includes('Access restricted'));

  const ownerInvLink = validateNotificationDeepLink(invoiceNotif, ownerPerms);
  assert.equal(ownerInvLink.allowed, true);
  assert.equal(ownerInvLink.targetModule, 'quotations-invoices');

  // Unsafe URLs (javascript:, data:, https://evil.com, protocol-relative //, path traversal) MUST be rejected
  const unsafeUrls = [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://evil.example.com/phish',
    '//evil.example.com/crm',
    '/app/../super-admin',
    '/app/non-existent-module',
  ];
  for (const url of unsafeUrls) {
    const n = parseNotificationRecord({
      id: 3,
      organizationId: 10,
      userId: 5,
      title: 'Test',
      message: 'Test',
      actionUrl: url,
      createdAt: '2026-11-28T09:00:00.000Z',
    })!;
    const link = validateNotificationDeepLink(n, ownerPerms);
    assert.equal(link.allowed, false, `Expected unsafe URL "${url}" to be blocked`);
    assert.equal(link.targetModule, null);
  }
});

test('8. Fail-closed RBAC denies access when permissions are empty or notifications:view is false', () => {
  const emptyPerms = resolveNotificationPermissions([], 'owner', false);
  assert.equal(emptyPerms.canView, false);
  assert.equal(emptyPerms.canExport, false);

  const nullPerms = resolveNotificationPermissions(null, 'admin', false);
  assert.equal(nullPerms.canView, false);

  const deniedEmployee = resolveNotificationPermissions(
    buildPermissionsForRole('employee', false),
    'employee',
    false
  );
  assert.equal(deniedEmployee.canView, false);

  const allowedEmployee = resolveNotificationPermissions(
    buildPermissionsForRole('employee', true),
    'employee',
    false
  );
  assert.equal(allowedEmployee.canView, true);
  assert.equal(allowedEmployee.canManage, false);
});

test('9. Strict user isolation and tenant/workspace isolation prevent cross-user and cross-org leakage', () => {
  const raw = buildFixtureNotifications();

  // User 5 in Org 10 sees only Org 10 notifications for User 5 or workspace-wide (null)
  const user5Org10 = scopeNotificationsForUserAndOrg(raw, 10, 5);
  assert.deepEqual(user5Org10.map((n) => n.id), [101, 102, 103, 104]);
  assert.equal(user5Org10.some((n) => n.id === 105), false, 'User B private alert leaked to User A');
  assert.equal(user5Org10.some((n) => n.id === 106), false, 'Org 20 alert leaked to Org 10');

  // User 99 in Org 10 sees User 99's private alert + workspace broadcast (104), NEVER User 5's alerts
  const user99Org10 = scopeNotificationsForUserAndOrg(raw, 10, 99);
  assert.deepEqual(user99Org10.map((n) => n.id), [105, 104]);

  // Switching workspace to Org 20 for User 5 returns only Org 20 alert (106)
  const user5Org20 = scopeNotificationsForUserAndOrg(raw, 20, 5);
  assert.deepEqual(user5Org20.map((n) => n.id), [106]);

  // Missing userId or orgId fails closed to []
  assert.deepEqual(scopeNotificationsForUserAndOrg(raw, 10, null), []);
  assert.deepEqual(scopeNotificationsForUserAndOrg(raw, null, 5), []);

  // Preferences user + tenant isolation
  const rawPrefs: RawNotificationPreferenceRecord[] = [
    { id: 1, organizationId: 10, userId: 5, notificationType: 'sales_order', channel: 'in_app', isEnabled: false },
    { id: 2, organizationId: 10, userId: 99, notificationType: 'sales_order', channel: 'in_app', isEnabled: true },
    { id: 3, organizationId: 20, userId: 5, notificationType: 'invoice', channel: 'email', isEnabled: true },
  ];
  const scopedPrefs = scopeNotificationPreferencesForUserAndOrg(rawPrefs, 10, 5);
  assert.equal(scopedPrefs.length, 1);
  assert.equal(scopedPrefs[0].id, 1);
});

test('10. Preference parsing reflects persisted DB overrides and validates preference drafts', () => {
  const scopedPrefs: RawNotificationPreferenceRecord[] = [
    { id: 1, organizationId: 10, userId: 5, notificationType: 'sales_order', channel: 'in_app', isEnabled: false },
    { id: 2, organizationId: 10, userId: 5, notificationType: 'invoice', channel: 'email', isEnabled: true },
    { id: 3, organizationId: 10, userId: 5, notificationType: 'custom_legacy_alert', channel: 'in_app', isEnabled: true },
  ];

  const parsed = parseNotificationPreferences(scopedPrefs);
  assert.equal(parsed.persistedCount, 3);
  assert.equal(parsed.unknownPersistedRows.length, 1);

  const salesOrderRow = parsed.rows.find((r) => r.typeKey === 'sales_order')!;
  assert.equal(salesOrderRow.inAppPersisted, true);
  assert.equal(salesOrderRow.inAppEnabled, false);
  assert.equal(salesOrderRow.emailPersisted, false);
  assert.equal(salesOrderRow.emailEnabled, false);

  const invoiceRow = parsed.rows.find((r) => r.typeKey === 'invoice')!;
  assert.equal(invoiceRow.inAppPersisted, false);
  assert.equal(invoiceRow.inAppEnabled, true); // default true per sendSystemNotificationWorkflow
  assert.equal(invoiceRow.emailPersisted, true);
  assert.equal(invoiceRow.emailEnabled, true);

  // Validation checks
  assert.equal(
    validateNotificationPreferenceDraft({ notificationType: 'sales_order', channel: 'in_app', isEnabled: true }).valid,
    true
  );
  const badChannel = validateNotificationPreferenceDraft({
    notificationType: 'sales_order',
    channel: 'whatsapp',
    isEnabled: true,
  });
  assert.equal(badChannel.valid, false);
  assert.ok(badChannel.errors.some((e) => e.includes('in_app')));

  assert.ok(UNSUPPORTED_PREFERENCE_CONTROLS.length >= 4);
});

test('11. CSV export neutralizes spreadsheet formula injection', () => {
  const malicious = scopeNotificationsForUserAndOrg(
    [
      {
        id: 777,
        organizationId: 10,
        userId: 5,
        title: '=HYPERLINK("http://evil.test","Click")',
        message: '+cmd|\' /C calc\'!A0',
        isRead: false,
        createdAt: '2026-11-28T09:00:00.000Z',
      },
    ],
    10,
    5
  );

  const csv = buildNotificationsCsv(malicious, '@EvilOrg');
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(csv.includes("'+cmd"));
  assert.ok(csv.includes("'@EvilOrg"));
});

test('12. Header notification integration uses workspace/user scoping and live mark-read endpoints', () => {
  const appShellSource = fs
    .readFileSync(path.resolve(process.cwd(), 'src/components/AppShell.tsx'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  // Must use strict user+org scoping and fail-closed permissions in header
  assert.ok(appShellSource.includes('scopeNotificationsForUserAndOrg('));
  assert.ok(appShellSource.includes('resolveNotificationPermissions('));
  assert.ok(appShellSource.includes('validateNotificationDeepLink('));

  // Must close popover on activeOrg?.id workspace switch
  assert.ok(appShellSource.includes('setNotificationsOpen(false);\n  }, [activeOrg?.id])'));

  // Must wire live mark-all-read and personal click mark-read endpoints
  assert.ok(appShellSource.includes('/notifications/mark-all-read'));
  assert.ok(appShellSource.includes('/notifications/${notif.id}/read'));

  // Must NOT claim real-time push when only manual refresh exists
  assert.equal(appShellSource.includes('Real-time billing, inventory, and workflow alerts'), false);
});

test('13. SSR rendering handles restricted, loading, error, empty, populated, and XSS payloads safely', () => {
  // Restricted role
  const deniedHtml = renderNotificationCenter({
    role: 'employee',
    permissions: buildPermissionsForRole('employee', false),
    notifications: buildFixtureNotifications(),
  });
  assert.ok(deniedHtml.includes('Access Restricted'));
  assert.equal(deniedHtml.includes('Order Status Updated'), false);

  // Loading state
  const loadingHtml = renderNotificationCenter({
    role: 'owner',
    permissions: buildPermissionsForRole('owner'),
    loading: true,
    bundleNull: true,
  });
  assert.ok(loadingHtml.includes('nx-skeleton') && loadingHtml.includes('role="status"'));

  // Error state
  const errorHtml = renderNotificationCenter({
    role: 'owner',
    permissions: buildPermissionsForRole('owner'),
    error: 'Connection interrupted while syncing workspace.',
    bundleNull: true,
  });
  assert.ok(errorHtml.includes('Unable to Load Notifications'));

  // Empty state
  const emptyHtml = renderNotificationCenter({
    role: 'owner',
    permissions: buildPermissionsForRole('owner'),
    notifications: [],
  });
  assert.ok(emptyHtml.includes('No notifications yet'));

  // Populated state with XSS payload MUST escape HTML and hide User B / Org 20 records
  const populatedHtml = renderNotificationCenter({
    role: 'owner',
    permissions: buildPermissionsForRole('owner'),
    notifications: [
      ...buildFixtureNotifications(),
      {
        id: 200,
        organizationId: 10,
        userId: 5,
        title: '<script>alert("xss")</script> Alert',
        message: '<img src=x onerror=alert(1)> payload',
        isRead: false,
        createdAt: '2026-11-28T11:00:00.000Z',
      },
    ],
  });
  assert.ok(populatedHtml.includes('Order Status Updated'));
  assert.equal(populatedHtml.includes('Private Payroll Adjustment'), false);
  assert.equal(populatedHtml.includes('Foreign Tenant Invoice Alert'), false);
  assert.equal(populatedHtml.includes('<script>alert("xss")</script>'), false);
  assert.ok(populatedHtml.includes('&lt;script&gt;'));

  // Preferences & Analytics sub-panels render cleanly
  const prefsHtml = renderToStaticMarkup(
    React.createElement(NotificationPreferencesPanel, {
      rows: parseNotificationPreferences([]).rows,
      persistedCount: 0,
      unknownPersistedRows: [],
      workspaceName: 'Nexora Retail',
      userEmail: 'owner@nexora-retail.in',
    })
  );
  assert.ok(prefsHtml.includes('Personal Notification Preferences'));
  assert.ok(prefsHtml.includes('Unavailable Channel &amp; Scheduling Controls'));

  const analyticsHtml = renderToStaticMarkup(
    React.createElement(NotificationAnalyticsPanel, {
      analytics: computeNotificationAnalytics(scopeNotificationsForUserAndOrg(buildFixtureNotifications(), 10, 5)),
      recentNotifications: scopeNotificationsForUserAndOrg(buildFixtureNotifications(), 10, 5),
      onSelectNotification: () => {},
    })
  );
  assert.ok(analyticsHtml.includes('Category Breakdown'));
});

test('14. UI hygiene and security scan across all Notification Center files', () => {
  const files = [
    'src/lib/notificationsModule.ts',
    'src/components/modules/NotificationCenterView.tsx',
    'src/components/modules/notifications/NotificationHelpers.tsx',
    'src/components/modules/notifications/NotificationDetailDrawer.tsx',
    'src/components/modules/notifications/NotificationPreferencesPanel.tsx',
    'src/components/modules/notifications/NotificationAnalyticsPanel.tsx',
  ];

  for (const relPath of files) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.equal(content.includes('dangerouslySetInnerHTML'), false, `${relPath} uses dangerouslySetInnerHTML`);
    assert.equal(content.includes('innerHTML'), false, `${relPath} uses innerHTML`);
    assert.equal(content.includes('window.alert('), false, `${relPath} uses window.alert`);
    assert.equal(content.includes('window.confirm('), false, `${relPath} uses window.confirm`);
    assert.equal(content.includes('window.open('), false, `${relPath} uses window.open`);
    assert.equal(content.includes('Sparkles'), false, `${relPath} uses banned Sparkles icon`);
    assert.equal(content.includes('border-l-4'), false, `${relPath} uses banned border-l-4 accent`);
    assert.equal(content.includes('animate-ping'), false, `${relPath} uses banned animate-ping`);
    assert.equal(content.includes('/notifications/read-all'), false, `${relPath} references non-existent read-all API`);
  }
});
