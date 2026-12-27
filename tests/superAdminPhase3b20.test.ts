import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceContext, type WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import {
  SuperAdminControlCenterView,
  type SuperAdminInitialData,
} from '../src/components/modules/SuperAdminControlCenterView.tsx';
import {
  buildEmptyPlanDraft,
  buildOrganizationsDirectoryCsv,
  buildPlanDraftFromExisting,
  buildPlanUpsertPayload,
  buildRedactedAuditLogsCsv,
  computeMonthlyTransactionTrends,
  computePlanDistribution,
  computePlatformUserStats,
  computeSuperAdminRevenueSummary,
  detectDuplicatePlanKey,
  evaluateRefundEligibility,
  evaluateRefundExecutionSafety,
  filterAndSortOrganizations,
  filterAndSortPlatformUsers,
  maskUid,
  normalizeSystemHealthDiagnostics,
  paginateItems,
  redactSensitivePayload,
  redactSensitiveString,
  resolveSuperAdminAuthState,
  sanitizeAuditDetailsPreview,
  SUPER_ADMIN_CAPABILITIES,
  SUPER_ADMIN_SECTIONS,
  type SuperAdminSectionId,
  validatePlanDraft,
  validatePositiveEntityId,
} from '../src/lib/superAdminModule.ts';
import type {
  OrganizationSubscription,
  SaaSPlan,
  SaaSPaymentTransaction,
  SaaSRefundRecord,
  SuperAdminBillingMetrics,
} from '../src/types/billing.ts';
import type {
  LaunchChecklistCategory,
  PlatformMetrics,
  PlatformOrganizationSummary,
  PlatformSecurityAuditLogItem,
  PlatformSettingsPayload,
  PlatformUserSummary,
  SystemHealthStatus,
} from '../src/types/platform.ts';

function buildWorkspaceContext(overrides: Partial<WorkspaceContextValue> = {}): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'super-admin',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: { uid: 'uid-super-admin-001', email: 'superadmin@nexora.ai' } as any,
    userProfile: {
      id: 1,
      uid: 'uid-super-admin-001',
      email: 'superadmin@nexora.ai',
      fullName: 'Platform Admin',
      isSuperAdmin: true,
    },
    workspaces: [],
    activeOrg: null,
    switchOrganization: () => {},
    actualRole: 'owner',
    effectiveRole: 'owner',
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle: null,
    loading: false,
    error: null,
    syncState: 'ready',
    syncErrorDetails: null,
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
    formatCurrency: (v) => `₹${Number(v || 0).toFixed(2)}`,
    ...overrides,
  };
}

function buildSamplePlans(): SaaSPlan[] {
  return [
    {
      id: 1,
      key: 'free',
      name: 'Free',
      description: 'Entry workspace tier',
      monthlyPrice: '0.00',
      annualPrice: '0.00',
      currency: 'INR',
      trialDays: 14,
      maxUsers: 3,
      aiRequestsQuota: 100,
      aiTokensQuota: 100000,
      whatsappMessagesQuota: 100,
      automationExecutionsQuota: 50,
      campaignsQuota: 2,
      storageMbQuota: 512,
      features: ['Core CRM', 'Basic Inventory'],
      isActive: true,
      isPublic: true,
      version: 1,
      sortOrder: 1,
    },
    {
      id: 2,
      key: 'professional',
      name: 'Professional',
      description: 'Multi-department AI operating tier',
      monthlyPrice: '4999.00',
      annualPrice: '49990.00',
      currency: 'INR',
      trialDays: 14,
      maxUsers: 25,
      aiRequestsQuota: 5000,
      aiTokensQuota: 5000000,
      whatsappMessagesQuota: 10000,
      automationExecutionsQuota: 5000,
      campaignsQuota: 50,
      storageMbQuota: 20480,
      features: ['Full ERP', 'AI Automation', 'WhatsApp Hub'],
      isActive: true,
      isPublic: true,
      version: 2,
      sortOrder: 2,
    },
  ];
}

function buildSampleOrganizations(): PlatformOrganizationSummary[] {
  return [
    {
      id: 101,
      name: 'Acme Retail Pvt Ltd',
      slug: 'acme-retail',
      industry: 'Retail',
      currency: 'INR',
      tier: 'Professional',
      isSuspended: false,
      suspendedAt: null,
      suspendedReason: null,
      createdAt: '2026-01-10T10:00:00.000Z',
      memberCount: 14,
      subscriptionPlan: 'Professional',
      subscriptionStatus: 'active',
      aiRequestsUsed: 1200,
      aiRequestsQuota: 5000,
      monthlySpend: 4999,
    },
    {
      id: 102,
      name: '=HYPERLINK("http://evil.example","Beta Org")',
      slug: 'beta-org',
      industry: 'Logistics',
      currency: 'INR',
      tier: 'Free',
      isSuspended: true,
      suspendedAt: '2026-02-05T12:00:00.000Z',
      suspendedReason: 'Policy compliance review',
      createdAt: '2026-02-01T10:00:00.000Z',
      memberCount: 3,
      subscriptionPlan: 'Free',
      subscriptionStatus: 'cancelled',
      aiRequestsUsed: 45,
      aiRequestsQuota: 100,
      monthlySpend: 0,
    },
  ];
}

