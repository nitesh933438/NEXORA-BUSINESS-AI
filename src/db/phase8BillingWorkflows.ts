import crypto from 'crypto';
import { and, asc, desc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  notifications,
  organizationBillingProfiles,
  organizationInvitations,
  organizationMemberships,
  organizations,
  organizationUsageAggregates,
  organizationUsageRecords,
  saasBillingInvoiceItems,
  saasBillingInvoices,
  saasPaymentTransactions,
  saasPlans,
  saasRefundRecords,
  saasSubscriptionAuditLogs,
  saasWebhookEvents,
  subscriptions,
  users,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { getPaymentProvider, razorpayProvider } from '../services/paymentProvider.ts';
import { sendSystemNotificationWorkflow } from './phase6Workflows.ts';
import { publishBusinessEvent } from './phase7AutomationEngine.ts';
import { isPaidCheckoutEnabled, resolveDefaultTrialDays } from '../config/launchConfig.ts';
import {
  BillingCycle,
  OrganizationBillingProfile,
  PlanKey,
  SaaSPlan,
  SubscriptionBundle,
  SubscriptionStatus,
  SuperAdminBillingMetrics,
  UsageQuotaComparison,
} from '../types/billing.ts';

// Current billing period format: 'YYYY-MM'
export function getCurrentPeriodKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export const DEFAULT_SAAS_PLANS: Array<{
  key: PlanKey;
  name: string;
  description: string;
  monthlyPrice: string;
  annualPrice: string;
  currency: string;
  trialDays: number;
  maxUsers: number;
  aiRequestsQuota: number;
  aiTokensQuota: number;
  whatsappMessagesQuota: number;
  automationExecutionsQuota: number;
  campaignsQuota: number;
  storageMbQuota: number;
  features: string[];
  isActive: boolean;
  isPublic: boolean;
  version: number;
  sortOrder: number;
}> = [
  {
    key: 'free',
    name: 'Free',
    description: 'Essential CRM, invoicing, and task management for early-stage teams.',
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
    key: 'starter',
    name: 'Starter',
    description:
      'Core business operations, GST invoicing, leads, inventory, and AI assistance for growing SMBs.',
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
    features: [
      'crm_basic',
      'crm_advanced',
      'leads',
      'sales_orders',
      'inventory',
      'invoicing',
      'quotations',
      'expenses',
      'tasks',
      'projects',
      'ai_assistant_basic',
      'whatsapp_inbox',
      'email_campaigns',
    ],
    isActive: true,
    isPublic: true,
    version: 1,
    sortOrder: 2,
  },
  {
    key: 'professional',
    name: 'Professional',
    description:
      'Full-suite AI Business OS with multi-warehouse inventory, HR & attendance, WhatsApp campaigns, and visual workflow automation.',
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
    features: [
      'crm_basic',
      'crm_advanced',
      'leads',
      'sales_orders',
      'inventory',
      'multi_warehouse',
      'procurement',
      'invoicing',
      'quotations',
      'expenses',
      'accounting',
      'hr_attendance',
      'projects',
      'tasks',
      'ai_assistant_basic',
      'ai_assistant_full',
      'whatsapp_inbox',
      'whatsapp_campaigns',
      'email_campaigns',
      'visual_automation',
      'advanced_analytics',
    ],
    isActive: true,
    isPublic: true,
    version: 1,
    sortOrder: 3,
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    description:
      'Unlimited enterprise scale with custom webhooks, dedicated account management, SSO governance, and high-volume AI & messaging.',
    monthlyPrice: '9999.00',
    annualPrice: '99990.00',
    currency: 'INR',
    trialDays: 14,
    maxUsers: 500,
    aiRequestsQuota: 25000,
    aiTokensQuota: 10000000,
    whatsappMessagesQuota: 100000,
    automationExecutionsQuota: 100000,
    campaignsQuota: 500,
    storageMbQuota: 100000,
    features: [
      'crm_basic',
      'crm_advanced',
      'leads',
      'sales_orders',
      'inventory',
      'multi_warehouse',
      'procurement',
      'invoicing',
      'quotations',
      'expenses',
      'accounting',
      'hr_attendance',
      'projects',
      'tasks',
      'ai_assistant_basic',
      'ai_assistant_full',
      'whatsapp_inbox',
      'whatsapp_campaigns',
      'email_campaigns',
      'visual_automation',
      'advanced_analytics',
      'custom_webhooks',
      'dedicated_account_manager',
      'sso_audit_logs',
      'custom_integrations',
    ],
    isActive: true,
    isPublic: true,
    version: 1,
    sortOrder: 4,
  },
];

const PLAN_TIER_RANK: Record<string, number> = {
  free: 0,
  starter: 1,
  professional: 2,
  enterprise: 3,
};

function assertNoTenantOverride(orgId: number, payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const record = payload as Record<string, unknown>;
  if (
    (record.organizationId !== undefined && Number(record.organizationId) !== orgId) ||
    (record.organization_id !== undefined && Number(record.organization_id) !== orgId)
  ) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not override organizationId.'
    );
  }
}

function mapPlanRowToDto(p: typeof saasPlans.$inferSelect): SaaSPlan {
  let parsedFeatures: string[] = [];
  try {
    const raw = JSON.parse(p.featuresJson || '[]');
    if (Array.isArray(raw)) {
      parsedFeatures = raw.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
      );
    }
  } catch {
    parsedFeatures = [];
  }

  return {
    id: p.id,
    key: p.key as PlanKey,
    name: p.name,
    description: p.description,
    monthlyPrice: p.monthlyPrice,
    annualPrice: p.annualPrice,
    currency: p.currency,
    trialDays: p.trialDays,
    maxUsers: p.maxUsers,
    aiRequestsQuota: p.aiRequestsQuota,
    aiTokensQuota: p.aiTokensQuota,
    whatsappMessagesQuota: p.whatsappMessagesQuota,
    automationExecutionsQuota: p.automationExecutionsQuota,
    campaignsQuota: p.campaignsQuota,
    storageMbQuota: p.storageMbQuota,
    features: parsedFeatures,
    isActive: p.isActive,
    isPublic: p.isPublic,
    version: p.version,
    sortOrder: p.sortOrder,
    createdAt: p.createdAt?.toISOString(),
    updatedAt: p.updatedAt?.toISOString(),
  };
}

/**
 * Idempotently seeds the four canonical SaaS plans (Free, Starter, Professional, Enterprise).
 * Uses ON CONFLICT (key) DO NOTHING so existing plan IDs, custom plans, and Super Admin
 * customizations are preserved without ever resetting or overwriting existing rows.
 */
export async function ensureDefaultSaaSPlansSeeded(): Promise<void> {
  await db
    .insert(saasPlans)
    .values(
      DEFAULT_SAAS_PLANS.map((plan) => ({
        key: plan.key,
        name: plan.name,
        description: plan.description,
        monthlyPrice: plan.monthlyPrice,
        annualPrice: plan.annualPrice,
        currency: plan.currency,
        trialDays: plan.trialDays,
        maxUsers: plan.maxUsers,
        aiRequestsQuota: plan.aiRequestsQuota,
        aiTokensQuota: plan.aiTokensQuota,
        whatsappMessagesQuota: plan.whatsappMessagesQuota,
        automationExecutionsQuota: plan.automationExecutionsQuota,
        campaignsQuota: plan.campaignsQuota,
        storageMbQuota: plan.storageMbQuota,
        featuresJson: JSON.stringify(plan.features),
        isActive: plan.isActive,
        isPublic: plan.isPublic,
        version: plan.version,
        sortOrder: plan.sortOrder,
      }))
    )
    .onConflictDoNothing({ target: saasPlans.key });
}

async function reconcileSubscriptionLifecycleState(
  sub: typeof subscriptions.$inferSelect,
  queryExecutor: any = db
): Promise<typeof subscriptions.$inferSelect> {
  const now = new Date();

  // 1. Trial expiration check
  if (sub.status === 'trialing' && sub.trialEnd && now > new Date(sub.trialEnd)) {
    const [expiredTrialSub] = await queryExecutor
      .update(subscriptions)
      .set({
        status: 'expired',
        endedAt: now,
        updatedAt: now,
      })
      .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.organizationId, sub.organizationId)))
      .returning();

    if (expiredTrialSub) {
      await queryExecutor.insert(saasSubscriptionAuditLogs).values({
        organizationId: sub.organizationId,
        actorUserId: null,
        actorEmail: 'system@nexora.ai',
        action: 'trial_expired',
        detailsJson: JSON.stringify({
          previousPlanName: sub.planName,
          trialEnd: sub.trialEnd.toISOString(),
          expiredAt: now.toISOString(),
        }),
      });
      return expiredTrialSub;
    }
  }

  // 2. Past-due grace period expiration check
  if (sub.status === 'past_due' && (!sub.gracePeriodEnd || now > new Date(sub.gracePeriodEnd))) {
    const [expiredPastDueSub] = await queryExecutor
      .update(subscriptions)
      .set({
        status: 'expired',
        endedAt: now,
        updatedAt: now,
      })
      .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.organizationId, sub.organizationId)))
      .returning();

    if (expiredPastDueSub) {
      await queryExecutor.insert(saasSubscriptionAuditLogs).values({
        organizationId: sub.organizationId,
        actorUserId: null,
        actorEmail: 'system@nexora.ai',
        action: 'grace_period_expired',
        detailsJson: JSON.stringify({
          previousPlanName: sub.planName,
          gracePeriodEnd: sub.gracePeriodEnd?.toISOString() || null,
          expiredAt: now.toISOString(),
        }),
      });
      return expiredPastDueSub;
    }
  }

  // 3. Scheduled period-end cancellation transition
  if (
    sub.status === 'active' &&
    sub.cancelAtPeriodEnd &&
    sub.currentPeriodEnd &&
    now > new Date(sub.currentPeriodEnd)
  ) {
    const [freePlan] = await queryExecutor
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, 'free'))
      .limit(1);

    const [endedSub] = await queryExecutor
      .update(subscriptions)
      .set({
        status: 'cancelled',
        planId: freePlan ? freePlan.id : null,
        planName: freePlan ? freePlan.name : 'Free',
        amount: '0.00',
        cancelAtPeriodEnd: false,
        endedAt: now,
        updatedAt: now,
      })
      .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.organizationId, sub.organizationId)))
      .returning();

    if (endedSub) {
      await queryExecutor
        .update(organizations)
        .set({ tier: freePlan ? freePlan.name : 'Free' })
        .where(eq(organizations.id, sub.organizationId));
      return endedSub;
    }
  }

  return sub;
}

// ============================================================================
// 1. SAAS PLANS WORKFLOWS
// ============================================================================

export async function getPublicPlansWorkflow(): Promise<SaaSPlan[]> {
  await ensureDefaultSaaSPlansSeeded();

  const plans = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.isActive, true), eq(saasPlans.isPublic, true)))
    .orderBy(asc(saasPlans.sortOrder));

  return plans.map(mapPlanRowToDto);
}

export async function getSuperAdminPlansWorkflow(adminUserId: number): Promise<SaaSPlan[]> {
  // Verify super admin
  const [adminUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, adminUserId), eq(users.isSuperAdmin, true)))
    .limit(1);

  if (!adminUser) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Access denied: Super Admin authorization required.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const plans = await db.select().from(saasPlans).orderBy(asc(saasPlans.sortOrder));

  return plans.map(mapPlanRowToDto);
}

