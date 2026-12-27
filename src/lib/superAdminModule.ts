import type {
  OrganizationSubscription,
  SaaSPlan,
  SaaSPaymentTransaction,
  SaaSRefundRecord,
  SuperAdminBillingMetrics,
} from '../types/billing.ts';
import type {
  PlatformMetrics,
  PlatformOrganizationSummary,
  PlatformSecurityAuditLogItem,
  PlatformUserSummary,
  SystemHealthStatus,
} from '../types/platform.ts';
import { buildCsvDocument } from './csv.ts';

export type SuperAdminSectionId =
  | 'overview'
  | 'organizations'
  | 'users'
  | 'billing-analytics'
  | 'plans'
  | 'refunds'
  | 'audit-logs'
  | 'diagnostics';

export interface SuperAdminSectionMeta {
  id: SuperAdminSectionId;
  group: 'Operations' | 'Monetization' | 'Governance & Infrastructure';
  title: string;
  shortTitle: string;
  description: string;
}

export const SUPER_ADMIN_SECTIONS: readonly SuperAdminSectionMeta[] = [
  {
    id: 'overview',
    group: 'Operations',
    title: 'Platform Overview',
    shortTitle: 'Overview',
    description: 'Verified tenant counts, user totals, subscription health, and recent governance events.',
  },
  {
    id: 'organizations',
    group: 'Operations',
    title: 'Organizations',
    shortTitle: 'Orgs',
    description: 'Cross-tenant workspace directory, usage quotas, detail inspection, and suspension safeguards.',
  },
  {
    id: 'users',
    group: 'Operations',
    title: 'Users Directory',
    shortTitle: 'Users',
    description: 'Platform-level user summaries, multi-workspace memberships, and account status controls.',
  },
  {
    id: 'billing-analytics',
    group: 'Monetization',
    title: 'Billing & Revenue',
    shortTitle: 'Billing',
    description: 'Realized revenue vs pending/failed transactions, MRR/ARR, and plan distribution.',
  },
  {
    id: 'plans',
    group: 'Monetization',
    title: 'Plans & Pricing',
    shortTitle: 'Plans',
    description: 'SaaS plan catalog, quota definitions, and validated plan creation/updates.',
  },
  {
    id: 'refunds',
    group: 'Monetization',
    title: 'Refunds & Safety',
    shortTitle: 'Refunds',
    description: 'Refund history ledger, transaction eligibility checks, and payment safety disclosures.',
  },
  {
    id: 'audit-logs',
    group: 'Governance & Infrastructure',
    title: 'System Activity',
    shortTitle: 'Audit Logs',
    description: 'Immutable platform security audit logs with sensitive payload redaction and CSV export.',
  },
  {
    id: 'diagnostics',
    group: 'Governance & Infrastructure',
    title: 'Diagnostics & Settings',
    shortTitle: 'Diagnostics',
    description: 'Live database/service readiness diagnostics, platform settings, and launch checklist.',
  },
] as const;

export const SUPER_ADMIN_CAPABILITIES = {
  endpoints: {
    platformMetrics: 'GET /api/super-admin/platform/metrics',
    platformOrganizations: 'GET /api/super-admin/platform/organizations',
    toggleOrganizationSuspension: 'POST /api/super-admin/platform/organizations/:orgId/suspension',
    platformUsers: 'GET /api/super-admin/platform/users',
    toggleUserSuspension: 'POST /api/super-admin/platform/users/:targetUserId/suspension',
    platformSettingsGet: 'GET /api/super-admin/platform/settings',
    platformSettingsPost: 'POST /api/super-admin/platform/settings',
    platformHealth: 'GET /api/super-admin/platform/health',
    platformHealthRefresh: 'POST /api/super-admin/platform/health/refresh',
    platformAuditLogs: 'GET /api/super-admin/platform/audit-logs',
    platformLaunchChecklist: 'GET /api/super-admin/platform/launch-checklist',
    billingAnalytics: 'GET /api/super-admin/billing/analytics',
    plansUpsert: 'POST /api/super-admin/plans',
    refundProcess: 'POST /api/super-admin/refunds',
    healthProbe: 'GET /healthz',
    readinessProbe: 'GET /readyz',
  },
  unsupported: {
    deleteOrganization:
      'Permanent organization deletion is intentionally not supported; only audited suspension/reactivation exists.',
    impersonateUser:
      'Cross-tenant user impersonation is disabled to preserve strict audit attribution and tenant isolation.',
    transferOrganizationOwnership:
      'Workspace ownership transfer is not exposed via Super Admin APIs.',
    overrideTenantSubscriptionDirectly:
      'Direct Super Admin subscription mutation is unavailable; subscriptions change only via verified billing workflows.',
    deletePlan:
      'Deleting SaaS plans is not supported by POST /api/super-admin/plans (only creation and updating existing plans).',
    executeRefundInNonLiveUi:
      'Refund execution controls are locked in non-live/development environments to prevent unintended financial mutations.',
  },
} as const;

export type SuperAdminAuthStatus =
  | 'verifying'
  | 'authorized'
  | 'access_restricted'
  | 'auth_expired'
  | 'backend_unavailable';

export interface SuperAdminAuthResolution {
  status: SuperAdminAuthStatus;
  authorized: boolean;
  title: string;
  description: string;
  operatorEmail: string | null;
  identityConsistent: boolean;
}

/**
 * Resolves fail-closed Super Admin authorization state strictly from verified Firebase + PostgreSQL identity.
 * NEVER honors client-side workspace roles, dev role simulation, localStorage flags, or email allowlists.
 */