function buildSampleUsers(): PlatformUserSummary[] {
  return [
    {
      id: 1,
      uid: 'uid-super-admin-001',
      email: 'superadmin@nexora.ai',
      fullName: 'Platform Admin',
      avatarUrl: null,
      isSuperAdmin: true,
      isSuspended: false,
      suspendedAt: null,
      suspendedReason: null,
      lastLoginAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2025-12-01T08:00:00.000Z',
      memberships: [
        {
          organizationId: 101,
          organizationName: 'Acme Retail Pvt Ltd',
          organizationSlug: 'acme-retail',
          role: 'owner',
          status: 'active',
        },
        {
          organizationId: 102,
          organizationName: 'Beta Org',
          organizationSlug: 'beta-org',
          role: 'admin',
          status: 'active',
        },
      ],
    },
    {
      id: 2,
      uid: 'uid-tenant-owner-009988',
      email: 'owner@acme-retail.example',
      fullName: 'Aarav Mehta',
      avatarUrl: null,
      isSuperAdmin: false,
      isSuspended: false,
      suspendedAt: null,
      suspendedReason: null,
      lastLoginAt: '2026-03-01T07:30:00.000Z',
      createdAt: '2026-01-12T08:00:00.000Z',
      memberships: [
        {
          organizationId: 101,
          organizationName: 'Acme Retail Pvt Ltd',
          organizationSlug: 'acme-retail',
          role: 'owner',
          status: 'active',
        },
      ],
    },
  ];
}

function buildSampleTransactions(): SaaSPaymentTransaction[] {
  return [
    {
      id: 501,
      organizationId: 101,
      subscriptionId: 201,
      invoiceId: 301,
      provider: 'razorpay',
      providerPaymentId: 'pay_Q111AAA',
      providerOrderId: 'order_Q111AAA',
      amount: '4999.00',
      currency: 'INR',
      status: 'captured',
      createdAt: '2026-02-15T10:00:00.000Z',
    },
    {
      id: 502,
      organizationId: 101,
      subscriptionId: 201,
      invoiceId: 302,
      provider: 'razorpay',
      providerPaymentId: 'pay_Q222BBB',
      providerOrderId: 'order_Q222BBB',
      amount: '4999.00',
      currency: 'INR',
      status: 'captured',
      createdAt: '2026-03-01T10:00:00.000Z',
    },
    {
      id: 503,
      organizationId: 102,
      subscriptionId: 202,
      invoiceId: 303,
      provider: 'razorpay',
      providerPaymentId: null,
      providerOrderId: 'order_PENDING_1',
      amount: '9999.00',
      currency: 'INR',
      status: 'pending',
      createdAt: '2026-03-02T10:00:00.000Z',
    },
    {
      id: 504,
      organizationId: 102,
      subscriptionId: 202,
      invoiceId: 304,
      provider: 'razorpay',
      providerPaymentId: 'pay_FAILED_1',
      providerOrderId: 'order_FAILED_1',
      amount: '12000.00',
      currency: 'INR',
      status: 'failed',
      errorCode: 'BAD_REQUEST_ERROR',
      errorDescription: 'Card declined',
      createdAt: '2026-03-03T10:00:00.000Z',
    },
    {
      id: 505,
      organizationId: 101,
      subscriptionId: 201,
      invoiceId: 305,
      provider: 'stripe',
      providerPaymentId: 'ch_stripe_test_1',
      providerOrderId: null,
      amount: '2500.00',
      currency: 'INR',
      status: 'captured',
      createdAt: '2026-03-04T10:00:00.000Z',
    },
  ];
}

function buildSampleRefunds(): SaaSRefundRecord[] {
  return [
    {
      id: 701,
      organizationId: 101,
      transactionId: 501,
      invoiceId: 301,
      providerRefundId: 'rfnd_9001',
      amount: '1000.00',
      currency: 'INR',
      reason: 'Partial billing credit',
      status: 'processed',
      createdAt: '2026-02-20T10:00:00.000Z',
    },
    {
      id: 702,
      organizationId: 101,
      transactionId: 502,
      invoiceId: 302,
      providerRefundId: null,
      amount: '4999.00',
      currency: 'INR',
      reason: 'Sandbox simulation check',
      status: 'simulated_not_processed',
      createdAt: '2026-03-02T10:00:00.000Z',
    },
  ];
}

