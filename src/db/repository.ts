import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { db, ensureAdditiveSchemaReconciled } from './index.ts';
import {
  parseAndValidateLeaveDatesStrict,
  resolveEligibleLeaveDates,
} from './leaveAttendanceHelpers.ts';
import {
  attendance,
  attendanceBreaks,
  auditLogs,
  automationWorkflows,
  campaigns,
  customers,
  departments,
  employeeDocuments,
  employees,
  expenses,
  goodsReceipts,
  holidays,
  incomes,
  inventoryTransactions,
  invoiceItems,
  invoices,
  leads,
  leaveApplications,
  leaveTypes,
  notifications,
  orderItems,
  orders,
  organizationBillingProfiles,
  organizationInvitations,
  organizationMemberships,
  organizations,
  payments,
  products,
  projectMembers,
  projects,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReturns,
  quotationItems,
  quotations,
  rolesPermissions,
  shifts,
  subscriptions,
  supplierPayments,
  suppliers,
  taskAttachments,
  taskComments,
  taskDependencies,
  tasks,
  users,
  warehouses,
  warehouseStock,
  stockTransfers,
  stockTransferItems,
  aiConversations,
  businessInsights,
  savedReports,
  marketingSegments,
  campaignRecipients,
  campaignEvents,
  whatsappAccounts,
  whatsappTemplates,
  conversations,
  conversationMessages,
  contactConsents,
  emailTemplates,
  notificationPreferences,
  saasPlans,
} from './schema.ts';
import { AppSecurityError, sanitizeText, validateOrganizationInput, validateOrgSettingsInput, validateRecordPayload } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { isDevRoleSimulationEnabled } from '../middleware/auth.ts';
import {
  checkFeatureEntitlementAndQuota,
  ensureDefaultSaaSPlansSeeded,
} from './phase8BillingWorkflows.ts';
import { upsertProductWorkflow } from './phase3Workflows.ts';
import { getLaunchLegalConfig, resolveDefaultTrialDays } from '../config/launchConfig.ts';
import { publishBusinessEvent } from './phase7AutomationEngine.ts';

export type RoleType = 'owner' | 'admin' | 'manager' | 'employee';

const ROLE_HIERARCHY: Record<RoleType, number> = {
  owner: 4,
  admin: 3,
  manager: 2,
  employee: 1,
};

const DEFAULT_MODULES = [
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
  'super-admin',
];

function buildDefaultPermissionRows(organizationId: number) {
  const rows: Array<{
    organizationId: number;
    role: string;
    moduleKey: string;
    canView: boolean;
    canCreate: boolean;
    canEdit: boolean;
    canDelete: boolean;
  }> = [];

  for (const mod of DEFAULT_MODULES) {
    // Super Admin is never granted via regular organization membership roles
    if (mod === 'super-admin') {
      for (const r of ['owner', 'admin', 'manager', 'employee']) {
        rows.push({
          organizationId,
          role: r,
          moduleKey: mod,
          canView: false,
          canCreate: false,
          canEdit: false,
          canDelete: false,
        });
      }
      continue;
    }

    // Owner: full access to workspace modules (excluding platform super-admin)
    rows.push({
      organizationId,
      role: 'owner',
      moduleKey: mod,
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    });

    // Admin: operational & settings access
    rows.push({
      organizationId,
      role: 'admin',
      moduleKey: mod,
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: mod !== 'subscription-billing',
    });

    // Manager: operational access without billing or team role modification
    const managerRestricted = ['subscription-billing'];
    rows.push({
      organizationId,
      role: 'manager',
      moduleKey: mod,
      canView: !managerRestricted.includes(mod),
      canCreate: !managerRestricted.includes(mod) && mod !== 'team',
      canEdit: !managerRestricted.includes(mod) && mod !== 'team',
      canDelete: false,
    });

    // Employee: scoped execution access
    const employeeAllowed = [
      'overview',
      'ai-assistant',
      'crm',
      'leads',
      'sales-orders',
      'products-inventory',
      'quotations-invoices',
      'attendance',
      'projects-tasks',
      'notifications',
      'profile-settings',
    ];
    rows.push({
      organizationId,
      role: 'employee',
      moduleKey: mod,
      canView: employeeAllowed.includes(mod),
      canCreate: ['leads', 'attendance', 'projects-tasks'].includes(mod),
      canEdit: ['leads', 'attendance', 'projects-tasks'].includes(mod),
      canDelete: false,
    });
  }

  return rows;
}

const BOOTSTRAP_SUPER_ADMIN_EMAILS = new Set([
  'nitesh933438@gmail.com',
  'niteshkumarbaliyakothi@gmail.com',
]);

function isBootstrapSuperAdminEmail(cleanEmail: string): boolean {
  if (BOOTSTRAP_SUPER_ADMIN_EMAILS.has(cleanEmail)) return true;
  const envEmails = (process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return envEmails.includes(cleanEmail);
}

export async function getOrCreateUser(uid: string, email: string, fullName?: string) {
  try {
    const cleanEmail = (email || 'user@nexora-os.io').trim().toLowerCase();
    const cleanName = (fullName || cleanEmail.split('@')[0] || 'Workspace User').trim();
    const grantSuperAdmin = isBootstrapSuperAdminEmail(cleanEmail);

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        fullName: cleanName,
        ...(grantSuperAdmin ? { isSuperAdmin: true } : {}),
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          lastLoginAt: new Date(),
          ...(fullName ? { fullName: cleanName } : {}),
          ...(grantSuperAdmin ? { isSuperAdmin: true } : {}),
        },
      })
      .returning();

    const user = result[0];

    // Check if the user has any existing memberships
    const existingMemberships = await db
      .select()
      .from(organizationMemberships)
      .where(eq(organizationMemberships.userId, user.id));

    if (existingMemberships.length === 0) {
      await createOrganizationForUser(user.id, user.email, {
        name: 'Nexora Sovereign Labs',
        industry: 'Enterprise SaaS & Retail',
        currency: 'USD',
        timezone: 'UTC',
        tier: 'Growth OS',
      });
    }

    return user;
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user account. Please try again later.', {
      cause: error,
    });
  }
}