export function resolveSuperAdminAuthState(params: {
  authInitializing: boolean;
  syncState?: string | null;
  firebaseUser: { uid?: string | null; email?: string | null } | null | undefined;
  userProfile:
    | { id?: number; uid?: string | null; email?: string | null; isSuperAdmin?: boolean }
    | null
    | undefined;
  apiErrorStatus?: number | null;
  apiErrorMessage?: string | null;
}): SuperAdminAuthResolution {
  const { authInitializing, syncState, firebaseUser, userProfile, apiErrorStatus, apiErrorMessage } =
    params;

  const operatorEmail = userProfile?.email || firebaseUser?.email || null;

  if (authInitializing || (syncState === 'auth_loading' && !userProfile && !apiErrorStatus)) {
    return {
      status: 'verifying',
      authorized: false,
      title: 'Verifying Platform Administrator',
      description:
        'Validating Firebase session token and server-authoritative PostgreSQL Super Admin privilege...',
      operatorEmail,
      identityConsistent: false,
    };
  }

  if (
    syncState === 'backend_unavailable' ||
    syncState === 'api_misconfigured' ||
    apiErrorStatus === 502 ||
    apiErrorStatus === 503 ||
    apiErrorStatus === 504 ||
    apiErrorStatus === 0
  ) {
    return {
      status: 'backend_unavailable',
      authorized: false,
      title: 'Platform Backend Unavailable',
      description:
        apiErrorMessage ||
        'Unable to reach the Super Admin API to verify platform administrator authorization. Failing closed.',
      operatorEmail,
      identityConsistent: false,
    };
  }

  if (!firebaseUser || apiErrorStatus === 401) {
    return {
      status: 'auth_expired',
      authorized: false,
      title: 'Authentication Session Expired',
      description:
        'Your Firebase authentication session is missing or expired. Sign in again to verify administrator privileges.',
      operatorEmail,
      identityConsistent: false,
    };
  }

  if (!userProfile || typeof userProfile.id !== 'number') {
    return {
      status: 'access_restricted',
      authorized: false,
      title: 'Access Restricted',
      description:
        'No verified PostgreSQL user identity is present. Super Admin access fails closed until server-authoritative verification succeeds.',
      operatorEmail,
      identityConsistent: false,
    };
  }

  const fbUid = String(firebaseUser.uid || '').trim();
  const dbUid = String(userProfile.uid || '').trim();
  const identityConsistent = Boolean(fbUid && dbUid && fbUid === dbUid);

  if (!identityConsistent) {
    return {
      status: 'access_restricted',
      authorized: false,
      title: 'Identity Verification Mismatch',
      description:
        'Authenticated Firebase UID does not match the synchronized PostgreSQL identity. Failing closed.',
      operatorEmail,
      identityConsistent: false,
    };
  }

  if (userProfile.isSuperAdmin !== true || apiErrorStatus === 403) {
    return {
      status: 'access_restricted',
      authorized: false,
      title: 'Super Admin Authorization Required',
      description:
        'This control center requires server-verified Platform Super Admin privileges (users.is_super_admin = true). Workspace Owners, Admins, Managers, and Employees cannot access cross-tenant administration.',
      operatorEmail,
      identityConsistent: true,
    };
  }

  return {
    status: 'authorized',
    authorized: true,
    title: 'Authorized Platform Super Admin',
    description: 'Verified Firebase session and server-authoritative PostgreSQL Super Admin identity.',
    operatorEmail,
    identityConsistent: true,
  };
}

// ============================================================================
// SENSITIVE DATA REDACTION & PII MASKING
// ============================================================================

const SENSITIVE_KEY_PATTERN =
  /password|passwd|secret|token|api[_-]?key|authorization|cookie|private[_-]?key|webhook[_-]?secret|credential|hash|session[_-]?id|razorpay[_-]?key[_-]?secret|stripe[_-]?secret/i;

const SENSITIVE_VALUE_PATTERNS: readonly RegExp[] = [
  /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"'`]+/gi,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /Basic\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(password|passwd|pwd|secret|token|access_token|refresh_token|api_?key|client_secret|private_key|webhook_?secret|database_url|connection_?string)\s*([:=])\s*([^\s,;}"']+)/gi,
  /\brzp_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bsk_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bwhsec_[A-Za-z0-9]{8,}\b/g,
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

export function redactSensitiveString(value: string): string {
  let result = String(value || '');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[0], '$1://[REDACTED]');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[1], 'Bearer [REDACTED]');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[2], 'Basic [REDACTED]');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[3], '$1$2[REDACTED]');
  for (let i = 4; i < SENSITIVE_VALUE_PATTERNS.length; i += 1) {
    result = result.replace(SENSITIVE_VALUE_PATTERNS[i], '[REDACTED]');
  }
  return result;
}

/**
 * Recursively redacts sensitive keys and credential/token patterns from arbitrary audit payloads.
 */
export function redactSensitivePayload(input: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return redactSensitiveString(input);
  if (typeof input === 'number' || typeof input === 'boolean') return input;

  if (Array.isArray(input)) {
    return input.map((item) => redactSensitivePayload(item, depth + 1));
  }

  if (typeof input === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = redactSensitivePayload(val, depth + 1);
      }
    }
    return output;
  }

  return String(input);
}

export function sanitizeAuditDetailsPreview(details: unknown, maxLength = 140): string {
  try {
    const redacted = redactSensitivePayload(details ?? {});
    const serialized = typeof redacted === 'string' ? redacted : JSON.stringify(redacted);
    if (!serialized || serialized === '{}') return '—';
    return serialized.length > maxLength ? `${serialized.slice(0, maxLength)}…` : serialized;
  } catch {
    return '[UNREADABLE_DETAILS]';
  }
}