export async function upsertPlanWorkflow(
  adminUserId: number,
  planData: {
    id?: number;
    key: string;
    name: string;
    description?: string;
    monthlyPrice: number | string;
    annualPrice: number | string;
    currency?: string;
    trialDays?: number;
    maxUsers?: number;
    aiRequestsQuota?: number;
    aiTokensQuota?: number;
    whatsappMessagesQuota?: number;
    automationExecutionsQuota?: number;
    campaignsQuota?: number;
    storageMbQuota?: number;
    features?: string[];
    isActive?: boolean;
    isPublic?: boolean;
    sortOrder?: number;
  }
) {
  const [adminUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, adminUserId), eq(users.isSuperAdmin, true)))
    .limit(1);

  if (!adminUser) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Access denied: Super Admin authorization required to modify SaaS plans.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const sanitizedKey = sanitizeText(String(planData.key || '').trim().toLowerCase(), 64);
  const sanitizedName = sanitizeText(String(planData.name || '').trim(), 120);
  if (!sanitizedKey || !sanitizedName) {
    throw new AppSecurityError(400, 'INVALID_PLAN_DATA', 'Plan key and name are required.');
  }

  const monthlyNum = Number(planData.monthlyPrice ?? 0);
  const annualNum = Number(planData.annualPrice ?? 0);
  if (!Number.isFinite(monthlyNum) || monthlyNum < 0 || !Number.isFinite(annualNum) || annualNum < 0) {
    throw new AppSecurityError(400, 'INVALID_PLAN_PRICE', 'Plan prices must be non-negative numbers.');
  }

  const normalizedFeatures = Array.isArray(planData.features)
    ? planData.features.filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
    : undefined;

  let existing: typeof saasPlans.$inferSelect | undefined;
  if (planData.id) {
    [existing] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.id, planData.id))
      .limit(1);
    if (!existing) {
      throw new AppSecurityError(404, 'NOT_FOUND', 'Plan not found.');
    }
  } else {
    [existing] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, sanitizedKey))
      .limit(1);
  }

  if (existing) {
    const [updated] = await db
      .update(saasPlans)
      .set({
        name: sanitizedName,
        description:
          planData.description !== undefined ? sanitizeText(planData.description, 500) : existing.description,
        monthlyPrice: monthlyNum.toFixed(2),
        annualPrice: annualNum.toFixed(2),
        currency: planData.currency ? sanitizeText(planData.currency, 10).toUpperCase() : existing.currency,
        trialDays: planData.trialDays ?? existing.trialDays,
        maxUsers: planData.maxUsers ?? existing.maxUsers,
        aiRequestsQuota: planData.aiRequestsQuota ?? existing.aiRequestsQuota,
        aiTokensQuota: planData.aiTokensQuota ?? existing.aiTokensQuota,
        whatsappMessagesQuota: planData.whatsappMessagesQuota ?? existing.whatsappMessagesQuota,
        automationExecutionsQuota:
          planData.automationExecutionsQuota ?? existing.automationExecutionsQuota,
        campaignsQuota: planData.campaignsQuota ?? existing.campaignsQuota,
        storageMbQuota: planData.storageMbQuota ?? existing.storageMbQuota,
        featuresJson:
          normalizedFeatures !== undefined ? JSON.stringify(normalizedFeatures) : existing.featuresJson,
        isActive: planData.isActive ?? existing.isActive,
        isPublic: planData.isPublic ?? existing.isPublic,
        sortOrder: planData.sortOrder ?? existing.sortOrder,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(saasPlans.id, existing.id))
      .returning();

    return updated;
  } else {
    const [created] = await db
      .insert(saasPlans)
      .values({
        key: sanitizedKey,
        name: sanitizedName,
        description: planData.description ? sanitizeText(planData.description, 500) : '',
        monthlyPrice: monthlyNum.toFixed(2),
        annualPrice: annualNum.toFixed(2),
        currency: planData.currency ? sanitizeText(planData.currency, 10).toUpperCase() : 'INR',
        trialDays: planData.trialDays ?? 14,
        maxUsers: planData.maxUsers ?? 2,
        aiRequestsQuota: planData.aiRequestsQuota ?? 50,
        aiTokensQuota: planData.aiTokensQuota ?? 25000,
        whatsappMessagesQuota: planData.whatsappMessagesQuota ?? 0,
        automationExecutionsQuota: planData.automationExecutionsQuota ?? 50,
        campaignsQuota: planData.campaignsQuota ?? 2,
        storageMbQuota: planData.storageMbQuota ?? 500,
        featuresJson: JSON.stringify(normalizedFeatures ?? []),
        isActive: planData.isActive ?? true,
        isPublic: planData.isPublic ?? true,
        sortOrder: planData.sortOrder ?? 0,
        version: 1,
      })
      .returning();

    return created;
  }
}

// ============================================================================
// 2. ORGANIZATION SUBSCRIPTION & BILLING BUNDLE
// ============================================================================

export async function getOrgSubscriptionBundleWorkflow(
  orgId: number,
  userId: number
): Promise<SubscriptionBundle> {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

  // Verify tenant membership
  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership) {
    throw new AppSecurityError(
      403,
      'TENANT_ACCESS_DENIED',
      'Access denied: You do not have active membership in this organization.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  // 1. Fetch organization subscription
  let [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  // If no subscription record exists yet, initialize Free default idempotently without duplicates
  if (!sub) {
    const [freePlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, 'free'))
      .limit(1);

    const now = new Date();
    const renewsDate = new Date();
    renewsDate.setFullYear(renewsDate.getFullYear() + 1);

    const [createdSub] = await db
      .insert(subscriptions)
      .values({
        organizationId: orgId,
        planName: freePlan ? freePlan.name : 'Free',
        planId: freePlan ? freePlan.id : null,
        billingCycle: 'annual',
        status: 'active',
        amount: '0.00',
        currency: freePlan ? freePlan.currency : 'INR',
        renewsAt: renewsDate.toISOString(),
        currentPeriodStart: now,
        currentPeriodEnd: renewsDate,
      })
      .onConflictDoUpdate({
        target: subscriptions.organizationId,
        set: { updatedAt: now },
      })
      .returning();

    sub = createdSub;
  } else {
    sub = await reconcileSubscriptionLifecycleState(sub);
  }

  // 2. Fetch active plan details
  let plan: SaaSPlan | null = null;
  if (sub.planId) {
    const [p] = await db.select().from(saasPlans).where(eq(saasPlans.id, sub.planId)).limit(1);
    if (p) {
      plan = mapPlanRowToDto(p);
    }
  }

  // Fallback plan lookup by name if planId was null
  if (!plan && sub.planName) {
    const [p] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.name, sub.planName))
      .limit(1);
    if (p) {
      plan = mapPlanRowToDto(p);
    }
  }

  // Fallback to Free plan if legacy planName (e.g. 'Growth OS') was not found
  if (!plan) {
    const [freePlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, 'free'))
      .limit(1);
    if (freePlan) {
      plan = mapPlanRowToDto(freePlan);
    }
  }

  // 3. Available plans for upgrade/downgrade
  const availablePlans = await getPublicPlansWorkflow();

  // 4. Organization billing profile
  const [billingProfile] = await db
    .select()
    .from(organizationBillingProfiles)
    .where(eq(organizationBillingProfiles.organizationId, orgId))
    .limit(1);

  // 5. Usage aggregates for current period
  const periodKey = getCurrentPeriodKey();
  let [usageAgg] = await db
    .select()
    .from(organizationUsageAggregates)
    .where(
      and(
        eq(organizationUsageAggregates.organizationId, orgId),
        eq(organizationUsageAggregates.period, periodKey)
      )
    )
    .limit(1);

  if (!usageAgg) {
    usageAgg = {
      id: 0,
      organizationId: orgId,
      period: periodKey,
      aiRequests: 0,
      aiTokens: 0,
      whatsappMessages: 0,
      automationExecutions: 0,
      campaignsCount: 0,
      storageMb: '0.00',
      updatedAt: new Date(),
    };
  }

  // 6. Team member & seat reservation count (active members + unexpired pending invitations)
  const seatSummary = await countOccupiedTeamSeats(orgId, db);
  const memberCount = seatSummary.activeMembers;
  const occupiedSeats = seatSummary.totalOccupied || 1;
  const maxSeats = plan ? plan.maxUsers : 2;

  // 7. Calculate quota comparisons
  const quotas: UsageQuotaComparison[] = [
    {
      metric: 'team_members',
      label: 'Team Members / Seats',
      used: occupiedSeats,
      limit: maxSeats,
      percentage: Math.min(
        100,
        Math.round((occupiedSeats / Math.max(1, maxSeats)) * 100)
      ),
      isNearLimit: occupiedSeats >= maxSeats * 0.8,
      isExceeded: occupiedSeats >= maxSeats,
      unit: 'seats',
    },
    {
      metric: 'ai_requests',
      label: 'AI Intelligence Requests',
      used: usageAgg.aiRequests,
      limit: plan ? plan.aiRequestsQuota : 50,
      percentage: Math.min(
        100,
        Math.round((usageAgg.aiRequests / (plan ? plan.aiRequestsQuota : 50)) * 100)
      ),
      isNearLimit: usageAgg.aiRequests >= (plan ? plan.aiRequestsQuota * 0.8 : 40),
      isExceeded: usageAgg.aiRequests >= (plan ? plan.aiRequestsQuota : 50),
      unit: 'reqs',
    },
    {
      metric: 'automation_executions',
      label: 'Automation Executions',
      used: usageAgg.automationExecutions,
      limit: plan ? plan.automationExecutionsQuota : 50,
      percentage: Math.min(
        100,
        Math.round((usageAgg.automationExecutions / (plan ? plan.automationExecutionsQuota : 50)) * 100)
      ),
      isNearLimit: usageAgg.automationExecutions >= (plan ? plan.automationExecutionsQuota * 0.8 : 40),
      isExceeded: usageAgg.automationExecutions >= (plan ? plan.automationExecutionsQuota : 50),
      unit: 'runs',
    },
    {
      metric: 'whatsapp_messages',
      label: 'WhatsApp Business Messages',
      used: usageAgg.whatsappMessages,
      limit: plan ? plan.whatsappMessagesQuota : 0,
      percentage:
        plan && plan.whatsappMessagesQuota > 0
          ? Math.min(100, Math.round((usageAgg.whatsappMessages / plan.whatsappMessagesQuota) * 100))
          : usageAgg.whatsappMessages > 0
          ? 100
          : 0,
      isNearLimit:
        plan && plan.whatsappMessagesQuota > 0
          ? usageAgg.whatsappMessages >= plan.whatsappMessagesQuota * 0.8
          : false,
      isExceeded:
        plan && plan.whatsappMessagesQuota > 0
          ? usageAgg.whatsappMessages >= plan.whatsappMessagesQuota
          : false,
      unit: 'msgs',
    },
    {
      metric: 'marketing_campaigns',
      label: 'Marketing Campaigns',
      used: usageAgg.campaignsCount,
      limit: plan ? plan.campaignsQuota : 2,
      percentage: Math.min(
        100,
        Math.round((usageAgg.campaignsCount / (plan ? plan.campaignsQuota : 2)) * 100)
      ),
      isNearLimit: usageAgg.campaignsCount >= (plan ? plan.campaignsQuota * 0.8 : 1.6),
      isExceeded: usageAgg.campaignsCount >= (plan ? plan.campaignsQuota : 2),
      unit: 'campaigns',
    },
    {
      metric: 'storage_mb',
      label: 'Cloud Document Storage',
      used: parseFloat(usageAgg.storageMb || '0.00'),
      limit: plan ? plan.storageMbQuota : 500,
      percentage: Math.min(
        100,
        Math.round((parseFloat(usageAgg.storageMb || '0.00') / (plan ? plan.storageMbQuota : 500)) * 100)
      ),
      isNearLimit: parseFloat(usageAgg.storageMb || '0.00') >= (plan ? plan.storageMbQuota * 0.8 : 400),
      isExceeded: parseFloat(usageAgg.storageMb || '0.00') >= (plan ? plan.storageMbQuota : 500),
      unit: 'MB',
    },
  ];

  // 8. Invoices (separate platform invoices)
  const invoices = await db
    .select()
    .from(saasBillingInvoices)
    .where(eq(saasBillingInvoices.organizationId, orgId))
    .orderBy(desc(saasBillingInvoices.createdAt))
    .limit(20);

  // 9. Transactions
  const transactions = await db
    .select()
    .from(saasPaymentTransactions)
    .where(eq(saasPaymentTransactions.organizationId, orgId))
    .orderBy(desc(saasPaymentTransactions.createdAt))
    .limit(20);

  return {
    subscription: {
      id: sub.id,
      organizationId: sub.organizationId,
      planId: sub.planId,
      planName: sub.planName,
      billingCycle: sub.billingCycle as BillingCycle,
      status: sub.status as SubscriptionStatus,
      amount: sub.amount,
      currency: sub.currency,
      renewsAt: sub.renewsAt,
      currentPeriodStart: sub.currentPeriodStart?.toISOString() || null,
      currentPeriodEnd: sub.currentPeriodEnd?.toISOString() || null,
      trialStart: sub.trialStart?.toISOString() || null,
      trialEnd: sub.trialEnd?.toISOString() || null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      canceledAt: sub.canceledAt?.toISOString() || null,
      endedAt: sub.endedAt?.toISOString() || null,
      pausedAt: sub.pausedAt?.toISOString() || null,
      gracePeriodEnd: sub.gracePeriodEnd?.toISOString() || null,
      paymentProvider: sub.paymentProvider as any,
      providerSubscriptionId: sub.providerSubscriptionId,
      providerCustomerId: sub.providerCustomerId,
      updatedAt: sub.updatedAt?.toISOString() || new Date().toISOString(),
      plan: plan || undefined,
    },
    plan,
    availablePlans,
    billingProfile: billingProfile || null,
    usage: {
      period: periodKey,
      aiRequests: usageAgg.aiRequests,
      aiTokens: usageAgg.aiTokens,
      whatsappMessages: usageAgg.whatsappMessages,
      automationExecutions: usageAgg.automationExecutions,
      campaignsCount: usageAgg.campaignsCount,
      storageMb: parseFloat(usageAgg.storageMb || '0.00'),
      quotas,
    },
    invoices: invoices.map((inv) => ({
      id: inv.id,
      organizationId: inv.organizationId,
      subscriptionId: inv.subscriptionId,
      invoiceNumber: inv.invoiceNumber,
      status: inv.status as any,
      billingCycle: inv.billingCycle as any,
      currency: inv.currency,
      subtotal: inv.subtotal,
      taxRate: inv.taxRate,
      taxAmount: inv.taxAmount,
      cgstAmount: inv.cgstAmount,
      sgstAmount: inv.sgstAmount,
      igstAmount: inv.igstAmount,
      totalAmount: inv.totalAmount,
      periodStart: inv.periodStart?.toISOString() || null,
      periodEnd: inv.periodEnd?.toISOString() || null,
      customerBillingName: inv.customerBillingName,
      customerGstin: inv.customerGstin,
      customerAddress: inv.customerAddress,
      customerState: inv.customerState,
      customerCountry: inv.customerCountry,
      issuedAt: inv.issuedAt.toISOString(),
      paidAt: inv.paidAt?.toISOString() || null,
      receiptNumber: inv.receiptNumber,
      notes: inv.notes,
    })),
    transactions: transactions.map((tx) => ({
      id: tx.id,
      organizationId: tx.organizationId,
      subscriptionId: tx.subscriptionId,
      invoiceId: tx.invoiceId,
      provider: tx.provider as any,
      providerPaymentId: tx.providerPaymentId,
      providerOrderId: tx.providerOrderId,
      amount: tx.amount,
      currency: tx.currency,
      status: tx.status as any,
      errorCode: tx.errorCode,
      errorDescription: tx.errorDescription,
      paymentMethod: tx.paymentMethod,
      createdAt: tx.createdAt.toISOString(),
    })),
    teamMemberCount: Number(memberCount || 1),
    maxUsersAllowed: plan ? plan.maxUsers : 2,
  };
}

