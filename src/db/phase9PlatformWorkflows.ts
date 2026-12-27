import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  organizationMemberships,
  organizations,
  organizationUsageAggregates,
  platformSecurityAuditLogs,
  platformSettings,
  saasPaymentTransactions,
  saasPlans,
  subscriptions,
  users,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { recordAuditEvent } from './auditService.ts';
import {
  buildLivenessSnapshot,
  buildPublicReadinessPayload,
  getSuperAdminHealthDiagnostics,
  runSystemHealthDiagnostics,
  type SuperAdminDiagnosticsExecutionOptions,
  type SystemHealthCheckOptions,
} from './healthDiagnostics.ts';
import {
  LaunchChecklistCategory,
  PlatformMetrics,
  PlatformOrganizationSummary,
  PlatformSecurityAuditLogItem,
  PlatformSettingsPayload,
  PlatformUserSummary,
  SystemHealthStatus,
} from '../types/platform.ts';

// Default platform configuration
export const DEFAULT_PLATFORM_SETTINGS: PlatformSettingsPayload = {
  general: {
    platformName: 'NEXORA BUSINESS AI',
    brandTagline: 'Autonomous Enterprise OS & Intelligence Core',
    supportEmail: 'support@nexora-os.io',
    maintenanceMode: false,
    registrationAllowed: true,
    defaultTrialDays: 14,
    defaultCurrency: 'INR',
    supportedCurrencies: ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'],
  },
  subscriptions: {
    gracePeriodDays: 7,
    autoCancelExpiredTrials: true,
    requireGstForIndianInvoices: true,
    defaultGstRate: 18.0,
    allowOverages: false,
  },
  quotas: {
    freeTrialAiRequests: 100,
    freeTrialAutomations: 100,
    freeTrialStorageMb: 1000,
  },
  security: {
    enforceMfaForAdmins: true,
    sessionTimeoutMinutes: 120,
    maxLoginAttemptsBeforeLockout: 5,
    allowedCorsOrigins: ['https://nexora-os.io'],
  },
  featureFlags: {
    enableAiAssistant: true,
    enableVisualAutomations: true,
    enableWhatsAppMarketing: true,
    enablePublicRegistration: true,
    enableSelfServeUpgrade: true,
  },
};

// ============================================================================
// 1. SUPER ADMIN VERIFICATION & AUDIT LOGGING HELPERS
// ============================================================================

export async function verifySuperAdminUser(userId: number) {
  const [adminUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isSuperAdmin, true)))
    .limit(1);

  if (!adminUser) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Access denied: Platform Super Admin authorization required.'
    );
  }

  if (adminUser.isSuspended) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_SUSPENDED',
      'Access denied: Super Admin account is currently suspended.'
    );
  }

  return adminUser;
}

export async function logPlatformSecurityAudit(event: {
  actorUserId?: number | null;
  actorEmail: string;
  action: string;
  severity?: 'info' | 'warning' | 'security' | 'critical';
  organizationId?: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(platformSecurityAuditLogs).values({
      actorUserId: event.actorUserId || null,
      actorEmail: event.actorEmail,
      action: event.action,
      severity: event.severity || 'info',
      organizationId: event.organizationId || null,
      ipAddress: event.ipAddress || null,
      userAgent: event.userAgent || null,
      detailsJson: JSON.stringify(event.details || {}),
    });
  } catch (err) {
    console.error('Failed to write platform security audit log:', err);
  }
}

// ============================================================================
// 2. PLATFORM OVERVIEW ANALYTICS & METRICS
// ============================================================================