function buildSampleBillingAnalytics(): SuperAdminBillingMetrics {
  const subs: Array<OrganizationSubscription & { organizationName: string; organizationSlug: string }> = [
    {
      id: 201,
      organizationId: 101,
      organizationName: 'Acme Retail Pvt Ltd',
      organizationSlug: 'acme-retail',
      planId: 2,
      planName: 'Professional',
      billingCycle: 'monthly',
      status: 'active',
      amount: '4999.00',
      currency: 'INR',
      renewsAt: '2026-04-01T00:00:00.000Z',
      currentPeriodStart: '2026-03-01T00:00:00.000Z',
      currentPeriodEnd: '2026-04-01T00:00:00.000Z',
      trialStart: null,
      trialEnd: null,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      endedAt: null,
      pausedAt: null,
      gracePeriodEnd: null,
      paymentProvider: 'razorpay',
      providerSubscriptionId: 'sub_1',
      providerCustomerId: 'cust_1',
      updatedAt: '2026-03-01T00:00:00.000Z',
    },
    {
      id: 202,
      organizationId: 102,
      organizationName: 'Beta Org',
      organizationSlug: 'beta-org',
      planId: 1,
      planName: 'Free',
      billingCycle: 'monthly',
      status: 'trialing',
      amount: '0.00',
      currency: 'INR',
      renewsAt: '2026-03-20T00:00:00.000Z',
      currentPeriodStart: '2026-03-01T00:00:00.000Z',
      currentPeriodEnd: '2026-03-20T00:00:00.000Z',
      trialStart: '2026-03-01T00:00:00.000Z',
      trialEnd: '2026-03-20T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      canceledAt: null,
      endedAt: null,
      pausedAt: null,
      gracePeriodEnd: null,
      paymentProvider: null,
      providerSubscriptionId: null,
      providerCustomerId: null,
      updatedAt: '2026-03-01T00:00:00.000Z',
    },
  ];

  return {
    mrr: 4999,
    arr: 59988,
    totalActiveSubscriptions: 1,
    totalTrialingSubscriptions: 1,
    totalPastDueSubscriptions: 0,
    totalCancelledSubscriptions: 0,
    churnRatePercent: 0,
    trialConversionPercent: 50,
    paymentSuccessRatePercent: 60,
    currency: 'INR',
    plans: buildSamplePlans(),
    subscriptions: subs,
    recentTransactions: buildSampleTransactions(),
    recentRefunds: buildSampleRefunds(),
  };
}

function buildSampleHealth(overrides: Partial<SystemHealthStatus> = {}): SystemHealthStatus {
  return {
    status: 'healthy',
    timestamp: '2026-03-05T10:00:00.000Z',
    uptimeSeconds: 93780,
    environment: 'development',
    version: '1.0.0',
    checks: {
      database: {
        status: 'healthy',
        responseTimeMs: 14,
        pool: { totalCount: 5, idleCount: 4, waitingCount: 0 },
      },
      server: { status: 'healthy', memoryUsageMb: 128, activeConnections: 3 },
      aiProvider: { status: 'configured', provider: 'Google Gemini', model: 'gemini-2.5-flash' },
      whatsappGateway: { status: 'sandbox', provider: 'Meta Cloud API', webhookConfigured: false },
      paymentGateway: {
        razorpay: { configured: false, isLiveMode: false, webhookConfigured: false },
        stripe: { configured: false, isLiveMode: false },
      },
      backgroundWorkers: { automationWorker: 'idle', pendingJobs: 0, deadLetterJobs: 0 },
    },
    ...overrides,
  };
}

function buildSampleMetrics(): PlatformMetrics {
  return {
    totalOrganizations: 2,
    activeOrganizations: 1,
    suspendedOrganizations: 1,
    totalUsers: 2,
    activeUsers: 2,
    suspendedUsers: 0,
    activeSubscriptions: 1,
    trialSubscriptions: 1,
    expiredSubscriptions: 0,
    pastDueSubscriptions: 0,
    failedPaymentsCount: 1,
    platformRevenue: 12498,
    mrr: 4999,
    arr: 59988,
    currency: 'INR',
    recentActivity: [
      {
        id: 1,
        timestamp: '2026-03-04T09:00:00.000Z',
        action: 'ORG_SUSPENDED',
        severity: 'security',
        actorEmail: 'superadmin@nexora.ai',
        organizationName: 'Beta Org',
        details: 'Suspended after Bearer topsecret_token_99999999 audit',
      },
    ],
  };
}

function buildSampleSettings(): PlatformSettingsPayload {
  return {
    general: {
      platformName: 'NEXORA BUSINESS AI',
      brandTagline: 'Operating System for Modern Teams',
      supportEmail: 'support@nexora.ai',
      maintenanceMode: false,
      registrationAllowed: true,
      defaultTrialDays: 14,
      defaultCurrency: 'INR',
      supportedCurrencies: ['INR', 'USD'],
    },
    subscriptions: {
      gracePeriodDays: 7,
      autoCancelExpiredTrials: true,
      requireGstForIndianInvoices: true,
      defaultGstRate: 18,
      allowOverages: false,
    },
    quotas: {
      freeTrialAiRequests: 100,
      freeTrialAutomations: 50,
      freeTrialStorageMb: 512,
    },
    security: {
      enforceMfaForAdmins: true,
      sessionTimeoutMinutes: 60,
      maxLoginAttemptsBeforeLockout: 5,
      allowedCorsOrigins: ['https://app.nexora.ai'],
    },
    featureFlags: {
      enableAiAssistant: true,
      enableVisualAutomations: true,
      enableWhatsAppMarketing: true,
      enablePublicRegistration: true,
      enableSelfServeUpgrade: true,
    },
  };
}