function normalizeOrgNameForComparison(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function createOrganizationForUser(
  userId: number,
  userEmail: string,
  rawInput: {
    name: string;
    industry?: string;
    currency?: string;
    timezone?: string;
    tier?: string;
    businessAddress?: string;
    taxId?: string;
    contactEmail?: string;
    contactPhone?: string;
    startTrial?: boolean;
  }
) {
  const validated = validateOrganizationInput(rawInput);

  try {
    await ensureDefaultSaaSPlansSeeded();

    return await db.transaction(async (tx) => {
      // Prevent duplicate organizations with the same normalized name for the same owner
      const normalizedTargetName = normalizeOrgNameForComparison(validated.name);
      const existingOwnedOrgs = await tx
        .select({
          id: organizations.id,
          name: organizations.name,
        })
        .from(organizationMemberships)
        .innerJoin(
          organizations,
          eq(organizationMemberships.organizationId, organizations.id)
        )
        .where(
          and(
            eq(organizationMemberships.userId, userId),
            eq(organizationMemberships.status, 'active')
          )
        );

      const duplicateOrg = existingOwnedOrgs.find(
        (existing) => normalizeOrgNameForComparison(existing.name) === normalizedTargetName
      );
      if (duplicateOrg) {
        throw new AppSecurityError(
          409,
          'DUPLICATE_ORGANIZATION',
          `An organization named "${duplicateOrg.name}" already exists in your account. Switch to the existing workspace or choose a distinct business name.`
        );
      }

      const [freePlan] = await tx
        .select()
        .from(saasPlans)
        .where(eq(saasPlans.key, 'free'))
        .limit(1);

      let trialPlan: typeof saasPlans.$inferSelect | undefined;
      if (validated.startTrial) {
        [trialPlan] = await tx
          .select()
          .from(saasPlans)
          .where(and(eq(saasPlans.key, 'starter'), eq(saasPlans.isActive, true)))
          .limit(1);
      }

      const chosenPlan = validated.startTrial && trialPlan ? trialPlan : freePlan;
      const defaultPlanName = chosenPlan ? chosenPlan.name : validated.startTrial ? 'Starter' : 'Free';
      const defaultCurrency = chosenPlan ? chosenPlan.currency : validated.currency || 'INR';
      const now = new Date();
      const trialDays = resolveDefaultTrialDays();
      const periodEnd = new Date(now);
      if (validated.startTrial) {
        periodEnd.setDate(periodEnd.getDate() + trialDays);
      } else {
        periodEnd.setFullYear(periodEnd.getFullYear() + 1);
      }

      const cleanSlug =
        validated.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48) +
        '-' +
        randomUUID().replace(/-/g, '').slice(0, 12);

      const [org] = await tx
        .insert(organizations)
        .values({
          name: validated.name,
          slug: cleanSlug,
          industry: validated.industry,
          currency: validated.currency,
          timezone: validated.timezone,
          tier: defaultPlanName,
          businessAddress: validated.businessAddress || '',
          taxId: validated.taxId || '',
        })
        .returning();

      // Safe idempotent membership insert preventing duplicate owner memberships
      await tx
        .insert(organizationMemberships)
        .values({
          organizationId: org.id,
          userId,
          role: 'owner',
          status: 'active',
        })
        .onConflictDoNothing();

      const permissionRows = buildDefaultPermissionRows(org.id);
      await tx
        .insert(rolesPermissions)
        .values(permissionRows)
        .onConflictDoNothing();

      // Persist optional business contact & address profile atomically
      if (
        validated.contactEmail ||
        validated.contactPhone ||
        validated.businessAddress ||
        validated.taxId
      ) {
        await tx
          .insert(organizationBillingProfiles)
          .values({
            organizationId: org.id,
            legalBusinessName: validated.name,
            billingEmail: validated.contactEmail || userEmail,
            billingPhone: validated.contactPhone || '',
            gstin: validated.taxId || '',
            addressLine1: validated.businessAddress || '',
          })
          .onConflictDoUpdate({
            target: organizationBillingProfiles.organizationId,
            set: {
              legalBusinessName: validated.name,
              billingEmail: validated.contactEmail || userEmail,
              billingPhone: validated.contactPhone || '',
              gstin: validated.taxId || '',
              addressLine1: validated.businessAddress || '',
              updatedAt: now,
            },
          });
      }

      await tx
        .insert(subscriptions)
        .values({
          organizationId: org.id,
          planId: chosenPlan ? chosenPlan.id : null,
          planName: defaultPlanName,
          billingCycle: validated.startTrial ? 'monthly' : 'annual',
          status: validated.startTrial ? 'trialing' : 'active',
          amount: '0.00',
          currency: defaultCurrency,
          trialStart: validated.startTrial ? now : null,
          trialEnd: validated.startTrial ? periodEnd : null,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          renewsAt: periodEnd.toISOString(),
        })
        .onConflictDoUpdate({
          target: subscriptions.organizationId,
          set: {
            planId: chosenPlan ? chosenPlan.id : null,
            planName: defaultPlanName,
            status: validated.startTrial ? 'trialing' : 'active',
            amount: '0.00',
            trialStart: validated.startTrial ? now : null,
            trialEnd: validated.startTrial ? periodEnd : null,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            renewsAt: periodEnd.toISOString(),
            updatedAt: now,
          },
        });

      await tx.insert(notifications).values({
        organizationId: org.id,
        userId,
        title: validated.startTrial
          ? `Workspace Provisioned (${trialDays}-Day Beta Trial)`
          : 'Workspace Provisioned',
        message: validated.startTrial
          ? `${org.name} is isolated and active on a ${trialDays}-day free trial with role-based access controls enabled.`
          : `${org.name} is isolated and ready with role-based access controls enabled.`,
        isRead: false,
      });

      await tx.insert(auditLogs).values({
        organizationId: org.id,
        actorUserId: userId,
        actorEmail: userEmail,
        action: 'WORKSPACE_CREATED',
        entityType: 'organization',
        entityId: String(org.id),
        metadataJson: JSON.stringify({
          name: org.name,
          currency: org.currency,
          industry: org.industry,
          tier: org.tier,
        }),
      });

      return org;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Database transaction failed in createOrganizationForUser:', error);
    throw new Error('Failed to create organization workspace.', { cause: error });
  }
}

export async function getUserOrganizations(userId: number) {
  try {
    // Only return active memberships
    const rows = await db
      .select({
        membershipId: organizationMemberships.id,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        joinedAt: organizationMemberships.joinedAt,
        organization: organizations,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizationMemberships.organizationId, organizations.id)
      )
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.status, 'active')
        )
      );

    return rows;
  } catch (error) {
    console.error('Database query failed in getUserOrganizations:', error);
    throw new Error('Failed to load user workspaces.', { cause: error });
  }
}

async function verifyMembershipAndEffectiveRole(
  userId: number,
  organizationId: number,
  devRequestedRoleSimulation?: string
): Promise<
  | {
      allowed: false;
      statusCode: number;
      reason: string;
    }
  | {
      allowed: true;
      userRecord: typeof users.$inferSelect;
      effectiveRole: RoleType;
      actualRole: RoleType;
    }
> {
  const [userRecord] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId));

  if (!userRecord) {
    return {
      allowed: false,
      statusCode: 401,
      reason: 'Authenticated user record does not exist.',
    };
  }

  // Phase 9 Security Hardening: Enforce User Suspension
  if (userRecord.isSuspended) {
    logSecurityEvent({
      event: 'SUSPENDED_USER_ACCESS_BLOCKED',
      actorUid: userRecord.uid,
      actorEmail: userRecord.email,
      organizationId,
      details: `Access blocked for suspended user #${userId}: ${userRecord.suspendedReason || 'Administrative suspension'}`,
    });
    return {
      allowed: false,
      statusCode: 403,
      reason: `Account suspended: ${userRecord.suspendedReason || 'Your user account has been suspended by platform administration.'}`,
    };
  }

  // Phase 9 Security Hardening: Enforce Organization Suspension
  const [orgRecord] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId));

  if (!orgRecord) {
    return {
      allowed: false,
      statusCode: 404,
      reason: 'Organization does not exist.',
    };
  }

  if (orgRecord.isSuspended) {
    logSecurityEvent({
      event: 'SUSPENDED_ORGANIZATION_ACCESS_BLOCKED',
      actorUid: userRecord.uid,
      actorEmail: userRecord.email,
      organizationId,
      details: `Access blocked to suspended organization #${organizationId}: ${orgRecord.suspendedReason || 'Administrative suspension'}`,
    });
    return {
      allowed: false,
      statusCode: 403,
      reason: `Organization suspended: ${orgRecord.suspendedReason || 'This organization workspace has been suspended by platform administration.'}`,
    };
  }

  const memberships = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.organizationId, organizationId)
      )
    );

  if (memberships.length === 0) {
    logSecurityEvent({
      event: 'CROSS_TENANT_ACCESS_DENIED',
      actorUid: userRecord.uid,
      actorEmail: userRecord.email,
      organizationId,
      details: `User #${userId} attempted to access organization #${organizationId} without membership.`,
    });
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Cross-tenant access denied: User is not a member of this organization.',
    };
  }

  const membership = memberships[0];

  // Critical Security Requirement #6: Verify membership status is 'active'
  if (membership.status !== 'active') {
    logSecurityEvent({
      event: 'INACTIVE_MEMBERSHIP_REJECTED',
      actorUid: userRecord.uid,
      actorEmail: userRecord.email,
      organizationId,
      details: `Rejected access for user #${userId} with membership status '${membership.status}'.`,
    });
    return {
      allowed: false,
      statusCode: 403,
      reason: `Organization membership is '${membership.status}'. Active membership is required.`,
    };
  }

  const actualRole = (membership.role as RoleType) || 'employee';
  let effectiveRole: RoleType = actualRole;

  // Critical Security Requirement #3, #4, #5:
  // Never allow role elevation. Only allow downward role simulation when explicitly enabled in development.
  if (devRequestedRoleSimulation) {
    if (!isDevRoleSimulationEnabled()) {
      logSecurityEvent({
        event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
        actorUid: userRecord.uid,
        actorEmail: userRecord.email,
        organizationId,
        details: `Rejected role simulation ('${devRequestedRoleSimulation}') outside development simulation mode.`,
      });
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Role simulation is disabled in this environment.',
      };
    }

    const simRole = devRequestedRoleSimulation as RoleType;
    const actualRank = ROLE_HIERARCHY[actualRole] || 1;
    const requestedRank = ROLE_HIERARCHY[simRole] || 1;

    if (requestedRank > actualRank) {
      logSecurityEvent({
        event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
        actorUid: userRecord.uid,
        actorEmail: userRecord.email,
        organizationId,
        details: `Blocked attempt by '${actualRole}' to elevate to '${simRole}'.`,
      });
      return {
        allowed: false,
        statusCode: 403,
        reason: `Privilege elevation denied: Role '${actualRole.toUpperCase()}' cannot elevate to '${simRole.toUpperCase()}'.`,
      };
    }

    effectiveRole = simRole;
  }

  return {
    allowed: true,
    userRecord,
    effectiveRole,
    actualRole,
  };
}