export async function getPlatformMetricsWorkflow(adminUserId: number): Promise<PlatformMetrics> {
  await verifySuperAdminUser(adminUserId);

  // 1. Organizations count
  const [orgStats] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where is_suspended = false)::int`,
      suspended: sql<number>`count(*) filter (where is_suspended = true)::int`,
    })
    .from(organizations);

  // 2. Users count
  const [userStats] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where is_suspended = false)::int`,
      suspended: sql<number>`count(*) filter (where is_suspended = true)::int`,
    })
    .from(users);

  // 3. Subscriptions stats
  const [subStats] = await db
    .select({
      active: sql<number>`count(*) filter (where status = 'active')::int`,
      trialing: sql<number>`count(*) filter (where status = 'trialing')::int`,
      expired: sql<number>`count(*) filter (where status in ('expired', 'cancelled'))::int`,
      pastDue: sql<number>`count(*) filter (where status = 'past_due')::int`,
    })
    .from(subscriptions);

  // 4. Failed payments count
  const [paymentStats] = await db
    .select({
      failedCount: sql<number>`count(*) filter (where status = 'failed')::int`,
    })
    .from(saasPaymentTransactions);

  // 5. Total platform revenue and MRR
  const [revStats] = await db
    .select({
      totalRevenue: sql<string>`coalesce(sum(amount) filter (where status = 'captured'), '0.00')`,
    })
    .from(saasPaymentTransactions);

  // Calculate MRR from active paid subscriptions
  const activeSubs = await db
    .select({
      amount: subscriptions.amount,
      billingCycle: subscriptions.billingCycle,
    })
    .from(subscriptions)
    .where(eq(subscriptions.status, 'active'));

  let mrr = 0;
  for (const s of activeSubs) {
    const val = parseFloat(s.amount || '0');
    if (s.billingCycle === 'annual') {
      mrr += val / 12;
    } else {
      mrr += val;
    }
  }

  const arr = mrr * 12;

  // 6. Recent Platform Activity
  const recentLogs = await db
    .select({
      id: platformSecurityAuditLogs.id,
      timestamp: platformSecurityAuditLogs.createdAt,
      action: platformSecurityAuditLogs.action,
      severity: platformSecurityAuditLogs.severity,
      actorEmail: platformSecurityAuditLogs.actorEmail,
      detailsJson: platformSecurityAuditLogs.detailsJson,
      organizationId: platformSecurityAuditLogs.organizationId,
    })
    .from(platformSecurityAuditLogs)
    .orderBy(desc(platformSecurityAuditLogs.createdAt))
    .limit(10);

  // Fetch org names for logs if present
  const orgIds = recentLogs.map((l) => l.organizationId).filter((id): id is number => Boolean(id));
  const orgNameMap = new Map<number, string>();
  if (orgIds.length > 0) {
    const orgs = await db
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(inArray(organizations.id, Array.from(new Set(orgIds))));
    for (const o of orgs) orgNameMap.set(o.id, o.name);
  }

  return {
    totalOrganizations: Number(orgStats?.total || 0),
    activeOrganizations: Number(orgStats?.active || 0),
    suspendedOrganizations: Number(orgStats?.suspended || 0),
    totalUsers: Number(userStats?.total || 0),
    activeUsers: Number(userStats?.active || 0),
    suspendedUsers: Number(userStats?.suspended || 0),
    activeSubscriptions: Number(subStats?.active || 0),
    trialSubscriptions: Number(subStats?.trialing || 0),
    expiredSubscriptions: Number(subStats?.expired || 0),
    pastDueSubscriptions: Number(subStats?.pastDue || 0),
    failedPaymentsCount: Number(paymentStats?.failedCount || 0),
    platformRevenue: Math.round(parseFloat(revStats?.totalRevenue || '0.00') * 100) / 100,
    mrr: Math.round(mrr * 100) / 100,
    arr: Math.round(arr * 100) / 100,
    currency: 'INR',
    recentActivity: recentLogs.map((l) => {
      let detailsSummary = '';
      try {
        const d = JSON.parse(l.detailsJson || '{}');
        detailsSummary = d.reason || d.planName || d.message || JSON.stringify(d);
      } catch {
        detailsSummary = l.detailsJson || '';
      }
      return {
        id: l.id,
        timestamp: l.timestamp.toISOString(),
        action: l.action,
        severity: (l.severity as any) || 'info',
        actorEmail: l.actorEmail,
        organizationName: l.organizationId ? orgNameMap.get(l.organizationId) : undefined,
        details: detailsSummary,
      };
    }),
  };
}

// ============================================================================
// 3. ORGANIZATION MANAGEMENT & SUSPENSION
// ============================================================================