function buildSampleAuditLogs(): PlatformSecurityAuditLogItem[] {
  return [
    {
      id: 901,
      timestamp: '2026-03-04T11:30:00.000Z',
      action: '=CMD()_SETTINGS_UPDATED',
      severity: 'security',
      actorEmail: 'superadmin@nexora.ai',
      organizationId: 101,
      ipAddress: '10.0.0.1',
      details: {
        reason: 'Rotated credentials',
        apiKey: 'rzp_live_SUPERSECRET12345',
        webhookSecret: 'whsec_DO_NOT_LEAK_987654321',
        nested: {
          authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload12345.sig987654321',
          safeField: 'allowed-value',
        },
      },
    },
  ];
}

function buildSampleChecklist(): LaunchChecklistCategory[] {
  return [
    {
      category: 'Security & Isolation',
      items: [
        {
          id: 'rbac-enforcement',
          title: 'Server-side RBAC Enforcement',
          description: 'All Super Admin endpoints require PostgreSQL isSuperAdmin=true',
          status: 'passed',
        },
      ],
    },
  ];
}

// ============================================================================
// 1. FAIL-CLOSED AUTHORIZATION TESTS
// ============================================================================

test('Phase 3B-20: resolveSuperAdminAuthState enforces fail-closed 5-state security boundary', () => {
  // 1. Verifying during auth initialization
  const verifying = resolveSuperAdminAuthState({
    authInitializing: true,
    firebaseUser: null,
    userProfile: null,
  });
  assert.equal(verifying.status, 'verifying');
  assert.equal(verifying.authorized, false);

  // 2. Backend unavailable fails closed
  const unavailable = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'backend_unavailable',
    firebaseUser: { uid: 'uid-1', email: 'superadmin@nexora.ai' },
    userProfile: { id: 1, uid: 'uid-1', email: 'superadmin@nexora.ai', isSuperAdmin: true },
  });
  assert.equal(unavailable.status, 'backend_unavailable');
  assert.equal(unavailable.authorized, false);

  // 3. Expired/missing Firebase auth fails closed
  const expired = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'ready',
    firebaseUser: null,
    userProfile: { id: 1, uid: 'uid-1', email: 'superadmin@nexora.ai', isSuperAdmin: true },
  });
  assert.equal(expired.status, 'auth_expired');
  assert.equal(expired.authorized, false);

  const http401 = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'ready',
    firebaseUser: { uid: 'uid-1', email: 'superadmin@nexora.ai' },
    userProfile: { id: 1, uid: 'uid-1', email: 'superadmin@nexora.ai', isSuperAdmin: true },
    apiErrorStatus: 401,
  });
  assert.equal(http401.status, 'auth_expired');
  assert.equal(http401.authorized, false);

  // 4. Tenant owner/admin/employee with isSuperAdmin: false is DENIED
  const tenantOwner = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'ready',
    firebaseUser: { uid: 'uid-owner', email: 'owner@acme.com' },
    userProfile: { id: 9, uid: 'uid-owner', email: 'owner@acme.com', isSuperAdmin: false },
  });
  assert.equal(tenantOwner.status, 'access_restricted');
  assert.equal(tenantOwner.authorized, false);

  // 5. Firebase UID vs PostgreSQL UID mismatch fails closed
  const uidMismatch = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'ready',
    firebaseUser: { uid: 'uid-other', email: 'superadmin@nexora.ai' },
    userProfile: { id: 1, uid: 'uid-1', email: 'superadmin@nexora.ai', isSuperAdmin: true },
  });
  assert.equal(uidMismatch.status, 'access_restricted');
  assert.equal(uidMismatch.authorized, false);
  assert.equal(uidMismatch.identityConsistent, false);

  // 6. Server HTTP 403 overrides client state and fails closed
  const server403 = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'ready',
    firebaseUser: { uid: 'uid-1', email: 'superadmin@nexora.ai' },
    userProfile: { id: 1, uid: 'uid-1', email: 'superadmin@nexora.ai', isSuperAdmin: true },
    apiErrorStatus: 403,
  });
  assert.equal(server403.status, 'access_restricted');
  assert.equal(server403.authorized, false);

  // 7. Valid Firebase + PostgreSQL matching Super Admin is AUTHORIZED
  const authorized = resolveSuperAdminAuthState({
    authInitializing: false,
    syncState: 'ready',
    firebaseUser: { uid: 'uid-1', email: 'superadmin@nexora.ai' },
    userProfile: { id: 1, uid: 'uid-1', email: 'superadmin@nexora.ai', isSuperAdmin: true },
  });
  assert.equal(authorized.status, 'authorized');
  assert.equal(authorized.authorized, true);
  assert.equal(authorized.identityConsistent, true);
});