export async function verifyTenantAccess(
  userId: number,
  organizationId: number,
  moduleKey: string,
  requiredAction: 'view' | 'create' | 'edit' | 'delete' = 'view',
  devRequestedRoleSimulation?: string
): Promise<{
  allowed: boolean;
  statusCode: number;
  role?: RoleType;
  actualRole?: RoleType;
  reason?: string;
}> {
  try {
    const authCtx = await verifyMembershipAndEffectiveRole(
      userId,
      organizationId,
      devRequestedRoleSimulation
    );
    if (!authCtx.allowed) {
      return authCtx;
    }

    const { userRecord, effectiveRole, actualRole } = authCtx;

    // Production Safety: Ensure Super Admin functionality cannot be accessed by normal workspace owners or employees
    if (moduleKey === 'super-admin') {
      if (!userRecord.isSuperAdmin) {
        logSecurityEvent({
          event: 'SUPER_ADMIN_ACCESS_DENIED',
          actorUid: userRecord.uid,
          actorEmail: userRecord.email,
          organizationId,
          details: `Blocked access to Super Admin Console by non-super-admin user #${userId} (org role: ${actualRole}).`,
        });
        return {
          allowed: false,
          statusCode: 403,
          reason:
            'Super Admin Console access denied: Requires platform-level Super Admin authorization.',
        };
      }
      return {
        allowed: true,
        statusCode: 200,
        role: effectiveRole,
        actualRole,
      };
    }

    const perms = await db
      .select()
      .from(rolesPermissions)
      .where(
        and(
          eq(rolesPermissions.organizationId, organizationId),
          eq(rolesPermissions.role, effectiveRole),
          eq(rolesPermissions.moduleKey, moduleKey)
        )
      );

    if (perms.length === 0) {
      if (effectiveRole === 'owner') {
        return { allowed: true, statusCode: 200, role: effectiveRole, actualRole };
      }
      return {
        allowed: false,
        statusCode: 403,
        reason: `Role '${effectiveRole}' does not have configured permissions for module '${moduleKey}'.`,
      };
    }

    const perm = perms[0];
    const allowed =
      requiredAction === 'view'
        ? perm.canView
        : requiredAction === 'create'
        ? perm.canCreate
        : requiredAction === 'edit'
        ? perm.canEdit
        : perm.canDelete;

    if (!allowed) {
      return {
        allowed: false,
        statusCode: 403,
        reason: `Insufficient permissions: Role '${effectiveRole.toUpperCase()}' cannot perform '${requiredAction}' on '${moduleKey}'.`,
      };
    }

    return { allowed: true, statusCode: 200, role: effectiveRole, actualRole };
  } catch (error) {
    console.error('Database query failed in verifyTenantAccess:', error);
    throw new Error('Authorization verification failed.', { cause: error });
  }
}

/**
 * Resolves the effective `canView` boolean map across all workspace modules in a single
 * membership check + single `roles_permissions` query for AI tools, analytics, and multi-module routes.
 */
export async function resolveUserPermissionsMap(
  userId: number,
  organizationId: number,
  moduleKeys: readonly string[],
  devRequestedRoleSimulation?: string
): Promise<{
  allowed: boolean;
  statusCode: number;
  reason?: string;
  role?: RoleType;
  actualRole?: RoleType;
  isSuperAdmin?: boolean;
  moduleViewMap: Record<string, boolean>;
}> {
  try {
    const authCtx = await verifyMembershipAndEffectiveRole(
      userId,
      organizationId,
      devRequestedRoleSimulation
    );
    if (!authCtx.allowed) {
      return {
        allowed: false,
        statusCode: authCtx.statusCode,
        reason: authCtx.reason,
        moduleViewMap: {},
      };
    }

    const { userRecord, effectiveRole, actualRole } = authCtx;
    const rows = await db
      .select({
        moduleKey: rolesPermissions.moduleKey,
        canView: rolesPermissions.canView,
      })
      .from(rolesPermissions)
      .where(
        and(
          eq(rolesPermissions.organizationId, organizationId),
          eq(rolesPermissions.role, effectiveRole)
        )
      );

    const rowMap = new Map<string, boolean>();
    for (const r of rows) {
      rowMap.set(r.moduleKey, r.canView === true);
    }

    const moduleViewMap: Record<string, boolean> = {};
    for (const modKey of moduleKeys) {
      if (modKey === 'super-admin') {
        moduleViewMap[modKey] = Boolean(userRecord.isSuperAdmin);
      } else if (rowMap.has(modKey)) {
        moduleViewMap[modKey] = rowMap.get(modKey) === true;
      } else {
        moduleViewMap[modKey] = effectiveRole === 'owner';
      }
    }

    return {
      allowed: true,
      statusCode: 200,
      role: effectiveRole,
      actualRole,
      isSuperAdmin: Boolean(userRecord.isSuperAdmin),
      moduleViewMap,
    };
  } catch (error) {
    console.error('Database query failed in resolveUserPermissionsMap:', error);
    throw new Error('Authorization permission map resolution failed.', { cause: error });
  }
}

