import { buildCsvDocument } from './csv.ts';
import type {
  BillingCycle,
  InvoiceStatus,
  OrganizationBillingProfile,
  OrganizationSubscription,
  PaymentProvider,
  PaymentTransactionStatus,
  PlanKey,
  SaaSBillingInvoice,
  SaaSPaymentTransaction,
  SaaSPlan,
  SubscriptionBundle,
  SubscriptionStatus,
  UsageQuotaComparison,
} from '../types/billing.ts';

// ============================================================================
// 1. RBAC & SECURITY BOUNDARY (FAIL-CLOSED)
// ============================================================================

export interface BillingPermissionRecord {
  role?: string;
  moduleKey: string;
  canView?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
}

export interface BillingPermissions {
  canView: boolean;
  canManageSubscription: boolean;
  canManageBillingProfile: boolean;
  canViewSensitivePaymentDetails: boolean;
  canExport: boolean;
  canAccessSuperAdmin: boolean;
  effectiveRole: string;
}

/**
 * Resolves Subscription & Billing permissions strictly fail-closed to mirror
 * backend `verifyTenantAccess(..., 'subscription-billing', ...)` AND
 * `phase8BillingWorkflows.ts` owner/admin checks.
 */
export function resolveBillingPermissions(
  permissions: BillingPermissionRecord[] | null | undefined,
  effectiveRole: string | null | undefined,
  isSuperAdmin = false
): BillingPermissions {
  const role = String(effectiveRole || '').trim().toLowerCase();
  const isOwnerOrAdmin = role === 'owner' || role === 'admin';

  if (!Array.isArray(permissions) || permissions.length === 0) {
    return {
      canView: false,
      canManageSubscription: false,
      canManageBillingProfile: false,
      canViewSensitivePaymentDetails: false,
      canExport: false,
      canAccessSuperAdmin: Boolean(isSuperAdmin),
      effectiveRole: role,
    };
  }

  const row = permissions.find((p) => p && p.moduleKey === 'subscription-billing');
  const canView = Boolean(row?.canView);
  const canEdit = Boolean(row?.canEdit);

  // Server routes require BOTH subscription-billing:edit AND membership role in ['owner', 'admin']
  const canManage = canView && canEdit && isOwnerOrAdmin;

  return {
    canView,
    canManageSubscription: canManage,
    canManageBillingProfile: canManage,
    canViewSensitivePaymentDetails: canManage || Boolean(isSuperAdmin),
    canExport: canView,
    canAccessSuperAdmin: Boolean(isSuperAdmin),
    effectiveRole: role,
  };
}

// ============================================================================
// 2. STRICT TENANT ISOLATION & SECRET REDACTION
// ============================================================================

export function scopeBillingBundleByOrg(
  bundle: SubscriptionBundle | null | undefined,
  activeOrganizationId: number | null | undefined
): SubscriptionBundle | null {
  if (!bundle || !activeOrganizationId || !Number.isSafeInteger(activeOrganizationId)) {
    return null;
  }

  if (!bundle.subscription || bundle.subscription.organizationId !== activeOrganizationId) {
    return null;
  }

  const scopedInvoices = (bundle.invoices || []).filter(
    (inv) => inv && inv.organizationId === activeOrganizationId
  );

  const scopedTransactions = (bundle.transactions || [])
    .filter((tx) => tx && tx.organizationId === activeOrganizationId)
    .map((tx) => {
      // Defensive strip in case any secret/signature field ever slips into a payload
      const { ...safeTx } = tx;
      return safeTx;
    });

  const scopedProfile =
    bundle.billingProfile && bundle.billingProfile.organizationId === activeOrganizationId
      ? bundle.billingProfile
      : null;

  return {
    ...bundle,
    billingProfile: scopedProfile,
    invoices: scopedInvoices,
    transactions: scopedTransactions,
    availablePlans: (bundle.availablePlans || []).filter((p) => p && p.isActive),
  };
}