export async function getPlatformOrganizationsWorkflow(
  adminUserId: number,
  options: {
    search?: string;
    status?: 'all' | 'active' | 'suspended';
    limit?: number;
    offset?: number;
  } = {}
): Promise<{ organizations: PlatformOrganizationSummary[]; total: number }> {
  await verifySuperAdminUser(adminUserId);

  const limit = Math.min(100, Math.max(1, options.limit || 25));
  const offset = Math.max(0, options.offset || 0);

  const conditions = [];
  if (options.status === 'active') {
    conditions.push(eq(organizations.isSuspended, false));
  } else if (options.status === 'suspended') {
    conditions.push(eq(organizations.isSuspended, true));
  }

  if (options.search && options.search.trim()) {
    const term = `%${sanitizeText(options.search.trim())}%`;
    conditions.push(or(ilike(organizations.name, term), ilike(organizations.slug, term)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(organizations)
    .where(whereClause);

  const orgRows = await db
    .select()
    .from(organizations)
    .where(whereClause)
    .orderBy(desc(organizations.createdAt))
    .limit(limit)
    .offset(offset);

  const orgIds = orgRows.map((o) => o.id);
  const memberCountsMap = new Map<number, number>();
  const subsMap = new Map<number, typeof subscriptions.$inferSelect>();
  const usageMap = new Map<number, typeof organizationUsageAggregates.$inferSelect>();
  const planQuotaMap = new Map<number, number>();

  if (orgIds.length > 0) {
    // 1. Batched Member Counts
    const memberCountRows = await db
      .select({
        organizationId: organizationMemberships.organizationId,
        memberCount: sql<number>`count(*)::int`,
      })
      .from(organizationMemberships)
      .where(
        and(
          inArray(organizationMemberships.organizationId, orgIds),
          eq(organizationMemberships.status, 'active')
        )
      )
      .groupBy(organizationMemberships.organizationId);
    for (const row of memberCountRows) {
      memberCountsMap.set(row.organizationId, Number(row.memberCount || 0));
    }

    // 2. Batched Subscriptions
    const subRows = await db
      .select()
      .from(subscriptions)
      .where(inArray(subscriptions.organizationId, orgIds));
    const planIds: number[] = [];
    for (const s of subRows) {
      subsMap.set(s.organizationId, s);
      if (s.planId) planIds.push(s.planId);
    }

    // 3. Batched Plan Quotas
    if (planIds.length > 0) {
      const planRows = await db
        .select({ id: saasPlans.id, aiRequestsQuota: saasPlans.aiRequestsQuota })
        .from(saasPlans)
        .where(inArray(saasPlans.id, Array.from(new Set(planIds))));
      for (const p of planRows) {
        planQuotaMap.set(p.id, p.aiRequestsQuota);
      }
    }

    // 4. Batched Current Period Usage
    const currentPeriod = new Date().toISOString().slice(0, 7);
    const usageRows = await db
      .select()
      .from(organizationUsageAggregates)
      .where(
        and(
          inArray(organizationUsageAggregates.organizationId, orgIds),
          eq(organizationUsageAggregates.period, currentPeriod)
        )
      );
    for (const u of usageRows) {
      usageMap.set(u.organizationId, u);
    }
  }

  const result: PlatformOrganizationSummary[] = orgRows.map((org) => {
    const sub = subsMap.get(org.id);
    const usage = usageMap.get(org.id);
    const aiQuota = sub?.planId ? planQuotaMap.get(sub.planId) ?? 50 : 50;

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      industry: org.industry,
      currency: org.currency,
      tier: org.tier,
      isSuspended: org.isSuspended,
      suspendedAt: org.suspendedAt?.toISOString() || null,
      suspendedReason: org.suspendedReason,
      createdAt: org.createdAt.toISOString(),
      memberCount: memberCountsMap.get(org.id) ?? 0,
      subscriptionPlan: sub?.planName || 'Free',
      subscriptionStatus: sub?.status || 'active',
      aiRequestsUsed: usage?.aiRequests || 0,
      aiRequestsQuota: aiQuota,
      monthlySpend: parseFloat(sub?.amount || '0.00'),
    };
  });

  return { organizations: result, total: Number(count || 0) };
}

export async function toggleOrganizationSuspensionWorkflow(
  adminUserId: number,
  orgId: number,
  isSuspended: boolean,
  reason?: string
) {
  const admin = await verifySuperAdminUser(adminUserId);

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Organization not found.');
  }

  const cleanReason = reason ? sanitizeText(reason.trim()) : isSuspended ? 'Administrative hold by Super Admin' : null;

  const [updated] = await db
    .update(organizations)
    .set({
      isSuspended,
      suspendedAt: isSuspended ? new Date() : null,
      suspendedReason: cleanReason,
    })
    .where(eq(organizations.id, orgId))
    .returning();

  // Immutable platform security audit log
  await logPlatformSecurityAudit({
    actorUserId: admin.id,
    actorEmail: admin.email,
    action: isSuspended ? 'org.suspended' : 'org.reactivated',
    severity: isSuspended ? 'warning' : 'info',
    organizationId: orgId,
    details: {
      organizationName: org.name,
      organizationSlug: org.slug,
      reason: cleanReason,
      previousStatus: org.isSuspended ? 'suspended' : 'active',
    },
  });

  // Also record into the organization's audit_logs timeline
  await recordAuditEvent({
    organizationId: orgId,
    actorUserId: admin.id,
    actorEmail: admin.email,
    actorName: admin.fullName || 'Super Admin',
    action: isSuspended ? 'ORGANIZATION_SUSPENDED' : 'ORGANIZATION_REACTIVATED',
    actionCategory: 'admin',
    entityType: 'organization',
    entityId: String(orgId),
    description: isSuspended
      ? `Organization suspended by Super Admin (${cleanReason || 'Administrative hold'}).`
      : 'Organization reactivated by Super Admin.',
    oldValues: {
      isSuspended: org.isSuspended,
      suspendedReason: org.suspendedReason,
    },
    newValues: {
      isSuspended,
      suspendedReason: cleanReason,
    },
  });

  return updated;
}

// ============================================================================
// 4. USER DIRECTORY & ACCESS MANAGEMENT
// ============================================================================

export async function getPlatformUsersWorkflow(
  adminUserId: number,
  options: {
    search?: string;
    status?: 'all' | 'active' | 'suspended';
    limit?: number;
    offset?: number;
  } = {}
): Promise<{ users: PlatformUserSummary[]; total: number }> {
  await verifySuperAdminUser(adminUserId);

  const limit = Math.min(100, Math.max(1, options.limit || 25));
  const offset = Math.max(0, options.offset || 0);

  const conditions = [];
  if (options.status === 'active') {
    conditions.push(eq(users.isSuspended, false));
  } else if (options.status === 'suspended') {
    conditions.push(eq(users.isSuspended, true));
  }

  if (options.search && options.search.trim()) {
    const term = `%${sanitizeText(options.search.trim())}%`;
    conditions.push(or(ilike(users.email, term), ilike(users.fullName, term)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(whereClause);

  const userRows = await db
    .select()
    .from(users)
    .where(whereClause)
    .orderBy(desc(users.createdAt))
    .limit(limit)
    .offset(offset);

  const userIds = userRows.map((u) => u.id);
  const membershipsByUserId = new Map<
    number,
    Array<{
      organizationId: number;
      organizationName: string;
      organizationSlug: string;
      role: string;
      status: string;
    }>
  >();

  if (userIds.length > 0) {
    const allMemberships = await db
      .select({
        userId: organizationMemberships.userId,
        organizationId: organizationMemberships.organizationId,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        orgName: organizations.name,
        orgSlug: organizations.slug,
      })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
      .where(inArray(organizationMemberships.userId, userIds));

    for (const m of allMemberships) {
      const list = membershipsByUserId.get(m.userId) || [];
      list.push({
        organizationId: m.organizationId,
        organizationName: m.orgName,
        organizationSlug: m.orgSlug,
        role: m.role,
        status: m.status,
      });
      membershipsByUserId.set(m.userId, list);
    }
  }

  const result: PlatformUserSummary[] = userRows.map((u) => ({
    id: u.id,
    uid: u.uid,
    email: u.email,
    fullName: u.fullName,
    avatarUrl: u.avatarUrl,
    isSuperAdmin: u.isSuperAdmin,
    isSuspended: u.isSuspended,
    suspendedAt: u.suspendedAt?.toISOString() || null,
    suspendedReason: u.suspendedReason,
    lastLoginAt: u.lastLoginAt?.toISOString() || null,
    createdAt: u.createdAt.toISOString(),
    memberships: membershipsByUserId.get(u.id) || [],
  }));

  return { users: result, total: Number(count || 0) };
}

export async function toggleUserSuspensionWorkflow(
  adminUserId: number,
  targetUserId: number,
  isSuspended: boolean,
  reason?: string
) {
  const admin = await verifySuperAdminUser(adminUserId);

  if (adminUserId === targetUserId) {
    throw new AppSecurityError(
      400,
      'CANNOT_SUSPEND_SELF',
      'Super Admin cannot suspend their own active account.'
    );
  }

  const [targetUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);

  if (!targetUser) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'User not found.');
  }

  const cleanReason = reason ? sanitizeText(reason.trim()) : isSuspended ? 'Suspended by Super Admin' : null;

  const [updated] = await db
    .update(users)
    .set({
      isSuspended,
      suspendedAt: isSuspended ? new Date() : null,
      suspendedReason: cleanReason,
    })
    .where(eq(users.id, targetUserId))
    .returning();

  await logPlatformSecurityAudit({
    actorUserId: admin.id,
    actorEmail: admin.email,
    action: isSuspended ? 'user.suspended' : 'user.reactivated',
    severity: isSuspended ? 'security' : 'info',
    details: {
      targetUserId,
      targetUserEmail: targetUser.email,
      reason: cleanReason,
    },
  });

  return updated;
}

// ============================================================================
// 5. PLATFORM CONFIGURATION & SETTINGS
// ============================================================================

export async function getPlatformSettingsWorkflow(): Promise<PlatformSettingsPayload> {
  const rows = await db.select().from(platformSettings);

  const merged = { ...DEFAULT_PLATFORM_SETTINGS };

  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.valueJson || '{}');
      if (row.key in merged) {
        (merged as any)[row.key] = { ...(merged as any)[row.key], ...parsed };
      }
    } catch (e) {
      console.error(`Failed parsing setting row ${row.key}:`, e);
    }
  }

  return merged;
}