// ============================================================================
// 3. TRIAL LIFECYCLE WORKFLOW
// ============================================================================

export async function startFreeTrialWorkflow(
  orgId: number,
  userId: number,
  targetPlanKey: PlanKey,
  rawPayload?: Record<string, unknown>
) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  assertNoTenantOverride(orgId, rawPayload);

  // Check membership and role: only owner or admin can initiate trials/subscriptions
  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can manage subscriptions.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const normalizedKey = sanitizeText(String(targetPlanKey || '').trim().toLowerCase(), 64) as PlanKey;
  if (!normalizedKey) {
    throw new AppSecurityError(400, 'INVALID_PLAN_KEY', 'A valid subscription plan key is required.');
  }

  // If the user selected the Free plan from the UI, handle as a downgrade to Free
  if (normalizedKey === 'free') {
    return await changeSubscriptionPlanWorkflow(orgId, userId, { planKey: 'free' });
  }

  // Find requested plan (must exist and be active)
  const [targetPlan] = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.key, normalizedKey), eq(saasPlans.isActive, true)))
    .limit(1);

  if (!targetPlan) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Requested subscription plan does not exist or is inactive.');
  }

  // Check existing subscription
  const [existingSub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  if (existingSub) {
    // Prevent duplicate trials: block if currently trialing or if organization already used a trial
    if (
      existingSub.status === 'trialing' ||
      existingSub.trialStart !== null ||
      existingSub.trialEnd !== null
    ) {
      throw new AppSecurityError(
        400,
        'ALREADY_TRIALING',
        existingSub.trialEnd && new Date(existingSub.trialEnd) > new Date()
          ? `Your organization is already on an active trial until ${new Date(existingSub.trialEnd).toLocaleDateString()}.`
          : 'Your organization has already utilized its free trial period. Please upgrade to a paid plan.'
      );
    }

    // Prevent starting a trial if already on an active paid subscription
    if (existingSub.status === 'active' && parseFloat(existingSub.amount || '0') > 0) {
      throw new AppSecurityError(
        400,
        'ALREADY_SUBSCRIBED',
        'Your organization already has an active paid subscription.'
      );
    }
  }

  const configuredDefaultTrialDays = resolveDefaultTrialDays();
  const trialDays =
    process.env.DEFAULT_TRIAL_DAYS
      ? configuredDefaultTrialDays
      : targetPlan.trialDays > 0
        ? targetPlan.trialDays
        : configuredDefaultTrialDays;
  const trialStart = new Date();
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + trialDays);

  const renewsAt = trialEnd.toISOString();

  const [updatedSub] = await db
    .insert(subscriptions)
    .values({
      organizationId: orgId,
      planId: targetPlan.id,
      planName: targetPlan.name,
      billingCycle: 'monthly',
      status: 'trialing',
      amount: '0.00',
      currency: targetPlan.currency,
      trialStart,
      trialEnd,
      currentPeriodStart: trialStart,
      currentPeriodEnd: trialEnd,
      renewsAt,
      cancelAtPeriodEnd: false,
    })
    .onConflictDoUpdate({
      target: subscriptions.organizationId,
      set: {
        planId: targetPlan.id,
        planName: targetPlan.name,
        status: 'trialing',
        amount: '0.00',
        currency: targetPlan.currency,
        trialStart,
        trialEnd,
        currentPeriodStart: trialStart,
        currentPeriodEnd: trialEnd,
        renewsAt,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        endedAt: null,
        pausedAt: null,
        gracePeriodEnd: null,
        updatedAt: new Date(),
      },
    })
    .returning();

  // Update organization tier
  await db
    .update(organizations)
    .set({ tier: targetPlan.name })
    .where(eq(organizations.id, orgId));

  // Record audit log
  await db.insert(saasSubscriptionAuditLogs).values({
    organizationId: orgId,
    actorUserId: userId,
    actorEmail: membership.role,
    action: 'trial_started',
    detailsJson: JSON.stringify({
      planKey: targetPlan.key,
      planName: targetPlan.name,
      trialDays,
      trialEnd: trialEnd.toISOString(),
    }),
  });

  // Emit in-app system notification
  await sendSystemNotificationWorkflow(
    orgId,
    userId,
    `Welcome to your ${targetPlan.name} Trial!`,
    `You now have full access to ${targetPlan.name} features for the next ${trialDays} days until ${trialEnd.toLocaleDateString()}.`,
    'system'
  );

  return updatedSub;
}

// ============================================================================
// 4. CHECKOUT ORDER CREATION & INVOICING WORKFLOW
// ============================================================================

export async function createSubscriptionCheckoutOrderWorkflow(
  orgId: number,
  userId: number,
  params: {
    planKey: PlanKey;
    billingCycle: BillingCycle;
    provider?: 'razorpay' | 'stripe';
    organizationId?: number;
    organization_id?: number;
    amount?: unknown;
    price?: unknown;
    planId?: unknown;
  }
) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  assertNoTenantOverride(orgId, params);

  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can purchase subscriptions.'
    );
  }

  if (!['monthly', 'annual'].includes(params.billingCycle)) {
    throw new AppSecurityError(
      400,
      'INVALID_BILLING_CYCLE',
      'Billing cycle must be either "monthly" or "annual".'
    );
  }

  if (!isPaidCheckoutEnabled()) {
    throw new AppSecurityError(
      403,
      'PAYMENT_GATEWAY_DISABLED',
      'Online payment checkout is not enabled in this controlled commercial beta deployment. Contact platform administration or use a free/trial workspace plan.'
    );
  }

  const chosenProvider = params.provider || 'razorpay';
  if (chosenProvider !== 'razorpay') {
    throw new AppSecurityError(
      400,
      'PAYMENT_PROVIDER_UNAVAILABLE',
      'Stripe integration is not enabled for checkout in this release. Please use Razorpay.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const normalizedPlanKey = sanitizeText(String(params.planKey || '').trim().toLowerCase(), 64);
  const [targetPlan] = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.key, normalizedPlanKey), eq(saasPlans.isActive, true)))
    .limit(1);

  if (!targetPlan) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Subscription plan not found or inactive.');
  }

  const [billingProfile] = await db
    .select()
    .from(organizationBillingProfiles)
    .where(eq(organizationBillingProfiles.organizationId, orgId))
    .limit(1);

  // Calculate pricing strictly from server-side plan record (never trust client-supplied prices)
  const subtotalNum =
    params.billingCycle === 'annual'
      ? parseFloat(targetPlan.annualPrice)
      : parseFloat(targetPlan.monthlyPrice);

  if (!Number.isFinite(subtotalNum) || subtotalNum <= 0) {
    throw new AppSecurityError(
      400,
      'FREE_PLAN_NO_CHECKOUT',
      'Free plans do not require payment checkout. Use the Free tier directly.'
    );
  }

  // 18% GST calculation (Standard SaaS GST in India)
  const gstRate = 18.0;
  const taxAmountNum = Math.round(((subtotalNum * gstRate) / 100) * 100) / 100;
  const totalAmountNum = Math.round((subtotalNum + taxAmountNum) * 100) / 100;

  // Split into CGST (9%) + SGST (9%) for intra-state or IGST (18%)
  const isDomesticIntra = billingProfile?.state?.toLowerCase() === 'karnataka';
  const cgstAmountNum = isDomesticIntra ? Math.round((taxAmountNum / 2) * 100) / 100 : 0.0;
  const sgstAmountNum = isDomesticIntra ? Math.round((taxAmountNum / 2) * 100) / 100 : 0.0;
  const igstAmountNum = isDomesticIntra ? 0.0 : taxAmountNum;

  // Generate unique invoice number
  const year = new Date().getFullYear();
  const randomSuffix = `${Date.now().toString().slice(-4)}${Math.floor(100 + Math.random() * 900)}`;
  const invoiceNumber = `NEX-SUB-${year}-${randomSuffix}`;

  // Find existing subscription
  const [existingSub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  const now = new Date();
  const periodEnd = new Date();
  if (params.billingCycle === 'annual') {
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  } else {
    periodEnd.setMonth(periodEnd.getMonth() + 1);
  }

  const paymentAdapter = getPaymentProvider(chosenProvider);

  // Create order with payment provider (in lowest currency unit: paise for INR)
  const amountInPaise = Math.round(totalAmountNum * 100);
  const orderResult = await paymentAdapter.createOrder({
    amount: amountInPaise,
    currency: targetPlan.currency,
    receipt: invoiceNumber,
    notes: {
      organizationId: String(orgId),
      planKey: targetPlan.key,
      billingCycle: params.billingCycle,
    },
  });

  // Create platform invoice record
  const [invoice] = await db
    .insert(saasBillingInvoices)
    .values({
      organizationId: orgId,
      subscriptionId: existingSub ? existingSub.id : null,
      invoiceNumber,
      status: 'issued',
      billingCycle: params.billingCycle,
      currency: targetPlan.currency,
      subtotal: subtotalNum.toFixed(2),
      taxRate: gstRate.toFixed(2),
      taxAmount: taxAmountNum.toFixed(2),
      cgstAmount: cgstAmountNum.toFixed(2),
      sgstAmount: sgstAmountNum.toFixed(2),
      igstAmount: igstAmountNum.toFixed(2),
      totalAmount: totalAmountNum.toFixed(2),
      periodStart: now,
      periodEnd,
      customerBillingName: billingProfile?.legalBusinessName || membership.role,
      customerGstin: billingProfile?.gstin || null,
      customerAddress: billingProfile?.addressLine1 || null,
      customerState: billingProfile?.state || null,
      customerCountry: billingProfile?.country || 'India',
      notes: `NEXORA ${targetPlan.name} Plan (${params.billingCycle === 'annual' ? 'Annual Billing' : 'Monthly Billing'})`,
    })
    .returning();

  // Create invoice line item
  await db.insert(saasBillingInvoiceItems).values({
    invoiceId: invoice.id,
    description: `NEXORA Platform Subscription: ${targetPlan.name} Plan (${params.billingCycle.toUpperCase()})`,
    quantity: 1,
    unitPrice: subtotalNum.toFixed(2),
    amount: subtotalNum.toFixed(2),
  });

  // Create payment transaction record in pending status
  const idempotencyKey = `tx_${orderResult.orderId}_${Date.now()}`;
  const [transaction] = await db
    .insert(saasPaymentTransactions)
    .values({
      organizationId: orgId,
      subscriptionId: existingSub ? existingSub.id : null,
      invoiceId: invoice.id,
      provider: chosenProvider,
      providerOrderId: orderResult.orderId,
      amount: totalAmountNum.toFixed(2),
      currency: targetPlan.currency,
      status: 'pending',
      idempotencyKey,
      metadataJson: JSON.stringify({
        planKey: targetPlan.key,
        planName: targetPlan.name,
        planId: targetPlan.id,
        billingCycle: params.billingCycle,
        receipt: invoiceNumber,
      }),
    })
    .returning();

  return {
    orderId: orderResult.orderId,
    transactionId: transaction.id,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    amount: totalAmountNum,
    amountInPaise,
    currency: targetPlan.currency,
    planKey: targetPlan.key,
    planName: targetPlan.name,
    billingCycle: params.billingCycle,
    provider: chosenProvider,
    keyId: razorpayProvider.getPublicKey(),
    isLiveMode: paymentAdapter.isLive,
  };
}

// ============================================================================
// 5. PAYMENT VERIFICATION & SUBSCRIPTION ACTIVATION
// ============================================================================