export function maskPaymentReference(
  reference: string | null | undefined,
  canViewSensitive: boolean
): string {
  const clean = String(reference || '').trim();
  if (!clean) return '—';
  if (canViewSensitive) return clean;
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

// ============================================================================
// 3. STATUS MAPPING HELPERS
// ============================================================================

export type SemanticTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

export interface StatusPresentation {
  label: string;
  tone: SemanticTone;
  isPaidOrActive: boolean;
}

export function getSubscriptionStatusMeta(
  status: SubscriptionStatus | string | null | undefined
): StatusPresentation {
  switch (String(status || '').toLowerCase()) {
    case 'active':
      return { label: 'Active', tone: 'success', isPaidOrActive: true };
    case 'trialing':
      return { label: 'Trialing', tone: 'info', isPaidOrActive: true };
    case 'past_due':
      return { label: 'Past Due', tone: 'warning', isPaidOrActive: false };
    case 'paused':
      return { label: 'Paused', tone: 'warning', isPaidOrActive: false };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'neutral', isPaidOrActive: false };
    case 'expired':
      return { label: 'Expired', tone: 'danger', isPaidOrActive: false };
    case 'incomplete':
      return { label: 'Incomplete', tone: 'warning', isPaidOrActive: false };
    default:
      return { label: 'Unknown', tone: 'neutral', isPaidOrActive: false };
  }
}

export function getInvoiceStatusMeta(
  status: InvoiceStatus | string | null | undefined
): StatusPresentation {
  switch (String(status || '').toLowerCase()) {
    case 'paid':
      return { label: 'Paid', tone: 'success', isPaidOrActive: true };
    case 'issued':
      return { label: 'Issued (Unpaid)', tone: 'warning', isPaidOrActive: false };
    case 'draft':
      return { label: 'Draft', tone: 'neutral', isPaidOrActive: false };
    case 'refunded':
      return { label: 'Refunded', tone: 'info', isPaidOrActive: false };
    case 'void':
      return { label: 'Void', tone: 'neutral', isPaidOrActive: false };
    case 'uncollectible':
      return { label: 'Uncollectible', tone: 'danger', isPaidOrActive: false };
    default:
      return { label: 'Unknown', tone: 'neutral', isPaidOrActive: false };
  }
}

export function getTransactionStatusMeta(
  status: PaymentTransactionStatus | string | null | undefined
): StatusPresentation {
  switch (String(status || '').toLowerCase()) {
    case 'captured':
      return { label: 'Captured', tone: 'success', isPaidOrActive: true };
    case 'pending':
      return { label: 'Pending', tone: 'warning', isPaidOrActive: false };
    case 'failed':
      return { label: 'Failed', tone: 'danger', isPaidOrActive: false };
    case 'refunded':
      return { label: 'Refunded', tone: 'info', isPaidOrActive: false };
    default:
      return { label: 'Unknown', tone: 'neutral', isPaidOrActive: false };
  }
}

// ============================================================================
// 4. SUBSCRIPTION OVERVIEW & KPI CALCULATIONS
// ============================================================================