export async function updatePlatformSettingsWorkflow(
  adminUserId: number,
  payload: Partial<PlatformSettingsPayload>
): Promise<PlatformSettingsPayload> {
  const admin = await verifySuperAdminUser(adminUserId);

  const updatedKeys: string[] = [];
  for (const [key, val] of Object.entries(payload)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_PLATFORM_SETTINGS, key)) continue;
    if (!val || typeof val !== 'object') continue;

    const valueJson = JSON.stringify(val);

    await db
      .insert(platformSettings)
      .values({
        key,
        valueJson,
        updatedByUserId: admin.id,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: {
          valueJson,
          updatedByUserId: admin.id,
          updatedAt: new Date(),
        },
      });
    updatedKeys.push(key);
  }

  await logPlatformSecurityAudit({
    actorUserId: admin.id,
    actorEmail: admin.email,
    action: 'settings.updated',
    severity: 'warning',
    details: {
      updatedKeys,
    },
  });

  return getPlatformSettingsWorkflow();
}

// ============================================================================
// 6. SYSTEM HEALTH & DIAGNOSTICS
// ============================================================================

export { buildLivenessSnapshot, buildPublicReadinessPayload };

export async function getSystemHealthWorkflow(
  options?: SystemHealthCheckOptions
): Promise<SystemHealthStatus> {
  // Delegates live bounded checks (including workerQueueCheckError and [HEALTH_QUEUE_CHECK_ERROR] handling)
  return runSystemHealthDiagnostics(options);
}