export async function verifyAndActivateSubscriptionPaymentWorkflow(
  orgId: number,
  userId: number,
  params: {
    transactionId: number;
    providerOrderId: string;
    providerPaymentId: string;
    providerSignature: string;
    organizationId?: number;
    organization_id?: number;
  }
) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  assertNoTenantOverride(orgId, params);

  // Check membership
  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can confirm subscription payments.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  // 1. Fetch transaction and verify tenant ownership
  const [transaction] = await db
    .select()
    .from(saasPaymentTransactions)
    .where(
      and(
        eq(saasPaymentTransactions.id, params.transactionId),
        eq(saasPaymentTransactions.organizationId, orgId)
      )
    )
    .limit(1);

  if (!transaction) {
    throw new AppSecurityError(
      404,
      'TRANSACTION_NOT_FOUND',
      'Payment transaction record not found or does not belong to this organization.'
    );
  }

  if (transaction.providerOrderId !== params.providerOrderId) {
    throw new AppSecurityError(
      400,
      'PAYMENT_ORDER_MISMATCH',
      'The payment order does not match the pending transaction.'
    );
  }

  if (transaction.provider !== 'razorpay') {
    throw new AppSecurityError(
      400,
      'PAYMENT_PROVIDER_UNAVAILABLE',
      'This payment provider is not enabled for subscription activation.'
    );
  }

  // Idempotency: If this exact transaction was already captured with the same paymentId, return success
  if (transaction.status === 'captured') {
    if (transaction.providerPaymentId && transaction.providerPaymentId !== params.providerPaymentId) {
      throw new AppSecurityError(
        409,
        'PAYMENT_ALREADY_CAPTURED',
        'This transaction has already been captured with a different payment ID.'
      );
    }
    const [currentSub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);
    return {
      success: true,
      idempotent: true,
      message: 'Payment already verified and active.',
      subscription: currentSub,
      transactionId: transaction.id,
      invoiceId: transaction.invoiceId,
    };
  }

  if (transaction.status !== 'pending') {
    throw new AppSecurityError(
      409,
      'PAYMENT_TRANSACTION_NOT_PENDING',
      'This payment transaction is no longer pending and cannot be activated.'
    );
  }

  // Prevent replay of an already captured providerPaymentId across different transactions
  const [duplicatePayment] = await db
    .select({ id: saasPaymentTransactions.id })
    .from(saasPaymentTransactions)
    .where(
      and(
        eq(saasPaymentTransactions.provider, transaction.provider),
        eq(saasPaymentTransactions.providerPaymentId, params.providerPaymentId),
        eq(saasPaymentTransactions.status, 'captured')
      )
    )
    .limit(1);

  if (duplicatePayment && duplicatePayment.id !== transaction.id) {
    throw new AppSecurityError(
      409,
      'DUPLICATE_PAYMENT_ID',
      'This provider payment ID has already been processed for another transaction.'
    );
  }

  // Verify linked invoice ownership and amount integrity
  if (transaction.invoiceId) {
    const [inv] = await db
      .select()
      .from(saasBillingInvoices)
      .where(
        and(
          eq(saasBillingInvoices.id, transaction.invoiceId),
          eq(saasBillingInvoices.organizationId, orgId)
        )
      )
      .limit(1);

    if (!inv) {
      throw new AppSecurityError(
        400,
        'INVOICE_OWNERSHIP_MISMATCH',
        'Associated billing invoice does not belong to this organization.'
      );
    }

    if (parseFloat(inv.totalAmount) !== parseFloat(transaction.amount)) {
      throw new AppSecurityError(
        400,
        'PAYMENT_AMOUNT_MISMATCH',
        'Transaction amount does not match the authoritative invoice total.'
      );
    }
  }

  // Verify target plan is still active before activating subscription
  let meta: Record<string, any> = {};
  try {
    meta = JSON.parse(transaction.metadataJson || '{}');
  } catch {
    meta = {};
  }
  const planKey = sanitizeText(String(meta.planKey || 'starter').toLowerCase(), 64);
  const billingCycle: BillingCycle = meta.billingCycle === 'annual' ? 'annual' : 'monthly';

  const [plan] = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.key, planKey), eq(saasPlans.isActive, true)))
    .limit(1);

  if (!plan) {
    throw new AppSecurityError(
      400,
      'PLAN_INACTIVE_OR_NOT_FOUND',
      'Cannot activate subscription for an inactive or non-existent plan.'
    );
  }

  // 2. Cryptographic signature verification using Payment Provider
  const paymentAdapter = getPaymentProvider(transaction.provider as any);
  const verifyResult = paymentAdapter.verifyPaymentSignature({
    orderId: params.providerOrderId,
    paymentId: params.providerPaymentId,
    signature: params.providerSignature,
  });

  if (!verifyResult.valid) {
    // Record failed attempt
    await db
      .update(saasPaymentTransactions)
      .set({
        status: 'failed',
        errorCode: 'SIGNATURE_VERIFICATION_FAILED',
        errorDescription: verifyResult.error || 'Cryptographic HMAC signature did not match.',
      })
      .where(
        and(
          eq(saasPaymentTransactions.id, transaction.id),
          eq(saasPaymentTransactions.organizationId, orgId)
        )
      );

    throw new AppSecurityError(
      400,
      'PAYMENT_SIGNATURE_INVALID',
      `Payment verification failed: ${verifyResult.error || 'Invalid payment signature.'}`
    );
  }

  return await db.transaction(async (tx) => {
    // 3. Mark transaction captured
    await tx
      .update(saasPaymentTransactions)
      .set({
        status: 'captured',
        providerPaymentId: params.providerPaymentId,
        providerSignature: params.providerSignature,
        metadataJson: JSON.stringify({
          ...meta,
          verifiedAt: new Date().toISOString(),
          verifiedByUserId: userId,
        }),
      })
      .where(
        and(
          eq(saasPaymentTransactions.id, transaction.id),
          eq(saasPaymentTransactions.organizationId, orgId)
        )
      );

    // 4. Update or create organization subscription (idempotent on organizationId)
    const now = new Date();
    const periodEnd = new Date();
    if (billingCycle === 'annual') {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    } else {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    }

    const [existingSub] = await tx
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);

    let auditAction = 'subscribed';
    if (existingSub && existingSub.status === 'active' && parseFloat(existingSub.amount || '0') > 0) {
      const prevKey = existingSub.planName.trim().toLowerCase();
      const prevRank = PLAN_TIER_RANK[prevKey] ?? 1;
      const nextRank = PLAN_TIER_RANK[plan.key] ?? 1;
      if (nextRank > prevRank) {
        auditAction = 'upgraded';
      } else if (nextRank < prevRank) {
        auditAction = 'downgraded';
      } else {
        auditAction = 'renewed';
      }
    } else if (existingSub && existingSub.status === 'trialing') {
      const prevKey = existingSub.planName.trim().toLowerCase();
      const prevRank = PLAN_TIER_RANK[prevKey] ?? 1;
      const nextRank = PLAN_TIER_RANK[plan.key] ?? 1;
      if (nextRank > prevRank) {
        auditAction = 'upgraded';
      }
    }

    const [activeSub] = await tx
      .insert(subscriptions)
      .values({
        organizationId: orgId,
        planId: plan.id,
        planName: plan.name,
        billingCycle,
        status: 'active',
        amount: transaction.amount,
        currency: transaction.currency,
        renewsAt: periodEnd.toISOString(),
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        paymentProvider: transaction.provider,
      })
      .onConflictDoUpdate({
        target: subscriptions.organizationId,
        set: {
          planId: plan.id,
          planName: plan.name,
          billingCycle,
          status: 'active',
          amount: transaction.amount,
          currency: transaction.currency,
          renewsAt: periodEnd.toISOString(),
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          canceledAt: null,
          pausedAt: null,
          endedAt: null,
          gracePeriodEnd: null,
          paymentProvider: transaction.provider,
          updatedAt: now,
        },
      })
      .returning();

    // 5. Mark platform invoice paid and ensure subscriptionId is linked
    let paidInvoiceRow: typeof saasBillingInvoices.$inferSelect | undefined;
    if (transaction.invoiceId) {
      const receiptNumber = `REC-${params.providerPaymentId.slice(-8).toUpperCase()}`;
      const [updatedPaidInv] = await tx
        .update(saasBillingInvoices)
        .set({
          subscriptionId: activeSub.id,
          status: 'paid',
          paidAt: now,
          receiptNumber,
        })
        .where(
          and(
            eq(saasBillingInvoices.id, transaction.invoiceId),
            eq(saasBillingInvoices.organizationId, orgId)
          )
        )
        .returning();
      paidInvoiceRow = updatedPaidInv;
    }

    if (!transaction.subscriptionId) {
      await tx
        .update(saasPaymentTransactions)
        .set({ subscriptionId: activeSub.id })
        .where(eq(saasPaymentTransactions.id, transaction.id));
    }

    // Update organization tier
    await tx
      .update(organizations)
      .set({ tier: plan.name })
      .where(eq(organizations.id, orgId));

    // 6. Audit log
    await tx.insert(saasSubscriptionAuditLogs).values({
      organizationId: orgId,
      actorUserId: userId,
      actorEmail: membership.role,
      action: auditAction,
      detailsJson: JSON.stringify({
        previousPlanName: existingSub?.planName || null,
        planKey: plan.key,
        planName: plan.name,
        billingCycle,
        amount: transaction.amount,
        currency: transaction.currency,
        paymentId: params.providerPaymentId,
        orderId: params.providerOrderId,
      }),
    });

    // 7. Emit in-app notification
    await sendSystemNotificationWorkflow(
      orgId,
      userId,
      `Payment Successful! ${plan.name} Plan Active`,
      `Thank you for your payment of ${transaction.currency} ${transaction.amount}. Your subscription is active through ${periodEnd.toLocaleDateString()}.`,
      'payment',
      tx
    );

    // 8. Enqueue durable payment.received business event (idempotent on verified transaction ID)
    await publishBusinessEvent({
      organizationId: orgId,
      eventType: 'payment.received',
      sourceId: `saas-tx:${transaction.id}`,
      idempotencySalt: 'captured',
      tx,
      executeImmediately: false,
      payload: {
        entityType: 'payment',
        id: transaction.id,
        transactionId: transaction.id,
        invoiceId: paidInvoiceRow?.id ?? transaction.invoiceId ?? null,
        invoiceNumber: paidInvoiceRow?.invoiceNumber ?? meta.receipt ?? `TX-${transaction.id}`,
        customerName: paidInvoiceRow?.customerBillingName || `Organization #${orgId}`,
        amount: Number(transaction.amount || 0),
        currency: transaction.currency,
        method: transaction.provider,
        planName: plan.name,
        billingCycle,
        source: 'subscription_payment',
      },
    });

    return {
      success: true,
      subscription: activeSub,
      transactionId: transaction.id,
      invoiceId: transaction.invoiceId,
    };
  });
}

// ============================================================================
// 6. CANCELLATION, REACTIVATION & PLAN CHANGE (UPGRADE / DOWNGRADE) WORKFLOWS
// ============================================================================

export async function changeSubscriptionPlanWorkflow(
  orgId: number,
  userId: number,
  params: {
    planKey: PlanKey;
    billingCycle?: BillingCycle;
    organizationId?: number;
    organization_id?: number;
  }
) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  assertNoTenantOverride(orgId, params);

  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can change subscription plans.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const normalizedKey = sanitizeText(String(params.planKey || '').trim().toLowerCase(), 64) as PlanKey;
  const [targetPlan] = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.key, normalizedKey), eq(saasPlans.isActive, true)))
    .limit(1);

  if (!targetPlan) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Target subscription plan not found or inactive.');
  }

  const [existingSub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  let currentPlan: typeof saasPlans.$inferSelect | undefined;
  if (existingSub?.planId) {
    [currentPlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.id, existingSub.planId))
      .limit(1);
  } else if (existingSub?.planName) {
    [currentPlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.name, existingSub.planName))
      .limit(1);
  }

  const targetMonthlyPrice = parseFloat(targetPlan.monthlyPrice || '0');
  const currentMonthlyPrice =
    existingSub?.status === 'active' && currentPlan
      ? parseFloat(currentPlan.monthlyPrice || '0')
      : 0;

  // Never allow unpaid direct upgrade to a higher-priced tier without verified payment checkout
  if (targetMonthlyPrice > 0 && targetMonthlyPrice > currentMonthlyPrice) {
    throw new AppSecurityError(
      400,
      'CHECKOUT_REQUIRED',
      `Upgrading to the ${targetPlan.name} plan requires completing payment checkout.`
    );
  }

  const chosenCycle: BillingCycle =
    params.billingCycle === 'monthly' || params.billingCycle === 'annual'
      ? params.billingCycle
      : (existingSub?.billingCycle as BillingCycle) || 'annual';

  const authoritativePrice =
    targetMonthlyPrice === 0
      ? '0.00'
      : chosenCycle === 'annual'
      ? targetPlan.annualPrice
      : targetPlan.monthlyPrice;

  const now = new Date();
  const renewsDate = new Date();
  if (chosenCycle === 'annual') {
    renewsDate.setFullYear(renewsDate.getFullYear() + 1);
  } else {
    renewsDate.setMonth(renewsDate.getMonth() + 1);
  }

  const [updatedSub] = await db
    .insert(subscriptions)
    .values({
      organizationId: orgId,
      planId: targetPlan.id,
      planName: targetPlan.name,
      billingCycle: chosenCycle,
      status: 'active',
      amount: authoritativePrice,
      currency: targetPlan.currency,
      renewsAt: renewsDate.toISOString(),
      currentPeriodStart: now,
      currentPeriodEnd: renewsDate,
      cancelAtPeriodEnd: false,
    })
    .onConflictDoUpdate({
      target: subscriptions.organizationId,
      set: {
        planId: targetPlan.id,
        planName: targetPlan.name,
        billingCycle: chosenCycle,
        status: 'active',
        amount: authoritativePrice,
        currency: targetPlan.currency,
        renewsAt: existingSub?.renewsAt || renewsDate.toISOString(),
        cancelAtPeriodEnd: false,
        canceledAt: null,
        endedAt: null,
        gracePeriodEnd: null,
        updatedAt: now,
      },
    })
    .returning();

  await db
    .update(organizations)
    .set({ tier: targetPlan.name })
    .where(eq(organizations.id, orgId));

  await db.insert(saasSubscriptionAuditLogs).values({
    organizationId: orgId,
    actorUserId: userId,
    actorEmail: membership.role,
    action: 'downgraded',
    detailsJson: JSON.stringify({
      previousPlanName: existingSub?.planName || 'Free',
      newPlanKey: targetPlan.key,
      newPlanName: targetPlan.name,
      billingCycle: chosenCycle,
      amount: authoritativePrice,
    }),
  });

  return updatedSub;
}