export async function getWorkspaceBundle(
  organizationId: number,
  options?: { actorUserId?: number | null; _retriedSchemaReconcile?: boolean }
): Promise<any> {
  const actorUserId =
    options?.actorUserId !== undefined &&
    options?.actorUserId !== null &&
    Number.isSafeInteger(Number(options.actorUserId)) &&
    Number(options.actorUserId) > 0
      ? Number(options.actorUserId)
      : null;

  await ensureAdditiveSchemaReconciled();

  try {
    const [
      orgRows,
      customerRows,
      leadRows,
      productRows,
      warehouseRows,
      warehouseStockRows,
      inventoryTxRows,
      supplierRows,
      purchaseOrderRows,
      purchaseOrderItemRows,
      goodsReceiptRows,
      purchaseReturnRows,
      supplierPaymentRows,
      orderRows,
      orderItemRows,
      quotationRows,
      quotationItemRows,
      invoiceRows,
      invoiceItemRows,
      paymentRows,
      incomeRows,
      expenseRows,
      employeeRows,
      departmentRows,
      employeeDocRows,
      shiftRows,
      attendanceRows,
      attendanceBreakRows,
      leaveTypeRows,
      leaveAppRows,
      holidayRows,
      projectRows,
      projectMemberRows,
      taskRows,
      taskCommentRows,
      taskAttachmentRows,
      taskDependencyRows,
      campaignRows,
      workflowRows,
      notificationRows,
      subscriptionRows,
      auditRows,
      permissionRows,
      membershipRows,
      invitationRows,
      aiConversationsRows,
      businessInsightsRows,
      savedReportsRows,
      marketingSegmentRows,
      whatsappAccountRows,
      whatsappTemplateRows,
      conversationRows,
      messageRows,
      consentRows,
      emailTemplateRows,
      notificationPrefRows,
      stockTransferRows,
      stockTransferItemRows,
    ] = await Promise.all([
      db.select().from(organizations).where(eq(organizations.id, organizationId)),
      db
        .select()
        .from(customers)
        .where(eq(customers.organizationId, organizationId))
        .orderBy(desc(customers.createdAt)),
      db
        .select()
        .from(leads)
        .where(eq(leads.organizationId, organizationId))
        .orderBy(desc(leads.createdAt)),
      db
        .select()
        .from(products)
        .where(eq(products.organizationId, organizationId))
        .orderBy(desc(products.createdAt)),
      db
        .select()
        .from(warehouses)
        .where(eq(warehouses.organizationId, organizationId))
        .orderBy(desc(warehouses.createdAt)),
      db
        .select()
        .from(warehouseStock)
        .where(eq(warehouseStock.organizationId, organizationId)),
      db
        .select()
        .from(inventoryTransactions)
        .where(eq(inventoryTransactions.organizationId, organizationId))
        .orderBy(desc(inventoryTransactions.createdAt))
        .limit(500),
      db
        .select()
        .from(suppliers)
        .where(eq(suppliers.organizationId, organizationId))
        .orderBy(desc(suppliers.createdAt)),
      db
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.organizationId, organizationId))
        .orderBy(desc(purchaseOrders.createdAt)),
      db
        .select()
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.organizationId, organizationId)),
      db
        .select()
        .from(goodsReceipts)
        .where(eq(goodsReceipts.organizationId, organizationId))
        .orderBy(desc(goodsReceipts.receivedAt)),
      db
        .select()
        .from(purchaseReturns)
        .where(eq(purchaseReturns.organizationId, organizationId))
        .orderBy(desc(purchaseReturns.createdAt)),
      db
        .select()
        .from(supplierPayments)
        .where(eq(supplierPayments.organizationId, organizationId))
        .orderBy(desc(supplierPayments.paidAt)),
      db
        .select()
        .from(orders)
        .where(eq(orders.organizationId, organizationId))
        .orderBy(desc(orders.createdAt)),
      db
        .select()
        .from(orderItems)
        .where(eq(orderItems.organizationId, organizationId)),
      db
        .select()
        .from(quotations)
        .where(eq(quotations.organizationId, organizationId))
        .orderBy(desc(quotations.createdAt)),
      db
        .select()
        .from(quotationItems)
        .where(eq(quotationItems.organizationId, organizationId)),
      db
        .select()
        .from(invoices)
        .where(eq(invoices.organizationId, organizationId))
        .orderBy(desc(invoices.createdAt)),
      db
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.organizationId, organizationId)),
      db
        .select()
        .from(payments)
        .where(eq(payments.organizationId, organizationId))
        .orderBy(desc(payments.paidAt)),
      db
        .select()
        .from(incomes)
        .where(eq(incomes.organizationId, organizationId))
        .orderBy(desc(incomes.createdAt)),
      db
        .select()
        .from(expenses)
        .where(eq(expenses.organizationId, organizationId))
        .orderBy(desc(expenses.incurredAt)),
      db
        .select()
        .from(employees)
        .where(eq(employees.organizationId, organizationId)),
      db
        .select()
        .from(departments)
        .where(eq(departments.organizationId, organizationId)),
      db
        .select()
        .from(employeeDocuments)
        .where(eq(employeeDocuments.organizationId, organizationId)),
      db
        .select()
        .from(shifts)
        .where(eq(shifts.organizationId, organizationId)),
      db
        .select()
        .from(attendance)
        .where(eq(attendance.organizationId, organizationId)),
      db
        .select({
          id: attendanceBreaks.id,
          attendanceId: attendanceBreaks.attendanceId,
          startTime: attendanceBreaks.startTime,
          endTime: attendanceBreaks.endTime,
          durationMinutes: attendanceBreaks.durationMinutes,
          type: attendanceBreaks.type,
        })
        .from(attendanceBreaks)
        .innerJoin(attendance, eq(attendanceBreaks.attendanceId, attendance.id))
        .where(eq(attendance.organizationId, organizationId)),
      db
        .select()
        .from(leaveTypes)
        .where(eq(leaveTypes.organizationId, organizationId)),
      db
        .select()
        .from(leaveApplications)
        .where(eq(leaveApplications.organizationId, organizationId)),
      db
        .select()
        .from(holidays)
        .where(eq(holidays.organizationId, organizationId)),
      db
        .select()
        .from(projects)
        .where(eq(projects.organizationId, organizationId))
        .orderBy(desc(projects.createdAt)),
      db
        .select({
          id: projectMembers.id,
          projectId: projectMembers.projectId,
          employeeId: projectMembers.employeeId,
          role: projectMembers.role,
        })
        .from(projectMembers)
        .innerJoin(projects, eq(projectMembers.projectId, projects.id))
        .where(eq(projects.organizationId, organizationId)),
      db
        .select()
        .from(tasks)
        .where(eq(tasks.organizationId, organizationId))
        .limit(1000),
      db
        .select({
          id: taskComments.id,
          taskId: taskComments.taskId,
          employeeId: taskComments.employeeId,
          comment: taskComments.comment,
          createdAt: taskComments.createdAt,
        })
        .from(taskComments)
        .innerJoin(tasks, eq(taskComments.taskId, tasks.id))
        .where(eq(tasks.organizationId, organizationId)),
      db
        .select({
          id: taskAttachments.id,
          taskId: taskAttachments.taskId,
          name: taskAttachments.name,
          fileUrl: taskAttachments.fileUrl,
        })
        .from(taskAttachments)
        .innerJoin(tasks, eq(taskAttachments.taskId, tasks.id))
        .where(eq(tasks.organizationId, organizationId)),
      db
        .select({
          id: taskDependencies.id,
          taskId: taskDependencies.taskId,
          dependsOnTaskId: taskDependencies.dependsOnTaskId,
          type: taskDependencies.type,
        })
        .from(taskDependencies)
        .innerJoin(tasks, eq(taskDependencies.taskId, tasks.id))
        .where(eq(tasks.organizationId, organizationId)),
      db
        .select()
        .from(campaigns)
        .where(eq(campaigns.organizationId, organizationId))
        .orderBy(desc(campaigns.createdAt)),
      db
        .select()
        .from(automationWorkflows)
        .where(eq(automationWorkflows.organizationId, organizationId))
        .orderBy(desc(automationWorkflows.createdAt)),
      actorUserId
        ? db
            .select()
            .from(notifications)
            .where(
              and(
                eq(notifications.organizationId, organizationId),
                or(eq(notifications.userId, actorUserId), isNull(notifications.userId))
              )
            )
            .orderBy(desc(notifications.createdAt))
        : Promise.resolve([]),
      db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, organizationId)),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, organizationId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(80),
      db
        .select()
        .from(rolesPermissions)
        .where(eq(rolesPermissions.organizationId, organizationId)),
      db
        .select({
          id: organizationMemberships.id,
          role: organizationMemberships.role,
          status: organizationMemberships.status,
          joinedAt: organizationMemberships.joinedAt,
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(eq(organizationMemberships.organizationId, organizationId)),
      db
        .select({
          id: organizationInvitations.id,
          organizationId: organizationInvitations.organizationId,
          email: organizationInvitations.email,
          role: organizationInvitations.role,
          status: organizationInvitations.status,
          invitedByEmail: organizationInvitations.invitedByEmail,
          expiresAt: organizationInvitations.expiresAt,
          createdAt: organizationInvitations.createdAt,
        })
        .from(organizationInvitations)
        .where(eq(organizationInvitations.organizationId, organizationId)),
      actorUserId
        ? db
            .select({
              id: aiConversations.id,
              organizationId: aiConversations.organizationId,
              userId: aiConversations.userId,
              title: aiConversations.title,
              createdAt: aiConversations.createdAt,
              updatedAt: aiConversations.updatedAt,
            })
            .from(aiConversations)
            .where(
              and(
                eq(aiConversations.organizationId, organizationId),
                eq(aiConversations.userId, actorUserId)
              )
            )
            .orderBy(desc(aiConversations.createdAt))
        : Promise.resolve([]),
      db
        .select()
        .from(businessInsights)
        .where(eq(businessInsights.organizationId, organizationId))
        .orderBy(desc(businessInsights.createdAt)),
      db
        .select()
        .from(savedReports)
        .where(eq(savedReports.organizationId, organizationId))
        .orderBy(desc(savedReports.createdAt)),
      db
        .select()
        .from(marketingSegments)
        .where(eq(marketingSegments.organizationId, organizationId)),
      db
        .select({
          id: whatsappAccounts.id,
          organizationId: whatsappAccounts.organizationId,
          phoneNumberId: whatsappAccounts.phoneNumberId,
          wabaId: whatsappAccounts.wabaId,
          status: whatsappAccounts.status,
          healthStatus: whatsappAccounts.healthStatus,
          createdAt: whatsappAccounts.createdAt,
          updatedAt: whatsappAccounts.updatedAt,
        })
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.organizationId, organizationId)),
      db
        .select({
          whatsapp_templates: {
            id: whatsappTemplates.id,
            whatsappAccountId: whatsappTemplates.whatsappAccountId,
            templateName: whatsappTemplates.templateName,
            category: whatsappTemplates.category,
            language: whatsappTemplates.language,
            status: whatsappTemplates.status,
            componentsJson: whatsappTemplates.componentsJson,
            createdAt: whatsappTemplates.createdAt,
          },
          whatsapp_accounts: {
            id: whatsappAccounts.id,
            organizationId: whatsappAccounts.organizationId,
            phoneNumberId: whatsappAccounts.phoneNumberId,
            wabaId: whatsappAccounts.wabaId,
            status: whatsappAccounts.status,
            healthStatus: whatsappAccounts.healthStatus,
            createdAt: whatsappAccounts.createdAt,
            updatedAt: whatsappAccounts.updatedAt,
          },
        })
        .from(whatsappTemplates)
        .innerJoin(whatsappAccounts, eq(whatsappTemplates.whatsappAccountId, whatsappAccounts.id))
        .where(eq(whatsappAccounts.organizationId, organizationId)),
      db
        .select()
        .from(conversations)
        .where(eq(conversations.organizationId, organizationId))
        .orderBy(desc(conversations.lastMessageAt)),
      db
        .select()
        .from(conversationMessages)
        .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
        .where(eq(conversations.organizationId, organizationId))
        .orderBy(desc(conversationMessages.createdAt)),
      db
        .select()
        .from(contactConsents)
        .where(eq(contactConsents.organizationId, organizationId)),
      db
        .select()
        .from(emailTemplates)
        .where(eq(emailTemplates.organizationId, organizationId)),
      actorUserId
        ? db
            .select()
            .from(notificationPreferences)
            .where(
              and(
                eq(notificationPreferences.organizationId, organizationId),
                eq(notificationPreferences.userId, actorUserId)
              )
            )
        : Promise.resolve([]),
      db
        .select()
        .from(stockTransfers)
        .where(eq(stockTransfers.organizationId, organizationId))
        .orderBy(desc(stockTransfers.createdAt)),
      db
        .select()
        .from(stockTransferItems)
        .where(eq(stockTransferItems.organizationId, organizationId)),
    ]);

    return {
      organization: orgRows[0] || null,
      customers: customerRows,
      leads: leadRows,
      products: productRows,
      warehouses: warehouseRows,
      warehouseStock: warehouseStockRows,
      stockTransfers: stockTransferRows,
      stockTransferItems: stockTransferItemRows,
      inventoryTransactions: inventoryTxRows,
      suppliers: supplierRows,
      purchaseOrders: purchaseOrderRows,
      purchaseOrderItems: purchaseOrderItemRows,
      goodsReceipts: goodsReceiptRows,
      purchaseReturns: purchaseReturnRows,
      supplierPayments: supplierPaymentRows,
      orders: orderRows,
      orderItems: orderItemRows,
      quotations: quotationRows,
      quotationItems: quotationItemRows,
      invoices: invoiceRows,
      invoiceItems: invoiceItemRows,
      payments: paymentRows,
      incomes: incomeRows,
      expenses: expenseRows,
      employees: employeeRows,
      departments: departmentRows,
      employeeDocuments: employeeDocRows,
      shifts: shiftRows,
      attendance: attendanceRows,
      attendanceBreaks: attendanceBreakRows,
      leaveTypes: leaveTypeRows,
      leaveApplications: leaveAppRows,
      holidays: holidayRows,
      projects: projectRows,
      projectMembers: projectMemberRows,
      tasks: taskRows,
      taskComments: taskCommentRows,
      taskAttachments: taskAttachmentRows,
      taskDependencies: taskDependencyRows,
      campaigns: campaignRows,
      automationWorkflows: workflowRows,
      notifications: notificationRows,
      subscriptions: subscriptionRows,
      auditLogs: auditRows,
      permissions: permissionRows,
      members: membershipRows,
      invitations: invitationRows,
      aiConversations: aiConversationsRows,
      businessInsights: businessInsightsRows,
      savedReports: savedReportsRows,
      marketingSegments: marketingSegmentRows,
      whatsappAccounts: whatsappAccountRows,
      whatsappTemplates: whatsappTemplateRows,
      conversations: conversationRows,
      messages: messageRows,
      contactConsents: consentRows,
      emailTemplates: emailTemplateRows,
      notificationPreferences: notificationPrefRows,
    };
  } catch (error: any) {
    const pgCode = String(error?.code || error?.cause?.code || '');
    const msg = String(error?.message || error?.cause?.message || '');
    if (
      !options?._retriedSchemaReconcile &&
      (pgCode === '42703' || pgCode === '42P01' || /column .* does not exist|relation .* does not exist/i.test(msg))
    ) {
      await ensureAdditiveSchemaReconciled({ force: true });
      return getWorkspaceBundle(organizationId, {
        ...options,
        _retriedSchemaReconcile: true,
      });
    }
    console.error('Database query failed in getWorkspaceBundle:', error);
    throw new Error('Failed to load workspace data bundle.', { cause: error });
  }
}

