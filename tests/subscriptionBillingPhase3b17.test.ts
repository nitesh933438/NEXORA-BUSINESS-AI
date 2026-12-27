import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceContext, type WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { SubscriptionBillingModuleView } from '../src/components/modules/SubscriptionBillingModuleView.tsx';
import { PlansComparisonView } from '../src/components/modules/billing/PlansComparisonView.tsx';
import { BillingHistoryPanel } from '../src/components/modules/billing/BillingHistoryPanel.tsx';
import {
  buildBillingInvoicesCsv,
  buildBillingTransactionsCsv,
  canInitiateCheckoutAction,
  canSubmitGatewayPayment,
  classifyPaymentError,
  classifyUsageQuota,
  computeSubscriptionOverview,
  computeUsageLimitItems,
  filterAndSortInvoices,
  filterAndSortTransactions,
  getInvoiceStatusMeta,
  getSubscriptionStatusMeta,
  getTransactionStatusMeta,
  maskPaymentReference,
  parseAndSortPlans,
  resolveBillingPermissions,
  scopeBillingBundleByOrg,
  validateBillingProfileDraft,
  type BillingPermissionRecord,
  type CheckoutOrderPayload,
} from '../src/lib/billingModule.ts';
import type { RoleType, WorkspaceBundle } from '../src/types/nexora.ts';
import type {
  SaaSBillingInvoice,
  SaaSPaymentTransaction,
  SaaSPlan,
  SubscriptionBundle,
} from '../src/types/billing.ts';

function buildFixturePlans(): SaaSPlan[] {
  return [
    {
      id: 1,
      key: 'free',
      name: 'Free',
      description: 'Core starter tier',
      monthlyPrice: '0.00',
      annualPrice: '0.00',
      currency: 'INR',
      trialDays: 0,
      maxUsers: 2,
      aiRequestsQuota: 50,
      aiTokensQuota: 25000,
      whatsappMessagesQuota: 0,
      automationExecutionsQuota: 50,
      campaignsQuota: 2,
      storageMbQuota: 500,
      features: ['crm_basic', 'invoicing', 'tasks'],
      isActive: true,
      isPublic: true,
      version: 1,
      sortOrder: 1,
    },
    {
      id: 2,
      key: 'starter',
      name: 'Starter',
      description: 'Growing SMB tier',
      monthlyPrice: '1499.00',
      annualPrice: '14990.00',
      currency: 'INR',
      trialDays: 14,
      maxUsers: 10,
      aiRequestsQuota: 500,
      aiTokensQuota: 250000,
      whatsappMessagesQuota: 1000,
      automationExecutionsQuota: 1000,
      campaignsQuota: 10,
      storageMbQuota: 5000,
      features: ['crm_basic', 'invoicing', 'leads', 'whatsapp_inbox'],
      isActive: true,
      isPublic: true,
      version: 1,
      sortOrder: 2,
    },
    {
      id: 3,
      key: 'professional',
      name: 'Professional',
      description: 'Full AI Business OS',
      monthlyPrice: '3999.00',
      annualPrice: '39990.00',
      currency: 'INR',
      trialDays: 14,
      maxUsers: 50,
      aiRequestsQuota: 2500,
      aiTokensQuota: 1000000,
      whatsappMessagesQuota: 10000,
      automationExecutionsQuota: 10000,
      campaignsQuota: 50,
      storageMbQuota: 25000,
      features: ['crm_basic', 'invoicing', 'leads', 'whatsapp_inbox', 'visual_automation'],
      isActive: true,
      isPublic: true,
      version: 1,
      sortOrder: 3,
    },
  ];
}