export async function cancelSubscriptionWorkflow(
  orgId: number,
  userId: number,
  params: {
    atPeriodEnd?: boolean;
    reason?: string;
    organizationId?: number;
    organization_id?: number;
  }
) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }
  assertNoTenantOverride(orgId, params);

  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can cancel subscriptions.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  if (!sub) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'No subscription found for this organization.');
  }

  const atPeriodEnd = params.atPeriodEnd !== false;

  if (atPeriodEnd) {
    // Schedule cancellation at period end without interrupting current paid access
    const [updated] = await db
      .update(subscriptions)
      .set({
        cancelAtPeriodEnd: true,
        canceledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.organizationId, orgId)))
      .returning();

    await db.insert(saasSubscriptionAuditLogs).values({
      organizationId: orgId,
      actorUserId: userId,
      actorEmail: membership.role,
      action: 'cancelled_at_period_end',
      detailsJson: JSON.stringify({
        reason: params.reason || 'Customer requested',
        activeUntil: sub.currentPeriodEnd || sub.renewsAt,
      }),
    });

    await sendSystemNotificationWorkflow(
      orgId,
      userId,
      'Subscription Scheduled for Cancellation',
      `Your subscription will remain active until ${new Date(sub.currentPeriodEnd || sub.renewsAt).toLocaleDateString()}, after which it will transition to the Free plan. None of your data will be deleted.`,
      'warning'
    );

    return updated;
  } else {
    // Immediate cancellation transitions to Free plan while preserving subscription row and history
    const [freePlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, 'free'))
      .limit(1);

    const [updated] = await db
      .update(subscriptions)
      .set({
        status: 'cancelled',
        planId: freePlan ? freePlan.id : null,
        planName: freePlan ? freePlan.name : 'Free',
        amount: '0.00',
        cancelAtPeriodEnd: false,
        canceledAt: new Date(),
        endedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.organizationId, orgId)))
      .returning();

    await db
      .update(organizations)
      .set({ tier: freePlan ? freePlan.name : 'Free' })
      .where(eq(organizations.id, orgId));

    await db.insert(saasSubscriptionAuditLogs).values({
      organizationId: orgId,
      actorUserId: userId,
      actorEmail: membership.role,
      action: 'cancelled_immediate',
      detailsJson: JSON.stringify({ reason: params.reason || 'Immediate cancellation' }),
    });

    return updated;
  }
}

export async function reactivateSubscriptionWorkflow(orgId: number, userId: number) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can reactivate subscriptions.'
    );
  }

  await ensureDefaultSaaSPlansSeeded();

  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  if (!sub) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'No subscription found for this organization.');
  }

  if (sub.planId) {
    const [plan] = await db
      .select()
      .from(saasPlans)
      .where(and(eq(saasPlans.id, sub.planId), eq(saasPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      throw new AppSecurityError(
        400,
        'PLAN_INACTIVE_OR_NOT_FOUND',
        'Cannot reactivate subscription because its associated plan is no longer active.'
      );
    }
  }

  const [updated] = await db
    .update(subscriptions)
    .set({
      cancelAtPeriodEnd: false,
      canceledAt: null,
      status: sub.status === 'trialing' ? 'trialing' : 'active',
      updatedAt: new Date(),
    })
    .where(and(eq(subscriptions.id, sub.id), eq(subscriptions.organizationId, orgId)))
    .returning();

  await db.insert(saasSubscriptionAuditLogs).values({
    organizationId: orgId,
    actorUserId: userId,
    actorEmail: membership.role,
    action: 'renewed',
    detailsJson: JSON.stringify({ reactivatedAt: new Date().toISOString() }),
  });

  await sendSystemNotificationWorkflow(
    orgId,
    userId,
    'Subscription Reactivated',
    'Auto-renewal has been successfully resumed for your subscription.',
    'system'
  );

  return updated;
}

// ============================================================================
// 7. USAGE METERING & ENTITLEMENTS ENGINE
// ============================================================================

export async function recordUsageMetricWorkflow(
  orgId: number,
  params: {
    metric: 'ai_requests' | 'ai_tokens' | 'whatsapp_messages' | 'automation_executions' | 'marketing_campaigns' | 'storage_bytes';
    quantity?: number;
    metadata?: Record<string, unknown>;
  }
) {
  const quantity = params.quantity && params.quantity > 0 ? params.quantity : 1;
  const period = getCurrentPeriodKey();

  // 1. Record granular audit event
  await db.insert(organizationUsageRecords).values({
    organizationId: orgId,
    metric: params.metric,
    quantity,
    period,
    metadataJson: JSON.stringify(params.metadata || {}),
  });

  // 2. Increment aggregate record atomically with upsert
  let aiReqInc = params.metric === 'ai_requests' ? quantity : 0;
  let aiTokInc = params.metric === 'ai_tokens' ? quantity : 0;
  let waInc = params.metric === 'whatsapp_messages' ? quantity : 0;
  let autoInc = params.metric === 'automation_executions' ? quantity : 0;
  let campInc = params.metric === 'marketing_campaigns' ? quantity : 0;
  let storageMbInc = params.metric === 'storage_bytes' ? (quantity / (1024 * 1024)).toFixed(2) : '0.00';

  const [aggregate] = await db
    .insert(organizationUsageAggregates)
    .values({
      organizationId: orgId,
      period,
      aiRequests: aiReqInc,
      aiTokens: aiTokInc,
      whatsappMessages: waInc,
      automationExecutions: autoInc,
      campaignsCount: campInc,
      storageMb: storageMbInc,
    })
    .onConflictDoUpdate({
      target: [organizationUsageAggregates.organizationId, organizationUsageAggregates.period],
      set: {
        aiRequests: sql`organization_usage_aggregates.ai_requests + ${aiReqInc}`,
        aiTokens: sql`organization_usage_aggregates.ai_tokens + ${aiTokInc}`,
        whatsappMessages: sql`organization_usage_aggregates.whatsapp_messages + ${waInc}`,
        automationExecutions: sql`organization_usage_aggregates.automation_executions + ${autoInc}`,
        campaignsCount: sql`organization_usage_aggregates.campaigns_count + ${campInc}`,
        storageMb: sql`(organization_usage_aggregates.storage_mb::numeric + ${storageMbInc}::numeric)::numeric(10,2)`,
        updatedAt: new Date(),
      },
    })
    .returning();

  return aggregate;
}

const VERIFIED_FREE_PLAN_FALLBACK = {
  name: 'Free',
  maxUsers: 2,
  aiRequestsQuota: 50,
  aiTokensQuota: 25000,
  whatsappMessagesQuota: 0,
  automationExecutionsQuota: 50,
  campaignsQuota: 2,
  storageMbQuota: 500,
  features: ['crm_basic', 'invoicing', 'tasks'] as const,
};

function toSafeQuota(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

export async function countOccupiedTeamSeats(
  orgId: number,
  queryExecutor: any = db
): Promise<{ activeMembers: number; pendingInvitations: number; totalOccupied: number }> {
  const [{ count: activeMemberCount }] = await queryExecutor
    .select({ count: sql<number>`count(*)::int` })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.status, 'active')
      )
    );

  const now = new Date();
  const [{ count: pendingInvitationCount }] = await queryExecutor
    .select({ count: sql<number>`count(*)::int` })
    .from(organizationInvitations)
    .where(
      and(
        eq(organizationInvitations.organizationId, orgId),
        eq(organizationInvitations.status, 'pending'),
        gt(organizationInvitations.expiresAt, now),
        sql`NOT EXISTS (
          SELECT 1
          FROM organization_memberships om
          INNER JOIN users u ON om.user_id = u.id
          WHERE om.organization_id = ${orgId}
            AND om.status = 'active'
            AND lower(u.email) = lower(${organizationInvitations.email})
        )`
      )
    );

  const activeMembers = Number(activeMemberCount || 0);
  const pendingInvitations = Number(pendingInvitationCount || 0);
  return {
    activeMembers,
    pendingInvitations,
    totalOccupied: activeMembers + pendingInvitations,
  };
}

/**
 * Server-Authoritative Feature Entitlement and Quota Check
 * Returns whether action is permitted or blocked by subscription plan.
 */