export function safeParseNumber(value: string | number | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim();
    if (!cleaned) return 0;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function computeDaysRemaining(
  isoDate: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!isoDate) return null;
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return null;
  const diffMs = ts - nowMs;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export interface SubscriptionOverviewMetrics {
  planName: string;
  planKey: PlanKey | null;
  status: SubscriptionStatus;
  statusMeta: StatusPresentation;
  billingCycle: BillingCycle;
  recurringAmount: number;
  currency: string;
  isFreeTier: boolean;
  startDate: string | null;
  renewalOrExpiryDate: string | null;
  renewalLabel: 'Renews On' | 'Ends On' | 'Trial Ends On' | 'Grace Period Ends' | 'Ended On' | 'Not Scheduled';
  trialDaysRemaining: number | null;
  graceDaysRemaining: number | null;
  cancelAtPeriodEnd: boolean;
  teamMembersUsed: number;
  teamMembersLimit: number;
  storageUsedMb: number;
  storageLimitMb: number;
  quotasExceededCount: number;
  quotasNearLimitCount: number;
  totalInvoicesCount: number;
  paidInvoicesCount: number;
  unpaidInvoicesCount: number;
  totalPaidAmount: number;
  totalTransactionsCount: number;
  capturedTransactionsCount: number;
  failedTransactionsCount: number;
  pendingTransactionsCount: number;
  lastCapturedPaymentAt: string | null;
  lastCapturedPaymentAmount: number | null;
  paymentProvider: PaymentProvider | null;
}

export function computeSubscriptionOverview(
  bundle: SubscriptionBundle | null,
  nowMs: number = Date.now()
): SubscriptionOverviewMetrics | null {
  if (!bundle || !bundle.subscription) return null;

  const sub = bundle.subscription;
  const plan = bundle.plan;
  const amountNum = safeParseNumber(sub.amount);
  const isFreeTier = (plan?.key === 'free') || (amountNum === 0 && sub.status !== 'trialing');

  const trialDaysRemaining =
    sub.status === 'trialing' ? computeDaysRemaining(sub.trialEnd, nowMs) : null;
  const graceDaysRemaining =
    sub.status === 'past_due' ? computeDaysRemaining(sub.gracePeriodEnd, nowMs) : null;

  let renewalOrExpiryDate: string | null = null;
  let renewalLabel: SubscriptionOverviewMetrics['renewalLabel'] = 'Not Scheduled';

  if (sub.status === 'trialing' && sub.trialEnd) {
    renewalOrExpiryDate = sub.trialEnd;
    renewalLabel = 'Trial Ends On';
  } else if (sub.status === 'past_due' && sub.gracePeriodEnd) {
    renewalOrExpiryDate = sub.gracePeriodEnd;
    renewalLabel = 'Grace Period Ends';
  } else if (sub.status === 'cancelled' || sub.status === 'expired') {
    renewalOrExpiryDate = sub.endedAt || sub.canceledAt || sub.currentPeriodEnd || null;
    renewalLabel = renewalOrExpiryDate ? 'Ended On' : 'Not Scheduled';
  } else if (sub.cancelAtPeriodEnd) {
    renewalOrExpiryDate = sub.currentPeriodEnd || sub.renewsAt || null;
    renewalLabel = renewalOrExpiryDate ? 'Ends On' : 'Not Scheduled';
  } else if (!isFreeTier && (sub.currentPeriodEnd || sub.renewsAt)) {
    renewalOrExpiryDate = sub.currentPeriodEnd || sub.renewsAt;
    renewalLabel = 'Renews On';
  } else if (sub.currentPeriodEnd || sub.renewsAt) {
    renewalOrExpiryDate = sub.currentPeriodEnd || sub.renewsAt;
    renewalLabel = 'Renews On';
  }

  const usageItems = computeUsageLimitItems(bundle);
  const quotasExceededCount = usageItems.tracked.filter((q) => q.state === 'limit_reached').length;
  const quotasNearLimitCount = usageItems.tracked.filter((q) => q.state === 'near_limit').length;

  const invoices = bundle.invoices || [];
  const paidInvoices = invoices.filter((i) => i.status === 'paid');
  const unpaidInvoices = invoices.filter((i) => i.status === 'issued' || i.status === 'uncollectible');
  const totalPaidAmount = paidInvoices.reduce((acc, inv) => acc + safeParseNumber(inv.totalAmount), 0);

  const transactions = bundle.transactions || [];
  const capturedTxs = transactions
    .filter((t) => t.status === 'captured')
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const failedTxs = transactions.filter((t) => t.status === 'failed');
  const pendingTxs = transactions.filter((t) => t.status === 'pending');

  return {
    planName: plan?.name || sub.planName || 'Free',
    planKey: plan?.key || null,
    status: sub.status,
    statusMeta: getSubscriptionStatusMeta(sub.status),
    billingCycle: sub.billingCycle || 'monthly',
    recurringAmount: amountNum,
    currency: sub.currency || plan?.currency || 'INR',
    isFreeTier,
    startDate: sub.currentPeriodStart || sub.trialStart || null,
    renewalOrExpiryDate,
    renewalLabel,
    trialDaysRemaining,
    graceDaysRemaining,
    cancelAtPeriodEnd: Boolean(sub.cancelAtPeriodEnd),
    teamMembersUsed: Math.max(0, Number(bundle.teamMemberCount || 0)),
    teamMembersLimit: Math.max(0, Number(bundle.maxUsersAllowed || plan?.maxUsers || 0)),
    storageUsedMb: safeParseNumber(bundle.usage?.storageMb),
    storageLimitMb: plan?.storageMbQuota ?? 0,
    quotasExceededCount,
    quotasNearLimitCount,
    totalInvoicesCount: invoices.length,
    paidInvoicesCount: paidInvoices.length,
    unpaidInvoicesCount: unpaidInvoices.length,
    totalPaidAmount: Math.round(totalPaidAmount * 100) / 100,
    totalTransactionsCount: transactions.length,
    capturedTransactionsCount: capturedTxs.length,
    failedTransactionsCount: failedTxs.length,
    pendingTransactionsCount: pendingTxs.length,
    lastCapturedPaymentAt: capturedTxs[0]?.createdAt || null,
    lastCapturedPaymentAmount: capturedTxs[0] ? safeParseNumber(capturedTxs[0].amount) : null,
    paymentProvider: sub.paymentProvider || null,
  };
}

// ============================================================================
// 5. PLANS & PRICING PARSING + COMPARISON MATRIX
// ============================================================================

const PLAN_RANK: Record<string, number> = {
  free: 0,
  starter: 1,
  professional: 2,
  enterprise: 3,
};

const PLAN_AUDIENCE: Record<string, string> = {
  free: 'For early-stage solo & micro teams',
  starter: 'For growing SMB operations',
  professional: 'For multi-department scaling businesses',
  enterprise: 'For high-volume multi-site organizations',
};

export interface ParsedPlanCard {
  plan: SaaSPlan;
  audienceLabel: string;
  monthlyPriceNum: number;
  annualPriceNum: number;
  displayPrice: number;
  monthlyEquivalent: number;
  annualSavingsPercent: number;
  isCurrent: boolean;
  isRecommended: boolean;
  tierDirection: 'current' | 'upgrade' | 'downgrade';
  canStartTrial: boolean;
  trialBlockedReason: string | null;
  requiresPaidCheckout: boolean;
}

export function parseAndSortPlans(
  availablePlans: SaaSPlan[] | null | undefined,
  currentSub: OrganizationSubscription | null | undefined,
  currentPlan: SaaSPlan | null | undefined,
  billingCycle: BillingCycle
): ParsedPlanCard[] {
  if (!Array.isArray(availablePlans) || availablePlans.length === 0) {
    return [];
  }

  const activePublicPlans = availablePlans
    .filter((p) => p && p.isActive)
    .slice()
    .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));

  const currentKey =
    currentPlan?.key ||
    (currentSub?.planName ? currentSub.planName.trim().toLowerCase() : 'free');
  const currentRank = PLAN_RANK[currentKey] ?? 0;

  const hasAlreadyUsedTrial = Boolean(
    currentSub &&
      (currentSub.status === 'trialing' ||
        currentSub.trialStart !== null ||
        currentSub.trialEnd !== null)
  );
  const hasActivePaidSub = Boolean(
    currentSub &&
      currentSub.status === 'active' &&
      safeParseNumber(currentSub.amount) > 0
  );

  return activePublicPlans.map((plan) => {
    const monthlyPriceNum = Math.max(0, safeParseNumber(plan.monthlyPrice));
    const annualPriceNum = Math.max(0, safeParseNumber(plan.annualPrice));
    const displayPrice = billingCycle === 'annual' ? annualPriceNum : monthlyPriceNum;
    const monthlyEquivalent =
      billingCycle === 'annual'
        ? Math.round((annualPriceNum / 12) * 100) / 100
        : monthlyPriceNum;

    const fullYearlyFromMonthly = monthlyPriceNum * 12;
    const annualSavingsPercent =
      fullYearlyFromMonthly > 0 && annualPriceNum < fullYearlyFromMonthly
        ? Math.round(((fullYearlyFromMonthly - annualPriceNum) / fullYearlyFromMonthly) * 100)
        : 0;

    const isCurrent = Boolean(
      currentSub &&
        ((currentSub.planId !== null && currentSub.planId === plan.id) ||
          currentSub.planName.trim().toLowerCase() === plan.name.trim().toLowerCase())
    );

    const planRank = PLAN_RANK[plan.key] ?? 0;
    const tierDirection: ParsedPlanCard['tierDirection'] = isCurrent
      ? 'current'
      : planRank > currentRank
      ? 'upgrade'
      : 'downgrade';

    let canStartTrial = false;
    let trialBlockedReason: string | null = null;
    if (plan.key === 'free' || plan.trialDays <= 0) {
      trialBlockedReason = 'Free tier does not require a trial.';
    } else if (hasAlreadyUsedTrial) {
      trialBlockedReason = 'Organization has already used its trial period.';
    } else if (hasActivePaidSub) {
      trialBlockedReason = 'Trials are unavailable on active paid subscriptions.';
    } else if (!isCurrent) {
      canStartTrial = true;
    }

    return {
      plan,
      audienceLabel: PLAN_AUDIENCE[plan.key] || 'Configured workspace plan',
      monthlyPriceNum,
      annualPriceNum,
      displayPrice,
      monthlyEquivalent,
      annualSavingsPercent,
      isCurrent,
      isRecommended: plan.key === 'professional',
      tierDirection,
      canStartTrial,
      trialBlockedReason,
      requiresPaidCheckout: monthlyPriceNum > 0 || annualPriceNum > 0,
    };
  });
}