function buildFixtureSubscriptionBundle(orgId = 10): SubscriptionBundle {
  const plans = buildFixturePlans();
  return {
    subscription: {
      id: 100,
      organizationId: orgId,
      planId: 2,
      planName: 'Starter',
      billingCycle: 'annual',
      status: 'active',
      amount: '17688.20',
      currency: 'INR',
      renewsAt: '2027-11-28T00:00:00.000Z',
      currentPeriodStart: '2026-11-28T00:00:00.000Z',
      currentPeriodEnd: '2027-11-28T00:00:00.000Z',
      trialStart: null,
      trialEnd: null,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      endedAt: null,
      pausedAt: null,
      gracePeriodEnd: null,
      paymentProvider: 'razorpay',
      providerSubscriptionId: 'sub_RzpLive123456',
      providerCustomerId: 'cust_RzpLive987654',
      updatedAt: '2026-11-28T00:00:00.000Z',
      plan: plans[1],
    },
    plan: plans[1],
    availablePlans: plans,
    billingProfile: {
      id: 5,
      organizationId: orgId,
      legalBusinessName: 'Nexora Retail Pvt Ltd',
      billingEmail: 'billing@nexoraretail.in',
      billingPhone: '+91 9876543210',
      gstin: '29AABCN1234F1Z5',
      pan: 'AABCN1234F',
      addressLine1: '42 Tech Park',
      addressLine2: 'Floor 4',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560095',
      country: 'India',
      isGstRegistered: true,
    },
    usage: {
      period: '2026-11',
      aiRequests: 420,
      aiTokens: 120000,
      whatsappMessages: 1000,
      automationExecutions: 250,
      campaignsCount: 3,
      storageMb: 1200,
      quotas: [
        {
          metric: 'team_members',
          label: 'Team Members / Seats',
          used: 6,
          limit: 10,
          percentage: 60,
          isNearLimit: false,
          isExceeded: false,
          unit: 'seats',
        },
        {
          metric: 'ai_requests',
          label: 'AI Intelligence Requests',
          used: 420,
          limit: 500,
          percentage: 84,
          isNearLimit: true,
          isExceeded: false,
          unit: 'reqs',
        },
        {
          metric: 'whatsapp_messages',
          label: 'WhatsApp Business Messages',
          used: 1000,
          limit: 1000,
          percentage: 100,
          isNearLimit: true,
          isExceeded: true,
          unit: 'msgs',
        },
        {
          metric: 'storage_mb',
          label: 'Cloud Document Storage',
          used: 1200,
          limit: 5000,
          percentage: 24,
          isNearLimit: false,
          isExceeded: false,
          unit: 'MB',
        },
      ],
    },
    invoices: [
      {
        id: 201,
        organizationId: orgId,
        subscriptionId: 100,
        invoiceNumber: 'NEX-SUB-2026-1001',
        status: 'paid',
        billingCycle: 'annual',
        currency: 'INR',
        subtotal: '14990.00',
        taxRate: '18.00',
        taxAmount: '2698.20',
        cgstAmount: '1349.10',
        sgstAmount: '1349.10',
        igstAmount: '0.00',
        totalAmount: '17688.20',
        periodStart: '2026-11-28T00:00:00.000Z',
        periodEnd: '2027-11-28T00:00:00.000Z',
        customerBillingName: 'Nexora Retail Pvt Ltd',
        customerGstin: '29AABCN1234F1Z5',
        customerAddress: '42 Tech Park',
        customerState: 'Karnataka',
        customerCountry: 'India',
        issuedAt: '2026-11-28T00:00:00.000Z',
        paidAt: '2026-11-28T00:05:00.000Z',
        receiptNumber: 'REC-12345678',
        notes: 'Starter Annual Plan',
      },
      {
        id: 202,
        organizationId: orgId,
        subscriptionId: 100,
        invoiceNumber: 'NEX-SUB-2026-1002',
        status: 'issued',
        billingCycle: 'monthly',
        currency: 'INR',
        subtotal: '3999.00',
        taxRate: '18.00',
        taxAmount: '719.82',
        cgstAmount: '359.91',
        sgstAmount: '359.91',
        igstAmount: '0.00',
        totalAmount: '4718.82',
        periodStart: '2026-11-28T00:00:00.000Z',
        periodEnd: '2026-12-28T00:00:00.000Z',
        customerBillingName: 'Nexora Retail Pvt Ltd',
        customerGstin: '29AABCN1234F1Z5',
        customerAddress: '42 Tech Park',
        customerState: 'Karnataka',
        customerCountry: 'India',
        issuedAt: '2026-11-27T00:00:00.000Z',
        paidAt: null,
        receiptNumber: null,
        notes: 'Pending Upgrade Checkout',
      },
    ],
    transactions: [
      {
        id: 301,
        organizationId: orgId,
        subscriptionId: 100,
        invoiceId: 201,
        provider: 'razorpay',
        providerPaymentId: 'pay_ABC123456789',
        providerOrderId: 'order_XYZ123456789',
        amount: '17688.20',
        currency: 'INR',
        status: 'captured',
        paymentMethod: 'upi',
        createdAt: '2026-11-28T00:05:00.000Z',
      },
      {
        id: 302,
        organizationId: orgId,
        subscriptionId: 100,
        invoiceId: 202,
        provider: 'razorpay',
        providerPaymentId: null,
        providerOrderId: 'order_PENDING999',
        amount: '4718.82',
        currency: 'INR',
        status: 'failed',
        errorCode: 'BAD_REQUEST_ERROR',
        errorDescription: 'Card declined by issuing bank',
        paymentMethod: 'card',
        createdAt: '2026-11-27T12:00:00.000Z',
      },
    ],
    teamMemberCount: 6,
    maxUsersAllowed: 10,
  };
}