export async function checkFeatureEntitlementAndQuota(
  orgId: number,
  featureKey: string,
  requiredQuotaMetric?: 'ai_requests' | 'whatsapp_messages' | 'automation_executions' | 'marketing_campaigns' | 'team_members' | 'storage_mb',
  options?: { executor?: any; skipSeed?: boolean }
): Promise<{
  allowed: boolean;
  code?: 'PLAN_UPGRADE_REQUIRED' | 'QUOTA_EXCEEDED' | 'SUBSCRIPTION_EXPIRED' | 'SUBSCRIPTION_SUSPENDED';
  message?: string;
  feature?: string;
  requiredPlan?: string;
  currentUsage?: number;
  quota?: number;
}> {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    return {
      allowed: false,
      code: 'PLAN_UPGRADE_REQUIRED',
      feature: featureKey,
      requiredPlan: 'Professional',
      message: 'Invalid organization context for subscription entitlement check.',
    };
  }

  const queryExecutor = options?.executor ?? db;
  if (!options?.skipSeed) {
    await ensureDefaultSaaSPlansSeeded();
  }

  // 0. Enforce organization suspension at the entitlement layer
  const [orgRow] = await queryExecutor
    .select({
      id: organizations.id,
      isSuspended: organizations.isSuspended,
      suspendedReason: organizations.suspendedReason,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (orgRow?.isSuspended) {
    return {
      allowed: false,
      code: 'SUBSCRIPTION_SUSPENDED',
      message: `Organization workspace is suspended: ${orgRow.suspendedReason || 'Contact platform administration to restore access.'}`,
    };
  }

  // 1. Fetch organization subscription
  const [rawSub] = await queryExecutor
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  let plan: any = null;

  if (rawSub) {
    const normalizedStatus = String(rawSub.status || '').toLowerCase();

    // Block explicitly suspended or paused subscriptions immediately
    if (normalizedStatus === 'suspended' || normalizedStatus === 'paused') {
      return {
        allowed: false,
        code: 'SUBSCRIPTION_SUSPENDED',
        message: 'Your organization subscription is currently suspended. Contact platform administration or update your plan to restore access.',
      };
    }

    // Block cancelled subscriptions once their current billing period has ended
    if (
      (normalizedStatus === 'cancelled' || normalizedStatus === 'canceled') &&
      (!rawSub.currentPeriodEnd || new Date() > new Date(rawSub.currentPeriodEnd))
    ) {
      return {
        allowed: false,
        code: 'SUBSCRIPTION_EXPIRED',
        message: 'Your cancelled subscription period has ended. Reactivate or choose a plan to restore access.',
      };
    }

    // Check trial expiration and past-due grace period BEFORE reconciling
    if (normalizedStatus === 'trialing' && (!rawSub.trialEnd || new Date() > new Date(rawSub.trialEnd))) {
      await reconcileSubscriptionLifecycleState(rawSub, queryExecutor);
      const trialDays = resolveDefaultTrialDays();
      return {
        allowed: false,
        code: 'SUBSCRIPTION_EXPIRED',
        message: `Your ${trialDays}-day free trial has expired. Please renew or choose a plan to restore access.`,
      };
    }

    if (normalizedStatus === 'past_due') {
      if (!rawSub.gracePeriodEnd || new Date() > new Date(rawSub.gracePeriodEnd)) {
        await reconcileSubscriptionLifecycleState(rawSub, queryExecutor);
        return {
          allowed: false,
          code: 'SUBSCRIPTION_EXPIRED',
          message:
            'Your subscription payment is overdue and the grace period has expired. Please update your plan status to restore full access.',
        };
      }
    } else if (normalizedStatus === 'expired') {
      return {
        allowed: false,
        code: 'SUBSCRIPTION_EXPIRED',
        message: 'Your subscription has expired. Please renew or upgrade your plan.',
      };
    }

    const sub = await reconcileSubscriptionLifecycleState(rawSub, queryExecutor);

    if (sub.planId) {
      [plan] = await queryExecutor
        .select()
        .from(saasPlans)
        .where(and(eq(saasPlans.id, sub.planId), eq(saasPlans.isActive, true)))
        .limit(1);
    }

    if (!plan && sub.planName) {
      [plan] = await queryExecutor
        .select()
        .from(saasPlans)
        .where(and(eq(saasPlans.name, sub.planName), eq(saasPlans.isActive, true)))
        .limit(1);
    }
  }

  // Fallback to active Free plan record in DB for organizations without an active matched plan
  if (!plan) {
    [plan] = await queryExecutor
      .select()
      .from(saasPlans)
      .where(and(eq(saasPlans.key, 'free'), eq(saasPlans.isActive, true)))
      .limit(1);
  }

  // Fail-closed: never grant unrestricted access when plan rows are missing.
  // Use explicit, verified Free-plan entitlements and conservative Free-plan quotas.
  const effectivePlan = plan || {
    name: VERIFIED_FREE_PLAN_FALLBACK.name,
    maxUsers: VERIFIED_FREE_PLAN_FALLBACK.maxUsers,
    aiRequestsQuota: VERIFIED_FREE_PLAN_FALLBACK.aiRequestsQuota,
    aiTokensQuota: VERIFIED_FREE_PLAN_FALLBACK.aiTokensQuota,
    whatsappMessagesQuota: VERIFIED_FREE_PLAN_FALLBACK.whatsappMessagesQuota,
    automationExecutionsQuota: VERIFIED_FREE_PLAN_FALLBACK.automationExecutionsQuota,
    campaignsQuota: VERIFIED_FREE_PLAN_FALLBACK.campaignsQuota,
    storageMbQuota: VERIFIED_FREE_PLAN_FALLBACK.storageMbQuota,
    featuresJson: JSON.stringify(VERIFIED_FREE_PLAN_FALLBACK.features),
  };

  // 4. Feature flag validation (fail-closed on empty or malformed feature lists)
  let planFeatures: string[] = [];
  try {
    const parsed = JSON.parse(effectivePlan.featuresJson || '[]');
    if (Array.isArray(parsed)) {
      planFeatures = parsed.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
      );
    }
  } catch {
    planFeatures = [];
  }

  const normalizedFeatureKey = typeof featureKey === 'string' ? featureKey.trim() : '';
  if (!normalizedFeatureKey || planFeatures.length === 0) {
    return {
      allowed: false,
      code: 'PLAN_UPGRADE_REQUIRED',
      feature: normalizedFeatureKey || featureKey,
      requiredPlan: 'Professional',
      message: `Feature '${normalizedFeatureKey || featureKey}' is not included in the ${effectivePlan.name} plan. Please upgrade your subscription to access this feature.`,
    };
  }

  if (normalizedFeatureKey !== 'basic' && !planFeatures.includes(normalizedFeatureKey)) {
    return {
      allowed: false,
      code: 'PLAN_UPGRADE_REQUIRED',
      feature: normalizedFeatureKey,
      requiredPlan: 'Professional',
      message: `Feature '${normalizedFeatureKey}' is not included in the ${effectivePlan.name} plan. Please upgrade your subscription to access this feature.`,
    };
  }

  // 5. Quota validation if metric specified
  if (requiredQuotaMetric) {
    const period = getCurrentPeriodKey();
    const [agg] = await queryExecutor
      .select()
      .from(organizationUsageAggregates)
      .where(
        and(
          eq(organizationUsageAggregates.organizationId, orgId),
          eq(organizationUsageAggregates.period, period)
        )
      )
      .limit(1);

    if (requiredQuotaMetric === 'ai_requests') {
      const current = agg?.aiRequests || 0;
      const quota = toSafeQuota(
        effectivePlan.aiRequestsQuota,
        VERIFIED_FREE_PLAN_FALLBACK.aiRequestsQuota
      );
      if (current >= quota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Monthly AI request limit of ${quota} reached for the ${effectivePlan.name} plan. Upgrade your plan for higher AI quota.`,
          currentUsage: current,
          quota,
        };
      }
    } else if (requiredQuotaMetric === 'whatsapp_messages') {
      const current = agg?.whatsappMessages || 0;
      const quota = toSafeQuota(
        effectivePlan.whatsappMessagesQuota,
        VERIFIED_FREE_PLAN_FALLBACK.whatsappMessagesQuota
      );
      if (current >= quota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Monthly WhatsApp message limit of ${quota} reached. Upgrade your plan to send more WhatsApp messages.`,
          currentUsage: current,
          quota,
        };
      }
    } else if (requiredQuotaMetric === 'automation_executions') {
      const current = agg?.automationExecutions || 0;
      const quota = toSafeQuota(
        effectivePlan.automationExecutionsQuota,
        VERIFIED_FREE_PLAN_FALLBACK.automationExecutionsQuota
      );
      if (current >= quota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Monthly automation execution limit of ${quota} runs reached for the ${effectivePlan.name} plan.`,
          currentUsage: current,
          quota,
        };
      }
    } else if (requiredQuotaMetric === 'marketing_campaigns') {
      const current = agg?.campaignsCount || 0;
      const quota = toSafeQuota(
        effectivePlan.campaignsQuota,
        VERIFIED_FREE_PLAN_FALLBACK.campaignsQuota
      );
      if (current >= quota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Marketing campaign quota of ${quota} reached for this period.`,
          currentUsage: current,
          quota,
        };
      }
    } else if (requiredQuotaMetric === 'team_members') {
      const { totalOccupied } = await countOccupiedTeamSeats(orgId, queryExecutor);
      const quota = toSafeQuota(effectivePlan.maxUsers, VERIFIED_FREE_PLAN_FALLBACK.maxUsers);
      if (totalOccupied >= quota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Your organization has reached the maximum seat capacity of ${quota} users (including active members and pending invitations) on the ${effectivePlan.name} plan.`,
          currentUsage: totalOccupied,
          quota,
        };
      }
    } else if (requiredQuotaMetric === 'storage_mb') {
      const current = parseFloat(agg?.storageMb || '0.00');
      const quota = toSafeQuota(
        effectivePlan.storageMbQuota,
        VERIFIED_FREE_PLAN_FALLBACK.storageMbQuota
      );
      if (current >= quota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Cloud document storage limit of ${quota} MB reached for the ${effectivePlan.name} plan. Upgrade your plan for higher storage.`,
          currentUsage: current,
          quota,
        };
      }
    }
  }

  return { allowed: true };
}

// ============================================================================
// 8. IDEMPOTENT WEBHOOK HANDLING WORKFLOW
// ============================================================================

function canonicalizeJsonForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonForHash);
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child !== undefined) {
        sorted[key] = canonicalizeJsonForHash(child);
      }
    }
    return sorted;
  }
  return value;
}

function normalizeNonEmptyWebhookId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed.slice(0, 255) : null;
}

export function deriveDeterministicWebhookEventId(
  provider: 'razorpay' | 'stripe',
  explicitEventId: string | undefined,
  payload: Record<string, any>
): string {
  const explicit =
    normalizeNonEmptyWebhookId(explicitEventId) ||
    normalizeNonEmptyWebhookId(payload?.id) ||
    normalizeNonEmptyWebhookId(payload?.event_id);
  if (explicit) {
    return explicit;
  }

  const canonicalJson = JSON.stringify(canonicalizeJsonForHash(payload));
  const digest = crypto.createHash('sha256').update(canonicalJson).digest('hex');
  return `${provider}_sha256_${digest}`;
}