async function verifyFk(
  tx: any,
  table: any,
  foreignKeyId: number | null | undefined,
  organizationId: number,
  entityName: string,
  actorEmail: string
) {
  if (foreignKeyId === null || foreignKeyId === undefined) return;
  const rows = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, foreignKeyId), eq(table.organizationId, organizationId)));
  if (rows.length === 0) {
    logSecurityEvent({
      event: 'CROSS_TENANT_REFERENCE_BLOCKED',
      actorEmail,
      organizationId,
      details: `Blocked creation referencing foreign ${entityName} #${foreignKeyId} outside organization #${organizationId}.`,
    });
    throw new AppSecurityError(
      403,
      'CROSS_TENANT_REFERENCE',
      `Cross-tenant reference blocked: Referenced ${entityName} does not belong to this organization.`
    );
  }
}

/**
 * Critical Security Requirement #8 & #9:
 * Prevents cross-tenant foreign key references and wraps multi-step inserts in a database transaction.
 */
export async function createWorkspaceRecord(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  entityType: string,
  rawPayload: Record<string, any>
) {
  const validated = validateRecordPayload(entityType, rawPayload) as Record<string, any>;
  delete validated.organizationId;
  delete validated.orgId;

  if (entityType === 'product') {
    return await upsertProductWorkflow(organizationId, actorUserId, actorEmail, rawPayload);
  }

  if (entityType === 'invitation') {
    await ensureDefaultSaaSPlansSeeded();
  }

  try {
    return await db.transaction(async (tx) => {
      let created: any = null;

      if (entityType === 'customer') {
        const existingCustomer = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(
            and(
              eq(customers.organizationId, organizationId),
              eq(customers.email, validated.email)
            )
          )
          .limit(1);
        if (existingCustomer.length > 0) {
          throw new AppSecurityError(
            409,
            'DUPLICATE_CUSTOMER',
            `A customer with email '${validated.email}' already exists in this organization.`
          );
        }

        const [row] = await tx
          .insert(customers)
          .values({
            organizationId,
            name: validated.name,
            email: validated.email,
            phone: validated.phone,
            company: validated.company,
            status: validated.status,
            lifetimeValue: validated.lifetimeValue,
          })
          .returning();
        created = row;
      } else if (entityType === 'lead') {
        const [row] = await tx
          .insert(leads)
          .values({
            organizationId,
            title: validated.title,
            contactName: validated.contactName,
            email: validated.email,
            source: validated.source,
            stage: validated.stage,
            estimatedValue: validated.estimatedValue,
          })
          .returning();
        created = row;
      } else if (entityType === 'order') {
        await verifyFk(tx, customers, validated.customerId, organizationId, 'customer', actorEmail);

        const [row] = await tx
          .insert(orders)
          .values({
            organizationId,
            customerId: validated.customerId,
            orderNumber: validated.orderNumber,
            customerName: validated.customerName,
            status: validated.status,
            totalAmount: validated.totalAmount,
          })
          .returning();
        created = row;
      } else if (entityType === 'invoice') {
        await verifyFk(tx, customers, validated.customerId, organizationId, 'customer', actorEmail);
        await verifyFk(tx, orders, validated.orderId, organizationId, 'order', actorEmail);
        await verifyFk(tx, quotations, validated.quotationId, organizationId, 'quotation', actorEmail);

        const isPaid = validated.status === 'paid';
        const [row] = await tx
          .insert(invoices)
          .values({
            organizationId,
            customerId: validated.customerId,
            orderId: validated.orderId,
            quotationId: validated.quotationId,
            invoiceNumber: validated.invoiceNumber,
            clientName: validated.clientName,
            status: validated.status,
            dueDate: validated.dueDate,
            subtotalAmount: validated.totalAmount,
            totalAmount: validated.totalAmount,
            amountPaid: isPaid ? validated.totalAmount : '0.00',
            balanceDue: isPaid ? '0.00' : validated.totalAmount,
          })
          .returning();
        created = row;

        let createdPaymentRow: typeof payments.$inferSelect | null = null;
        if (isPaid) {
          const [paidRow] = await tx
            .insert(payments)
            .values({
              organizationId,
              invoiceId: row.id,
              amount: validated.totalAmount,
              method: 'Wire / ACH',
            })
            .returning();
          createdPaymentRow = paidRow ?? null;
        }

        if (['issued', 'sent', 'paid'].includes(row.status)) {
          await publishBusinessEvent({
            organizationId,
            eventType: 'invoice.issued',
            sourceId: String(row.id),
            idempotencySalt: 'issued',
            tx,
            executeImmediately: false,
            payload: {
              entityType: 'invoice',
              id: row.id,
              invoiceId: row.id,
              invoiceNumber: row.invoiceNumber,
              customerId: row.customerId ?? null,
              customerName: row.clientName,
              status: row.status,
              totalAmount: Number(row.totalAmount || 0),
              amountPaid: Number(row.amountPaid || 0),
              amountDue: Number(row.balanceDue || 0),
              dueDate: row.dueDate,
            },
          });
        }

        if (createdPaymentRow && Number(createdPaymentRow.amount || 0) > 0) {
          await publishBusinessEvent({
            organizationId,
            eventType: 'payment.received',
            sourceId: `inv-pay:${createdPaymentRow.id}`,
            idempotencySalt: 'recorded',
            tx,
            executeImmediately: false,
            payload: {
              entityType: 'payment',
              id: createdPaymentRow.id,
              paymentId: createdPaymentRow.id,
              invoiceId: row.id,
              invoiceNumber: row.invoiceNumber,
              customerId: row.customerId ?? null,
              customerName: row.clientName,
              amount: Number(createdPaymentRow.amount || 0),
              method: createdPaymentRow.method,
              invoiceStatus: row.status,
              amountPaid: Number(row.amountPaid || 0),
              amountDue: Number(row.balanceDue || 0),
              source: 'invoice_immediate_paid',
            },
          });
        }
      } else if (entityType === 'expense') {
        const [row] = await tx
          .insert(expenses)
          .values({
            organizationId,
            category: validated.category,
            vendor: validated.vendor,
            amount: validated.amount,
            status: validated.status,
          })
          .returning();
        created = row;
      } else if (entityType === 'employee') {
        await verifyFk(tx, departments, validated.departmentId, organizationId, 'department', actorEmail);
        await verifyFk(tx, employees, validated.reportingManagerId, organizationId, 'reporting manager', actorEmail);
        await verifyFk(tx, shifts, validated.shiftId, organizationId, 'shift', actorEmail);

        const existingEmployee = await tx
          .select({ id: employees.id })
          .from(employees)
          .where(
            and(
              eq(employees.organizationId, organizationId),
              eq(employees.employeeCode, validated.employeeCode)
            )
          )
          .limit(1);
        if (existingEmployee.length > 0) {
          throw new AppSecurityError(
            409,
            'DUPLICATE_EMPLOYEE_CODE',
            `An employee with code '${validated.employeeCode}' already exists in this organization.`
          );
        }

        let departmentName: string | null = null;
        if (validated.departmentId !== null && validated.departmentId !== undefined) {
          const [dept] = await tx
            .select({ name: departments.name })
            .from(departments)
            .where(and(eq(departments.id, validated.departmentId), eq(departments.organizationId, organizationId)));
          departmentName = dept?.name ?? null;
        }

        const [row] = await tx
          .insert(employees)
          .values({
            organizationId,
            employeeCode: validated.employeeCode,
            fullName: validated.fullName,
            email: validated.email,
            phone: validated.phone,
            departmentId: validated.departmentId,
            designation: validated.designation,
            reportingManagerId: validated.reportingManagerId,
            shiftId: validated.shiftId,
            employmentType: validated.employmentType,
            workLocation: validated.workLocation,
            joiningDate: validated.joiningDate,
            status: validated.status,
            salary: validated.salary,
          })
          .returning();
        created = row;

        await publishBusinessEvent({
          organizationId,
          eventType: 'employee.created',
          sourceId: String(row.id),
          idempotencySalt: 'created',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'employee',
            id: row.id,
            employeeId: row.id,
            employeeCode: row.employeeCode,
            name: row.fullName,
            departmentId: row.departmentId ?? null,
            department: departmentName,
            designation: row.designation,
            employmentType: row.employmentType,
            status: row.status,
            joiningDate: row.joiningDate,
          },
        });
      } else if (entityType === 'department') {
        await verifyFk(tx, employees, validated.managerId, organizationId, 'department manager', actorEmail);

        const [row] = await tx
          .insert(departments)
          .values({
            organizationId,
            name: validated.name,
            description: validated.description,
            managerId: validated.managerId,
          })
          .returning();
        created = row;
      } else if (entityType === 'shift') {
        const [row] = await tx
          .insert(shifts)
          .values({
            organizationId,
            name: validated.name,
            startTime: validated.startTime,
            endTime: validated.endTime,
            gracePeriodMinutes: validated.gracePeriodMinutes,
            workDaysJson: validated.workDaysJson,
          })
          .returning();
        created = row;
      } else if (entityType === 'project') {
        await verifyFk(tx, employees, validated.ownerId, organizationId, 'project owner', actorEmail);

        const [row] = await tx
          .insert(projects)
          .values({
            organizationId,
            name: validated.name,
            description: validated.description,
            clientName: validated.clientName,
            ownerId: validated.ownerId,
            status: validated.status,
            priority: validated.priority,
            budget: validated.budget,
            startDate: validated.startDate,
            dueDate: validated.dueDate,
          })
          .returning();
        created = row;
      } else if (entityType === 'task') {
        await verifyFk(tx, projects, validated.projectId, organizationId, 'project', actorEmail);
        await verifyFk(tx, employees, validated.assigneeId, organizationId, 'assignee employee', actorEmail);

        let projectName: string | null = null;
        if (validated.projectId !== null && validated.projectId !== undefined) {
          const [proj] = await tx
            .select({ name: projects.name })
            .from(projects)
            .where(and(eq(projects.id, validated.projectId), eq(projects.organizationId, organizationId)));
          projectName = proj?.name ?? null;
        }

        const [row] = await tx
          .insert(tasks)
          .values({
            organizationId,
            projectId: validated.projectId,
            title: validated.title,
            description: validated.description,
            assigneeId: validated.assigneeId,
            assigneeName: validated.assigneeName,
            priority: validated.priority,
            status: validated.status,
            dueDate: validated.dueDate,
            estimatedMinutes: validated.estimatedMinutes,
          })
          .returning();
        created = row;

        await publishBusinessEvent({
          organizationId,
          eventType: 'task.created',
          sourceId: String(row.id),
          idempotencySalt: 'created',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'task',
            id: row.id,
            taskId: row.id,
            title: row.title,
            projectId: row.projectId ?? null,
            projectName,
            status: row.status,
            priority: row.priority,
            assigneeId: row.assigneeId ?? null,
            assigneeName: row.assigneeName ?? null,
            dueDate: row.dueDate ?? null,
          },
        });
      } else if (entityType === 'holiday') {
        const [row] = await tx
          .insert(holidays)
          .values({
            organizationId,
            name: validated.name,
            date: validated.date,
            isOptional: validated.isOptional,
          })
          .returning();
        created = row;
      } else if (entityType === 'leave_type') {
        const [row] = await tx
          .insert(leaveTypes)
          .values({
            organizationId,
            name: validated.name,
            description: validated.description,
            annualLimit: validated.annualLimit,
            isPaid: validated.isPaid,
          })
          .returning();
        created = row;
      } else if (entityType === 'leave_application') {
        await verifyFk(tx, employees, validated.employeeId, organizationId, 'employee', actorEmail);
        await verifyFk(tx, leaveTypes, validated.leaveTypeId, organizationId, 'leave type', actorEmail);

        await tx.execute(
          sql`SELECT id FROM employees WHERE id = ${validated.employeeId} AND organization_id = ${organizationId} FOR UPDATE`
        );

        const parsedRange = parseAndValidateLeaveDatesStrict(validated.startDate, validated.endDate);
        const [empShiftRow] = await tx
          .select({ shiftId: employees.shiftId })
          .from(employees)
          .where(and(eq(employees.id, validated.employeeId), eq(employees.organizationId, organizationId)));
        const orgShifts = await tx
          .select({ id: shifts.id, name: shifts.name, workDaysJson: shifts.workDaysJson })
          .from(shifts)
          .where(eq(shifts.organizationId, organizationId));
        const assignedShift = empShiftRow?.shiftId
          ? orgShifts.find((s) => s.id === empShiftRow.shiftId) || null
          : null;
        const orgHolidays = await tx
          .select({ id: holidays.id, name: holidays.name, date: holidays.date, isOptional: holidays.isOptional })
          .from(holidays)
          .where(eq(holidays.organizationId, organizationId));
        const eligibility = resolveEligibleLeaveDates({
          startDate: parsedRange.startDate,
          endDate: parsedRange.endDate,
          shifts: orgShifts,
          holidays: orgHolidays,
          assignedShift,
        });
        if (eligibility.eligibleDates.length === 0) {
          throw new AppSecurityError(
            400,
            'NO_ELIGIBLE_LEAVE_DAYS',
            'Requested leave range contains only holidays or weekly off days.'
          );
        }

        const overlapping = await tx
          .select({ id: leaveApplications.id })
          .from(leaveApplications)
          .where(
            and(
              eq(leaveApplications.organizationId, organizationId),
              eq(leaveApplications.employeeId, validated.employeeId),
              inArray(leaveApplications.status, ['pending', 'approved']),
              sql`${leaveApplications.startDate} <= ${parsedRange.endDate} AND ${leaveApplications.endDate} >= ${parsedRange.startDate}`
            )
          );
        if (overlapping.length > 0) {
          throw new AppSecurityError(
            400,
            'LEAVE_OVERLAP',
            'Leave application overlaps with an existing pending or approved leave request.'
          );
        }

        const [row] = await tx
          .insert(leaveApplications)
          .values({
            organizationId,
            employeeId: validated.employeeId,
            leaveTypeId: validated.leaveTypeId,
            startDate: parsedRange.startDate,
            endDate: parsedRange.endDate,
            totalDays: eligibility.eligibleDates.length,
            reason: validated.reason,
            status: 'pending',
          })
          .returning();
        created = row;
      } else if (entityType === 'invitation') {
        await tx.execute(
          sql`SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE`
        );

        const existingActiveOrPending = await (async () => {
          const existingMemberRows = await tx
            .select({ status: organizationMemberships.status })
            .from(organizationMemberships)
            .innerJoin(users, eq(organizationMemberships.userId, users.id))
            .where(
              and(
                eq(organizationMemberships.organizationId, organizationId),
                sql`lower(${users.email}) = ${validated.email}`
              )
            );
          if (existingMemberRows.some((m) => m.status === 'active')) return true;
          const nowTs = new Date();
          const existingInvites = await tx
            .select({ expiresAt: organizationInvitations.expiresAt })
            .from(organizationInvitations)
            .where(
              and(
                eq(organizationInvitations.organizationId, organizationId),
                sql`lower(${organizationInvitations.email}) = ${validated.email}`,
                eq(organizationInvitations.status, 'pending')
              )
            );
          return existingInvites.some((inv) => inv.expiresAt && new Date(inv.expiresAt) > nowTs);
        })();

        // Enforce seat quota when reserving a net-new seat (status/subscription checks always run)
        const quotaCheck = await checkFeatureEntitlementAndQuota(
          organizationId,
          'basic',
          existingActiveOrPending ? undefined : 'team_members',
          { executor: tx, skipSeed: true }
        );
        if (!quotaCheck.allowed) {
          throw new AppSecurityError(
            403,
            quotaCheck.code || 'QUOTA_EXCEEDED',
            quotaCheck.message || 'Team seat quota exceeded for the current subscription plan.'
          );
        }

        const crypto = await import('crypto');
        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7); // 7 days expiry

        const [row] = await tx
          .insert(organizationInvitations)
          .values({
            organizationId,
            email: validated.email,
            role: validated.role,
            token,
            invitedByEmail: actorEmail,
            expiresAt,
            status: 'pending',
          })
          .returning();
        created = row;
      }

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: `${entityType.toUpperCase()}_CREATED`,
        entityType,
        entityId: String(created.id),
        metadataJson: JSON.stringify(validated),
      });

      return created;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Database transaction failed in createWorkspaceRecord:', error);
    throw new Error(`Failed to create ${entityType} record in workspace.`, {
      cause: error,
    });
  }
}