function buildWorkspaceBundle(permissions: BillingPermissionRecord[], role: RoleType): WorkspaceBundle {
  return {
    organization: {
      id: 10,
      name: 'Nexora Retail Pvt Ltd',
      slug: 'nexora-retail',
      industry: 'Retail',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      tier: 'Starter',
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
    notifications: [],
    auditLogs: [],
    members: [],
    invitations: [],
    subscriptions: [],
    permissions,
  };
}

function renderBillingWithRole(
  role: RoleType,
  permissions: BillingPermissionRecord[],
  isSuperAdmin = false
): string {
  const wsBundle = buildWorkspaceBundle(permissions, role);
  const ctxValue: WorkspaceContextValue = {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'subscription-billing',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: null,
    userProfile: {
      id: 1,
      uid: 'uid-test',
      email: 'user@nexora.io',
      fullName: 'Test User',
      isSuperAdmin,
    },
    workspaces: [],
    activeOrg: wsBundle.organization,
    switchOrganization: () => {},
    actualRole: role,
    effectiveRole: role,
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle: wsBundle,
    loading: false,
    error: null,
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
    apiRequest: async <T = any>() => ({} as T),
    joinWorkspaceWithToken: async () => {},
    formatCurrency: (val) => `₹${Number(val || 0).toFixed(2)}`,
  };

  return renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctxValue },
      React.createElement(SubscriptionBillingModuleView)
    )
  );
}

test('1. Subscription KPI calculations compute exact plan status, trial days, paid spend, and usage counts', () => {
  const bundle = buildFixtureSubscriptionBundle(10);
  const now = Date.parse('2026-11-28T06:00:00.000Z');
  const overview = computeSubscriptionOverview(bundle, now);

  assert.ok(overview);
  assert.equal(overview.planName, 'Starter');
  assert.equal(overview.status, 'active');
  assert.equal(overview.isFreeTier, false);
  assert.equal(overview.renewalLabel, 'Renews On');
  assert.equal(overview.teamMembersUsed, 6);
  assert.equal(overview.teamMembersLimit, 10);
  assert.equal(overview.paidInvoicesCount, 1);
  assert.equal(overview.unpaidInvoicesCount, 1);
  assert.equal(overview.totalPaidAmount, 17688.2);
  assert.equal(overview.capturedTransactionsCount, 1);
  assert.equal(overview.failedTransactionsCount, 1);
  assert.equal(overview.quotasExceededCount, 1);
  assert.equal(overview.quotasNearLimitCount, 1);

  // Trialing countdown test (never invents days when not trialing)
  assert.equal(overview.trialDaysRemaining, null);
  const trialBundle: SubscriptionBundle = {
    ...bundle,
    subscription: {
      ...bundle.subscription,
      status: 'trialing',
      trialStart: '2026-11-20T00:00:00.000Z',
      trialEnd: '2026-12-04T06:00:00.000Z',
    },
  };
  const trialOverview = computeSubscriptionOverview(trialBundle, now);
  assert.ok(trialOverview);
  assert.equal(trialOverview.renewalLabel, 'Trial Ends On');
  assert.equal(trialOverview.trialDaysRemaining, 6);
});

