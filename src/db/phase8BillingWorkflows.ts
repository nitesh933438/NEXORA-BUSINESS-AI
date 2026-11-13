import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  notifications,
  organizationBillingProfiles,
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

// ============================================================================
// 1. SAAS PLANS WORKFLOWS
// ============================================================================

export async function getPublicPlansWorkflow(): Promise<SaaSPlan[]> {
  const plans = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.isActive, true), eq(saasPlans.isPublic, true)))
    .orderBy(asc(saasPlans.sortOrder));

  return plans.map((p) => ({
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
    features: JSON.parse(p.featuresJson || '[]'),
    isActive: p.isActive,
    isPublic: p.isPublic,
    version: p.version,
    sortOrder: p.sortOrder,
    createdAt: p.createdAt?.toISOString(),
    updatedAt: p.updatedAt?.toISOString(),
  }));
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

  const plans = await db.select().from(saasPlans).orderBy(asc(saasPlans.sortOrder));

  return plans.map((p) => ({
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
    features: JSON.parse(p.featuresJson || '[]'),
    isActive: p.isActive,
    isPublic: p.isPublic,
    version: p.version,
    sortOrder: p.sortOrder,
    createdAt: p.createdAt?.toISOString(),
    updatedAt: p.updatedAt?.toISOString(),
  }));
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

  const sanitizedKey = sanitizeText(planData.key.trim().toLowerCase());
  const sanitizedName = sanitizeText(planData.name.trim());
  const featuresJson = JSON.stringify(planData.features || []);

  if (planData.id) {
    // Update existing plan and increment version
    const [existing] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.id, planData.id))
      .limit(1);

    if (!existing) {
      throw new AppSecurityError(404, 'NOT_FOUND', 'Plan not found.');
    }

    const [updated] = await db
      .update(saasPlans)
      .set({
        name: sanitizedName,
        description: planData.description ? sanitizeText(planData.description) : existing.description,
        monthlyPrice: String(planData.monthlyPrice),
        annualPrice: String(planData.annualPrice),
        currency: planData.currency || existing.currency,
        trialDays: planData.trialDays ?? existing.trialDays,
        maxUsers: planData.maxUsers ?? existing.maxUsers,
        aiRequestsQuota: planData.aiRequestsQuota ?? existing.aiRequestsQuota,
        aiTokensQuota: planData.aiTokensQuota ?? existing.aiTokensQuota,
        whatsappMessagesQuota: planData.whatsappMessagesQuota ?? existing.whatsappMessagesQuota,
        automationExecutionsQuota: planData.automationExecutionsQuota ?? existing.automationExecutionsQuota,
        campaignsQuota: planData.campaignsQuota ?? existing.campaignsQuota,
        storageMbQuota: planData.storageMbQuota ?? existing.storageMbQuota,
        featuresJson,
        isActive: planData.isActive ?? existing.isActive,
        isPublic: planData.isPublic ?? existing.isPublic,
        sortOrder: planData.sortOrder ?? existing.sortOrder,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(saasPlans.id, planData.id))
      .returning();

    return updated;
  } else {
    // Insert new plan
    const [created] = await db
      .insert(saasPlans)
      .values({
        key: sanitizedKey,
        name: sanitizedName,
        description: planData.description ? sanitizeText(planData.description) : '',
        monthlyPrice: String(planData.monthlyPrice),
        annualPrice: String(planData.annualPrice),
        currency: planData.currency || 'INR',
        trialDays: planData.trialDays ?? 14,
        maxUsers: planData.maxUsers ?? 2,
        aiRequestsQuota: planData.aiRequestsQuota ?? 50,
        aiTokensQuota: planData.aiTokensQuota ?? 25000,
        whatsappMessagesQuota: planData.whatsappMessagesQuota ?? 0,
        automationExecutionsQuota: planData.automationExecutionsQuota ?? 50,
        campaignsQuota: planData.campaignsQuota ?? 2,
        storageMbQuota: planData.storageMbQuota ?? 500,
        featuresJson,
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

  // 1. Fetch organization subscription
  let [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  // If no subscription record exists yet for some reason, initialize free default
  if (!sub) {
    const [freePlan] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.key, 'free'))
      .limit(1);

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
        currency: 'INR',
        renewsAt: renewsDate.toISOString(),
        currentPeriodStart: new Date(),
        currentPeriodEnd: renewsDate,
      })
      .returning();

    sub = createdSub;
  }

  // 2. Fetch active plan details
  let plan: SaaSPlan | null = null;
  if (sub.planId) {
    const [p] = await db.select().from(saasPlans).where(eq(saasPlans.id, sub.planId)).limit(1);
    if (p) {
      plan = {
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
        features: JSON.parse(p.featuresJson || '[]'),
        isActive: p.isActive,
        isPublic: p.isPublic,
        version: p.version,
        sortOrder: p.sortOrder,
      };
    }
  }

  // Fallback plan lookup by name if planId was null
  if (!plan) {
    const [p] = await db
      .select()
      .from(saasPlans)
      .where(eq(saasPlans.name, sub.planName))
      .limit(1);
    if (p) {
      plan = {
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
        features: JSON.parse(p.featuresJson || '[]'),
        isActive: p.isActive,
        isPublic: p.isPublic,
        version: p.version,
        sortOrder: p.sortOrder,
      };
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

  // 6. Team member count
  const [{ memberCount }] = await db
    .select({ memberCount: sql<number>`count(*)::int` })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.status, 'active')
      )
    );

  // 7. Calculate quota comparisons
  const quotas: UsageQuotaComparison[] = [
    {
      metric: 'team_members',
      label: 'Team Members / Seats',
      used: Number(memberCount || 1),
      limit: plan ? plan.maxUsers : 2,
      percentage: Math.min(
        100,
        Math.round(((memberCount || 1) / (plan ? plan.maxUsers : 2)) * 100)
      ),
      isNearLimit: (memberCount || 1) >= (plan ? plan.maxUsers * 0.8 : 1.6),
      isExceeded: (memberCount || 1) > (plan ? plan.maxUsers : 2),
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
  targetPlanKey: PlanKey
) {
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

  // Find requested plan
  const [targetPlan] = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.key, targetPlanKey), eq(saasPlans.isActive, true)))
    .limit(1);

  if (!targetPlan) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Requested subscription plan does not exist.');
  }

  // Check existing subscription
  const [existingSub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  if (existingSub && existingSub.trialEnd && new Date(existingSub.trialEnd) > new Date()) {
    throw new AppSecurityError(
      400,
      'ALREADY_TRIALING',
      `Your organization is already on an active trial until ${new Date(existingSub.trialEnd).toLocaleDateString()}.`
    );
  }

  const trialDays = targetPlan.trialDays > 0 ? targetPlan.trialDays : 14;
  const trialStart = new Date();
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + trialDays);

  const renewsAt = trialEnd.toISOString();

  let updatedSub;
  if (existingSub) {
    [updatedSub] = await db
      .update(subscriptions)
      .set({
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
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, existingSub.id))
      .returning();
  } else {
    [updatedSub] = await db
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
      .returning();
  }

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
  }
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
      'Access denied: Only organization Owner or Admin can purchase subscriptions.'
    );
  }

  const [targetPlan] = await db
    .select()
    .from(saasPlans)
    .where(and(eq(saasPlans.key, params.planKey), eq(saasPlans.isActive, true)))
    .limit(1);

  if (!targetPlan) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'Subscription plan not found or inactive.');
  }

  const [billingProfile] = await db
    .select()
    .from(organizationBillingProfiles)
    .where(eq(organizationBillingProfiles.organizationId, orgId))
    .limit(1);

  // Calculate pricing
  const subtotalNum =
    params.billingCycle === 'annual'
      ? parseFloat(targetPlan.annualPrice)
      : parseFloat(targetPlan.monthlyPrice);

  if (subtotalNum <= 0) {
    throw new AppSecurityError(
      400,
      'FREE_PLAN_NO_CHECKOUT',
      'Free plans do not require payment checkout. Use the Free tier directly.'
    );
  }

  // 18% GST calculation (Standard SaaS GST in India)
  const gstRate = 18.0;
  const taxAmountNum = Math.round((subtotalNum * gstRate) / 100 * 100) / 100;
  const totalAmountNum = Math.round((subtotalNum + taxAmountNum) * 100) / 100;

  // Split into CGST (9%) + SGST (9%) for intra-state or IGST (18%)
  const isDomesticIntra = billingProfile?.state?.toLowerCase() === 'karnataka';
  const cgstAmountNum = isDomesticIntra ? Math.round((taxAmountNum / 2) * 100) / 100 : 0.0;
  const sgstAmountNum = isDomesticIntra ? Math.round((taxAmountNum / 2) * 100) / 100 : 0.0;
  const igstAmountNum = isDomesticIntra ? 0.0 : taxAmountNum;

  // Generate unique invoice number
  const year = new Date().getFullYear();
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const invoiceNumber = `NEX-SUB-${year}-${randomSuffix}`;

  // Find or create subscription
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

  const chosenProvider = params.provider || 'razorpay';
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
  }
) {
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

  // Idempotency: If already captured, return success immediately
  if (transaction.status === 'captured') {
    return { success: true, message: 'Payment already verified and active.' };
  }
  if (transaction.status !== 'pending') {
    throw new AppSecurityError(
      409,
      'PAYMENT_TRANSACTION_NOT_PENDING',
      'This payment transaction is no longer pending and cannot be activated.'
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
      .where(eq(saasPaymentTransactions.id, transaction.id));

    throw new AppSecurityError(
      400,
      'PAYMENT_SIGNATURE_INVALID',
      `Payment verification failed: ${verifyResult.error || 'Invalid payment signature.'}`
    );
  }

  // 3. Mark transaction captured
  await db
    .update(saasPaymentTransactions)
    .set({
      status: 'captured',
      providerPaymentId: params.providerPaymentId,
      providerSignature: params.providerSignature,
      metadataJson: JSON.stringify({
        verifiedAt: new Date().toISOString(),
        verifiedByUserId: userId,
      }),
    })
    .where(eq(saasPaymentTransactions.id, transaction.id));

  // 4. Mark platform invoice paid
  if (transaction.invoiceId) {
    const receiptNumber = `REC-${params.providerPaymentId.slice(-8).toUpperCase()}`;
    await db
      .update(saasBillingInvoices)
      .set({
        status: 'paid',
        paidAt: new Date(),
        receiptNumber,
      })
      .where(eq(saasBillingInvoices.id, transaction.invoiceId));
  }

  // 5. Update or create organization subscription
  const meta = JSON.parse(transaction.metadataJson || '{}');
  const planKey = meta.planKey || 'starter';
  const billingCycle = (meta.billingCycle as BillingCycle) || 'monthly';

  const [plan] = await db
    .select()
    .from(saasPlans)
    .where(eq(saasPlans.key, planKey))
    .limit(1);

  const now = new Date();
  const periodEnd = new Date();
  if (billingCycle === 'annual') {
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  } else {
    periodEnd.setMonth(periodEnd.getMonth() + 1);
  }

  const [existingSub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  let activeSub;
  if (existingSub) {
    [activeSub] = await db
      .update(subscriptions)
      .set({
        planId: plan ? plan.id : existingSub.planId,
        planName: plan ? plan.name : existingSub.planName,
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
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, existingSub.id))
      .returning();
  } else {
    [activeSub] = await db
      .insert(subscriptions)
      .values({
        organizationId: orgId,
        planId: plan ? plan.id : null,
        planName: plan ? plan.name : 'Starter',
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
      .returning();
  }

  // Update organization tier
  if (plan) {
    await db
      .update(organizations)
      .set({ tier: plan.name })
      .where(eq(organizations.id, orgId));
  }

  // 6. Audit log
  await db.insert(saasSubscriptionAuditLogs).values({
    organizationId: orgId,
    actorUserId: userId,
    actorEmail: membership.role,
    action: 'subscribed',
    detailsJson: JSON.stringify({
      planKey,
      planName: plan?.name,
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
    `Payment Successful! ${plan?.name || 'SaaS'} Plan Active`,
    `Thank you for your payment of ${transaction.currency} ${transaction.amount}. Your subscription is active through ${periodEnd.toLocaleDateString()}.`,
    'payment'
  );

  return {
    success: true,
    subscription: activeSub,
    transactionId: transaction.id,
    invoiceId: transaction.invoiceId,
  };
}

// ============================================================================
// 6. CANCELLATION, REACTIVATION & DOWNGRADE WORKFLOWS
// ============================================================================

export async function cancelSubscriptionWorkflow(
  orgId: number,
  userId: number,
  params: { atPeriodEnd?: boolean; reason?: string }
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
      'Access denied: Only organization Owner or Admin can cancel subscriptions.'
    );
  }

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
      .where(eq(subscriptions.id, sub.id))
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
    // Immediate cancellation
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
        cancelAtPeriodEnd: false,
        canceledAt: new Date(),
        endedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, sub.id))
      .returning();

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

  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  if (!sub) {
    throw new AppSecurityError(404, 'NOT_FOUND', 'No subscription found for this organization.');
  }

  const [updated] = await db
    .update(subscriptions)
    .set({
      cancelAtPeriodEnd: false,
      canceledAt: null,
      status: 'active',
      updatedAt: new Date(),
    })
    .where(eq(subscriptions.id, sub.id))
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

/**
 * Server-Authoritative Feature Entitlement and Quota Check
 * Returns whether action is permitted or blocked by subscription plan.
 */
export async function checkFeatureEntitlementAndQuota(
  orgId: number,
  featureKey: string,
  requiredQuotaMetric?: 'ai_requests' | 'whatsapp_messages' | 'automation_executions' | 'marketing_campaigns' | 'team_members'
): Promise<{
  allowed: boolean;
  code?: 'PLAN_UPGRADE_REQUIRED' | 'QUOTA_EXCEEDED' | 'SUBSCRIPTION_EXPIRED';
  message?: string;
  feature?: string;
  requiredPlan?: string;
  currentUsage?: number;
  quota?: number;
}> {
  // 1. Fetch organization subscription
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .limit(1);

  let plan: any = null;

  if (sub) {
    // 2. Check subscription status & grace period
    if (sub.status === 'past_due') {
      if (sub.gracePeriodEnd && new Date() > new Date(sub.gracePeriodEnd)) {
        return {
          allowed: false,
          code: 'SUBSCRIPTION_EXPIRED',
          message:
            'Your subscription payment is overdue and the 7-day grace period has expired. Please update your payment method to restore full access.',
        };
      }
    } else if (sub.status === 'expired') {
      return {
        allowed: false,
        code: 'SUBSCRIPTION_EXPIRED',
        message: 'Your subscription has expired. Please renew or upgrade your plan.',
      };
    }

    if (sub.planId) {
      [plan] = await db.select().from(saasPlans).where(eq(saasPlans.id, sub.planId)).limit(1);
    }

    if (!plan && sub.planName) {
      [plan] = await db.select().from(saasPlans).where(eq(saasPlans.name, sub.planName)).limit(1);
    }
  }

  // Fallback to Free plan for organizations without explicit subscription
  if (!plan) {
    [plan] = await db.select().from(saasPlans).where(eq(saasPlans.key, 'free')).limit(1);
  }

  if (!plan) {
    // If plans table is completely empty, allow default
    return { allowed: true };
  }

  // 4. Feature flag validation
  const planFeatures: string[] = JSON.parse(plan.featuresJson || '[]');
  if (featureKey && featureKey !== 'basic' && !planFeatures.includes(featureKey)) {
    return {
      allowed: false,
      code: 'PLAN_UPGRADE_REQUIRED',
      feature: featureKey,
      requiredPlan: 'Professional',
      message: `Feature '${featureKey}' is not included in the ${plan.name} plan. Please upgrade your subscription to access this feature.`,
    };
  }

  // 5. Quota validation if metric specified
  if (requiredQuotaMetric) {
    const period = getCurrentPeriodKey();
    const [agg] = await db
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
      if (current >= plan.aiRequestsQuota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Monthly AI request limit of ${plan.aiRequestsQuota} reached for the ${plan.name} plan. Upgrade your plan for higher AI quota.`,
          currentUsage: current,
          quota: plan.aiRequestsQuota,
        };
      }
    } else if (requiredQuotaMetric === 'whatsapp_messages') {
      const current = agg?.whatsappMessages || 0;
      if (current >= plan.whatsappMessagesQuota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Monthly WhatsApp message limit of ${plan.whatsappMessagesQuota} reached. Upgrade your plan to send more WhatsApp messages.`,
          currentUsage: current,
          quota: plan.whatsappMessagesQuota,
        };
      }
    } else if (requiredQuotaMetric === 'automation_executions') {
      const current = agg?.automationExecutions || 0;
      if (current >= plan.automationExecutionsQuota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Monthly automation execution limit of ${plan.automationExecutionsQuota} runs reached for the ${plan.name} plan.`,
          currentUsage: current,
          quota: plan.automationExecutionsQuota,
        };
      }
    } else if (requiredQuotaMetric === 'marketing_campaigns') {
      const current = agg?.campaignsCount || 0;
      if (current >= plan.campaignsQuota) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Marketing campaign quota of ${plan.campaignsQuota} reached for this period.`,
          currentUsage: current,
          quota: plan.campaignsQuota,
        };
      }
    } else if (requiredQuotaMetric === 'team_members') {
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.status, 'active')
          )
        );
      if (count >= plan.maxUsers) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          message: `Your organization has reached the maximum seat capacity of ${plan.maxUsers} users on the ${plan.name} plan.`,
          currentUsage: count,
          quota: plan.maxUsers,
        };
      }
    }
  }

  return { allowed: true };
}