// ============================================================================
// 2. STRICT REALIZED FINANCIAL ACCOUNTING TESTS
// ============================================================================

test('Phase 3B-20: computeSuperAdminRevenueSummary separates captured revenue from pending/failed and unprocessed refunds', () => {
  const billing = buildSampleBillingAnalytics();
  const metrics = buildSampleMetrics();
  const summary = computeSuperAdminRevenueSummary(billing, metrics);

  // Captured transactions: 4999 + 4999 + 2500 = 12498 (pending 9999 and failed 12000 strictly excluded!)
  assert.equal(summary.recentCapturedRevenue, 12498);
  assert.equal(summary.recentCapturedCount, 3);
  assert.equal(summary.pendingTransactionsAmount, 9999);
  assert.equal(summary.pendingTransactionsCount, 1);
  assert.equal(summary.failedTransactionsAmount, 12000);
  assert.equal(summary.failedTransactionsCount, 1);

  // Processed refunds ONLY: 1000 (simulated_not_processed 4999 is excluded from processed refunds!)
  assert.equal(summary.processedRefundsAmount, 1000);
  assert.equal(summary.processedRefundsCount, 1);
  assert.equal(summary.unprocessedRefundRecordsCount, 1);
  assert.equal(summary.recentNetRealizedRevenue, 11498);

  // Free vs Paid subscriptions
  assert.equal(summary.freeSubscriptionsCount, 1);
  assert.equal(summary.paidSubscriptionsCount, 1);

  // Plan distribution
  const dist = computePlanDistribution(billing.subscriptions);
  assert.equal(dist.length, 2);
  const proBucket = dist.find((b) => b.planName === 'Professional');
  assert.ok(proBucket);
  assert.equal(proBucket.activeCount, 1);
  assert.equal(proBucket.monthlyMrrContribution, 4999);

  // Monthly trends count ONLY captured amounts and never synthesize missing months
  const trends = computeMonthlyTransactionTrends(billing.recentTransactions);
  assert.equal(trends.length, 2); // 2026-02 and 2026-03
  assert.equal(trends[0].monthKey, '2026-02');
  assert.equal(trends[0].capturedRevenue, 4999);
  assert.equal(trends[1].monthKey, '2026-03');
  assert.equal(trends[1].capturedRevenue, 7499); // 4999 + 2500 (pending 9999 + failed 12000 excluded)
  assert.equal(trends[1].pendingCount, 1);
  assert.equal(trends[1].failedCount, 1);
  assert.deepEqual(computeMonthlyTransactionTrends([]), []);
});

// ============================================================================
// 3. ORGANIZATIONS, USERS, VALIDATION & PAGINATION TESTS
// ============================================================================

test('Phase 3B-20: organization & user filtering, sorting, UID masking, and entity ID validation work safely', () => {
  assert.equal(validatePositiveEntityId(42), 42);
  assert.equal(validatePositiveEntityId('101'), 101);
  assert.equal(validatePositiveEntityId(0), null);
  assert.equal(validatePositiveEntityId(-5), null);
  assert.equal(validatePositiveEntityId('12.5'), null);
  assert.equal(validatePositiveEntityId('abc'), null);

  const orgs = buildSampleOrganizations();
  assert.equal(filterAndSortOrganizations(orgs, { status: 'suspended' }).length, 1);
  assert.equal(filterAndSortOrganizations(orgs, { search: '#101' })[0]?.id, 101);
  assert.equal(filterAndSortOrganizations(orgs, { plan: 'professional' }).length, 1);
  assert.equal(
    filterAndSortOrganizations(orgs, { sortBy: 'monthlySpend', sortDir: 'desc' })[0]?.id,
    101
  );

  const users = buildSampleUsers();
  const stats = computePlatformUserStats(users);
  assert.equal(stats.totalLoaded, 2);
  assert.equal(stats.superAdminCount, 1);
  assert.equal(stats.multiWorkspaceCount, 1);
  assert.equal(stats.roleCounts.owner, 2);
  assert.equal(stats.roleCounts.admin, 1);

  assert.equal(filterAndSortPlatformUsers(users, { authority: 'super_admin' }).length, 1);
  assert.equal(filterAndSortPlatformUsers(users, { search: 'Aarav' })[0]?.id, 2);
  assert.equal(maskUid('uid-tenant-owner-009988'), 'uid-••••9988');
  assert.equal(maskUid('short'), '••••');

  const page = paginateItems([1, 2, 3, 4, 5], 2, 2);
  assert.deepEqual(page.items, [3, 4]);
  assert.equal(page.totalPages, 3);
  assert.equal(page.currentPage, 2);
});

// ============================================================================
// 4. SAAS PLAN VALIDATION & DUPLICATE-KEY GUARD TESTS
// ============================================================================