export function maskUid(uid: string | null | undefined): string {
  const clean = String(uid || '').trim();
  if (!clean) return '—';
  if (clean.length <= 8) return '••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

// ============================================================================
// FINANCIAL & REVENUE ANALYTICS (STRICT REALIZED REVENUE ACCOUNTING)
// ============================================================================

export interface SuperAdminRevenueSummary {
  currency: string;
  allTimeCapturedRevenue: number | null;
  recentCapturedRevenue: number;
  recentCapturedCount: number;
  processedRefundsAmount: number;
  processedRefundsCount: number;
  unprocessedRefundRecordsCount: number;
  recentNetRealizedRevenue: number;
  pendingTransactionsAmount: number;
  pendingTransactionsCount: number;
  failedTransactionsAmount: number;
  failedTransactionsCount: number;
  freeSubscriptionsCount: number;
  paidSubscriptionsCount: number;
  activeSubscriptionsCount: number;
  trialingSubscriptionsCount: number;
  pastDueSubscriptionsCount: number;
  cancelledSubscriptionsCount: number;
  mrr: number;
  arr: number;
}

function safeMoneyNumber(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return num;
}

/**
 * Computes transparent financial metrics strictly separating realized revenue from pending/failed attempts
 * and counting ONLY provider-processed refunds against gross captured totals.
 */
export function computeSuperAdminRevenueSummary(
  billing: SuperAdminBillingMetrics | null | undefined,
  platformMetrics?: PlatformMetrics | null
): SuperAdminRevenueSummary {
  const currency = billing?.currency || platformMetrics?.currency || 'INR';
  const transactions = Array.isArray(billing?.recentTransactions) ? billing!.recentTransactions : [];
  const refunds = Array.isArray(billing?.recentRefunds) ? billing!.recentRefunds : [];
  const subs = Array.isArray(billing?.subscriptions) ? billing!.subscriptions : [];

  let recentCapturedRevenue = 0;
  let recentCapturedCount = 0;
  let pendingTransactionsAmount = 0;
  let pendingTransactionsCount = 0;
  let failedTransactionsAmount = 0;
  let failedTransactionsCount = 0;

  for (const tx of transactions) {
    const amount = safeMoneyNumber(tx.amount);
    if (tx.status === 'captured') {
      recentCapturedRevenue += amount;
      recentCapturedCount += 1;
    } else if (tx.status === 'pending') {
      pendingTransactionsAmount += amount;
      pendingTransactionsCount += 1;
    } else if (tx.status === 'failed') {
      failedTransactionsAmount += amount;
      failedTransactionsCount += 1;
    }
    // Note: status === 'refunded' transactions are excluded from captured net realized revenue
  }

  let processedRefundsAmount = 0;
  let processedRefundsCount = 0;
  let unprocessedRefundRecordsCount = 0;

  for (const rf of refunds) {
    const amount = safeMoneyNumber(rf.amount);
    if (String(rf.status || '').toLowerCase() === 'processed') {
      processedRefundsAmount += amount;
      processedRefundsCount += 1;
    } else {
      unprocessedRefundRecordsCount += 1;
    }
  }

  let freeSubscriptionsCount = 0;
  let paidSubscriptionsCount = 0;
  for (const sub of subs) {
    const amt = safeMoneyNumber(sub.amount);
    const isFreeName = String(sub.planName || '').trim().toLowerCase() === 'free';
    if (amt <= 0 || isFreeName) {
      freeSubscriptionsCount += 1;
    } else {
      paidSubscriptionsCount += 1;
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;

  const allTimeCapturedRevenue =
    platformMetrics && typeof platformMetrics.platformRevenue === 'number'
      ? round2(platformMetrics.platformRevenue)
      : null;

  return {
    currency,
    allTimeCapturedRevenue,
    recentCapturedRevenue: round2(recentCapturedRevenue),
    recentCapturedCount,
    processedRefundsAmount: round2(processedRefundsAmount),
    processedRefundsCount,
    unprocessedRefundRecordsCount,
    recentNetRealizedRevenue: round2(Math.max(0, recentCapturedRevenue - processedRefundsAmount)),
    pendingTransactionsAmount: round2(pendingTransactionsAmount),
    pendingTransactionsCount,
    failedTransactionsAmount: round2(failedTransactionsAmount),
    failedTransactionsCount,
    freeSubscriptionsCount,
    paidSubscriptionsCount,
    activeSubscriptionsCount:
      billing?.totalActiveSubscriptions ?? platformMetrics?.activeSubscriptions ?? 0,
    trialingSubscriptionsCount:
      billing?.totalTrialingSubscriptions ?? platformMetrics?.trialSubscriptions ?? 0,
    pastDueSubscriptionsCount:
      billing?.totalPastDueSubscriptions ?? platformMetrics?.pastDueSubscriptions ?? 0,
    cancelledSubscriptionsCount:
      billing?.totalCancelledSubscriptions ?? platformMetrics?.expiredSubscriptions ?? 0,
    mrr: round2(billing?.mrr ?? platformMetrics?.mrr ?? 0),
    arr: round2(billing?.arr ?? platformMetrics?.arr ?? 0),
  };
}

export interface PlanDistributionBucket {
  planName: string;
  totalCount: number;
  activeCount: number;
  trialingCount: number;
  monthlyMrrContribution: number;
  sharePercent: number;
}

export function computePlanDistribution(
  subscriptions: readonly (OrganizationSubscription & {
    organizationName?: string;
    organizationSlug?: string;
  })[] | null | undefined
): PlanDistributionBucket[] {
  const list = Array.isArray(subscriptions) ? subscriptions : [];
  if (list.length === 0) return [];

  const map = new Map<
    string,
    { totalCount: number; activeCount: number; trialingCount: number; mrr: number }
  >();

  for (const sub of list) {
    const planName = String(sub.planName || 'Unassigned').trim() || 'Unassigned';
    const existing = map.get(planName) || {
      totalCount: 0,
      activeCount: 0,
      trialingCount: 0,
      mrr: 0,
    };
    existing.totalCount += 1;
    if (sub.status === 'active') {
      existing.activeCount += 1;
      const amt = safeMoneyNumber(sub.amount);
      existing.mrr += sub.billingCycle === 'annual' ? amt / 12 : amt;
    } else if (sub.status === 'trialing') {
      existing.trialingCount += 1;
    }
    map.set(planName, existing);
  }

  return Array.from(map.entries())
    .map(([planName, stats]) => ({
      planName,
      totalCount: stats.totalCount,
      activeCount: stats.activeCount,
      trialingCount: stats.trialingCount,
      monthlyMrrContribution: Math.round(stats.mrr * 100) / 100,
      sharePercent: Math.round((stats.totalCount / list.length) * 1000) / 10,
    }))
    .sort((a, b) => b.totalCount - a.totalCount || b.monthlyMrrContribution - a.monthlyMrrContribution);
}

export interface MonthlyRevenuePoint {
  monthKey: string; // YYYY-MM
  label: string;
  capturedRevenue: number;
  capturedCount: number;
  failedCount: number;
  pendingCount: number;
}

/**
 * Aggregates real historical transaction records by month (YYYY-MM).
 * Counts ONLY captured transactions in `capturedRevenue`; excludes pending & failed from revenue.
 * Never fabricates missing months or synthetic trends.
 */
export function computeMonthlyTransactionTrends(
  transactions: readonly SaaSPaymentTransaction[] | null | undefined
): MonthlyRevenuePoint[] {
  const list = Array.isArray(transactions) ? transactions : [];
  if (list.length === 0) return [];

  const buckets = new Map<
    string,
    { capturedRevenue: number; capturedCount: number; failedCount: number; pendingCount: number }
  >();

  for (const tx of list) {
    const date = new Date(tx.createdAt);
    if (Number.isNaN(date.getTime())) continue;
    const monthKey = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    const entry = buckets.get(monthKey) || {
      capturedRevenue: 0,
      capturedCount: 0,
      failedCount: 0,
      pendingCount: 0,
    };
    if (tx.status === 'captured') {
      entry.capturedRevenue += safeMoneyNumber(tx.amount);
      entry.capturedCount += 1;
    } else if (tx.status === 'failed') {
      entry.failedCount += 1;
    } else if (tx.status === 'pending') {
      entry.pendingCount += 1;
    }
    buckets.set(monthKey, entry);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([monthKey, stats]) => ({
      monthKey,
      label: monthKey,
      capturedRevenue: Math.round(stats.capturedRevenue * 100) / 100,
      capturedCount: stats.capturedCount,
      failedCount: stats.failedCount,
      pendingCount: stats.pendingCount,
    }));
}

// ============================================================================
// ORGANIZATION & USER FILTERING, SORTING, PAGINATION & VALIDATION
// ============================================================================

export function validatePositiveEntityId(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

export type OrgSortKey = 'createdAt' | 'name' | 'memberCount' | 'monthlySpend' | 'aiRequestsUsed';
export type SortDirection = 'asc' | 'desc';

export function filterAndSortOrganizations(
  organizations: readonly PlatformOrganizationSummary[] | null | undefined,
  options: {
    search?: string;
    status?: 'all' | 'active' | 'suspended';
    plan?: string;
    sortBy?: OrgSortKey;
    sortDir?: SortDirection;
  } = {}
): PlatformOrganizationSummary[] {
  const list = Array.isArray(organizations) ? [...organizations] : [];
  const q = String(options.search || '').trim().toLowerCase();
  const status = options.status || 'all';
  const plan = String(options.plan || 'all').trim().toLowerCase();
  const sortBy: OrgSortKey = options.sortBy || 'createdAt';
  const sortDir: SortDirection = options.sortDir || 'desc';

  const filtered = list.filter((org) => {
    if (status === 'active' && org.isSuspended) return false;
    if (status === 'suspended' && !org.isSuspended) return false;
    if (plan !== 'all' && String(org.subscriptionPlan || '').trim().toLowerCase() !== plan) {
      return false;
    }
    if (q) {
      const idMatch = String(org.id) === q || `#${org.id}` === q;
      const nameMatch = String(org.name || '').toLowerCase().includes(q);
      const slugMatch = String(org.slug || '').toLowerCase().includes(q);
      const industryMatch = String(org.industry || '').toLowerCase().includes(q);
      if (!idMatch && !nameMatch && !slugMatch && !industryMatch) return false;
    }
    return true;
  });

  const multiplier = sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'name':
        return a.name.localeCompare(b.name) * multiplier;
      case 'memberCount':
        return ((a.memberCount || 0) - (b.memberCount || 0)) * multiplier;
      case 'monthlySpend':
        return ((a.monthlySpend || 0) - (b.monthlySpend || 0)) * multiplier;
      case 'aiRequestsUsed':
        return ((a.aiRequestsUsed || 0) - (b.aiRequestsUsed || 0)) * multiplier;
      case 'createdAt':
      default:
        return (
          (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * multiplier
        );
    }
  });

  return filtered;
}

export type UserSortKey = 'createdAt' | 'fullName' | 'memberships' | 'lastLoginAt';

export interface PlatformUserStatsSummary {
  totalLoaded: number;
  activeCount: number;
  suspendedCount: number;
  superAdminCount: number;
  multiWorkspaceCount: number;
  roleCounts: Record<string, number>;
}

export function computePlatformUserStats(
  users: readonly PlatformUserSummary[] | null | undefined
): PlatformUserStatsSummary {
  const list = Array.isArray(users) ? users : [];
  const roleCounts: Record<string, number> = { owner: 0, admin: 0, manager: 0, employee: 0 };
  let activeCount = 0;
  let suspendedCount = 0;
  let superAdminCount = 0;
  let multiWorkspaceCount = 0;

  for (const u of list) {
    if (u.isSuspended) suspendedCount += 1;
    else activeCount += 1;
    if (u.isSuperAdmin) superAdminCount += 1;
    const memberships = Array.isArray(u.memberships) ? u.memberships : [];
    if (memberships.length > 1) multiWorkspaceCount += 1;
    for (const m of memberships) {
      const r = String(m.role || '').toLowerCase();
      if (r) roleCounts[r] = (roleCounts[r] || 0) + 1;
    }
  }

  return {
    totalLoaded: list.length,
    activeCount,
    suspendedCount,
    superAdminCount,
    multiWorkspaceCount,
    roleCounts,
  };
}

export function filterAndSortPlatformUsers(
  users: readonly PlatformUserSummary[] | null | undefined,
  options: {
    search?: string;
    status?: 'all' | 'active' | 'suspended';
    authority?: 'all' | 'super_admin' | 'tenant_user';
    sortBy?: UserSortKey;
    sortDir?: SortDirection;
  } = {}
): PlatformUserSummary[] {
  const list = Array.isArray(users) ? [...users] : [];
  const q = String(options.search || '').trim().toLowerCase();
  const status = options.status || 'all';
  const authority = options.authority || 'all';
  const sortBy: UserSortKey = options.sortBy || 'createdAt';
  const sortDir: SortDirection = options.sortDir || 'desc';

  const filtered = list.filter((u) => {
    if (status === 'active' && u.isSuspended) return false;
    if (status === 'suspended' && !u.isSuspended) return false;
    if (authority === 'super_admin' && !u.isSuperAdmin) return false;
    if (authority === 'tenant_user' && u.isSuperAdmin) return false;
    if (q) {
      const nameMatch = String(u.fullName || '').toLowerCase().includes(q);
      const emailMatch = String(u.email || '').toLowerCase().includes(q);
      const idMatch = String(u.id) === q;
      const orgMatch = (u.memberships || []).some((m: PlatformUserSummary['memberships'][number]) =>
        String(m.organizationName || '').toLowerCase().includes(q)
      );
      if (!nameMatch && !emailMatch && !idMatch && !orgMatch) return false;
    }
    return true;
  });

  const multiplier = sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    switch (sortBy) {
      case 'fullName':
        return (a.fullName || a.email).localeCompare(b.fullName || b.email) * multiplier;
      case 'memberships':
        return ((a.memberships?.length || 0) - (b.memberships?.length || 0)) * multiplier;
      case 'lastLoginAt':
        return (
          (new Date(a.lastLoginAt || 0).getTime() - new Date(b.lastLoginAt || 0).getTime()) *
          multiplier
        );
      case 'createdAt':
      default:
        return (
          (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * multiplier
        );
    }
  });

  return filtered;
}

export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): { items: T[]; totalItems: number; totalPages: number; currentPage: number } {
  const safeSize = Math.max(1, pageSize);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * safeSize;
  return {
    items: items.slice(start, start + safeSize),
    totalItems,
    totalPages,
    currentPage,
  };
}