export async function handlePaymentWebhookWorkflow(params: {
  provider: 'razorpay' | 'stripe';
  rawBody: string;
  signature: string;
  eventId?: string;
}) {
  const paymentAdapter = getPaymentProvider(params.provider);

  // 1. Verify webhook signature
  const isSignatureValid = paymentAdapter.verifyWebhookSignature(
    params.rawBody,
    params.signature
  );

  if (!isSignatureValid) {
    throw new AppSecurityError(
      401,
      'INVALID_WEBHOOK_SIGNATURE',
      'Invalid webhook signature. Request rejected.'
    );
  }

  // 2. Parse payload safely
  let payload: any;
  try {
    payload = JSON.parse(params.rawBody);
  } catch {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Malformed webhook JSON payload.');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Webhook payload must be a JSON object.');
  }

  const eventId = deriveDeterministicWebhookEventId(params.provider, params.eventId, payload);
  const eventType = String(payload.event || payload.type || 'payment.event').trim() || 'payment.event';

  // 3. Fast-path check for already processed event (do NOT short-circuit failed events)
  const [existingEvent] = await db
    .select()
    .from(saasWebhookEvents)
    .where(
      and(
        eq(saasWebhookEvents.provider, params.provider),
        eq(saasWebhookEvents.eventId, eventId)
      )
    )
    .limit(1);

  if (existingEvent && existingEvent.status === 'processed') {
    return {
      status: 'already_processed',
      eventId,
      processedAt: existingEvent.processedAt,
      idempotent: true,
    };
  }

  // 4. Validate payment entity integrity before mutating state
  const paymentEntity =
    payload.payload?.payment?.entity ||
    payload.payload?.order?.entity ||
    payload.data?.object;
  const orderId = paymentEntity?.order_id || paymentEntity?.id;
  let preMatchedTx: typeof saasPaymentTransactions.$inferSelect | undefined;

  if (orderId) {
    [preMatchedTx] = await db
      .select()
      .from(saasPaymentTransactions)
      .where(eq(saasPaymentTransactions.providerOrderId, orderId))
      .limit(1);

    if (preMatchedTx) {
      const noteOrgId = paymentEntity?.notes?.organizationId;
      if (noteOrgId !== undefined && Number(noteOrgId) !== preMatchedTx.organizationId) {
        throw new AppSecurityError(
          400,
          'WEBHOOK_TENANT_MISMATCH',
          'Webhook organizationId note does not match the transaction owner.'
        );
      }

      if (paymentEntity?.amount !== undefined) {
        const expectedPaise = Math.round(parseFloat(preMatchedTx.amount) * 100);
        if (Number(paymentEntity.amount) !== expectedPaise) {
          throw new AppSecurityError(
            400,
            'WEBHOOK_AMOUNT_MISMATCH',
            'Webhook payment amount does not match the pending transaction amount.'
          );
        }
      }
    }
  }

  if (
    eventType === 'payment.captured' ||
    eventType === 'order.paid' ||
    eventType === 'payment_intent.succeeded'
  ) {
    await ensureDefaultSaaSPlansSeeded();
  }

  return await db.transaction(async (tx) => {
    // 5. Atomically claim event in database inside transaction (rolls back on any failure)
    const [insertedEvent] = await tx
      .insert(saasWebhookEvents)
      .values({
        provider: params.provider,
        eventId,
        eventType,
        payloadJson: params.rawBody,
        signature: params.signature,
        status: 'processed',
      })
      .onConflictDoNothing({
        target: [saasWebhookEvents.provider, saasWebhookEvents.eventId],
      })
      .returning();

    let claimedEvent = insertedEvent;
    if (!claimedEvent) {
      // Allow atomic retry ONLY if the prior row explicitly recorded status = 'failed'
      const [retriedEvent] = await tx
        .update(saasWebhookEvents)
        .set({
          eventType,
          payloadJson: params.rawBody,
          signature: params.signature,
          status: 'processed',
          errorMessage: null,
          processedAt: new Date(),
        })
        .where(
          and(
            eq(saasWebhookEvents.provider, params.provider),
            eq(saasWebhookEvents.eventId, eventId),
            eq(saasWebhookEvents.status, 'failed')
          )
        )
        .returning();

      if (!retriedEvent) {
        const [committedEvent] = await tx
          .select({ processedAt: saasWebhookEvents.processedAt })
          .from(saasWebhookEvents)
          .where(
            and(
              eq(saasWebhookEvents.provider, params.provider),
              eq(saasWebhookEvents.eventId, eventId)
            )
          )
          .limit(1);

        return {
          status: 'already_processed',
          eventId,
          ...(committedEvent?.processedAt ? { processedAt: committedEvent.processedAt } : {}),
          idempotent: true,
        };
      }
      claimedEvent = retriedEvent;
    }

    // 6. Lock and re-read target transaction inside transaction to prevent concurrent double-activation
    let matchedTx: typeof saasPaymentTransactions.$inferSelect | undefined;
    if (orderId) {
      await tx.execute(
        sql`SELECT id FROM saas_payment_transactions WHERE provider_order_id = ${orderId} FOR UPDATE`
      );
      [matchedTx] = await tx
        .select()
        .from(saasPaymentTransactions)
        .where(eq(saasPaymentTransactions.providerOrderId, orderId))
        .limit(1);

      if (matchedTx) {
        const noteOrgId = paymentEntity?.notes?.organizationId;
        if (noteOrgId !== undefined && Number(noteOrgId) !== matchedTx.organizationId) {
          throw new AppSecurityError(
            400,
            'WEBHOOK_TENANT_MISMATCH',
            'Webhook organizationId note does not match the transaction owner.'
          );
        }

        if (paymentEntity?.amount !== undefined) {
          const expectedPaise = Math.round(parseFloat(matchedTx.amount) * 100);
          if (Number(paymentEntity.amount) !== expectedPaise) {
            throw new AppSecurityError(
              400,
              'WEBHOOK_AMOUNT_MISMATCH',
              'Webhook payment amount does not match the pending transaction amount.'
            );
          }
        }
      }
    }

    // 7. Handle event dispatch
    if (
      eventType === 'payment.captured' ||
      eventType === 'order.paid' ||
      eventType === 'payment_intent.succeeded'
    ) {
      if (matchedTx && matchedTx.status !== 'captured' && matchedTx.status !== 'refunded') {
        let meta: Record<string, any> = {};
        try {
          meta = JSON.parse(matchedTx.metadataJson || '{}');
        } catch {
          meta = {};
        }
        const planKey = sanitizeText(String(meta.planKey || 'starter').toLowerCase(), 64);
        const billingCycle: BillingCycle = meta.billingCycle === 'annual' ? 'annual' : 'monthly';

        const [plan] = await tx
          .select()
          .from(saasPlans)
          .where(and(eq(saasPlans.key, planKey), eq(saasPlans.isActive, true)))
          .limit(1);

        const now = new Date();
        const periodEnd = new Date();
        if (billingCycle === 'annual') {
          periodEnd.setFullYear(periodEnd.getFullYear() + 1);
        } else {
          periodEnd.setMonth(periodEnd.getMonth() + 1);
        }

        const [activeSub] = await tx
          .insert(subscriptions)
          .values({
            organizationId: matchedTx.organizationId,
            planId: plan ? plan.id : null,
            planName: plan ? plan.name : meta.planName || 'Starter',
            billingCycle,
            status: 'active',
            amount: matchedTx.amount,
            currency: matchedTx.currency,
            renewsAt: periodEnd.toISOString(),
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            cancelAtPeriodEnd: false,
            paymentProvider: matchedTx.provider,
          })
          .onConflictDoUpdate({
            target: subscriptions.organizationId,
            set: {
              planId: plan ? plan.id : undefined,
              planName: plan ? plan.name : undefined,
              billingCycle,
              status: 'active',
              amount: matchedTx.amount,
              currency: matchedTx.currency,
              renewsAt: periodEnd.toISOString(),
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              cancelAtPeriodEnd: false,
              canceledAt: null,
              pausedAt: null,
              endedAt: null,
              gracePeriodEnd: null,
              paymentProvider: matchedTx.provider,
              updatedAt: now,
            },
          })
          .returning();

        await tx
          .update(saasPaymentTransactions)
          .set({
            status: 'captured',
            subscriptionId: activeSub.id,
            providerPaymentId: paymentEntity?.id || matchedTx.providerPaymentId,
          })
          .where(
            and(
              eq(saasPaymentTransactions.id, matchedTx.id),
              eq(saasPaymentTransactions.organizationId, matchedTx.organizationId)
            )
          );

        let webhookPaidInv: typeof saasBillingInvoices.$inferSelect | undefined;
        if (matchedTx.invoiceId) {
          const [updatedWhInv] = await tx
            .update(saasBillingInvoices)
            .set({
              subscriptionId: activeSub.id,
              status: 'paid',
              paidAt: now,
            })
            .where(
              and(
                eq(saasBillingInvoices.id, matchedTx.invoiceId),
                eq(saasBillingInvoices.organizationId, matchedTx.organizationId)
              )
            )
            .returning();
          webhookPaidInv = updatedWhInv;
        }

        if (plan) {
          await tx
            .update(organizations)
            .set({ tier: plan.name })
            .where(eq(organizations.id, matchedTx.organizationId));
        }

        await publishBusinessEvent({
          organizationId: matchedTx.organizationId,
          eventType: 'payment.received',
          sourceId: `saas-tx:${matchedTx.id}`,
          idempotencySalt: 'captured',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'payment',
            id: matchedTx.id,
            transactionId: matchedTx.id,
            invoiceId: webhookPaidInv?.id ?? matchedTx.invoiceId ?? null,
            invoiceNumber: webhookPaidInv?.invoiceNumber ?? meta.receipt ?? `TX-${matchedTx.id}`,
            customerName: webhookPaidInv?.customerBillingName || `Organization #${matchedTx.organizationId}`,
            amount: Number(matchedTx.amount || 0),
            currency: matchedTx.currency,
            method: matchedTx.provider,
            planName: plan ? plan.name : meta.planName || 'Starter',
            billingCycle,
            source: 'billing_webhook',
          },
        });
      }
    } else if (
      eventType === 'payment.failed' ||
      eventType === 'payment_intent.payment_failed'
    ) {
      if (matchedTx && matchedTx.status === 'pending') {
        await tx
          .update(saasPaymentTransactions)
          .set({
            status: 'failed',
            errorCode: paymentEntity?.error_code || 'PAYMENT_FAILED',
            errorDescription: paymentEntity?.error_description || 'Payment execution failed.',
          })
          .where(
            and(
              eq(saasPaymentTransactions.id, matchedTx.id),
              eq(saasPaymentTransactions.organizationId, matchedTx.organizationId)
            )
          );

        // Enter 7-day grace period
        const gracePeriodEnd = new Date();
        gracePeriodEnd.setDate(gracePeriodEnd.getDate() + 7);

        await tx
          .update(subscriptions)
          .set({
            status: 'past_due',
            gracePeriodEnd,
            updatedAt: new Date(),
          })
          .where(eq(subscriptions.organizationId, matchedTx.organizationId));

        const [ownerMembership] = await tx
          .select({ userId: organizationMemberships.userId })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, matchedTx.organizationId),
              eq(organizationMemberships.role, 'owner'),
              eq(organizationMemberships.status, 'active')
            )
          )
          .limit(1);

        if (ownerMembership) {
          await sendSystemNotificationWorkflow(
            matchedTx.organizationId,
            ownerMembership.userId,
            'Payment Failed: Subscription Past Due',
            `Your recent renewal payment of ${matchedTx.currency} ${matchedTx.amount} failed. Your account has entered a 7-day grace period ending on ${gracePeriodEnd.toLocaleDateString()}. Please update your payment method to avoid disruption.`,
            'warning',
            tx
          );
        }
      }
    }

    return { status: 'processed', eventId: claimedEvent.eventId, idempotent: false };
  });
}

// ============================================================================
// 9. SUPER ADMIN PLATFORM BILLING & REVENUE ANALYTICS
// ============================================================================

export async function getSuperAdminBillingAnalyticsWorkflow(
  adminUserId: number
): Promise<SuperAdminBillingMetrics> {
  // Verify super admin
  const [adminUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, adminUserId), eq(users.isSuperAdmin, true)))
    .limit(1);

  if (!adminUser) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Access denied: Super Admin authorization required.'
    );
  }

  // 1. Fetch all subscriptions with organization names
  const allSubs = await db
    .select({
      id: subscriptions.id,
      organizationId: subscriptions.organizationId,
      planId: subscriptions.planId,
      planName: subscriptions.planName,
      billingCycle: subscriptions.billingCycle,
      status: subscriptions.status,
      amount: subscriptions.amount,
      currency: subscriptions.currency,
      renewsAt: subscriptions.renewsAt,
      currentPeriodStart: subscriptions.currentPeriodStart,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      trialStart: subscriptions.trialStart,
      trialEnd: subscriptions.trialEnd,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      canceledAt: subscriptions.canceledAt,
      endedAt: subscriptions.endedAt,
      pausedAt: subscriptions.pausedAt,
      gracePeriodEnd: subscriptions.gracePeriodEnd,
      paymentProvider: subscriptions.paymentProvider,
      providerSubscriptionId: subscriptions.providerSubscriptionId,
      providerCustomerId: subscriptions.providerCustomerId,
      updatedAt: subscriptions.updatedAt,
      organizationName: organizations.name,
      organizationSlug: organizations.slug,
    })
    .from(subscriptions)
    .innerJoin(organizations, eq(subscriptions.organizationId, organizations.id))
    .orderBy(desc(subscriptions.updatedAt));

  // 2. Fetch plans
  const plans = await getSuperAdminPlansWorkflow(adminUserId);

  // 3. Calculate real MRR, ARR, and status counts
  let mrr = 0;
  let totalActive = 0;
  let totalTrialing = 0;
  let totalPastDue = 0;
  let totalCancelled = 0;

  for (const s of allSubs) {
    if (s.status === 'active') {
      totalActive++;
      const amt = parseFloat(s.amount || '0.00');
      if (s.billingCycle === 'annual') {
        mrr += amt / 12;
      } else {
        mrr += amt;
      }
    } else if (s.status === 'trialing') {
      totalTrialing++;
    } else if (s.status === 'past_due') {
      totalPastDue++;
    } else if (s.status === 'cancelled' || s.status === 'expired') {
      totalCancelled++;
    }
  }

  const arr = mrr * 12;

  // 4. Calculate Churn Rate: (Cancelled / Total Active + Cancelled) * 100
  const churnBase = totalActive + totalCancelled;
  const churnRatePercent = churnBase > 0 ? Math.round((totalCancelled / churnBase) * 100 * 10) / 10 : 0.0;

  // 5. Calculate Trial Conversion Rate
  const totalTrialsAndConverts = totalTrialing + totalActive;
  const trialConversionPercent =
    totalTrialsAndConverts > 0 ? Math.round((totalActive / totalTrialsAndConverts) * 100 * 10) / 10 : 0.0;

  // 6. Payment Success Rate
  const [{ totalTxCount, capturedTxCount }] = await db
    .select({
      totalTxCount: sql<number>`count(*)::int`,
      capturedTxCount: sql<number>`count(*) filter (where ${eq(saasPaymentTransactions.status, 'captured')})::int`,
    })
    .from(saasPaymentTransactions);

  const paymentSuccessRatePercent =
    totalTxCount > 0 ? Math.round((capturedTxCount / totalTxCount) * 100 * 10) / 10 : 100.0;

  // 7. Recent transactions
  const recentTransactions = await db
    .select()
    .from(saasPaymentTransactions)
    .orderBy(desc(saasPaymentTransactions.createdAt))
    .limit(20);

  // 8. Recent refunds
  const recentRefunds = await db
    .select()
    .from(saasRefundRecords)
    .orderBy(desc(saasRefundRecords.createdAt))
    .limit(10);

  return {
    mrr: Math.round(mrr * 100) / 100,
    arr: Math.round(arr * 100) / 100,
    totalActiveSubscriptions: totalActive,
    totalTrialingSubscriptions: totalTrialing,
    totalPastDueSubscriptions: totalPastDue,
    totalCancelledSubscriptions: totalCancelled,
    churnRatePercent,
    trialConversionPercent,
    paymentSuccessRatePercent,
    currency: 'INR',
    plans,
    subscriptions: allSubs.map((s) => ({
      ...s,
      billingCycle: s.billingCycle as BillingCycle,
      status: s.status as SubscriptionStatus,
      currentPeriodStart: s.currentPeriodStart?.toISOString() || null,
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() || null,
      trialStart: s.trialStart?.toISOString() || null,
      trialEnd: s.trialEnd?.toISOString() || null,
      canceledAt: s.canceledAt?.toISOString() || null,
      endedAt: s.endedAt?.toISOString() || null,
      pausedAt: s.pausedAt?.toISOString() || null,
      gracePeriodEnd: s.gracePeriodEnd?.toISOString() || null,
      paymentProvider: s.paymentProvider as any,
      updatedAt: s.updatedAt?.toISOString() || new Date().toISOString(),
    })),
    recentTransactions: recentTransactions.map((tx) => ({
      id: tx.id,
      organizationId: tx.organizationId,
      subscriptionId: tx.subscriptionId,
      invoiceId: tx.invoiceId,
      provider: tx.provider as any,
      providerPaymentId: tx.providerPaymentId,
      providerOrderId: tx.providerOrderId,
      amount: tx.amount,
      currency: tx.currency,
      status: tx.status as any,
      errorCode: tx.errorCode,
      errorDescription: tx.errorDescription,
      paymentMethod: tx.paymentMethod,
      createdAt: tx.createdAt.toISOString(),
    })),
    recentRefunds: recentRefunds.map((rf) => ({
      id: rf.id,
      organizationId: rf.organizationId,
      transactionId: rf.transactionId,
      invoiceId: rf.invoiceId,
      providerRefundId: rf.providerRefundId,
      amount: rf.amount,
      currency: rf.currency,
      reason: rf.reason,
      status: rf.status,
      createdAt: rf.createdAt.toISOString(),
    })),
  };
}