test('Phase 3B-20: plan validation catches invalid inputs, detects duplicate keys, and builds clean upsert payloads', () => {
  const plans = buildSamplePlans();

  const emptyResult = validatePlanDraft(buildEmptyPlanDraft(), plans);
  assert.equal(emptyResult.valid, false);
  assert.ok(emptyResult.errors.key);
  assert.ok(emptyResult.errors.name);

  // Duplicate key detection when creating a new plan
  const dupDraft = { ...buildEmptyPlanDraft(), key: 'professional', name: 'Pro Copy' };
  const dupResult = validatePlanDraft(dupDraft, plans);
  assert.equal(dupResult.valid, false);
  assert.ok(dupResult.duplicatePlan);
  assert.ok(dupResult.errors.key?.includes('already exists'));

  // Editing an existing plan allows keeping its own key
  const editDraft = buildPlanDraftFromExisting(plans[1]);
  assert.equal(detectDuplicatePlanKey('professional', plans, plans[1].id), null);
  const editResult = validatePlanDraft(editDraft, plans);
  assert.equal(editResult.valid, true);

  // Valid new plan builds clean payload
  const newDraft = {
    ...buildEmptyPlanDraft(),
    key: 'enterprise_plus',
    name: 'Enterprise Plus',
    monthlyPrice: '14999',
    annualPrice: '149990',
    featuresText: 'Dedicated SLA\nCustom AI Quotas\n',
  };
  const validNew = validatePlanDraft(newDraft, plans);
  assert.equal(validNew.valid, true);
  const payload = buildPlanUpsertPayload(newDraft);
  assert.equal(payload.key, 'enterprise_plus');
  assert.equal(payload.monthlyPrice, '14999.00');
  assert.deepEqual(payload.features, ['Dedicated SLA', 'Custom AI Quotas']);
});

// ============================================================================
// 5. REFUND ELIGIBILITY & SAFETY GUARDRAILS TESTS
// ============================================================================

test('Phase 3B-20: refund eligibility and environment guardrails prevent unsafe or duplicate refunds', () => {
  const txs = buildSampleTransactions();
  const refunds = buildSampleRefunds();

  // Tx 501 already has a processed refund -> ineligible
  const alreadyRefunded = evaluateRefundEligibility(txs[0], refunds);
  assert.equal(alreadyRefunded.eligible, false);

  // Tx 502 has only simulated_not_processed refund and is captured Razorpay -> eligible for review
  const eligibleTx = evaluateRefundEligibility(txs[1], refunds);
  assert.equal(eligibleTx.eligible, true);
  assert.equal(eligibleTx.maxRefundableAmount, 4999);

  // Tx 503 pending -> ineligible
  assert.equal(evaluateRefundEligibility(txs[2], refunds).eligible, false);

  // Tx 504 failed -> ineligible
  assert.equal(evaluateRefundEligibility(txs[3], refunds).eligible, false);

  // Tx 505 stripe -> ineligible (adapter unavailable)
  const stripeRes = evaluateRefundEligibility(txs[4], refunds);
  assert.equal(stripeRes.eligible, false);
  assert.ok(stripeRes.reason.includes('Stripe'));

  // Environment safety locks direct UI execution in unknown, dev/sandbox, AND live modes
  assert.equal(evaluateRefundExecutionSafety(null).executionEnabledInUi, false);
  assert.equal(evaluateRefundExecutionSafety(buildSampleHealth()).executionEnabledInUi, false);
  const liveHealth = buildSampleHealth({
    environment: 'production',
    checks: {
      ...buildSampleHealth().checks,
      paymentGateway: {
        razorpay: { configured: true, isLiveMode: true, webhookConfigured: true },
        stripe: { configured: false, isLiveMode: false },
      },
    },
  });
  assert.equal(evaluateRefundExecutionSafety(liveHealth).executionEnabledInUi, false);
});

// ============================================================================
// 6. DIAGNOSTICS NORMALIZATION, REDACTION & CSV INJECTION PROTECTION TESTS
// ============================================================================

test('Phase 3B-20: diagnostics normalization reports unconfigured gateways honestly without faking active status', () => {
  const services = normalizeSystemHealthDiagnostics(buildSampleHealth());
  const rzp = services.find((s) => s.id === 'razorpay');
  const stripe = services.find((s) => s.id === 'stripe');
  const wa = services.find((s) => s.id === 'whatsapp');

  assert.equal(rzp?.statusLabel, 'Not Configured');
  assert.equal(stripe?.statusLabel, 'Not Connected');
  assert.equal(wa?.statusLabel, 'Not Connected (Sandbox)');
  assert.equal(services.some((s) => s.statusLabel === 'Active'), false);
});

