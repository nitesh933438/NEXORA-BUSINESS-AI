import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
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
import { AppSecurityError, validateOrganizationInput, validateOrgSettingsInput, validateRecordPayload } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { isDevRoleSimulationEnabled } from '../middleware/auth.ts';
import { ensureDefaultSaaSPlansSeeded } from './phase8BillingWorkflows.ts';
import { upsertProductWorkflow } from './phase3Workflows.ts';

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

export async function getOrCreateUser(uid: string, email: string, fullName?: string) {
  try {
    const cleanEmail = (email || 'user@nexora-os.io').trim().toLowerCase();
    const cleanName = (fullName || cleanEmail.split('@')[0] || 'Workspace User').trim();

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        fullName: cleanName,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          lastLoginAt: new Date(),
          ...(fullName ? { fullName: cleanName } : {}),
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

export async function createOrganizationForUser(
  userId: number,
  userEmail: string,
  rawInput: {
    name: string;
    industry?: string;
    currency?: string;
    timezone?: string;
    tier?: string;
  }
) {
  const validated = validateOrganizationInput(rawInput);

  try {
    await ensureDefaultSaaSPlansSeeded();

    return await db.transaction(async (tx) => {
      const [freePlan] = await tx
        .select()
        .from(saasPlans)
        .where(eq(saasPlans.key, 'free'))
        .limit(1);

      const defaultPlanName = freePlan ? freePlan.name : 'Free';
      const defaultCurrency = freePlan ? freePlan.currency : 'INR';
      const now = new Date();
      const renewsDate = new Date(now);
      renewsDate.setFullYear(renewsDate.getFullYear() + 1);

      const cleanSlug =
        validated.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 48) +
        '-' +
        Math.floor(10000 + Math.random() * 90000);

      const [org] = await tx
        .insert(organizations)
        .values({
          name: validated.name,
          slug: cleanSlug,
          industry: validated.industry,
          currency: validated.currency,
          timezone: validated.timezone,
          tier: defaultPlanName,
        })
        .returning();

      await tx.insert(organizationMemberships).values({
        organizationId: org.id,
        userId,
        role: 'owner',
        status: 'active',
      });

      const permissionRows = buildDefaultPermissionRows(org.id);
      await tx
        .insert(rolesPermissions)
        .values(permissionRows)
        .onConflictDoNothing();

      await tx
        .insert(subscriptions)
        .values({
          organizationId: org.id,
          planId: freePlan ? freePlan.id : null,
          planName: defaultPlanName,
          billingCycle: 'annual',
          status: 'active',
          amount: '0.00',
          currency: defaultCurrency,
          currentPeriodStart: now,
          currentPeriodEnd: renewsDate,
          renewsAt: renewsDate.toISOString(),
        })
        .onConflictDoUpdate({
          target: subscriptions.organizationId,
          set: {
            planId: freePlan ? freePlan.id : null,
            planName: defaultPlanName,
            status: 'active',
            amount: '0.00',
            updatedAt: now,
          },
        });

      await tx.insert(notifications).values({
        organizationId: org.id,
        userId,
        title: 'Workspace Provisioned',
        message: `${org.name} is isolated and ready with role-based access controls enabled.`,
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

export async function getWorkspaceBundle(organizationId: number) {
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
      db
        .select()
        .from(notifications)
        .where(eq(notifications.organizationId, organizationId))
        .orderBy(desc(notifications.createdAt)),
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
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.organizationId, organizationId)),
      db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.organizationId, organizationId))
        .orderBy(desc(aiConversations.createdAt)),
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
        .select()
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.organizationId, organizationId)),
      db
        .select()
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
      db
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.organizationId, organizationId)),
    ]);

    return {
      organization: orgRows[0] || null,
      customers: customerRows,
      leads: leadRows,
      products: productRows,
      warehouses: warehouseRows,
      warehouseStock: warehouseStockRows,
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
  } catch (error) {
    console.error('Database query failed in getWorkspaceBundle:', error);
    throw new Error('Failed to load workspace data bundle.', { cause: error });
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

  if (entityType === 'product') {
    return await upsertProductWorkflow(organizationId, actorUserId, actorEmail, rawPayload);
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
        // Verify customerId belongs to the exact same organizationId
        if (validated.customerId !== null) {
          const custRows = await tx
            .select({ id: customers.id })
            .from(customers)
            .where(
              and(
                eq(customers.id, validated.customerId),
                eq(customers.organizationId, organizationId)
              )
            );
          if (custRows.length === 0) {
            logSecurityEvent({
              event: 'CROSS_TENANT_REFERENCE_BLOCKED',
              actorEmail,
              organizationId,
              details: `Blocked order creation referencing foreign customerId #${validated.customerId} outside organization #${organizationId}.`,
            });
            throw new AppSecurityError(
              403,
              'CROSS_TENANT_REFERENCE',
              'Cross-tenant reference blocked: Customer does not belong to this organization.'
            );
          }
        }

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
        // Verify customerId belongs to the same organizationId
        if (validated.customerId !== null) {
          const custRows = await tx
            .select({ id: customers.id })
            .from(customers)
            .where(
              and(
                eq(customers.id, validated.customerId),
                eq(customers.organizationId, organizationId)
              )
            );
          if (custRows.length === 0) {
            logSecurityEvent({
              event: 'CROSS_TENANT_REFERENCE_BLOCKED',
              actorEmail,
              organizationId,
              details: `Blocked invoice creation referencing foreign customerId #${validated.customerId} outside organization #${organizationId}.`,
            });
            throw new AppSecurityError(
              403,
              'CROSS_TENANT_REFERENCE',
              'Cross-tenant reference blocked: Customer does not belong to this organization.'
            );
          }
        }

        // Verify orderId belongs to the same organizationId
        if (validated.orderId !== null) {
          const ordRows = await tx
            .select({ id: orders.id })
            .from(orders)
            .where(
              and(
                eq(orders.id, validated.orderId),
                eq(orders.organizationId, organizationId)
              )
            );
          if (ordRows.length === 0) {
            logSecurityEvent({
              event: 'CROSS_TENANT_REFERENCE_BLOCKED',
              actorEmail,
              organizationId,
              details: `Blocked invoice creation referencing foreign orderId #${validated.orderId} outside organization #${organizationId}.`,
            });
            throw new AppSecurityError(
              403,
              'CROSS_TENANT_REFERENCE',
              'Cross-tenant reference blocked: Order does not belong to this organization.'
            );
          }
        }

        const [row] = await tx
          .insert(invoices)
          .values({
            organizationId,
            customerId: validated.customerId,
            orderId: validated.orderId,
            invoiceNumber: validated.invoiceNumber,
            clientName: validated.clientName,
            status: validated.status,
            dueDate: validated.dueDate,
            totalAmount: validated.totalAmount,
          })
          .returning();
        created = row;

        if (validated.status === 'paid') {
          await tx.insert(payments).values({
            organizationId,
            invoiceId: row.id,
            amount: validated.totalAmount,
            method: 'Wire / ACH',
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
            employmentType: validated.employmentType,
            workLocation: validated.workLocation,
            joiningDate: validated.joiningDate,
            status: validated.status,
            salary: validated.salary,
          })
          .returning();
        created = row;
      } else if (entityType === 'department') {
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
        // Verify projectId belongs to the same organizationId
        if (validated.projectId !== null) {
          const projRows = await tx
            .select({ id: projects.id })
            .from(projects)
            .where(
              and(
                eq(projects.id, validated.projectId),
                eq(projects.organizationId, organizationId)
              )
            );
          if (projRows.length === 0) {
            logSecurityEvent({
              event: 'CROSS_TENANT_REFERENCE_BLOCKED',
              actorEmail,
              organizationId,
              details: `Blocked task creation referencing foreign projectId #${validated.projectId} outside organization #${organizationId}.`,
            });
            throw new AppSecurityError(
              403,
              'CROSS_TENANT_REFERENCE',
              'Cross-tenant reference blocked: Project does not belong to this organization.'
            );
          }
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
        const [row] = await tx
          .insert(leaveApplications)
          .values({
            organizationId,
            employeeId: validated.employeeId,
            leaveTypeId: validated.leaveTypeId,
            startDate: validated.startDate,
            endDate: validated.endDate,
            totalDays: validated.totalDays,
            reason: validated.reason,
            status: validated.status,
          })
          .returning();
        created = row;
      } else if (entityType === 'invitation') {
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
        entityType: 'organization',
        entityId: String(organizationId),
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