export async function processSuperAdminRefundWorkflow(
  adminUserId: number,
  params: {
    transactionId: number;
    amount?: number;
    reason: string;
  }
) {
  const [adminUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, adminUserId), eq(users.isSuperAdmin, true)))
    .limit(1);

  if (!adminUser) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Access denied: Super Admin authorization required to issue refunds.'
    );
  }

  const [transaction] = await db
    .select()
    .from(saasPaymentTransactions)
    .where(eq(saasPaymentTransactions.id, params.transactionId))
    .limit(1);

  if (!transaction) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Payment transaction not found.');
  }

  if (transaction.status === 'refunded') {
    throw new AppSecurityError(400, 'ALREADY_REFUNDED', 'This transaction has already been refunded.');
  }

  const paymentAdapter = getPaymentProvider(transaction.provider as any);
  const refundAmount = params.amount || parseFloat(transaction.amount);

  const refundResult = await paymentAdapter.processRefund({
    paymentId: transaction.providerPaymentId || transaction.providerOrderId || 'ref_manual',
    amount: Math.round(refundAmount * 100),
    notes: { reason: params.reason },
  });

  // Create refund record
  const [refundRecord] = await db
    .insert(saasRefundRecords)
    .values({
      organizationId: transaction.organizationId,
      transactionId: transaction.id,
      invoiceId: transaction.invoiceId,
      providerRefundId: refundResult.refundId,
      amount: refundAmount.toFixed(2),
      currency: transaction.currency,
      reason: params.reason || 'Super Admin approved refund',
      status: refundResult.status,
      createdById: adminUserId,
    })
    .returning();

  // Only mark financial records refunded after the provider confirms processing.
  // Sandbox / unavailable adapters must never mutate the real payment state.
  if (refundResult.status === 'processed') {
    await db
      .update(saasPaymentTransactions)
      .set({
        status: 'refunded',
        metadataJson: JSON.stringify({
          refundId: refundResult.refundId,
          refundedAt: new Date().toISOString(),
          refundedByUserId: adminUserId,
        }),
      })
      .where(eq(saasPaymentTransactions.id, transaction.id));

    if (transaction.invoiceId) {
      await db
        .update(saasBillingInvoices)
        .set({ status: 'refunded' })
        .where(eq(saasBillingInvoices.id, transaction.invoiceId));
    }
  }

  // Audit log
  await db.insert(saasSubscriptionAuditLogs).values({
    organizationId: transaction.organizationId,
    actorUserId: adminUserId,
    actorEmail: adminUser.email,
    action: refundResult.status === 'processed' ? 'refunded' : 'refund_not_processed',
    detailsJson: JSON.stringify({
      transactionId: transaction.id,
      amount: refundAmount,
      reason: params.reason,
      refundId: refundResult.refundId,
      providerStatus: refundResult.status,
    }),
  });

  return refundRecord;
}

export async function upsertOrgBillingProfileWorkflow(
  orgId: number,
  userId: number,
  profile: Partial<OrganizationBillingProfile>
) {
  const [membership] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  if (!membership || !['owner', 'admin'].includes(membership.role)) {
    throw new AppSecurityError(
      403,
      'OWNER_ADMIN_REQUIRED',
      'Access denied: Only organization Owner or Admin can update billing profiles.'
    );
  }

  const [saved] = await db
    .insert(organizationBillingProfiles)
    .values({
      organizationId: orgId,
      legalBusinessName: profile.legalBusinessName ? sanitizeText(profile.legalBusinessName) : 'Business Legal Entity',
      billingEmail: profile.billingEmail ? sanitizeText(profile.billingEmail) : membership.role,
      billingPhone: profile.billingPhone ? sanitizeText(profile.billingPhone) : null,
      gstin: profile.gstin ? sanitizeText(profile.gstin.trim().toUpperCase()) : null,
      pan: profile.pan ? sanitizeText(profile.pan.trim().toUpperCase()) : null,
      addressLine1: profile.addressLine1 ? sanitizeText(profile.addressLine1) : '',
      addressLine2: profile.addressLine2 ? sanitizeText(profile.addressLine2) : null,
      city: profile.city ? sanitizeText(profile.city) : '',
      state: profile.state ? sanitizeText(profile.state) : '',
      postalCode: profile.postalCode ? sanitizeText(profile.postalCode) : '',
      country: profile.country ? sanitizeText(profile.country) : 'India',
      isGstRegistered: Boolean(profile.gstin && profile.gstin.length >= 15),
    })
    .onConflictDoUpdate({
      target: organizationBillingProfiles.organizationId,
      set: {
        legalBusinessName: profile.legalBusinessName ? sanitizeText(profile.legalBusinessName) : undefined,
        billingEmail: profile.billingEmail ? sanitizeText(profile.billingEmail) : undefined,
        billingPhone: profile.billingPhone ? sanitizeText(profile.billingPhone) : undefined,
        gstin: profile.gstin ? sanitizeText(profile.gstin.trim().toUpperCase()) : undefined,
        pan: profile.pan ? sanitizeText(profile.pan.trim().toUpperCase()) : undefined,
        addressLine1: profile.addressLine1 ? sanitizeText(profile.addressLine1) : undefined,
        addressLine2: profile.addressLine2 ? sanitizeText(profile.addressLine2) : undefined,
        city: profile.city ? sanitizeText(profile.city) : undefined,
        state: profile.state ? sanitizeText(profile.state) : undefined,
        postalCode: profile.postalCode ? sanitizeText(profile.postalCode) : undefined,
        country: profile.country ? sanitizeText(profile.country) : undefined,
        isGstRegistered: Boolean(profile.gstin && profile.gstin.length >= 15),
        updatedAt: new Date(),
      },
    })
    .returning();

  return saved;
}

// ============================================================================
// 11. SUPER ADMIN SUBSCRIPTION LIFECYCLE MANAGEMENT
// ============================================================================

export async function superAdminManageOrgSubscriptionWorkflow(
  adminUserId: number,
  orgId: number,
  params: {
    action: 'assign_plan' | 'extend_trial' | 'suspend_subscription' | 'reactivate_subscription';
    planKey?: string;
    trialDays?: number;
    status?: 'active' | 'trialing' | 'past_due' | 'suspended' | 'expired';
    reason?: string;
  }
) {
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

  const [adminUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, adminUserId), eq(users.isSuperAdmin, true)))
    .limit(1);

  if (!adminUser) {
    throw new AppSecurityError(
      403,
      'SUPER_ADMIN_REQUIRED',
      'Access denied: Super Admin authorization required to manage organization subscriptions.'
    );
  }

  const [targetOrg] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!targetOrg) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Target organization not found.');
  }

  await ensureDefaultSaaSPlansSeeded();
  const now = new Date();
  const sanitizedReason = sanitizeText(params.reason || 'Updated by Platform Super Admin', 300);

  return await db.transaction(async (tx) => {
    const [existingSub] = await tx
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, orgId))
      .limit(1);

    let updatedSub: typeof subscriptions.$inferSelect;

    if (params.action === 'assign_plan') {
      const normalizedKey = sanitizeText(String(params.planKey || '').trim().toLowerCase(), 64);
      const [planRow] = await tx
        .select()
        .from(saasPlans)
        .where(and(eq(saasPlans.key, normalizedKey), eq(saasPlans.isActive, true)))
        .limit(1);

      if (!planRow) {
        throw new AppSecurityError(404, 'NOT_FOUND', 'Requested subscription plan was not found or is inactive.');
      }

      const nextStatus = params.status || 'active';
      const periodEnd = new Date(now);
      if (nextStatus === 'trialing') {
        const days = Math.min(Math.max(Number(params.trialDays || resolveDefaultTrialDays()), 1), 90);
        periodEnd.setDate(periodEnd.getDate() + days);
      } else {
        periodEnd.setMonth(periodEnd.getMonth() + 1);
      }

      [updatedSub] = await tx
        .insert(subscriptions)
        .values({
          organizationId: orgId,
          planId: planRow.id,
          planName: planRow.name,
          billingCycle: 'monthly',
          status: nextStatus,
          amount: nextStatus === 'trialing' ? '0.00' : planRow.monthlyPrice,
          currency: planRow.currency,
          trialStart: nextStatus === 'trialing' ? now : existingSub?.trialStart ?? null,
          trialEnd: nextStatus === 'trialing' ? periodEnd : existingSub?.trialEnd ?? null,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          renewsAt: periodEnd.toISOString(),
          cancelAtPeriodEnd: false,
        })
        .onConflictDoUpdate({
          target: subscriptions.organizationId,
          set: {
            planId: planRow.id,
            planName: planRow.name,
            status: nextStatus,
            amount: nextStatus === 'trialing' ? '0.00' : planRow.monthlyPrice,
            currency: planRow.currency,
            trialStart: nextStatus === 'trialing' ? now : existingSub?.trialStart ?? null,
            trialEnd: nextStatus === 'trialing' ? periodEnd : existingSub?.trialEnd ?? null,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            renewsAt: periodEnd.toISOString(),
            cancelAtPeriodEnd: false,
            updatedAt: now,
          },
        })
        .returning();

      await tx
        .update(organizations)
        .set({ tier: planRow.name })
        .where(eq(organizations.id, orgId));
    } else if (params.action === 'extend_trial') {
      const extraDays = Math.min(Math.max(Number(params.trialDays || resolveDefaultTrialDays()), 1), 90);
      const baseEnd =
        existingSub?.trialEnd && new Date(existingSub.trialEnd) > now
          ? new Date(existingSub.trialEnd)
          : new Date(now);
      baseEnd.setDate(baseEnd.getDate() + extraDays);

      const [starterPlan] = await tx
        .select()
        .from(saasPlans)
        .where(and(eq(saasPlans.key, 'starter'), eq(saasPlans.isActive, true)))
        .limit(1);

      [updatedSub] = await tx
        .insert(subscriptions)
        .values({
          organizationId: orgId,
          planId: existingSub?.planId ?? starterPlan?.id ?? null,
          planName: existingSub?.planName ?? starterPlan?.name ?? 'Starter',
          billingCycle: 'monthly',
          status: 'trialing',
          amount: '0.00',
          currency: existingSub?.currency ?? starterPlan?.currency ?? 'INR',
          trialStart: existingSub?.trialStart ?? now,
          trialEnd: baseEnd,
          currentPeriodStart: existingSub?.currentPeriodStart ?? now,
          currentPeriodEnd: baseEnd,
          renewsAt: baseEnd.toISOString(),
        })
        .onConflictDoUpdate({
          target: subscriptions.organizationId,
          set: {
            status: 'trialing',
            trialStart: existingSub?.trialStart ?? now,
            trialEnd: baseEnd,
            currentPeriodEnd: baseEnd,
            renewsAt: baseEnd.toISOString(),
            updatedAt: now,
          },
        })
        .returning();
    } else if (params.action === 'suspend_subscription') {
      if (!existingSub) {
        throw new AppSecurityError(404, 'NOT_FOUND', 'No subscription record exists for this organization.');
      }
      [updatedSub] = await tx
        .update(subscriptions)
        .set({
          status: 'suspended',
          pausedAt: now,
          updatedAt: now,
        })
        .where(eq(subscriptions.id, existingSub.id))
        .returning();
    } else if (params.action === 'reactivate_subscription') {
      if (!existingSub) {
        throw new AppSecurityError(404, 'NOT_FOUND', 'No subscription record exists for this organization.');
      }
      const nextPeriodEnd = new Date(now);
      nextPeriodEnd.setMonth(nextPeriodEnd.getMonth() + 1);
      [updatedSub] = await tx
        .update(subscriptions)
        .set({
          status: 'active',
          pausedAt: null,
          cancelAtPeriodEnd: false,
          currentPeriodEnd:
            existingSub.currentPeriodEnd && new Date(existingSub.currentPeriodEnd) > now
              ? existingSub.currentPeriodEnd
              : nextPeriodEnd,
          renewsAt: (
            existingSub.currentPeriodEnd && new Date(existingSub.currentPeriodEnd) > now
              ? new Date(existingSub.currentPeriodEnd)
              : nextPeriodEnd
          ).toISOString(),
          updatedAt: now,
        })
        .where(eq(subscriptions.id, existingSub.id))
        .returning();
    } else {
      throw new AppSecurityError(
        400,
        'INVALID_SUBSCRIPTION_ACTION',
        'Supported actions are assign_plan, extend_trial, suspend_subscription, and reactivate_subscription.'
      );
    }

    await tx.insert(saasSubscriptionAuditLogs).values({
      organizationId: orgId,
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: `super_admin_${params.action}`,
      detailsJson: JSON.stringify({
        action: params.action,
        planKey: params.planKey || null,
        trialDays: params.trialDays || null,
        resultingStatus: updatedSub.status,
        reason: sanitizedReason,
      }),
    });

    await tx.insert(auditLogs).values({
      organizationId: orgId,
      actorUserId: adminUser.id,
      actorEmail: adminUser.email,
      action: `SUBSCRIPTION_${params.action.toUpperCase()}`,
      actionCategory: 'billing',
      entityType: 'subscription',
      entityId: String(updatedSub.id),
      description: `Super Admin executed ${params.action} on organization subscription (${sanitizedReason}).`,
      metadataJson: JSON.stringify({
        planName: updatedSub.planName,
        status: updatedSub.status,
        reason: sanitizedReason,
      }),
    });

    return updatedSub;
  });
}