export async function updateOrganizationSettings(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  rawUpdates: Record<string, any>
) {
  const validatedUpdates = validateOrgSettingsInput(rawUpdates);

  try {
    return await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(organizations)
        .set({
          ...(validatedUpdates.name ? { name: validatedUpdates.name } : {}),
          ...(validatedUpdates.industry ? { industry: validatedUpdates.industry } : {}),
          ...(validatedUpdates.currency ? { currency: validatedUpdates.currency } : {}),
          ...(validatedUpdates.timezone ? { timezone: validatedUpdates.timezone } : {}),
          ...(validatedUpdates.businessAddress !== undefined
            ? { businessAddress: validatedUpdates.businessAddress }
            : {}),
          ...(validatedUpdates.taxId !== undefined ? { taxId: validatedUpdates.taxId } : {}),
          ...(validatedUpdates.logoUrl !== undefined ? { logoUrl: validatedUpdates.logoUrl } : {}),
          ...(validatedUpdates.defaultTaxRate !== undefined
            ? { defaultTaxRate: validatedUpdates.defaultTaxRate }
            : {}),
          ...(validatedUpdates.allowNegativeStock !== undefined
            ? { allowNegativeStock: validatedUpdates.allowNegativeStock }
            : {}),
          ...(validatedUpdates.costingMethod !== undefined
            ? { costingMethod: validatedUpdates.costingMethod }
            : {}),
        })
        .where(eq(organizations.id, organizationId))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'ORGANIZATION_SETTINGS_UPDATED',
        actionCategory: 'admin',
        entityType: 'organization',
        entityId: String(organizationId),
        description: 'Updated organization settings and operational configuration.',
        newValues: validatedUpdates,
        metadataJson: JSON.stringify(validatedUpdates),
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Database transaction failed in updateOrganizationSettings:', error);
    throw new Error('Failed to update organization settings.', { cause: error });
  }
}