test('2. Plan and pricing parsing computes real annual savings, tier direction, and trial eligibility', () => {
  const bundle = buildFixtureSubscriptionBundle(10);
  const parsed = parseAndSortPlans(
    bundle.availablePlans,
    bundle.subscription,
    bundle.plan,
    'annual'
  );

  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].plan.key, 'free');
  assert.equal(parsed[0].tierDirection, 'downgrade');
  assert.equal(parsed[0].annualSavingsPercent, 0);

  assert.equal(parsed[1].plan.key, 'starter');
  assert.equal(parsed[1].isCurrent, true);
  assert.equal(parsed[1].annualSavingsPercent, 17); // (1499*12 - 14990)/(1499*12) = 16.67% -> 17%

  assert.equal(parsed[2].plan.key, 'professional');
  assert.equal(parsed[2].tierDirection, 'upgrade');
  assert.equal(parsed[2].isRecommended, true);
  // Active paid subscription cannot start a free trial
  assert.equal(parsed[2].canStartTrial, false);

  // Free active workspace without prior trial CAN start trial on Starter/Professional
  const freeSub = {
    ...bundle.subscription,
    planId: 1,
    planName: 'Free',
    amount: '0.00',
    trialStart: null,
    trialEnd: null,
  };
  const parsedForFree = parseAndSortPlans(bundle.availablePlans, freeSub, bundle.availablePlans[0], 'monthly');
  assert.equal(parsedForFree[1].canStartTrial, true);
  assert.equal(parsedForFree[0].canStartTrial, false);

  // Empty backend plans returns empty array cleanly
  assert.deepEqual(parseAndSortPlans([], freeSub, null, 'monthly'), []);
});

test('3. Usage and limit calculations distinguish available, near_limit, limit_reached, unlimited, not_included, and not_tracked', () => {
  assert.equal(classifyUsageQuota(20, 100).state, 'available');
  assert.equal(classifyUsageQuota(80, 100).state, 'near_limit');
  assert.equal(classifyUsageQuota(100, 100).state, 'limit_reached');
  assert.equal(classifyUsageQuota(120, 100).state, 'limit_reached');
  assert.equal(classifyUsageQuota(50, -1).state, 'unlimited');
  assert.equal(classifyUsageQuota(0, 0).state, 'not_included');
  assert.equal(classifyUsageQuota(10, null).state, 'not_tracked');

  const bundle = buildFixtureSubscriptionBundle(10);
  const summary = computeUsageLimitItems(bundle);
  assert.equal(summary.period, '2026-11');
  assert.ok(summary.tracked.some((t) => t.metric === 'ai_tokens' && t.limit === 250000));
  assert.ok(summary.tracked.some((t) => t.metric === 'whatsapp_messages' && t.state === 'limit_reached'));
  assert.ok(summary.tracked.some((t) => t.metric === 'ai_requests' && t.state === 'near_limit'));
  assert.equal(summary.untracked.length, 3);
  assert.ok(summary.untracked.every((u) => u.state === 'not_tracked'));
});

test('4. Billing status mapping never mislabels unpaid invoices or failed transactions as paid', () => {
  assert.equal(getInvoiceStatusMeta('paid').isPaidOrActive, true);
  assert.equal(getInvoiceStatusMeta('issued').isPaidOrActive, false);
  assert.equal(getInvoiceStatusMeta('issued').label, 'Issued (Unpaid)');
  assert.equal(getInvoiceStatusMeta('uncollectible').tone, 'danger');

  assert.equal(getTransactionStatusMeta('captured').isPaidOrActive, true);
  assert.equal(getTransactionStatusMeta('pending').isPaidOrActive, false);
  assert.equal(getTransactionStatusMeta('failed').tone, 'danger');

  assert.equal(getSubscriptionStatusMeta('active').tone, 'success');
  assert.equal(getSubscriptionStatusMeta('past_due').tone, 'warning');
  assert.equal(getSubscriptionStatusMeta('expired').tone, 'danger');
});