// ============================================================================
// 8. IDEMPOTENT WEBHOOK HANDLING WORKFLOW
// ============================================================================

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
  } catch (err) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Malformed webhook JSON payload.');
  }

  const eventId =
    params.eventId ||
    payload.id ||
    payload.event_id ||
    `${params.provider}_${Date.now()}_${Math.random()}`;
  const eventType = payload.event || payload.type || 'payment.event';

  // 3. Check for existing event (Idempotency check)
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

  if (existingEvent) {
    return {
      status: 'already_processed',
      eventId,
      processedAt: existingEvent.processedAt,
      idempotent: true,
    };
  }

  // 4. Record event as processed in database
  await db.insert(saasWebhookEvents).values({
    provider: params.provider,
    eventId,
    eventType,
    payloadJson: params.rawBody,
    signature: params.signature,
    status: 'processed',
  });

  // 5. Handle event dispatch
  if (
    eventType === 'payment.captured' ||
    eventType === 'order.paid' ||
    eventType === 'payment_intent.succeeded'
  ) {
    const paymentEntity = payload.payload?.payment?.entity || payload.data?.object;
    const orderId = paymentEntity?.order_id || paymentEntity?.id;

    if (orderId) {
      const [tx] = await db
        .select()
        .from(saasPaymentTransactions)
        .where(eq(saasPaymentTransactions.providerOrderId, orderId))
        .limit(1);

      if (tx && tx.status !== 'captured') {
        await db
          .update(saasPaymentTransactions)
          .set({
            status: 'captured',
            providerPaymentId: paymentEntity.id,
          })
          .where(eq(saasPaymentTransactions.id, tx.id));

        if (tx.invoiceId) {
          await db
            .update(saasBillingInvoices)
            .set({ status: 'paid', paidAt: new Date() })
            .where(eq(saasBillingInvoices.id, tx.invoiceId));
        }

        if (tx.subscriptionId) {
          await db
            .update(subscriptions)
            .set({ status: 'active', updatedAt: new Date() })
            .where(eq(subscriptions.id, tx.subscriptionId));
        }
      }
    }
  } else if (
    eventType === 'payment.failed' ||
    eventType === 'payment_intent.payment_failed'
  ) {
    const paymentEntity = payload.payload?.payment?.entity || payload.data?.object;
    const orderId = paymentEntity?.order_id || paymentEntity?.id;

    if (orderId) {
      const [tx] = await db
        .select()
        .from(saasPaymentTransactions)
        .where(eq(saasPaymentTransactions.providerOrderId, orderId))
        .limit(1);

      if (tx) {
        await db
          .update(saasPaymentTransactions)
          .set({
            status: 'failed',
            errorCode: paymentEntity.error_code || 'PAYMENT_FAILED',
            errorDescription: paymentEntity.error_description || 'Payment execution failed.',
          })
          .where(eq(saasPaymentTransactions.id, tx.id));

        // Enter grace period
        const gracePeriodEnd = new Date();
        gracePeriodEnd.setDate(gracePeriodEnd.getDate() + 7);

        await db
          .update(subscriptions)
          .set({
            status: 'past_due',
            gracePeriodEnd,
            updatedAt: new Date(),
          })
          .where(eq(subscriptions.organizationId, tx.organizationId));

        await sendSystemNotificationWorkflow(
          tx.organizationId,
          0,
          'Payment Failed: Subscription Past Due',
          `Your recent renewal payment of ${tx.currency} ${tx.amount} failed. Your account has entered a 7-day grace period ending on ${gracePeriodEnd.toLocaleDateString()}. Please update your payment method to avoid disruption.`,
          'warning'
        );
      }
    }
  }

  return { status: 'processed', eventId, idempotent: false };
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