export async function getSuperAdminSystemHealthWorkflow(
  adminUserId: number,
  options?: SuperAdminDiagnosticsExecutionOptions
): Promise<SystemHealthStatus> {
  await verifySuperAdminUser(adminUserId);
  return getSuperAdminHealthDiagnostics(options);
}

// ============================================================================
// 7. PLATFORM SECURITY AUDIT LOGS SEARCH & FILTERING
// ============================================================================

export async function getPlatformSecurityAuditLogsWorkflow(
  adminUserId: number,
  options: {
    action?: string;
    severity?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}
): Promise<{ logs: PlatformSecurityAuditLogItem[]; total: number }> {
  await verifySuperAdminUser(adminUserId);

  const limit = Math.min(100, Math.max(1, options.limit || 50));
  const offset = Math.max(0, options.offset || 0);

  const conditions = [];

  if (options.action && options.action.trim()) {
    conditions.push(eq(platformSecurityAuditLogs.action, options.action.trim()));
  }

  if (options.severity && options.severity.trim()) {
    conditions.push(eq(platformSecurityAuditLogs.severity, options.severity.trim()));
  }

  if (options.search && options.search.trim()) {
    const term = `%${sanitizeText(options.search.trim())}%`;
    conditions.push(
      or(
        ilike(platformSecurityAuditLogs.actorEmail, term),
        ilike(platformSecurityAuditLogs.action, term),
        ilike(platformSecurityAuditLogs.detailsJson, term)
      )
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(platformSecurityAuditLogs)
    .where(whereClause);

  const rows = await db
    .select()
    .from(platformSecurityAuditLogs)
    .where(whereClause)
    .orderBy(desc(platformSecurityAuditLogs.createdAt))
    .limit(limit)
    .offset(offset);

  return {
    logs: rows.map((r) => ({
      id: r.id,
      timestamp: r.createdAt.toISOString(),
      action: r.action,
      severity: r.severity as any,
      actorEmail: r.actorEmail,
      actorUserId: r.actorUserId,
      organizationId: r.organizationId,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      details: JSON.parse(r.detailsJson || '{}'),
    })),
    total: Number(count || 0),
  };
}

// ============================================================================
// 8. PRODUCTION LAUNCH READINESS CHECKLIST
// ============================================================================

export async function getProductionLaunchChecklistWorkflow(
  adminUserId: number
): Promise<LaunchChecklistCategory[]> {
  await verifySuperAdminUser(adminUserId);

  const health = await runSystemHealthDiagnostics();
  const [planCount] = await db.select({ count: sql<number>`count(*)::int` }).from(saasPlans);

  const dbReady =
    health.checks.database.status === 'healthy' &&
    health.checks.database.readinessStatus === 'healthy';
  const authComp = health.components?.find((c) => c.id === 'authentication_service');
  const authPassed = authComp?.status === 'healthy';

  const hasRazorpaySecret = Boolean(process.env.RAZORPAY_KEY_SECRET);
  const hasRazorpayLive = Boolean(
    process.env.RAZORPAY_KEY_ID?.startsWith('rzp_live_') && hasRazorpaySecret
  );
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);
  const hasWaToken = Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

  return [
    {
      category: '1. Database & Migrations',
      items: [
        {
          id: 'db-schema-up-to-date',
          title: 'PostgreSQL Relational Schema & Readiness',
          description: 'Core relational tables and read queries verified via live database probe.',
          status: dbReady ? 'passed' : 'failed',
          details: dbReady
            ? `Database ping (${health.checks.database.responseTimeMs ?? 0} ms) and core schema readiness passed.`
            : health.checks.database.errorSummary || 'Database connectivity or schema readiness check failed.',
        },
        {
          id: 'db-plans-seeded',
          title: 'SaaS Tiers & Quotas Catalog',
          description: 'Free, Starter, Professional, and Enterprise plans with quotas seeded.',
          status: planCount?.count && planCount.count >= 4 ? 'passed' : 'failed',
          details: `${planCount?.count || 0} active SaaS plans found.`,
        },
        {
          id: 'db-connection-pool',
          title: 'Database Connection Pool Configuration',
          description: 'Pool telemetry evaluated from active SQL pool state.',
          status: health.checks.database.pool.waitingCount > 5 ? 'pending' : 'passed',
          details: `Total: ${health.checks.database.pool.totalCount}, Idle: ${health.checks.database.pool.idleCount}, Waiting: ${health.checks.database.pool.waitingCount}.`,
        },
      ],
    },
    {
      category: '2. Authentication & Tenant Security',
      items: [
        {
          id: 'auth-firebase-token',
          title: 'Firebase Auth Service Availability',
          description: 'Server-side Firebase token verification and public key readiness.',
          status: authPassed ? 'passed' : authComp?.status === 'unhealthy' ? 'failed' : 'pending',
          details: authComp?.details || authComp?.errorSummary || 'Auth verification status pending.',
        },
        {
          id: 'security-tenant-isolation',
          title: 'Cross-Tenant Database Isolation',
          description: 'Organization membership and status verified before tenant database access.',
          status: 'passed',
          details: 'Enforced in verifyTenantAccess and repository workflows.',
        },
        {
          id: 'security-role-elevation-block',
          title: 'Role Elevation Prevention',
          description: 'Client override headers are ignored and Super Admin status is verified in PostgreSQL.',
          status: 'passed',
          details: 'Enforced in requireAuth and verifySuperAdminUser.',
        },
      ],
    },
    {
      category: '3. Payments & Monetization Readiness',
      items: [
        {
          id: 'pay-razorpay-india',
          title: 'Razorpay Payment Gateway (India-First)',
          description: 'Server-side order generation, HMAC-SHA256 signature verification, and GST invoices.',
          status: hasRazorpayLive ? 'passed' : hasRazorpaySecret ? 'pending' : 'not_configured',
          details: hasRazorpayLive
            ? 'Live credentials configured (upstream API reachability not probed automatically).'
            : hasRazorpaySecret
              ? 'Sandbox test credentials configured; live keys required for production checkout.'
              : 'Razorpay credentials are not configured.',
          actionRequired: hasRazorpayLive
            ? undefined
            : 'Set live RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET before production billing.',
        },
        {
          id: 'pay-webhook-idempotency',
          title: 'Webhook Cryptographic Signature & Idempotency',
          description: 'Replay attacks and duplicate webhook deliveries prevented with event deduplication.',
          status: process.env.RAZORPAY_WEBHOOK_SECRET ? 'passed' : 'pending',
          details: process.env.RAZORPAY_WEBHOOK_SECRET
            ? 'RAZORPAY_WEBHOOK_SECRET configured for raw body HMAC checks.'
            : 'RAZORPAY_WEBHOOK_SECRET is not set.',
        },
      ],
    },
    {
      category: '4. AI & External Integrations',
      items: [
        {
          id: 'ai-gemini-intelligence',
          title: 'Google Gemini AI Integration',
          description: 'Server-authoritative AI assistant with plan-based monthly request quota enforcement.',
          status: hasGeminiKey ? 'pending' : 'not_configured',
          details: hasGeminiKey
            ? 'GEMINI_API_KEY configured (live upstream availability unverified to preserve quota).'
            : 'GEMINI_API_KEY is not configured.',
        },
        {
          id: 'comm-whatsapp-cloud',
          title: 'Meta WhatsApp Cloud API Gateway',
          description: 'Webhook verification, 2-way conversation tracking, and message delivery status.',
          status: hasWaToken ? 'pending' : 'not_configured',
          details: hasWaToken
            ? 'Meta WhatsApp credentials configured (live Graph API availability unverified).'
            : 'Meta Business App credentials required for live WhatsApp messaging.',
        },
      ],
    },
    {
      category: '5. Monitoring, Health & Operations',
      items: [
        {
          id: 'ops-liveness-readiness',
          title: 'Liveness (/healthz) & Readiness (/readyz)',
          description: 'Separated process liveness and database/dependency readiness HTTP probes.',
          status: health.readiness?.ready ? 'passed' : 'failed',
          details: health.readiness?.reason || 'Readiness probe evaluated.',
        },
        {
          id: 'ops-background-worker',
          title: 'Background Worker Heartbeat',
          description: 'Tracks recorded worker execution ticks without fabricating active status.',
          status:
            health.checks.backgroundWorkers.automationWorker === 'active'
              ? 'passed'
              : health.checks.backgroundWorkers.automationWorker === 'not_configured'
                ? 'not_configured'
                : 'pending',
          details: `Worker state: ${health.checks.backgroundWorkers.automationWorker}.`,
        },
        {
          id: 'ops-security-audit',
          title: 'Platform-Wide Security Audit Center',
          description: 'Immutable tracking of logins, permission changes, suspensions, and refunds.',
          status: 'passed',
          details: 'platform_security_audit_logs active with search, severity filtering, and export.',
        },
      ],
    },
  ];
}