const CONFIGURABLE_WORKSPACE_ROLES = ['admin', 'manager', 'employee'] as const;
const CONFIGURABLE_MODULE_KEYS = DEFAULT_MODULES.filter((m) => m !== 'super-admin');

export async function updateRoleModulePermissions(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  input: {
    role: string;
    moduleKey: string;
    canView?: boolean;
    canCreate?: boolean;
    canEdit?: boolean;
    canDelete?: boolean;
  }
) {
  const normalizedRole = String(input.role || '').trim().toLowerCase();
  const normalizedModuleKey = String(input.moduleKey || '').trim().toLowerCase();

  if (normalizedRole === 'owner') {
    throw new AppSecurityError(
      400,
      'OWNER_ROLE_PROTECTED',
      'Workspace Owner always retains full immutable access across all modules to prevent lockout.'
    );
  }
  if (!(CONFIGURABLE_WORKSPACE_ROLES as readonly string[]).includes(normalizedRole)) {
    throw new AppSecurityError(
      400,
      'INVALID_TARGET_ROLE',
      'Role must be one of: admin, manager, employee.'
    );
  }
  if (!CONFIGURABLE_MODULE_KEYS.includes(normalizedModuleKey)) {
    throw new AppSecurityError(
      400,
      'INVALID_MODULE_KEY',
      `Invalid or non-configurable module key: ${normalizedModuleKey}.`
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(rolesPermissions)
        .where(
          and(
            eq(rolesPermissions.organizationId, organizationId),
            eq(rolesPermissions.role, normalizedRole),
            eq(rolesPermissions.moduleKey, normalizedModuleKey)
          )
        );

      const existing = existingRows[0];
      const defaultRow = buildDefaultPermissionRows(organizationId).find(
        (r) => r.role === normalizedRole && r.moduleKey === normalizedModuleKey
      );

      let nextView =
        input.canView !== undefined
          ? Boolean(input.canView)
          : Boolean(existing?.canView ?? defaultRow?.canView ?? false);
      let nextCreate =
        input.canCreate !== undefined
          ? Boolean(input.canCreate)
          : Boolean(existing?.canCreate ?? defaultRow?.canCreate ?? false);
      let nextEdit =
        input.canEdit !== undefined
          ? Boolean(input.canEdit)
          : Boolean(existing?.canEdit ?? defaultRow?.canEdit ?? false);
      let nextDelete =
        input.canDelete !== undefined
          ? Boolean(input.canDelete)
          : Boolean(existing?.canDelete ?? defaultRow?.canDelete ?? false);

      // If view was explicitly disabled, revoke create/edit/delete for that module
      if (input.canView === false) {
        nextView = false;
        nextCreate = false;
        nextEdit = false;
        nextDelete = false;
      } else if (nextCreate || nextEdit || nextDelete) {
        // Any mutation capability requires view permission
        nextView = true;
      }

      if (existing) {
        await tx
          .update(rolesPermissions)
          .set({
            canView: nextView,
            canCreate: nextCreate,
            canEdit: nextEdit,
            canDelete: nextDelete,
          })
          .where(eq(rolesPermissions.id, existing.id));
      } else {
        await tx.insert(rolesPermissions).values({
          organizationId,
          role: normalizedRole,
          moduleKey: normalizedModuleKey,
          canView: nextView,
          canCreate: nextCreate,
          canEdit: nextEdit,
          canDelete: nextDelete,
        });
      }

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'ROLE_PERMISSIONS_UPDATED',
        actionCategory: 'admin',
        entityType: 'role_permission',
        entityId: `${normalizedRole}:${normalizedModuleKey}`,
        description: `Updated ${normalizedRole.toUpperCase()} permissions for module "${normalizedModuleKey}".`,
        newValues: {
          role: normalizedRole,
          moduleKey: normalizedModuleKey,
          canView: nextView,
          canCreate: nextCreate,
          canEdit: nextEdit,
          canDelete: nextDelete,
        },
        metadataJson: JSON.stringify({
          role: normalizedRole,
          moduleKey: normalizedModuleKey,
          canView: nextView,
          canCreate: nextCreate,
          canEdit: nextEdit,
          canDelete: nextDelete,
        }),
      });

      const updatedPermissions = await tx
        .select()
        .from(rolesPermissions)
        .where(eq(rolesPermissions.organizationId, organizationId));

      return {
        updated: {
          role: normalizedRole,
          moduleKey: normalizedModuleKey,
          canView: nextView,
          canCreate: nextCreate,
          canEdit: nextEdit,
          canDelete: nextDelete,
        },
        permissions: updatedPermissions,
      };
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Database transaction failed in updateRoleModulePermissions:', error);
    throw new Error('Failed to update role module permissions.', { cause: error });
  }
}