test('5. Invoice and transaction filtering and sorting work accurately', () => {
  const bundle = buildFixtureSubscriptionBundle(10);

  const paidOnly = filterAndSortInvoices(bundle.invoices, { status: 'paid' });
  assert.equal(paidOnly.length, 1);
  assert.equal(paidOnly[0].invoiceNumber, 'NEX-SUB-2026-1001');

  const sortedByAmountAsc = filterAndSortInvoices(bundle.invoices, { sortBy: 'amount_asc' });
  assert.equal(sortedByAmountAsc[0].id, 202);
  assert.equal(sortedByAmountAsc[1].id, 201);

  const failedTx = filterAndSortTransactions(bundle.transactions, {
    status: 'failed',
    search: 'declined',
  });
  assert.equal(failedTx.length, 1);
  assert.equal(failedTx[0].id, 302);
});

test('6. CSV exports neutralize spreadsheet formula injection and mask sensitive references for unauthorized roles', () => {
  const maliciousInvoice: SaaSBillingInvoice = {
    ...buildFixtureSubscriptionBundle(10).invoices[0],
    customerBillingName: '=CMD("calc")',
    notes: '+SUM(A1:A10)',
    customerGstin: '29AABCN1234F1Z5',
  };
  const maliciousTx: SaaSPaymentTransaction = {
    ...buildFixtureSubscriptionBundle(10).transactions[1],
    errorDescription: '@evil_macro',
    providerOrderId: 'order_SECRET9876',
    providerPaymentId: 'pay_SECRET5432',
  };

  const ownerInvCsv = buildBillingInvoicesCsv([maliciousInvoice], true);
  assert.ok(ownerInvCsv.includes('"\'=CMD(""calc"")"'));
  assert.ok(ownerInvCsv.includes('"\'+SUM(A1:A10)"'));
  assert.ok(ownerInvCsv.includes('29AABCN1234F1Z5'));

  const viewerInvCsv = buildBillingInvoicesCsv([maliciousInvoice], false);
  assert.equal(viewerInvCsv.includes('29AABCN1234F1Z5'), false);
  assert.ok(viewerInvCsv.includes('••••F1Z5'));

  const viewerTxCsv = buildBillingTransactionsCsv([maliciousTx], false);
  assert.ok(viewerTxCsv.includes('"\'@evil_macro"'));
  assert.equal(viewerTxCsv.includes('order_SECRET9876'), false);
  assert.ok(viewerTxCsv.includes('••••9876'));
});

test('7. Payment status handling & duplicate checkout submission prevention guards', () => {
  assert.equal(classifyPaymentError('Payment window was closed before completion.'), 'cancelled');
  assert.equal(
    classifyPaymentError('Configure Razorpay test credentials before creating a checkout order.'),
    'provider_unconfigured'
  );
  assert.equal(classifyPaymentError('Cryptographic signature verification failed'), 'failed');

  const validOrder: CheckoutOrderPayload = {
    orderId: 'order_123',
    transactionId: 11,
    invoiceId: 22,
    invoiceNumber: 'NEX-SUB-2026-9999',
    amount: 1768.82,
    amountInPaise: 176882,
    currency: 'INR',
    planKey: 'starter',
    planName: 'Starter',
    billingCycle: 'monthly',
    provider: 'razorpay',
    keyId: 'rzp_test_validkey',
    isLiveMode: false,
  };

  // Duplicate submission prevention when already creating, open, verifying, or verified
  assert.equal(canInitiateCheckoutAction('idle'), true);
  assert.equal(canInitiateCheckoutAction('creating_order'), false);
  assert.equal(canInitiateCheckoutAction('gateway_open'), false);
  assert.equal(canInitiateCheckoutAction('verifying_server'), false);
  assert.equal(canInitiateCheckoutAction('verified'), false);

  assert.equal(canSubmitGatewayPayment('ready_for_gateway', validOrder).allowed, true);
  assert.equal(canSubmitGatewayPayment('gateway_open', validOrder).allowed, false);
  assert.equal(canSubmitGatewayPayment('verifying_server', validOrder).allowed, false);
  assert.equal(canSubmitGatewayPayment('verified', validOrder).allowed, false);
  assert.equal(
    canSubmitGatewayPayment('ready_for_gateway', { ...validOrder, keyId: '' }).allowed,
    false
  );
});