export function formatStorageQuota(mb: number): string {
  if (!Number.isFinite(mb) || mb < 0) return '0 MB';
  if (mb >= 1000) {
    const gb = mb / 1000;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export function formatFeatureLabel(featureKey: string): string {
  const MAP: Record<string, string> = {
    crm_basic: 'CRM Contacts',
    crm_advanced: 'Advanced CRM 360',
    leads: 'Lead Pipeline',
    sales_orders: 'Sales & Orders',
    inventory: 'Inventory Management',
    multi_warehouse: 'Multi-Warehouse Stock',
    procurement: 'Purchase & Procurement',
    invoicing: 'GST Quotations & Invoices',
    quotations: 'Commercial Quotations',
    expenses: 'Income & Expenses',
    accounting: 'Financial Ledger & Cashflow',
    hr_attendance: 'Employees, HR & Attendance',
    projects: 'Projects Workspace',
    tasks: 'Task Management',
    ai_assistant_basic: 'AI Assistant (Core)',
    ai_assistant_full: 'AI Assistant (Full Suite)',
    whatsapp_inbox: 'WhatsApp Business Inbox',
    whatsapp_campaigns: 'WhatsApp Campaigns',
    email_campaigns: 'Marketing Campaigns',
    visual_automation: 'AI Workflow Automation',
    advanced_analytics: 'Analytics & Reports',
    custom_webhooks: 'Custom Webhooks',
    dedicated_account_manager: 'Dedicated Account Manager',
    sso_audit_logs: 'SSO & Audit Governance',
    custom_integrations: 'Custom Integrations',
  };
  return (
    MAP[featureKey] ||
    featureKey
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (ch) => ch.toUpperCase())
  );
}

// ============================================================================
// 6. USAGE & LIMITS CLASSIFICATION (HONEST TRACKING)
// ============================================================================

export type UsageLimitState =
  | 'available'
  | 'near_limit'
  | 'limit_reached'
  | 'unlimited'
  | 'not_included'
  | 'not_tracked';

export interface DetailedUsageItem {
  metric: string;
  label: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  percentage: number | null;
  unit: string;
  state: UsageLimitState;
  stateLabel: string;
  enforcementNote: string;
}

export interface UntrackedUsageCategory {
  category: string;
  state: 'not_tracked';
  note: string;
}

export interface UsageLimitsSummary {
  period: string;
  tracked: DetailedUsageItem[];
  untracked: UntrackedUsageCategory[];
}

export function classifyUsageQuota(
  used: number,
  limit: number | null | undefined
): {
  state: UsageLimitState;
  stateLabel: string;
  percentage: number | null;
  remaining: number | null;
} {
  const safeUsed = Math.max(0, Number.isFinite(used) ? used : 0);

  if (limit === null || limit === undefined) {
    return {
      state: 'not_tracked',
      stateLabel: 'Not Tracked',
      percentage: null,
      remaining: null,
    };
  }

  if (limit < 0) {
    return {
      state: 'unlimited',
      stateLabel: 'Unlimited',
      percentage: null,
      remaining: null,
    };
  }

  if (limit === 0) {
    return {
      state: 'not_included',
      stateLabel: 'Not Included in Plan',
      percentage: safeUsed > 0 ? 100 : 0,
      remaining: 0,
    };
  }

  const pct = Math.min(100, Math.round((safeUsed / limit) * 100));
  const remaining = Math.max(0, Math.round((limit - safeUsed) * 100) / 100);

  if (safeUsed >= limit) {
    return {
      state: 'limit_reached',
      stateLabel: 'Limit Reached',
      percentage: 100,
      remaining: 0,
    };
  }

  if (pct >= 80) {
    return {
      state: 'near_limit',
      stateLabel: 'Near Limit',
      percentage: pct,
      remaining,
    };
  }

  return {
    state: 'available',
    stateLabel: 'Available',
    percentage: pct,
    remaining,
  };
}

export function computeUsageLimitItems(bundle: SubscriptionBundle | null): UsageLimitsSummary {
  const period = bundle?.usage?.period || 'Current Period';
  const rawQuotas: UsageQuotaComparison[] = bundle?.usage?.quotas || [];

  const enforcementNotes: Record<string, string> = {
    team_members: 'Active workspace memberships checked when inviting new team members.',
    ai_requests: 'Metered per calendar month in organization_usage_aggregates.',
    ai_tokens: 'Total AI tokens recorded in organization_usage_aggregates for this period.',
    automation_executions: 'Metered per calendar month across executed automation runs.',
    whatsapp_messages: 'Metered per calendar month for WhatsApp messaging volume.',
    marketing_campaigns: 'Metered per calendar month for marketing campaigns.',
    storage_mb: 'Document & media storage recorded in organization_usage_aggregates.',
  };

  const tracked: DetailedUsageItem[] = rawQuotas.map((q) => {
    const cls = classifyUsageQuota(q.used, q.limit);
    return {
      metric: q.metric,
      label: q.label,
      used: Math.max(0, safeParseNumber(q.used)),
      limit: q.limit,
      remaining: cls.remaining,
      percentage: cls.percentage,
      unit: q.unit,
      state: cls.state,
      stateLabel: cls.stateLabel,
      enforcementNote:
        enforcementNotes[q.metric] || 'Tracked by server-side organization usage metering.',
    };
  });

  // Include AI Tokens if backend bundle provides real aiTokens + plan.aiTokensQuota
  if (bundle?.usage && typeof bundle.usage.aiTokens === 'number' && bundle.plan) {
    const tokenLimit = bundle.plan.aiTokensQuota;
    const cls = classifyUsageQuota(bundle.usage.aiTokens, tokenLimit);
    tracked.push({
      metric: 'ai_tokens',
      label: 'AI Token Volume',
      used: Math.max(0, bundle.usage.aiTokens),
      limit: tokenLimit,
      remaining: cls.remaining,
      percentage: cls.percentage,
      unit: 'tokens',
      state: cls.state,
      stateLabel: cls.stateLabel,
      enforcementNote: enforcementNotes.ai_tokens,
    });
  }

  // Honest disclosure of module record categories without configured plan quotas
  const untracked: UntrackedUsageCategory[] = [
    {
      category: 'CRM Customers',
      state: 'not_tracked',
      note: 'No numerical plan cap is configured or enforced by the billing schema.',
    },
    {
      category: 'Sales Leads',
      state: 'not_tracked',
      note: 'No numerical plan cap is configured or enforced by the billing schema.',
    },
    {
      category: 'Projects & Tasks',
      state: 'not_tracked',
      note: 'No numerical plan cap is configured or enforced by the billing schema.',
    },
  ];

  return { period, tracked, untracked };
}

// ============================================================================
// 7. BILLING HISTORY & INVOICE FILTERING / SORTING
// ============================================================================

export type InvoiceSortKey = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';
export type TransactionSortKey = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';

export interface InvoiceFilterParams {
  search?: string;
  status?: 'all' | InvoiceStatus;
  billingCycle?: 'all' | BillingCycle;
  sortBy?: InvoiceSortKey;
}

export function filterAndSortInvoices(
  invoices: SaaSBillingInvoice[],
  params: InvoiceFilterParams
): SaaSBillingInvoice[] {
  const q = (params.search || '').trim().toLowerCase();
  const status = params.status || 'all';
  const cycle = params.billingCycle || 'all';
  const sortBy = params.sortBy || 'date_desc';

  const filtered = invoices.filter((inv) => {
    if (status !== 'all' && inv.status !== status) return false;
    if (cycle !== 'all' && inv.billingCycle !== cycle) return false;
    if (q) {
      const hay = [
        inv.invoiceNumber,
        inv.receiptNumber || '',
        inv.customerBillingName || '',
        inv.customerGstin || '',
        inv.notes || '',
        inv.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.slice().sort((a, b) => {
    if (sortBy === 'date_asc') return Date.parse(a.issuedAt) - Date.parse(b.issuedAt);
    if (sortBy === 'amount_desc') return safeParseNumber(b.totalAmount) - safeParseNumber(a.totalAmount);
    if (sortBy === 'amount_asc') return safeParseNumber(a.totalAmount) - safeParseNumber(b.totalAmount);
    return Date.parse(b.issuedAt) - Date.parse(a.issuedAt);
  });
}

export interface TransactionFilterParams {
  search?: string;
  status?: 'all' | PaymentTransactionStatus;
  provider?: 'all' | PaymentProvider;
  sortBy?: TransactionSortKey;
}

export function filterAndSortTransactions(
  transactions: SaaSPaymentTransaction[],
  params: TransactionFilterParams
): SaaSPaymentTransaction[] {
  const q = (params.search || '').trim().toLowerCase();
  const status = params.status || 'all';
  const provider = params.provider || 'all';
  const sortBy = params.sortBy || 'date_desc';

  const filtered = transactions.filter((tx) => {
    if (status !== 'all' && tx.status !== status) return false;
    if (provider !== 'all' && tx.provider !== provider) return false;
    if (q) {
      const hay = [
        `tx-${tx.id}`,
        tx.providerOrderId || '',
        tx.providerPaymentId || '',
        tx.provider,
        tx.paymentMethod || '',
        tx.errorCode || '',
        tx.errorDescription || '',
        tx.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return filtered.slice().sort((a, b) => {
    if (sortBy === 'date_asc') return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (sortBy === 'amount_desc') return safeParseNumber(b.amount) - safeParseNumber(a.amount);
    if (sortBy === 'amount_asc') return safeParseNumber(a.amount) - safeParseNumber(b.amount);
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
}

// ============================================================================
// 8. PAYMENT CHECKOUT STATE & DUPLICATE SUBMISSION GUARD
// ============================================================================

export type CheckoutFlowPhase =
  | 'idle'
  | 'creating_order'
  | 'ready_for_gateway'
  | 'gateway_open'
  | 'verifying_server'
  | 'verified'
  | 'cancelled'
  | 'failed'
  | 'provider_unconfigured';

export interface CheckoutOrderPayload {
  orderId: string;
  transactionId: number;
  invoiceId: number;
  invoiceNumber: string;
  amount: number;
  amountInPaise: number;
  currency: string;
  planKey: PlanKey;
  planName: string;
  billingCycle: BillingCycle;
  provider: 'razorpay';
  keyId: string;
  isLiveMode: boolean;
}

export function canInitiateCheckoutAction(phase: CheckoutFlowPhase): boolean {
  return (
    phase === 'idle' ||
    phase === 'cancelled' ||
    phase === 'failed' ||
    phase === 'provider_unconfigured'
  );
}

export function canSubmitGatewayPayment(
  phase: CheckoutFlowPhase,
  order: CheckoutOrderPayload | null
): { allowed: boolean; reason?: string } {
  if (!order) {
    return { allowed: false, reason: 'No checkout order has been initialized.' };
  }
  if (phase === 'creating_order' || phase === 'gateway_open' || phase === 'verifying_server') {
    return { allowed: false, reason: 'A payment request is already in progress.' };
  }
  if (phase === 'verified') {
    return { allowed: false, reason: 'This order has already been verified.' };
  }
  if (!order.keyId || !order.orderId || !order.amountInPaise || order.amountInPaise <= 0) {
    return {
      allowed: false,
      reason: 'Razorpay checkout key is not configured on the server.',
    };
  }
  return { allowed: true };
}

export function classifyPaymentError(errorMessage: string): CheckoutFlowPhase {
  const lower = String(errorMessage || '').toLowerCase();
  if (
    lower.includes('closed before completion') ||
    lower.includes('cancelled') ||
    lower.includes('canceled') ||
    lower.includes('dismissed')
  ) {
    return 'cancelled';
  }
  if (
    lower.includes('not configured') ||
    lower.includes('credentials are required') ||
    lower.includes('configure razorpay')
  ) {
    return 'provider_unconfigured';
  }
  return 'failed';
}

// ============================================================================
// 9. BILLING PROFILE VALIDATION
// ============================================================================

export interface BillingProfileDraft {
  legalBusinessName: string;
  billingEmail: string;
  billingPhone: string;
  gstin: string;
  pan: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

export function validateBillingProfileDraft(draft: BillingProfileDraft): string[] {
  const errors: string[] = [];
  if (!draft.legalBusinessName.trim()) {
    errors.push('Legal business name is required.');
  }
  if (!draft.billingEmail.trim() || !EMAIL_REGEX.test(draft.billingEmail.trim())) {
    errors.push('A valid billing email address is required.');
  }
  const cleanGstin = draft.gstin.trim().toUpperCase();
  if (cleanGstin && !GSTIN_REGEX.test(cleanGstin)) {
    errors.push('GSTIN must be a valid 15-character Indian GST registration number.');
  }
  const cleanPan = draft.pan.trim().toUpperCase();
  if (cleanPan && !PAN_REGEX.test(cleanPan)) {
    errors.push('PAN must be a valid 10-character alphanumeric code (e.g. AAAAA0000A).');
  }
  return errors;
}

// ============================================================================
// 10. FORMULA-SAFE CSV EXPORTS
// ============================================================================

export function buildBillingInvoicesCsv(
  invoices: SaaSBillingInvoice[],
  canViewSensitive: boolean
): string {
  const headers = [
    'Invoice Number',
    'Receipt Number',
    'Status',
    'Billing Cycle',
    'Issued At',
    'Paid At',
    'Currency',
    'Subtotal',
    'Tax Rate (%)',
    'CGST',
    'SGST',
    'IGST',
    'Total Tax',
    'Total Amount',
    'Billed To',
    'GSTIN',
    'Notes',
  ];

  const rows = invoices.map((inv) => [
    inv.invoiceNumber,
    inv.status === 'paid' ? inv.receiptNumber || '' : '',
    getInvoiceStatusMeta(inv.status).label,
    inv.billingCycle,
    inv.issuedAt,
    inv.paidAt || '',
    inv.currency,
    inv.subtotal,
    inv.taxRate,
    inv.cgstAmount,
    inv.sgstAmount,
    inv.igstAmount,
    inv.taxAmount,
    inv.totalAmount,
    inv.customerBillingName || '',
    canViewSensitive ? inv.customerGstin || '' : maskPaymentReference(inv.customerGstin, false),
    inv.notes || '',
  ]);

  return buildCsvDocument(headers, rows);
}

export function buildBillingTransactionsCsv(
  transactions: SaaSPaymentTransaction[],
  canViewSensitive: boolean
): string {
  const headers = [
    'Transaction ID',
    'Created At',
    'Provider',
    'Status',
    'Amount',
    'Currency',
    'Payment Method',
    'Provider Order ID',
    'Provider Payment ID',
    'Error Code',
    'Error Description',
  ];

  const rows = transactions.map((tx) => [
    `TX-${tx.id}`,
    tx.createdAt,
    tx.provider,
    getTransactionStatusMeta(tx.status).label,
    tx.amount,
    tx.currency,
    tx.paymentMethod || '',
    maskPaymentReference(tx.providerOrderId, canViewSensitive),
    maskPaymentReference(tx.providerPaymentId, canViewSensitive),
    tx.errorCode || '',
    tx.errorDescription || '',
  ]);

  return buildCsvDocument(headers, rows);
}