test('Phase 3B-20: sensitive payload redaction & CSV formula-injection neutralization protect audit exports', () => {
  const logs = buildSampleAuditLogs();
  const redacted = redactSensitivePayload(logs[0].details) as Record<string, any>;
  assert.equal(redacted.apiKey, '[REDACTED]');
  assert.equal(redacted.webhookSecret, '[REDACTED]');
  assert.equal(redacted.nested.authorization, '[REDACTED]');
  assert.equal(redacted.nested.safeField, 'allowed-value');

  const strRedacted = redactSensitiveString('Header Bearer secret_token_12345678 and rzp_live_ABCDEF123456');
  assert.equal(strRedacted.includes('secret_token_12345678'), false);
  assert.equal(strRedacted.includes('rzp_live_ABCDEF123456'), false);

  const auditCsv = buildRedactedAuditLogsCsv(logs);
  assert.equal(auditCsv.includes('rzp_live_SUPERSECRET12345'), false);
  assert.equal(auditCsv.includes('whsec_DO_NOT_LEAK_987654321'), false);
  assert.equal(auditCsv.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  // Formula-injection leading '=' is neutralized with leading apostrophe
  assert.ok(auditCsv.includes("'=CMD()_SETTINGS_UPDATED"));

  const orgCsv = buildOrganizationsDirectoryCsv(buildSampleOrganizations());
  assert.ok(orgCsv.includes("'=HYPERLINK("));
  assert.equal(sanitizeAuditDetailsPreview({ password: 'secret-value' }).includes('secret-value'), false);
});

// ============================================================================
// 7. SSR RENDERING TESTS — ALL 5 AUTH STATES & ALL 8 AUTHORIZED SECTIONS
// ============================================================================

test('Phase 3B-20: SSR enforces fail-closed rendering across unauthorized, verifying, expired, and unavailable states', () => {
  const initialData: SuperAdminInitialData = {
    metrics: buildSampleMetrics(),
    organizations: buildSampleOrganizations(),
  };

  // Non-super-admin workspace owner MUST NOT see cross-tenant organizations or revenue
  const deniedHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      {
        value: buildWorkspaceContext({
          firebaseUser: { uid: 'uid-owner-1', email: 'owner@acme.com' } as any,
          userProfile: {
            id: 55,
            uid: 'uid-owner-1',
            email: 'owner@acme.com',
            fullName: 'Workspace Owner',
            isSuperAdmin: false,
          },
          actualRole: 'owner',
          effectiveRole: 'owner',
        }),
      },
      React.createElement(SuperAdminControlCenterView, {
        initialSection: 'organizations',
        initialData,
      })
    )
  );
  assert.ok(deniedHtml.includes('Super Admin Authorization Required'));
  assert.ok(deniedHtml.includes('Super Admin Privilege: FALSE'));
  assert.equal(deniedHtml.includes('Acme Retail Pvt Ltd'), false);

  // Verifying state
  const verifyingHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      {
        value: buildWorkspaceContext({
          authInitializing: true,
          firebaseUser: null,
          userProfile: null,
        }),
      },
      React.createElement(SuperAdminControlCenterView, { initialData })
    )
  );
  assert.ok(verifyingHtml.includes('Verifying Platform Administrator'));
  assert.equal(verifyingHtml.includes('Acme Retail Pvt Ltd'), false);

  // Auth expired state
  const expiredHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      {
        value: buildWorkspaceContext({
          firebaseUser: null,
        }),
      },
      React.createElement(SuperAdminControlCenterView, { initialData })
    )
  );
  assert.ok(expiredHtml.includes('Authentication Session Expired'));
  assert.equal(expiredHtml.includes('Acme Retail Pvt Ltd'), false);

  // Backend unavailable state
  const unavailableHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      {
        value: buildWorkspaceContext({
          syncState: 'backend_unavailable',
        }),
      },
      React.createElement(SuperAdminControlCenterView, { initialData })
    )
  );
  assert.ok(unavailableHtml.includes('Platform Backend Unavailable'));
  assert.equal(unavailableHtml.includes('Acme Retail Pvt Ltd'), false);
});