// ============================================================================
// SAAS PLAN VALIDATION & UPSERT PAYLOAD BUILDER (POST /api/super-admin/plans)
// ============================================================================

export const ALLOWED_PLAN_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'] as const;

export interface PlanDraft {
  id?: number;
  key: string;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  trialDays: string;
  maxUsers: string;
  aiRequestsQuota: string;
  aiTokensQuota: string;
  whatsappMessagesQuota: string;
  automationExecutionsQuota: string;
  campaignsQuota: string;
  storageMbQuota: string;
  featuresText: string;
  isActive: boolean;
  isPublic: boolean;
  sortOrder: string;
}

export type PlanDraftErrors = Partial<Record<keyof PlanDraft, string>>;

export function buildEmptyPlanDraft(): PlanDraft {
  return {
    key: '',
    name: '',
    description: '',
    monthlyPrice: '0',
    annualPrice: '0',
    currency: 'INR',
    trialDays: '14',
    maxUsers: '5',
    aiRequestsQuota: '500',
    aiTokensQuota: '500000',
    whatsappMessagesQuota: '1000',
    automationExecutionsQuota: '500',
    campaignsQuota: '10',
    storageMbQuota: '2048',
    featuresText: '',
    isActive: true,
    isPublic: true,
    sortOrder: '10',
  };
}