export async function resetRoleModulePermissionsToDefault(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  targetRole?: string
) {
  const normalizedRole = targetRole ? String(targetRole).trim().toLowerCase() : null;
  if (
    normalizedRole &&
    !(CONFIGURABLE_WORKSPACE_ROLES as readonly string[]).includes(normalizedRole)
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_TARGET_ROLE',
      'Target role to reset must be admin, manager, or employee.'
    );
  }

  const defaults = buildDefaultPermissionRows(organizationId).filter((r) =>
    normalizedRole
      ? r.role === normalizedRole
      : (CONFIGURABLE_WORKSPACE_ROLES as readonly string[]).includes(r.role)
  );

  try {
    return await db.transaction(async (tx) => {
      for (const row of defaults) {
        const existingRows = await tx
          .select()
          .from(rolesPermissions)
          .where(
            and(
              eq(rolesPermissions.organizationId, organizationId),
              eq(rolesPermissions.role, row.role),
              eq(rolesPermissions.moduleKey, row.moduleKey)
            )
          );
        if (existingRows[0]) {
          await tx
            .update(rolesPermissions)
            .set({
              canView: row.canView,
              canCreate: row.canCreate,
              canEdit: row.canEdit,
              canDelete: row.canDelete,
            })
            .where(eq(rolesPermissions.id, existingRows[0].id));
        } else {
          await tx.insert(rolesPermissions).values(row);
        }
      }

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'ROLE_PERMISSIONS_RESET',
        actionCategory: 'admin',
        entityType: 'role_permission',
        entityId: normalizedRole || 'all_roles',
        description: normalizedRole
          ? `Reset ${normalizedRole.toUpperCase()} module permissions to factory defaults.`
          : 'Reset all workspace role module permissions to factory defaults.',
        metadataJson: JSON.stringify({ targetRole: normalizedRole || 'all' }),
      });

      const updatedPermissions = await tx
        .select()
        .from(rolesPermissions)
        .where(eq(rolesPermissions.organizationId, organizationId));

      return {
        resetRole: normalizedRole || 'all',
        permissions: updatedPermissions,
      };
    });
  } catch (error) {
    if (error instanceof AppSecurityError) throw error;
    console.error('Database transaction failed in resetRoleModulePermissionsToDefault:', error);
    throw new Error('Failed to reset role module permissions.', { cause: error });
  }
}

export interface AccountDeletionRequestRecord {
  requestId: string;
  userId: number;
  userEmail: string;
  organizationId: number | null;
  status: 'pending_review';
  reason: string;
  scope: 'account_and_personal_data' | 'organization_and_account';
  estimatedReviewDays: number;
  retentionNotice: string;
  requestedAt: string;
}

export async function requestAccountDeletionWorkflow(
  userId: number,
  userEmail: string,
  params: {
    reason?: string;
    scope?: 'account_and_personal_data' | 'organization_and_account';
    organizationId?: number | null;
  } = {}
): Promise<AccountDeletionRequestRecord> {
  const { createAccountDeletionRequestWorkflow } = await import('./accountDeletionWorkflows.ts');
  const created = await createAccountDeletionRequestWorkflow(userId, userEmail, params);
  return {
    ...created,
    status: 'pending_review',
  };
}

export async function getAccountDeletionRequestsForUser(
  userId: number
): Promise<AccountDeletionRequestRecord[]> {
  const { listUserAccountDeletionRequestsWorkflow } = await import('./accountDeletionWorkflows.ts');
  const rows = await listUserAccountDeletionRequestsWorkflow(userId);
  return rows.map((row) => ({
    ...row,
    status: row.status as any,
  }));
}