test('Phase 3B-20: SSR renders all 8 authorized Super Admin sections cleanly with redacted data and truthful diagnostics', () => {
  const fullData: SuperAdminInitialData = {
    metrics: buildSampleMetrics(),
    billingAnalytics: buildSampleBillingAnalytics(),
    organizations: buildSampleOrganizations(),
    orgTotal: 2,
    users: buildSampleUsers(),
    userTotal: 2,
    health: buildSampleHealth(),
    settings: buildSampleSettings(),
    auditLogs: buildSampleAuditLogs(),
    auditTotal: 1,
    checklist: buildSampleChecklist(),
  };

  const ctx = buildWorkspaceContext();

  const renderSection = (section: SuperAdminSectionId, data: SuperAdminInitialData = fullData) =>
    renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: ctx },
        React.createElement(SuperAdminControlCenterView, {
          initialSection: section,
          initialData: data,
        })
      )
    );

  // 1. Overview (redacts Bearer token in recent activity!)
  const overviewHtml = renderSection('overview');
  assert.ok(overviewHtml.includes('Super Admin Control Center'));
  assert.ok(overviewHtml.includes('Total Organizations'));
  assert.equal(overviewHtml.includes('topsecret_token_99999999'), false);
  assert.equal(overviewHtml.includes('SYS_ONLINE'), false);

  // 2. Organizations
  const orgsHtml = renderSection('organizations');
  assert.ok(orgsHtml.includes('Acme Retail Pvt Ltd'));
  assert.ok(orgsHtml.includes('Suspended'));

  // 3. Users (never leaks raw Firebase UID in table)
  const usersHtml = renderSection('users');
  assert.ok(usersHtml.includes('Aarav Mehta'));
  assert.ok(usersHtml.includes('owner@acme-retail.example'));
  assert.equal(usersHtml.includes('uid-tenant-owner-009988'), false);

  // 4. Billing Analytics
  const billingHtml = renderSection('billing-analytics');
  assert.ok(billingHtml.includes('Monthly Recurring Revenue'));
  assert.ok(billingHtml.includes('Revenue Integrity Breakdown'));

  // 5. Plans (shows delete-unsupported disclosure)
  const plansHtml = renderSection('plans');
  assert.ok(plansHtml.includes('Professional'));
  assert.ok(plansHtml.includes('Create Plan'));
  assert.ok(plansHtml.includes(SUPER_ADMIN_CAPABILITIES.unsupported.deletePlan.slice(0, 30)));

  // 6. Refunds (shows locked financial safety guardrail)
  const refundsHtml = renderSection('refunds');
  assert.ok(refundsHtml.includes('LOCKED (READ-ONLY)'));
  assert.ok(refundsHtml.includes('Financial Safety Guardrail'));

  // 7. Audit Logs (never renders raw secrets!)
  const auditHtml = renderSection('audit-logs');
  assert.ok(auditHtml.includes('Governance Audit Center'));
  assert.equal(auditHtml.includes('rzp_live_SUPERSECRET12345'), false);
  assert.equal(auditHtml.includes('whsec_DO_NOT_LEAK_987654321'), false);
  assert.equal(auditHtml.includes('eyJhbGciOiJIUzI1NiJ9'), false);

  // 8. Diagnostics (no fake healthz 200 OK or fake Active Razorpay/Stripe!)
  const diagHtml = renderSection('diagnostics');
  assert.ok(diagHtml.includes('Cloud SQL PostgreSQL'));
  assert.ok(diagHtml.includes('Not Configured'));
  assert.equal(diagHtml.includes('GET /healthz: 200 OK'), false);
  assert.equal(diagHtml.includes('Razorpay &amp; Stripe: Active'), false);

  // Empty states render safely without throwing
  for (const section of SUPER_ADMIN_SECTIONS) {
    const emptyHtml = renderSection(section.id, {});
    assert.ok(emptyHtml.includes('Super Admin Control Center'));
  }
});

// ============================================================================
// 8. REGRESSION & STATIC SECURITY/UI HYGIENE VERIFICATION
// ============================================================================

test('Phase 3B-20: source files satisfy CSV regression check and strict UI/security hygiene rules', () => {
  const root = process.cwd();
  const mainFile = path.join(root, 'src/components/modules/SuperAdminControlCenterView.tsx');
  const mainSource = fs.readFileSync(mainFile, 'utf8');

  // Critical regression assertion required by tests/crmModule.test.ts:1254
  assert.ok(
    mainSource.includes('buildCsvDocument'),
    'SuperAdminControlCenterView.tsx must use buildCsvDocument for CSV formula injection protection'
  );

  const phaseFiles = [
    'src/lib/superAdminModule.ts',
    'src/components/modules/SuperAdminControlCenterView.tsx',
    'src/components/modules/superadmin/SuperAdminOverviewPanel.tsx',
    'src/components/modules/superadmin/SuperAdminOrganizationsPanel.tsx',
    'src/components/modules/superadmin/SuperAdminUsersPanel.tsx',
    'src/components/modules/superadmin/SuperAdminBillingAnalyticsPanel.tsx',
    'src/components/modules/superadmin/SuperAdminPlansPanel.tsx',
    'src/components/modules/superadmin/SuperAdminRefundsPanel.tsx',
    'src/components/modules/superadmin/SuperAdminAuditLogsPanel.tsx',
    'src/components/modules/superadmin/SuperAdminDiagnosticsPanel.tsx',
  ];

  const bannedPatterns: Array<[string, RegExp]> = [
    ['Sparkles icon', /\bSparkles\b/],
    ['border-l-4 anti-pattern', /\bborder-l-4\b/],
    ['animate-pulse decorative dot', /\banimate-pulse\b/],
    ['animate-ping decorative dot', /\banimate-ping\b/],
    ['dangerouslySetInnerHTML', /\bdangerouslySetInnerHTML\b/],
    ['window.alert', /\bwindow\.alert\b/],
    ['window.confirm', /\bwindow\.confirm\b/],
    ['window.prompt', /\bwindow\.prompt\b/],
  ];

  for (const relPath of phaseFiles) {
    const content = fs.readFileSync(path.join(root, relPath), 'utf8');
    for (const [label, regex] of bannedPatterns) {
      assert.equal(regex.test(content), false, `${relPath} must not contain ${label}`);
    }
  }
});