export function buildPlanDraftFromExisting(plan: SaaSPlan): PlanDraft {
  return {
    id: plan.id,
    key: String(plan.key || ''),
    name: String(plan.name || ''),
    description: String(plan.description || ''),
    monthlyPrice: String(plan.monthlyPrice ?? '0'),
    annualPrice: String(plan.annualPrice ?? '0'),
    currency: String(plan.currency || 'INR').toUpperCase(),
    trialDays: String(plan.trialDays ?? 0),
    maxUsers: String(plan.maxUsers ?? 1),
    aiRequestsQuota: String(plan.aiRequestsQuota ?? 0),
    aiTokensQuota: String(plan.aiTokensQuota ?? 0),
    whatsappMessagesQuota: String(plan.whatsappMessagesQuota ?? 0),
    automationExecutionsQuota: String(plan.automationExecutionsQuota ?? 0),
    campaignsQuota: String(plan.campaignsQuota ?? 0),
    storageMbQuota: String(plan.storageMbQuota ?? 0),
    featuresText: Array.isArray(plan.features) ? plan.features.join('\n') : '',
    isActive: Boolean(plan.isActive),
    isPublic: Boolean(plan.isPublic),
    sortOrder: String(plan.sortOrder ?? 0),
  };
}

export function detectDuplicatePlanKey(
  key: string,
  existingPlans: readonly SaaSPlan[] | null | undefined,
  editingPlanId?: number
): SaaSPlan | null {
  const cleanKey = String(key || '').trim().toLowerCase();
  if (!cleanKey || !Array.isArray(existingPlans)) return null;
  return (
    existingPlans.find(
      (p) => String(p.key || '').trim().toLowerCase() === cleanKey && p.id !== editingPlanId
    ) || null
  );
}