test('8. Billing profile validation catches invalid email, GSTIN, and PAN formats', () => {
  const invalidErrors = validateBillingProfileDraft({
    legalBusinessName: '',
    billingEmail: 'not-an-email',
    billingPhone: '',
    gstin: 'INVALID123',
    pan: 'BADPAN',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'India',
  });
  assert.equal(invalidErrors.length, 4);

  const validErrors = validateBillingProfileDraft({
    legalBusinessName: 'Acme India Pvt Ltd',
    billingEmail: 'finance@acme.in',
    billingPhone: '+91 9876543210',
    gstin: '29AABCN1234F1Z5',
    pan: 'AABCN1234F',
    addressLine1: 'MG Road',
    addressLine2: '',
    city: 'Bengaluru',
    state: 'Karnataka',
    postalCode: '560001',
    country: 'India',
  });
  assert.deepEqual(validErrors, []);
});

test('9. RBAC fail-closed permissions enforce view/edit and owner/admin boundaries', () => {
  // Empty permissions -> completely denied
  const emptyPerms = resolveBillingPermissions([], 'owner', false);
  assert.equal(emptyPerms.canView, false);
  assert.equal(emptyPerms.canManageSubscription, false);

  // Employee -> denied
  const employeePerms = resolveBillingPermissions(
    [
      {
        role: 'employee',
        moduleKey: 'subscription-billing',
        canView: false,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
    ],
    'employee',
    false
  );
  assert.equal(employeePerms.canView, false);
  assert.equal(employeePerms.canManageSubscription, false);
  assert.equal(employeePerms.canViewSensitivePaymentDetails, false);

  // Manager granted custom view+edit in table STILL cannot manage subscriptions because backend requires owner/admin
  const managerCustomPerms = resolveBillingPermissions(
    [
      {
        role: 'manager',
        moduleKey: 'subscription-billing',
        canView: true,
        canCreate: false,
        canEdit: true,
        canDelete: false,
      },
    ],
    'manager',
    false
  );
  assert.equal(managerCustomPerms.canView, true);
  assert.equal(managerCustomPerms.canManageSubscription, false);
  assert.equal(managerCustomPerms.canViewSensitivePaymentDetails, false);

  // Owner with view+edit -> full management
  const ownerPerms = resolveBillingPermissions(
    [
      {
        role: 'owner',
        moduleKey: 'subscription-billing',
        canView: true,
        canCreate: true,
        canEdit: true,
        canDelete: true,
      },
    ],
    'owner',
    false
  );
  assert.equal(ownerPerms.canView, true);
  assert.equal(ownerPerms.canManageSubscription, true);
  assert.equal(ownerPerms.canViewSensitivePaymentDetails, true);
  assert.equal(ownerPerms.canAccessSuperAdmin, false);

  assert.equal(maskPaymentReference('pay_Live99887766', false), '••••7766');
  assert.equal(maskPaymentReference('pay_Live99887766', true), 'pay_Live99887766');
});

test('10. Cross-tenant isolation rejects foreign org bundles and strips cross-tenant invoices/transactions', () => {
  const bundle = buildFixtureSubscriptionBundle(10);
  // Inject foreign org records into bundle
  const polluted: SubscriptionBundle = {
    ...bundle,
    invoices: [
      ...bundle.invoices,
      { ...bundle.invoices[0], id: 999, organizationId: 99, invoiceNumber: 'FOREIGN-INV-999' },
    ],
    transactions: [
      ...bundle.transactions,
      { ...bundle.transactions[0], id: 999, organizationId: 99, providerOrderId: 'order_FOREIGN' },
    ],
  };

  const scoped = scopeBillingBundleByOrg(polluted, 10);
  assert.ok(scoped);
  assert.equal(scoped.invoices.some((i) => i.organizationId === 99), false);
  assert.equal(scoped.transactions.some((t) => t.organizationId === 99), false);

  // Entire bundle rejected if subscription belongs to another tenant
  const wrongTenant = scopeBillingBundleByOrg(polluted, 77);
  assert.equal(wrongTenant, null);
});

test('11. SSR rendering enforces RBAC denial, read-only masking, owner controls, and unavailable plan state', () => {
  const deniedHtml = renderBillingWithRole('employee', [
    {
      role: 'employee',
      moduleKey: 'subscription-billing',
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
    },
  ]);
  assert.ok(deniedHtml.includes('Access Restricted'));
  assert.equal(deniedHtml.includes('Manage Plan'), false);

  const readOnlyHtml = renderBillingWithRole('manager', [
    {
      role: 'manager',
      moduleKey: 'subscription-billing',
      canView: true,
      canCreate: false,
      canEdit: false,
      canDelete: false,
    },
  ]);
  assert.ok(readOnlyHtml.includes('Subscription &amp; Billing'));
  assert.equal(readOnlyHtml.includes('Manage Plan'), false);

  const ownerHtml = renderBillingWithRole('owner', [
    {
      role: 'owner',
      moduleKey: 'subscription-billing',
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    },
  ]);
  assert.ok(ownerHtml.includes('Subscription &amp; Billing'));
  assert.ok(ownerHtml.includes('Manage Plan'));
  assert.ok(ownerHtml.includes('Plans &amp; Comparison'));

  // Empty/unavailable plans renders honest empty state instead of fake pricing
  const emptyPlansHtml = renderToStaticMarkup(
    React.createElement(PlansComparisonView, {
      parsedPlans: [],
      billingCycle: 'annual',
      onBillingCycleChange: () => {},
      canManage: true,
      busyAction: false,
      onSelectPaidPlan: () => {},
      onRequestTrial: () => {},
      onRequestFreeDowngrade: () => {},
    })
  );
  assert.ok(emptyPlansHtml.includes('No configured subscription plans available'));

  // Billing history masks sensitive references for unauthorized viewers
  const fixture = buildFixtureSubscriptionBundle(10);
  const maskedHistoryHtml = renderToStaticMarkup(
    React.createElement(BillingHistoryPanel, {
      invoices: fixture.invoices,
      transactions: fixture.transactions,
      organizationName: 'Nexora Retail Pvt Ltd',
      canViewSensitive: false,
      canExport: true,
      onNotify: () => {},
    })
  );
  assert.ok(maskedHistoryHtml.includes('Sensitive Payment References Masked'));
  assert.ok(maskedHistoryHtml.includes('Issued (Unpaid)'));
});

test('12. UI hygiene and security scan across Subscription & Billing module files', () => {
  const files = [
    path.resolve(process.cwd(), 'src/components/modules/SubscriptionBillingModuleView.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/billing/BillingHelpers.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/billing/PlansComparisonView.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/billing/BillingHistoryPanel.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/billing/SubscriptionCheckoutModal.tsx'),
    path.resolve(process.cwd(), 'src/lib/billingModule.ts'),
  ];

  for (const filePath of files) {
    const src = fs.readFileSync(filePath, 'utf8');
    const name = path.basename(filePath);
    assert.equal(src.includes('Sparkles'), false, `${name} must not use Sparkles`);
    assert.equal(src.includes('border-l-4'), false, `${name} must not use border-l-4`);
    assert.equal(src.includes('rzp_test_nexora_sandbox'), false, `${name} must not hardcode fake sandbox keys`);
    assert.equal(src.includes('Phase 8 Live'), false, `${name} must not use mechanical Phase badges`);
    assert.equal(src.includes('window.alert'), false, `${name} must not use window.alert`);
    assert.equal(src.includes('window.open'), false, `${name} must not use window.open`);
    assert.equal(src.includes('window.location.reload'), false, `${name} must not use reload`);
    assert.equal(src.includes('dangerouslySetInnerHTML'), false, `${name} must not inject raw HTML`);
  }
});