export function validatePlanDraft(
  draft: PlanDraft,
  existingPlans?: readonly SaaSPlan[] | null
): { valid: boolean; errors: PlanDraftErrors; duplicatePlan: SaaSPlan | null } {
  const errors: PlanDraftErrors = {};

  const cleanKey = draft.key.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,63}$/.test(cleanKey)) {
    errors.key = 'Plan key must be 2–64 lowercase alphanumeric characters, hyphens, or underscores.';
  }

  const cleanName = draft.name.trim();
  if (cleanName.length < 2 || cleanName.length > 120) {
    errors.name = 'Plan name must be between 2 and 120 characters.';
  }

  if (draft.description.trim().length > 500) {
    errors.description = 'Description cannot exceed 500 characters.';
  }

  const monthly = Number(draft.monthlyPrice);
  if (draft.monthlyPrice.trim() === '' || !Number.isFinite(monthly) || monthly < 0) {
    errors.monthlyPrice = 'Monthly price must be a non-negative number.';
  }

  const annual = Number(draft.annualPrice);
  if (draft.annualPrice.trim() === '' || !Number.isFinite(annual) || annual < 0) {
    errors.annualPrice = 'Annual price must be a non-negative number.';
  }

  const cleanCurrency = draft.currency.trim().toUpperCase();
  if (!ALLOWED_PLAN_CURRENCIES.includes(cleanCurrency as any)) {
    errors.currency = `Currency must be one of ${ALLOWED_PLAN_CURRENCIES.join(', ')}.`;
  }

  const trialDays = Number(draft.trialDays);
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365) {
    errors.trialDays = 'Trial days must be a whole number between 0 and 365.';
  }

  const maxUsers = Number(draft.maxUsers);
  if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 100000) {
    errors.maxUsers = 'Max users must be at least 1.';
  }

  const quotaFields: Array<[keyof PlanDraft, string]> = [
    ['aiRequestsQuota', 'AI requests quota'],
    ['aiTokensQuota', 'AI tokens quota'],
    ['whatsappMessagesQuota', 'WhatsApp quota'],
    ['automationExecutionsQuota', 'Automation executions quota'],
    ['campaignsQuota', 'Campaigns quota'],
    ['storageMbQuota', 'Storage MB quota'],
  ];

  for (const [field, label] of quotaFields) {
    const val = Number(draft[field]);
    if (!Number.isInteger(val) || val < 0) {
      errors[field] = `${label} must be a non-negative whole number.`;
    }
  }

  const duplicatePlan = detectDuplicatePlanKey(cleanKey, existingPlans, draft.id);
  if (duplicatePlan && !draft.id) {
    errors.key = `A plan with key "${cleanKey}" already exists (${duplicatePlan.name}). Edit that plan instead of creating a duplicate.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    duplicatePlan,
  };
}

export function buildPlanUpsertPayload(draft: PlanDraft) {
  const features = draft.featuresText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return {
    ...(draft.id ? { id: draft.id } : {}),
    key: draft.key.trim().toLowerCase(),
    name: draft.name.trim(),
    description: draft.description.trim(),
    monthlyPrice: Number(draft.monthlyPrice).toFixed(2),
    annualPrice: Number(draft.annualPrice).toFixed(2),
    currency: draft.currency.trim().toUpperCase(),
    trialDays: Math.trunc(Number(draft.trialDays)),
    maxUsers: Math.trunc(Number(draft.maxUsers)),
    aiRequestsQuota: Math.trunc(Number(draft.aiRequestsQuota)),
    aiTokensQuota: Math.trunc(Number(draft.aiTokensQuota)),
    whatsappMessagesQuota: Math.trunc(Number(draft.whatsappMessagesQuota)),
    automationExecutionsQuota: Math.trunc(Number(draft.automationExecutionsQuota)),
    campaignsQuota: Math.trunc(Number(draft.campaignsQuota)),
    storageMbQuota: Math.trunc(Number(draft.storageMbQuota)),
    features,
    isActive: Boolean(draft.isActive),
    isPublic: Boolean(draft.isPublic),
    sortOrder: Number.isFinite(Number(draft.sortOrder)) ? Math.trunc(Number(draft.sortOrder)) : 10,
  };
}

// ============================================================================
// REFUND SAFETY & ELIGIBILITY EVALUATION (POST /api/super-admin/refunds)
// ============================================================================

export interface RefundEligibilityResult {
  eligible: boolean;
  reason: string;
  maxRefundableAmount: number;
}

export function evaluateRefundEligibility(
  tx: SaaSPaymentTransaction | null | undefined,
  existingRefunds: readonly SaaSRefundRecord[] | null | undefined
): RefundEligibilityResult {
  if (!tx) {
    return { eligible: false, reason: 'Transaction record is missing.', maxRefundableAmount: 0 };
  }
  if (!validatePositiveEntityId(tx.id) || !validatePositiveEntityId(tx.organizationId)) {
    return {
      eligible: false,
      reason: 'Transaction or organization identifier is invalid.',
      maxRefundableAmount: 0,
    };
  }
  const amount = safeMoneyNumber(tx.amount);
  if (amount <= 0) {
    return { eligible: false, reason: 'Zero-amount transaction is not refundable.', maxRefundableAmount: 0 };
  }
  if (tx.status === 'refunded') {
    return { eligible: false, reason: 'Transaction has already been refunded.', maxRefundableAmount: 0 };
  }
  if (tx.status !== 'captured') {
    return {
      eligible: false,
      reason: `Only captured transactions are eligible for refund (current status: ${tx.status}).`,
      maxRefundableAmount: 0,
    };
  }

  const alreadyProcessed = (existingRefunds || []).some(
    (rf) => rf.transactionId === tx.id && String(rf.status || '').toLowerCase() === 'processed'
  );
  if (alreadyProcessed) {
    return {
      eligible: false,
      reason: 'A processed refund record already exists for this transaction.',
      maxRefundableAmount: 0,
    };
  }

  if (tx.provider === 'stripe') {
    return {
      eligible: false,
      reason: 'Stripe refund processing adapter is unavailable in this release.',
      maxRefundableAmount: 0,
    };
  }

  return {
    eligible: true,
    reason: 'Captured transaction eligible for refund review.',
    maxRefundableAmount: amount,
  };
}

export interface RefundEnvironmentSafety {
  executionEnabledInUi: boolean;
  environmentLabel: string;
  providerStatusLabel: string;
  disclosure: string;
}

/**
 * Evaluates whether refund execution controls should remain safely locked in the UI.
 * By design, refund execution remains disabled in non-production / non-live environments
 * so no accidental financial or database side-effects occur.
 */
export function evaluateRefundExecutionSafety(
  health: SystemHealthStatus | null | undefined
): RefundEnvironmentSafety {
  if (!health) {
    return {
      executionEnabledInUi: false,
      environmentLabel: 'Unverified Environment',
      providerStatusLabel: 'Provider Status Unknown',
      disclosure:
        'Refund execution is disabled until live payment provider diagnostics are verified. Inspect historical refund records in read-only mode.',
    };
  }

  const env = String(health.environment || 'development');
  const razorpayLive = Boolean(health.checks?.paymentGateway?.razorpay?.isLiveMode);
  const razorpayConfigured = Boolean(health.checks?.paymentGateway?.razorpay?.configured);

  if (env !== 'production' || !razorpayLive) {
    return {
      executionEnabledInUi: false,
      environmentLabel: env.toUpperCase(),
      providerStatusLabel: razorpayConfigured ? 'Razorpay Sandbox Mode' : 'Razorpay Not Configured',
      disclosure:
        'Refund execution is safely locked in non-live/development mode. In sandbox mode, Razorpay returns simulated_not_processed and never alters captured payment state.',
    };
  }

  // Even in production live mode, keep one-click refund execution safely disabled in this panel
  // unless an explicit operator workflow is approved, preventing unintended live money movement.
  return {
    executionEnabledInUi: false,
    environmentLabel: 'PRODUCTION (LIVE)',
    providerStatusLabel: 'Razorpay Live Credentials Detected',
    disclosure:
      'Live payment credentials detected. Direct refund execution is locked in the control center UI as a financial safety guardrail; refunds must follow audited finance approval.',
  };
}

// ============================================================================
// DIAGNOSTICS NORMALIZATION, OVERALL STATUS RULES & STALENESS EVALUATION
// ============================================================================

export const DEFAULT_DIAGNOSTICS_STALE_AFTER_MS = 60_000;

export function computeOverallDiagnosticStatus(
  components: readonly Pick<
    import('../types/platform.ts').DiagnosticComponentResult,
    'id' | 'name' | 'status' | 'required'
  >[],
  options: { isStale?: boolean } = {}
): import('../types/platform.ts').SystemOverallSummary {
  const list = Array.isArray(components) ? components : [];
  if (list.length === 0) {
    return {
      status: 'unknown',
      reason: 'No diagnostic checks have been recorded.',
      requiredHealthyCount: 0,
      requiredTotalCount: 0,
      degradedCount: 0,
      unhealthyCount: 0,
      unknownCount: 0,
      notConfiguredCount: 0,
    };
  }

  const required = list.filter((c) => c.required);
  const optional = list.filter((c) => !c.required);

  const requiredHealthyCount = required.filter((c) => c.status === 'healthy').length;
  const requiredTotalCount = required.length;
  const degradedCount = list.filter((c) => c.status === 'degraded').length;
  const unhealthyCount = list.filter((c) => c.status === 'unhealthy').length;
  const unknownCount = list.filter((c) => c.status === 'unknown').length;
  const notConfiguredCount = list.filter((c) => c.status === 'not_configured').length;

  const unhealthyRequired = required.filter(
    (c) => c.status === 'unhealthy' || c.status === 'not_configured'
  );
  if (unhealthyRequired.length > 0) {
    return {
      status: 'unhealthy',
      reason: `Required component(s) unavailable: ${unhealthyRequired.map((c) => c.name).join(', ')}.`,
      requiredHealthyCount,
      requiredTotalCount,
      degradedCount,
      unhealthyCount,
      unknownCount,
      notConfiguredCount,
    };
  }

  const unknownRequired = required.filter((c) => c.status === 'unknown');
  if (unknownRequired.length > 0) {
    return {
      status: 'unknown',
      reason: `Required component(s) could not be verified: ${unknownRequired.map((c) => c.name).join(', ')}.`,
      requiredHealthyCount,
      requiredTotalCount,
      degradedCount,
      unhealthyCount,
      unknownCount,
      notConfiguredCount,
    };
  }

  if (options.isStale) {
    return {
      status: 'degraded',
      reason: 'Diagnostic snapshot is stale and requires a fresh verification check.',
      requiredHealthyCount,
      requiredTotalCount,
      degradedCount,
      unhealthyCount,
      unknownCount,
      notConfiguredCount,
    };
  }

  const degradedRequired = required.filter((c) => c.status === 'degraded');
  if (degradedRequired.length > 0) {
    return {
      status: 'degraded',
      reason: `Required component(s) degraded: ${degradedRequired.map((c) => c.name).join(', ')}.`,
      requiredHealthyCount,
      requiredTotalCount,
      degradedCount,
      unhealthyCount,
      unknownCount,
      notConfiguredCount,
    };
  }

  const impactedOptional = optional.filter(
    (c) => c.status === 'unhealthy' || c.status === 'degraded'
  );
  if (impactedOptional.length > 0) {
    return {
      status: 'degraded',
      reason: `Optional subsystem(s) require attention: ${impactedOptional.map((c) => c.name).join(', ')}.`,
      requiredHealthyCount,
      requiredTotalCount,
      degradedCount,
      unhealthyCount,
      unknownCount,
      notConfiguredCount,
    };
  }

  const unverifiedOptional = optional.filter((c) => c.status === 'unknown');
  if (unverifiedOptional.length > 0) {
    return {
      status: 'healthy',
      reason: `All ${requiredTotalCount} required checks passed (${unverifiedOptional.length} optional integration(s) unverified).`,
      requiredHealthyCount,
      requiredTotalCount,
      degradedCount,
      unhealthyCount,
      unknownCount,
      notConfiguredCount,
    };
  }

  return {
    status: 'healthy',
    reason: `All ${requiredTotalCount} required system checks passed.`,
    requiredHealthyCount,
    requiredTotalCount,
    degradedCount,
    unhealthyCount,
    unknownCount,
    notConfiguredCount,
  };
}

export interface EvaluatedHealthFreshness {
  isStale: boolean;
  ageMs: number | null;
  effectiveStatus: import('../types/platform.ts').DiagnosticOverallStatus;
  summary: import('../types/platform.ts').SystemOverallSummary;
}

export function evaluateHealthFreshness(
  health: SystemHealthStatus | null | undefined,
  nowMs = Date.now(),
  staleAfterMs = DEFAULT_DIAGNOSTICS_STALE_AFTER_MS
): EvaluatedHealthFreshness {
  if (!health) {
    return {
      isStale: false,
      ageMs: null,
      effectiveStatus: 'unknown',
      summary: computeOverallDiagnosticStatus([]),
    };
  }

  const checkedIso = health.cache?.checkedAt || health.timestamp;
  const checkedMs = checkedIso ? Date.parse(checkedIso) : NaN;
  const ageMs = Number.isFinite(checkedMs) ? Math.max(0, nowMs - checkedMs) : null;
  const effectiveThreshold = health.cache?.staleAfterMs ?? staleAfterMs;
  const isStale = Boolean(
    health.cache?.stale ||
      health.cache?.refreshError ||
      (ageMs !== null && ageMs > effectiveThreshold)
  );

  if (Array.isArray(health.components) && health.components.length > 0) {
    const summary = computeOverallDiagnosticStatus(health.components, { isStale });
    return {
      isStale,
      ageMs,
      effectiveStatus: summary.status,
      summary,
    };
  }

  const fallbackStatus: import('../types/platform.ts').DiagnosticOverallStatus =
    health.status === 'critical' || health.status === 'unhealthy'
      ? 'unhealthy'
      : health.status === 'unknown'
        ? 'unknown'
        : isStale || health.status === 'degraded'
          ? 'degraded'
          : 'healthy';

  return {
    isStale,
    ageMs,
    effectiveStatus: fallbackStatus,
    summary: {
      status: fallbackStatus,
      reason: isStale
        ? 'Diagnostic snapshot is stale and requires refresh.'
        : `Reported platform status: ${fallbackStatus.toUpperCase()}.`,
      requiredHealthyCount: health.checks.database.status === 'healthy' ? 1 : 0,
      requiredTotalCount: 1,
      degradedCount: fallbackStatus === 'degraded' ? 1 : 0,
      unhealthyCount: fallbackStatus === 'unhealthy' ? 1 : 0,
      unknownCount: fallbackStatus === 'unknown' ? 1 : 0,
      notConfiguredCount: 0,
    },
  };
}

export interface NormalizedDiagnosticService {
  id: string;
  label: string;
  status: import('../types/platform.ts').DiagnosticComponentStatus;
  statusLabel: string;
  tone: 'success' | 'warning' | 'error' | 'info' | 'neutral';
  required: boolean;
  lastCheckedAt: string | null;
  responseTimeMs: number | null;
  errorSummary?: string | null;
  details?: string;
  source?: string;
  metrics: Array<{ label: string; value: string }>;
}

export function mapComponentStatusToBadge(
  status: import('../types/platform.ts').DiagnosticComponentStatus
): { label: string; tone: 'success' | 'warning' | 'error' | 'info' | 'neutral' } {
  switch (status) {
    case 'healthy':
      return { label: 'Healthy', tone: 'success' };
    case 'degraded':
      return { label: 'Degraded', tone: 'warning' };
    case 'unhealthy':
      return { label: 'Unhealthy', tone: 'error' };
    case 'unknown':
      return { label: 'Unknown', tone: 'warning' };
    case 'not_configured':
    default:
      return { label: 'Not Configured', tone: 'neutral' };
  }
}

export function normalizeSystemHealthDiagnostics(
  health: SystemHealthStatus | null | undefined
): NormalizedDiagnosticService[] {
  if (!health) return [];

  if (Array.isArray(health.components) && health.components.length > 0) {
    return health.components.map((comp) => {
      const badge = mapComponentStatusToBadge(comp.status);
      return {
        id: comp.id,
        label: comp.name,
        status: comp.status,
        statusLabel: badge.label,
        tone: badge.tone,
        required: comp.required,
        lastCheckedAt: comp.lastCheckedAt,
        responseTimeMs: comp.responseTimeMs,
        errorSummary: comp.errorSummary ? redactSensitiveString(comp.errorSummary) : null,
        details: comp.details ? redactSensitiveString(comp.details) : undefined,
        source: comp.source,
        metrics: Array.isArray(comp.metrics) ? comp.metrics : [],
      };
    });
  }

  const dbHealthy = health.checks.database.status === 'healthy';
  const aiStatusRaw = health.checks.aiProvider.status;
  const aiHealthy = aiStatusRaw === 'healthy';
  const aiConfiguredUnverified =
    aiStatusRaw === 'configured' || aiStatusRaw === 'configured_not_verified' || aiStatusRaw === 'unknown';
  const waStatus = health.checks.whatsappGateway.status;
  const rzp = health.checks.paymentGateway.razorpay;
  const stripe = health.checks.paymentGateway.stripe;
  const workers = health.checks.backgroundWorkers;

  const rzpStatusLabel = rzp.isLiveMode
    ? 'Live Configured (Unverified)'
    : rzp.configured
      ? 'Sandbox Configured (Unverified)'
      : 'Not Configured';

  const rzpTone: 'success' | 'warning' | 'neutral' = rzp.configured ? 'warning' : 'neutral';

  return [
    {
      id: 'database',
      label: 'Cloud SQL PostgreSQL',
      status: health.checks.database.status,
      statusLabel: dbHealthy ? 'Connected' : 'Unhealthy',
      tone: dbHealthy ? 'success' : 'error',
      required: true,
      lastCheckedAt: health.timestamp,
      responseTimeMs: health.checks.database.responseTimeMs ?? null,
      errorSummary: health.checks.database.errorSummary
        ? redactSensitiveString(health.checks.database.errorSummary)
        : null,
      metrics: [
        {
          label: 'Ping Latency',
          value:
            health.checks.database.responseTimeMs !== null
              ? `${health.checks.database.responseTimeMs} ms`
              : 'Not measurable',
        },
        { label: 'Active Pool Connections', value: String(health.checks.database.pool.totalCount) },
        { label: 'Idle Sockets', value: String(health.checks.database.pool.idleCount) },
        { label: 'Waiting Requests', value: String(health.checks.database.pool.waitingCount) },
      ],
    },
    {
      id: 'server',
      label: 'Express API Runtime',
      status: health.checks.server.status,
      statusLabel: health.checks.server.status === 'healthy' ? 'Responding' : 'Degraded',
      tone: health.checks.server.status === 'healthy' ? 'success' : 'warning',
      required: true,
      lastCheckedAt: health.timestamp,
      responseTimeMs: health.checks.server.eventLoopLagMs ?? null,
      metrics: [
        { label: 'Environment', value: health.environment || 'unknown' },
        { label: 'Heap Used', value: `${health.checks.server.memoryUsageMb} MB` },
        { label: 'Process Uptime', value: formatUptimeDuration(health.uptimeSeconds) },
        { label: 'Engine Version', value: health.version || 'Unknown' },
      ],
    },
    {
      id: 'razorpay',
      label: 'Razorpay Payment Gateway',
      status: rzp.configured ? 'unknown' : 'not_configured',
      statusLabel: rzpStatusLabel,
      tone: rzpTone,
      required: false,
      lastCheckedAt: null,
      responseTimeMs: null,
      metrics: [
        { label: 'API Key Configured', value: rzp.configured ? 'Yes' : 'No' },
        { label: 'Execution Mode', value: rzp.isLiveMode ? 'Live' : 'Sandbox / Non-Live' },
        { label: 'Webhook Secret', value: rzp.webhookConfigured ? 'Configured' : 'Not Configured' },
      ],
    },
    {
      id: 'stripe',
      label: 'Stripe Adapter',
      status: stripe.configured ? 'degraded' : 'not_configured',
      statusLabel: stripe.configured ? 'Key Present (Adapter Inactive)' : 'Not Connected',
      tone: 'neutral',
      required: false,
      lastCheckedAt: null,
      responseTimeMs: null,
      metrics: [
        { label: 'Adapter Support', value: 'Not Implemented' },
        { label: 'Secret Key Present', value: stripe.configured ? 'Yes' : 'No' },
      ],
    },
    {
      id: 'ai',
      label: 'Google Gemini AI',
      status: aiHealthy ? 'healthy' : aiConfiguredUnverified ? 'unknown' : 'not_configured',
      statusLabel: aiHealthy
        ? 'Healthy'
        : aiConfiguredUnverified
          ? 'Unknown (Unverified)'
          : 'Not Configured',
      tone: aiHealthy ? 'success' : aiConfiguredUnverified ? 'warning' : 'neutral',
      required: false,
      lastCheckedAt: health.checks.aiProvider.lastVerifiedAt ?? null,
      responseTimeMs: health.checks.aiProvider.latencyMs ?? null,
      metrics: [
        { label: 'Provider', value: health.checks.aiProvider.provider },
        { label: 'Model', value: health.checks.aiProvider.model },
      ],
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp Cloud Gateway',
      status:
        waStatus === 'healthy'
          ? 'healthy'
          : waStatus === 'configured_not_verified' || waStatus === 'configured'
            ? 'unknown'
            : 'not_configured',
      statusLabel:
        waStatus === 'healthy'
          ? 'Healthy'
          : waStatus === 'configured' || waStatus === 'configured_not_verified'
            ? 'Unknown (Unverified)'
            : waStatus === 'sandbox'
              ? 'Not Connected (Sandbox)'
              : 'Not Configured',
      tone: waStatus === 'healthy' ? 'success' : waStatus === 'sandbox' || waStatus === 'not_configured' ? 'neutral' : 'warning',
      required: false,
      lastCheckedAt: null,
      responseTimeMs: null,
      metrics: [
        { label: 'Provider', value: health.checks.whatsappGateway.provider },
        {
          label: 'Webhook Verify Token',
          value: health.checks.whatsappGateway.webhookConfigured ? 'Configured' : 'Not Configured',
        },
      ],
    },
    {
      id: 'workers',
      label: 'Automation Job Queue',
      status:
        workers.error || workers.automationWorker === 'stopped'
          ? 'unhealthy'
          : workers.deadLetterJobs > 0 || workers.automationWorker === 'stale'
            ? 'degraded'
            : workers.automationWorker === 'active'
              ? 'healthy'
              : 'not_configured',
      statusLabel:
        workers.deadLetterJobs > 0
          ? 'Attention (DLQ)'
          : workers.automationWorker === 'not_configured'
            ? 'Not Configured'
            : workers.automationWorker === 'stale'
              ? 'Stale'
              : workers.automationWorker === 'stopped'
                ? 'Stopped'
                : workers.automationWorker === 'active'
                  ? 'Active'
                  : workers.automationWorker,
      tone:
        workers.deadLetterJobs > 0 || workers.automationWorker === 'stale'
          ? 'warning'
          : workers.automationWorker === 'stopped'
            ? 'error'
            : workers.automationWorker === 'active'
              ? 'success'
              : workers.automationWorker === 'not_configured'
                ? 'neutral'
                : 'info',
      required: false,
      lastCheckedAt: workers.lastHeartbeatAt ?? null,
      responseTimeMs: null,
      errorSummary: workers.error ? redactSensitiveString(workers.error) : null,
      metrics: [
        { label: 'Queued Jobs', value: String(workers.pendingJobs) },
        { label: 'Dead Letter Queue', value: String(workers.deadLetterJobs) },
        ...(workers.lastHeartbeatAt
          ? [{ label: 'Last Worker Tick', value: workers.lastHeartbeatAt }]
          : []),
      ],
    },
  ];
}

// ============================================================================
// SAFE CSV EXPORTS (REDACTION + FORMULA INJECTION NEUTRALIZATION)
// ============================================================================

export function buildRedactedAuditLogsCsv(logs: readonly PlatformSecurityAuditLogItem[]): string {
  const headers = [
    'ID',
    'Timestamp',
    'Severity',
    'Action',
    'Actor Email',
    'Org ID',
    'IP Address',
    'Redacted Details',
  ];
  const rows = logs.map((l) => [
    l.id,
    l.timestamp,
    l.severity,
    l.action,
    l.actorEmail,
    l.organizationId ?? '',
    l.ipAddress ?? '',
    sanitizeAuditDetailsPreview(l.details, 500),
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildOrganizationsDirectoryCsv(orgs: readonly PlatformOrganizationSummary[]): string {
  const headers = [
    'ID',
    'Name',
    'Slug',
    'Industry',
    'Plan',
    'Subscription Status',
    'Members',
    'AI Requests Used',
    'AI Quota',
    'Monthly Spend',
    'Currency',
    'Tenant Status',
    'Created At',
  ];
  const rows = orgs.map((org) => [
    org.id,
    org.name,
    org.slug,
    org.industry,
    org.subscriptionPlan,
    org.subscriptionStatus,
    org.memberCount,
    org.aiRequestsUsed,
    org.aiRequestsQuota,
    org.monthlySpend,
    org.currency,
    org.isSuspended ? 'Suspended' : 'Active',
    org.createdAt,
  ]);
  return buildCsvDocument(headers, rows);
}

// ============================================================================
// FORMATTING HELPERS
// ============================================================================

export function formatAdminCurrency(amount: number | string | null | undefined, currency = 'INR'): string {
  const num = Number(amount ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const code = String(currency || 'INR').toUpperCase();
  const locale = code === 'INR' ? 'en-IN' : code === 'EUR' ? 'de-DE' : code === 'GBP' ? 'en-GB' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${code} ${safe.toFixed(2)}`;
  }
}

export function formatAdminDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatAdminDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatUptimeDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  return `${hours}h ${mins}m`;
}
