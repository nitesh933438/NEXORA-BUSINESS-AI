import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import {
  buildCsvDocument,
  escapeCsvCell,
  getUtf8ByteLength,
  MAX_CSV_BYTES,
  sanitizeCsvCell,
} from './csv.ts';
import { classifyNotificationCategory } from './notificationsModule.ts';

export { buildCsvDocument, escapeCsvCell, getUtf8ByteLength, MAX_CSV_BYTES, sanitizeCsvCell };

export const CRM_CUSTOMER_STATUSES = [
  'active',
  'onboarding',
  'churn_risk',
  'archived',
] as const;

export type CustomerStatus = (typeof CRM_CUSTOMER_STATUSES)[number];

export const LEAD_PIPELINE_STAGES = [
  { id: 'new', label: 'New Inquiry' },
  { id: 'qualified', label: 'Qualified' },
  { id: 'proposal', label: 'Proposal Sent' },
  { id: 'negotiation', label: 'Negotiation' },
  { id: 'won', label: 'Won / Converted' },
  { id: 'lost', label: 'Closed Lost' },
] as const;

export type LeadStageId = (typeof LEAD_PIPELINE_STAGES)[number]['id'];

export const LEAD_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type LeadPriorityId = (typeof LEAD_PRIORITIES)[number];

export interface ModulePermissionSet {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface CrmPermissionsState {
  crm: ModulePermissionSet;
  leads: ModulePermissionSet;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function toCents(val: number | string | null | undefined): number {
  const num = typeof val === 'number' ? val : Number(val ?? 0);
  if (!Number.isFinite(num) || Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function getTodayIsoDate(nowMs = Date.now(), timeZone?: string | null): string {
  const cleanTz = typeof timeZone === 'string' ? timeZone.trim() : '';
  const date = new Date(nowMs);
  if (cleanTz) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: cleanTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(date);
      const year = parts.find((p) => p.type === 'year')?.value;
      const month = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (year && month && day) {
        return `${year}-${month}-${day}`;
      }
    } catch {
      // Invalid IANA timezone string: fall back safely to UTC
    }
  }
  return date.toISOString().slice(0, 10);
}

export function addDaysToIsoDate(isoDate: string, daysAhead: number): string {
  const safeDays = Number.isFinite(daysAhead) ? Math.trunc(daysAhead) : 0;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO calendar date format: '${isoDate}'. Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Invalid ISO calendar date: '${isoDate}'.`);
  }

  const baseCheck = new Date(Date.UTC(year, month - 1, day));
  if (year >= 0 && year < 100) {
    baseCheck.setUTCFullYear(year);
  }
  if (
    baseCheck.getUTCFullYear() !== year ||
    baseCheck.getUTCMonth() !== month - 1 ||
    baseCheck.getUTCDate() !== day
  ) {
    throw new Error(`Impossible ISO calendar date: '${isoDate}'.`);
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day + safeDays));
  if (year >= 0 && year < 100) {
    utcDate.setUTCFullYear(year);
  }
  return utcDate.toISOString().slice(0, 10);
}

export function getFutureIsoDate(
  daysAhead: number,
  nowMs = Date.now(),
  timeZone?: string | null
): string {
  const todayIso = getTodayIsoDate(nowMs, timeZone);
  return addDaysToIsoDate(todayIso, daysAhead);
}

export function canConvertLeadToCustomer(
  permissions: Pick<CrmPermissionsState, 'crm' | 'leads'> | null | undefined
): boolean {
  if (!permissions) return false;
  return Boolean(permissions.leads?.canEdit && permissions.crm?.canCreate);
}

const DENY_ALL_PERMISSIONS: ModulePermissionSet = {
  canView: false,
  canCreate: false,
  canEdit: false,
  canDelete: false,
};

const ALLOW_ALL_PERMISSIONS: ModulePermissionSet = {
  canView: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
};

function parseValidPermissionRow(row: any): ModulePermissionSet {
  if (!row || typeof row !== 'object') {
    return { ...DENY_ALL_PERMISSIONS };
  }
  if (typeof row.canView !== 'boolean') {
    return { ...DENY_ALL_PERMISSIONS };
  }
  return {
    canView: row.canView === true,
    canCreate: row.canCreate === true,
    canEdit: row.canEdit === true,
    canDelete: row.canDelete === true,
  };
}

/**
 * Resolves effective permissions for CRM and Leads from the workspace bundle's
 * PostgreSQL `roles_permissions` table. Fails closed for non-owner roles when
 * permission rows are missing, empty, or malformed, matching server `verifyTenantAccess`.
 */
export function resolveCrmPermissions(
  bundle: Pick<WorkspaceBundle, 'permissions'> | null | undefined,
  effectiveRole: RoleType,
  options?: { isSuperAdmin?: boolean }
): CrmPermissionsState {
  if (options?.isSuperAdmin) {
    return {
      crm: { ...ALLOW_ALL_PERMISSIONS },
      leads: { ...ALLOW_ALL_PERMISSIONS },
    };
  }

  const permsList = Array.isArray(bundle?.permissions) ? bundle!.permissions : [];
  if (permsList.length === 0) {
    if (effectiveRole === 'owner') {
      return {
        crm: { ...ALLOW_ALL_PERMISSIONS },
        leads: { ...ALLOW_ALL_PERMISSIONS },
      };
    }
    return {
      crm: { ...DENY_ALL_PERMISSIONS },
      leads: { ...DENY_ALL_PERMISSIONS },
    };
  }

  const crmRow = permsList.find(
    (p: any) => p && typeof p === 'object' && p.role === effectiveRole && p.moduleKey === 'crm'
  );
  const leadsRow = permsList.find(
    (p: any) => p && typeof p === 'object' && p.role === effectiveRole && p.moduleKey === 'leads'
  );

  return {
    crm: crmRow
      ? parseValidPermissionRow(crmRow)
      : effectiveRole === 'owner'
        ? { ...ALLOW_ALL_PERMISSIONS }
        : { ...DENY_ALL_PERMISSIONS },
    leads: leadsRow
      ? parseValidPermissionRow(leadsRow)
      : effectiveRole === 'owner'
        ? { ...ALLOW_ALL_PERMISSIONS }
        : { ...DENY_ALL_PERMISSIONS },
  };
}

const CRM_SENSITIVE_METADATA_KEYS = new Set([
  'name',
  'email',
  'phone',
  'company',
  'address',
  'taxid',
  'gstin',
  'notes',
  'customerid',
  'customername',
  'customeremail',
  'customerphone',
  'customercompany',
  'lifetimevalue',
]);

const LEAD_SENSITIVE_METADATA_KEYS = new Set([
  'title',
  'contactname',
  'email',
  'phone',
  'company',
  'stage',
  'priority',
  'estimatedvalue',
  'assignedto',
  'assignedtoname',
  'assignedemployeeid',
  'notes',
  'leadid',
  'leadtitle',
  'leademail',
  'newstage',
  'assigneename',
]);

function isCustomerAuditEntry(log: any): boolean {
  const entityType = String(log?.entityType || '')
    .trim()
    .toLowerCase();
  if (entityType === 'customer' || entityType === 'customers' || entityType === 'crm') {
    return true;
  }
  const action = String(log?.action || '')
    .trim()
    .toUpperCase();
  return (
    action.startsWith('CUSTOMER_') ||
    action.startsWith('CUSTOMERS_') ||
    action.startsWith('CRM_')
  );
}

function isLeadAuditEntry(log: any): boolean {
  const entityType = String(log?.entityType || '')
    .trim()
    .toLowerCase();
  if (entityType === 'lead' || entityType === 'leads') {
    return true;
  }
  const action = String(log?.action || '')
    .trim()
    .toUpperCase();
  return action.startsWith('LEAD_') || action.startsWith('LEADS_');
}

function redactCrossModuleAuditMetadata(
  log: any,
  canViewCrm: boolean,
  canViewLeads: boolean
): any {
  const rawMeta = log?.metadataJson;
  if (rawMeta === null || rawMeta === undefined || rawMeta === '') {
    return log;
  }

  const isLeadConversion =
    String(log?.action || '')
      .trim()
      .toUpperCase() === 'LEAD_CONVERTED_TO_CUSTOMER';

  let parsed: any = null;
  if (typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    parsed = rawMeta;
  } else if (typeof rawMeta === 'string') {
    try {
      const candidate = JSON.parse(rawMeta);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate;
      }
    } catch {
      if (isLeadConversion && (!canViewCrm || !canViewLeads)) {
        return { ...log, metadataJson: '{}' };
      }
      return log;
    }
  } else {
    if (isLeadConversion && (!canViewCrm || !canViewLeads)) {
      return { ...log, metadataJson: '{}' };
    }
    return log;
  }

  if (!parsed) {
    return isLeadConversion && (!canViewCrm || !canViewLeads)
      ? { ...log, metadataJson: '{}' }
      : log;
  }

  let changed = false;
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(parsed)) {
    const lk = k.toLowerCase();
    if (!canViewCrm && (CRM_SENSITIVE_METADATA_KEYS.has(lk) || lk.startsWith('customer'))) {
      changed = true;
      continue;
    }
    if (!canViewLeads && (LEAD_SENSITIVE_METADATA_KEYS.has(lk) || lk.startsWith('lead'))) {
      changed = true;
      continue;
    }
    cleaned[k] = v;
  }

  if (!changed) return log;
  return {
    ...log,
    metadataJson:
      typeof rawMeta === 'string' ? JSON.stringify(cleaned) : cleaned,
  };
}

const CONVERTED_LEAD_NOTE_REGEX = /Converted from Lead #\d+[^\r\n]*/gi;

export function sanitizeCustomerNotesForLeadAccess(
  notes: unknown,
  canViewLeads: boolean
): string | null {
  if (notes === null || notes === undefined) return null;
  const str = String(notes);
  if (!str) return null;
  if (canViewLeads) return str;
  if (!/\bConverted from Lead #\d+/i.test(str)) {
    return str;
  }
  const stripped = str
    .replace(CONVERTED_LEAD_NOTE_REGEX, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
  return stripped || null;
}

function resolveBundleModuleViewPermission(
  permsList: readonly any[],
  effectiveRole: RoleType,
  moduleKey: string,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  if (!Array.isArray(permsList) || permsList.length === 0) {
    return effectiveRole === 'owner';
  }
  const row = permsList.find(
    (p: any) => p && typeof p === 'object' && p.role === effectiveRole && p.moduleKey === moduleKey
  );
  if (!row) {
    return effectiveRole === 'owner';
  }
  return parseValidPermissionRow(row).canView;
}

const COMMERCIAL_SENSITIVE_META_KEYS = new Set([
  'clientname',
  'clientemail',
  'clientaddress',
  'clienttaxid',
  'customername',
  'customeremail',
  'customerid',
]);

function scrubCommercialAuditMetadata(
  log: any,
  canViewSalesOrders: boolean,
  canViewBilling: boolean,
  canViewCrm: boolean
): any {
  const entityType = String(log?.entityType || '').trim().toLowerCase();
  const action = String(log?.action || '').trim().toUpperCase();

  const isOrderLog = entityType === 'order' || entityType === 'orders' || action.startsWith('ORDER_');
  const isBillingLog =
    entityType === 'invoice' ||
    entityType === 'invoices' ||
    entityType === 'quotation' ||
    entityType === 'quotations' ||
    action.startsWith('INVOICE_') ||
    action.startsWith('QUOTATION_');

  if (!isOrderLog && !isBillingLog) return log;

  const stripClientFields = isOrderLog
    ? !canViewSalesOrders && !canViewCrm
    : !canViewBilling;
  const stripCustomerId = !canViewCrm;

  if (!stripClientFields && !stripCustomerId) return log;

  const rawMeta = log?.metadataJson;
  if (!rawMeta || typeof rawMeta !== 'string') return log;
  try {
    const parsed = JSON.parse(rawMeta);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return log;
    let changed = false;
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const lk = k.toLowerCase();
      if (stripCustomerId && lk === 'customerid') {
        changed = true;
        continue;
      }
      if (stripClientFields && COMMERCIAL_SENSITIVE_META_KEYS.has(lk)) {
        changed = true;
        continue;
      }
      cleaned[k] = v;
    }
    return changed ? { ...log, metadataJson: JSON.stringify(cleaned) } : log;
  } catch {
    return log;
  }
}

const INVENTORY_AUDIT_ENTITY_TYPES = new Set([
  'product',
  'products',
  'warehouse',
  'warehouses',
  'warehouse_transfer',
  'warehouse_stock',
  'inventory',
  'inventory_transaction',
  'supplier',
  'suppliers',
  'purchase_order',
  'purchase_orders',
  'goods_receipt',
  'purchase_return',
  'supplier_payment',
  'stock_transfer',
]);

function isInventoryAuditEntry(log: any): boolean {
  const entityType = String(log?.entityType || '')
    .trim()
    .toLowerCase();
  if (INVENTORY_AUDIT_ENTITY_TYPES.has(entityType)) {
    return true;
  }
  const action = String(log?.action || '')
    .trim()
    .toUpperCase();
  return (
    action.startsWith('PRODUCT_') ||
    action.startsWith('INVENTORY_') ||
    action.startsWith('STOCK_') ||
    action.startsWith('WAREHOUSE_') ||
    action.startsWith('SUPPLIER_') ||
    action.startsWith('PURCHASE_') ||
    action.startsWith('GOODS_RECEIPT_')
  );
}

export interface BundleFilterActorContext {
  userId?: number | null;
  userEmail?: string | null;
  organizationId?: number | null;
}

const ALWAYS_REDACTED_AUDIT_KEYS = new Set([
  'token',
  'invitationtoken',
  'invitetoken',
  'accesstoken',
  'accesstokenencrypted',
  'webhookverificationtoken',
  'webhooksecret',
  'appsecret',
  'encryptionkey',
  'secret',
  'password',
  'apikey',
  'privatekey',
]);

const HR_SENSITIVE_AUDIT_KEYS = new Set([
  'salary',
  'compensation',
  'emergencycontactjson',
  'emergencycontact',
  'bankaccount',
  'bankdetails',
  'ssn',
  'pan',
  'aadhaar',
]);

const HR_AUDIT_ENTITY_TYPES = new Set([
  'employee',
  'employees',
  'employee_document',
  'employee_documents',
  'department',
  'departments',
  'leave_application',
  'leave_applications',
  'leave_type',
  'shift',
  'holiday',
  'attendance',
  'payroll',
]);

const TEAM_INVITATION_AUDIT_ENTITY_TYPES = new Set([
  'invitation',
  'invitations',
  'organization_invitation',
  'organization_invitations',
  'membership',
  'memberships',
  'role',
  'roles',
  'roles_permissions',
]);

const WHATSAPP_AUDIT_ENTITY_TYPES = new Set([
  'whatsapp',
  'whatsapp_account',
  'whatsapp_accounts',
  'whatsapp_template',
  'whatsapp_templates',
  'conversation',
  'conversations',
  'conversation_message',
  'message',
]);

const MARKETING_AUDIT_ENTITY_TYPES = new Set([
  'campaign',
  'campaigns',
  'marketing_segment',
  'marketing_segments',
  'email_template',
  'email_templates',
]);

const AUTOMATION_AUDIT_ENTITY_TYPES = new Set([
  'automation',
  'automation_workflow',
  'automation_workflows',
  'workflow',
]);

const FINANCE_AUDIT_ENTITY_TYPES = new Set([
  'income',
  'incomes',
  'expense',
  'expenses',
]);

const SUBSCRIPTION_AUDIT_ENTITY_TYPES = new Set([
  'subscription',
  'subscriptions',
  'billing',
  'plan',
  'saas_plan',
  'refund',
]);

function isHrAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (HR_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return (
    action.startsWith('EMPLOYEE_') ||
    action.startsWith('DEPARTMENT_') ||
    action.startsWith('LEAVE_') ||
    action.startsWith('ATTENDANCE_') ||
    action.startsWith('PAYROLL_')
  );
}

function isTeamInvitationAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (TEAM_INVITATION_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return (
    action.includes('INVITATION') ||
    action.includes('MEMBER_') ||
    action.includes('ROLE_PERMISSION')
  );
}

function isWhatsappAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (WHATSAPP_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return action.includes('WHATSAPP') || action.startsWith('CONVERSATION_');
}

function isMarketingAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (MARKETING_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return action.startsWith('CAMPAIGN_') || action.includes('MARKETING');
}

function isAutomationAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (AUTOMATION_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return action.startsWith('WORKFLOW_') || action.startsWith('AUTOMATION_');
}

function isFinanceAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (FINANCE_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return action.startsWith('EXPENSE_') || action.startsWith('INCOME_');
}

function isSubscriptionAuditEntry(log: any): boolean {
  const et = String(log?.entityType || '').trim().toLowerCase();
  if (SUBSCRIPTION_AUDIT_ENTITY_TYPES.has(et)) return true;
  const action = String(log?.action || '').trim().toUpperCase();
  return (
    action.startsWith('SUBSCRIPTION_') ||
    action.startsWith('BILLING_') ||
    action.startsWith('PLAN_')
  );
}

function scrubRecursiveAuditObject(
  value: unknown,
  redactHrKeys: boolean,
  depth = 0
): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubRecursiveAuditObject(item, redactHrKeys, depth + 1));
  }
  if (typeof value !== 'object') return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const normalized = k.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ALWAYS_REDACTED_AUDIT_KEYS.has(normalized)) continue;
    if (redactHrKeys && HR_SENSITIVE_AUDIT_KEYS.has(normalized)) continue;
    out[k] = scrubRecursiveAuditObject(v, redactHrKeys, depth + 1);
  }
  return out;
}

function scrubSensitiveAuditMetadata(log: any, canViewFullHrProfiles: boolean): any {
  if (!log || typeof log !== 'object') return log;
  if (typeof log.metadataJson !== 'string' || !log.metadataJson.trim()) return log;
  try {
    const parsed = JSON.parse(log.metadataJson);
    const cleaned = scrubRecursiveAuditObject(parsed, !canViewFullHrProfiles);
    const nextJson = JSON.stringify(cleaned);
    return nextJson !== log.metadataJson ? { ...log, metadataJson: nextJson } : log;
  } catch {
    return { ...log, metadataJson: '{}' };
  }
}

function matchesExpectedOrganization(row: any, expectedOrgId: number | null): boolean {
  if (!expectedOrgId) return true;
  if (!row || typeof row !== 'object') return false;
  if (row.organizationId === undefined || row.organizationId === null) return true;
  return Number(row.organizationId) === expectedOrgId;
}

function sanitizeSafeInvitationRow(inv: any) {
  return {
    id: inv.id,
    organizationId: inv.organizationId,
    email: inv.email,
    role: inv.role,
    status: inv.status,
    invitedByEmail: inv.invitedByEmail,
    expiresAt: inv.expiresAt,
    createdAt: inv.createdAt,
  };
}

function sanitizeSafeWhatsAppAccountRow(acc: any) {
  if (!acc || typeof acc !== 'object') return null;
  return {
    id: acc.id,
    organizationId: acc.organizationId,
    phoneNumberId: acc.phoneNumberId ?? null,
    wabaId: acc.wabaId ?? null,
    status: acc.status ?? 'pending',
    healthStatus: acc.healthStatus ?? 'unknown',
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
  };
}

function sanitizeSafeWhatsAppTemplateEntry(entry: any) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.whatsapp_templates && typeof entry.whatsapp_templates === 'object') {
    const t = entry.whatsapp_templates;
    return {
      whatsapp_templates: {
        id: t.id,
        whatsappAccountId: t.whatsappAccountId,
        templateName: t.templateName,
        category: t.category ?? null,
        language: t.language ?? 'en_US',
        status: t.status ?? 'pending',
        componentsJson: t.componentsJson ?? '[]',
        createdAt: t.createdAt,
      },
      whatsapp_accounts: entry.whatsapp_accounts
        ? sanitizeSafeWhatsAppAccountRow(entry.whatsapp_accounts)
        : null,
    };
  }
  return {
    id: entry.id,
    whatsappAccountId: entry.whatsappAccountId,
    templateName: entry.templateName,
    category: entry.category ?? null,
    language: entry.language ?? 'en_US',
    status: entry.status ?? 'pending',
    componentsJson: entry.componentsJson ?? '[]',
    createdAt: entry.createdAt,
    ...(entry.account ? { account: sanitizeSafeWhatsAppAccountRow(entry.account) } : {}),
  };
}

function sanitizeDirectoryEmployeeRow(emp: any, isSelf: boolean) {
  return {
    id: emp.id,
    organizationId: emp.organizationId,
    userId: emp.userId ?? null,
    employeeCode: emp.employeeCode,
    fullName: emp.fullName,
    departmentId: emp.departmentId ?? null,
    designation: emp.designation,
    reportingManagerId: emp.reportingManagerId ?? null,
    status: emp.status,
    profileImageUrl: emp.profileImageUrl ?? null,
    ...(isSelf && emp.email ? { email: emp.email } : {}),
  };
}

function sanitizeSafeSubscriptionRow(sub: any) {
  if (!sub || typeof sub !== 'object') return sub;
  const {
    providerSubscriptionId: _providerSubId,
    providerCustomerId: _providerCustId,
    ...safeSub
  } = sub;
  return safeSub;
}

/**
 * Enforces module-level, ownership-level, and field-level privacy & tenant isolation across a workspace bundle:
 * - Enforces tenant scoping against expectedOrgId.
 * - Never exposes raw invitation tokens (`invitations[*].token`) and restricts invitations to authorized Owners/Admins.
 * - Never exposes WhatsApp secrets (`accessTokenEncrypted`, `webhookVerificationToken`) in top-level or nested template joins.
 * - Enforces HR field-level privacy: strips `salary`, `emergencyContactJson`, private contact fields, and `employeeDocuments`
 *   for non-privileged/unauthorized roles, and scopes employee attendance/leave records to self.
 * - Enforces strict personal ownership on `aiConversations`, personal `notifications`, and `notificationPreferences`
 *   (including for Super Admins so personal data ownership boundaries are never bypassed).
 * - Filters organization-wide notifications (`userId === null`) according to module view authorization.
 * - Redacts CRM, Leads, Inventory, Finance, Marketing, Automation, Billing, Team, WhatsApp, and Audit Log data
 *   strictly by resolved server permissions.
 */
export function filterBundleByRolePermissions<T extends Record<string, any>>(
  bundle: T,
  effectiveRole: RoleType,
  isSuperAdmin = false,
  actorContext?: BundleFilterActorContext
): T {
  const permsList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
  const perms = resolveCrmPermissions(bundle as any, effectiveRole, { isSuperAdmin });
  const canViewCrm = perms.crm.canView;
  const canViewLeads = perms.leads.canView;
  const canViewInventory = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'products-inventory',
    isSuperAdmin
  );
  const canViewSalesOrders = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'sales-orders',
    isSuperAdmin
  );
  const canViewBilling = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'quotations-invoices',
    isSuperAdmin
  );
  const canViewIncomeExpenses = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'income-expenses',
    isSuperAdmin
  );
  const canViewHr = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'employees-hr',
    isSuperAdmin
  );
  const canViewAttendance = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'attendance',
    isSuperAdmin
  );
  const canViewProjects = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'projects-tasks',
    isSuperAdmin
  );
  const canViewMarketing = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'marketing-campaigns',
    isSuperAdmin
  );
  const canViewWhatsapp = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'whatsapp',
    isSuperAdmin
  );
  const canViewAutomation = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'automation',
    isSuperAdmin
  );
  const canViewOverview = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'overview',
    isSuperAdmin
  );
  const canViewAnalytics = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'analytics-reports',
    isSuperAdmin
  );
  const canViewTeam = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'team',
    isSuperAdmin
  );
  const canViewSubscriptionBilling = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'subscription-billing',
    isSuperAdmin
  );
  const canViewNotifications = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'notifications',
    isSuperAdmin
  );
  const canViewProfileSettings = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'profile-settings',
    isSuperAdmin
  );
  const canViewAi = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'ai-assistant',
    isSuperAdmin
  );

  const actorUserId =
    actorContext?.userId !== undefined &&
    actorContext?.userId !== null &&
    Number.isSafeInteger(Number(actorContext.userId)) &&
    Number(actorContext.userId) > 0
      ? Number(actorContext.userId)
      : null;

  const actorEmail =
    typeof actorContext?.userEmail === 'string' && actorContext.userEmail.trim()
      ? actorContext.userEmail.trim().toLowerCase()
      : null;

  const rawExpectedOrgId = actorContext?.organizationId ?? bundle?.organization?.id ?? null;
  const expectedOrgId =
    rawExpectedOrgId !== null &&
    rawExpectedOrgId !== undefined &&
    Number.isSafeInteger(Number(rawExpectedOrgId)) &&
    Number(rawExpectedOrgId) > 0
      ? Number(rawExpectedOrgId)
      : null;

  const moduleViewMap: Record<string, boolean> = {
    overview: canViewOverview,
    'ai-assistant': canViewAi,
    crm: canViewCrm,
    leads: canViewLeads,
    'sales-orders': canViewSalesOrders,
    'products-inventory': canViewInventory,
    'quotations-invoices': canViewBilling,
    'income-expenses': canViewIncomeExpenses,
    'employees-hr': canViewHr,
    attendance: canViewAttendance,
    'projects-tasks': canViewProjects,
    'marketing-campaigns': canViewMarketing,
    whatsapp: canViewWhatsapp,
    automation: canViewAutomation,
    'analytics-reports': canViewAnalytics,
    team: canViewTeam,
    'subscription-billing': canViewSubscriptionBilling,
    notifications: canViewNotifications,
    'profile-settings': canViewProfileSettings,
  };

  const isPrivilegedHrRole =
    isSuperAdmin ||
    effectiveRole === 'owner' ||
    effectiveRole === 'admin' ||
    effectiveRole === 'manager';

  const canViewFullHrProfiles = canViewHr && isPrivilegedHrRole;
  const canViewInvitations =
    canViewTeam && (isSuperAdmin || effectiveRole === 'owner' || effectiveRole === 'admin');

  // Identify authenticated user's own employee record(s) for self-scoped HR/Attendance access
  const rawEmployees = Array.isArray(bundle.employees)
    ? bundle.employees.filter((e: any) => matchesExpectedOrganization(e, expectedOrgId))
    : [];
  const selfEmployeeIds = new Set<number>();
  for (const emp of rawEmployees) {
    if (!emp || typeof emp !== 'object') continue;
    const empId = Number(emp.id);
    if (!Number.isSafeInteger(empId) || empId <= 0) continue;
    const matchedByUserId = actorUserId !== null && Number(emp.userId) === actorUserId;
    const matchedByEmail =
      !matchedByUserId &&
      actorEmail !== null &&
      (emp.userId === null || emp.userId === undefined) &&
      typeof emp.email === 'string' &&
      emp.email.trim().toLowerCase() === actorEmail;
    if (matchedByUserId || matchedByEmail) {
      selfEmployeeIds.add(empId);
    }
  }

  const filteredCustomers = canViewCrm
    ? Array.isArray(bundle.customers)
      ? bundle.customers
          .filter((c: any) => matchesExpectedOrganization(c, expectedOrgId))
          .map((c: any) => {
            if (!c || typeof c !== 'object') return c;
            const sanitizedNotes = sanitizeCustomerNotesForLeadAccess(c.notes, canViewLeads);
            return sanitizedNotes !== c.notes ? { ...c, notes: sanitizedNotes } : c;
          })
      : bundle.customers
    : [];

  const filteredLeads = canViewLeads
    ? Array.isArray(bundle.leads)
      ? bundle.leads.filter((l: any) => matchesExpectedOrganization(l, expectedOrgId))
      : bundle.leads
    : [];

  const filteredConsents = Array.isArray(bundle.contactConsents)
    ? bundle.contactConsents
        .filter((consent: any) => matchesExpectedOrganization(consent, expectedOrgId))
        .filter((consent: any) => {
          if (!canViewCrm && !canViewLeads) return false;
          const hasCustomerRef = Boolean(consent?.customerId);
          const hasLeadRef = Boolean(consent?.leadId);
          if (hasCustomerRef && !canViewCrm) return false;
          if (hasLeadRef && !canViewLeads) return false;
          if (!hasCustomerRef && !hasLeadRef && !canViewCrm) return false;
          return true;
        })
    : bundle.contactConsents;

  const filteredProducts = Array.isArray(bundle.products)
    ? canViewInventory
      ? bundle.products.filter((p: any) => matchesExpectedOrganization(p, expectedOrgId))
      : canViewSalesOrders || canViewBilling
        ? bundle.products
            .filter((p: any) => matchesExpectedOrganization(p, expectedOrgId))
            .map((p: any) => {
              if (!p || typeof p !== 'object') return p;
              return {
                id: p.id,
                organizationId: p.organizationId,
                sku: p.sku,
                name: p.name,
                category: p.category,
                unitPrice: p.unitPrice,
                taxRate: p.taxRate,
                isArchived: Boolean(p.isArchived),
              };
            })
        : []
    : bundle.products;

  const filterOrgArray = (arr: any) =>
    Array.isArray(arr) ? arr.filter((row: any) => matchesExpectedOrganization(row, expectedOrgId)) : arr;

  const filteredWarehouses = canViewInventory ? filterOrgArray(bundle.warehouses) : [];
  const filteredWarehouseStock = canViewInventory ? filterOrgArray(bundle.warehouseStock) : [];
  const filteredStockTransfers = canViewInventory ? filterOrgArray(bundle.stockTransfers) : [];
  const filteredStockTransferItems = canViewInventory
    ? filterOrgArray(bundle.stockTransferItems)
    : [];
  const filteredInventoryTransactions = canViewInventory
    ? filterOrgArray(bundle.inventoryTransactions)
    : [];
  const filteredSuppliers = canViewInventory ? filterOrgArray(bundle.suppliers) : [];
  const filteredPurchaseOrders = canViewInventory ? filterOrgArray(bundle.purchaseOrders) : [];
  const filteredPurchaseOrderItems = canViewInventory
    ? filterOrgArray(bundle.purchaseOrderItems)
    : [];
  const filteredGoodsReceipts = canViewInventory ? filterOrgArray(bundle.goodsReceipts) : [];
  const filteredPurchaseReturns = canViewInventory ? filterOrgArray(bundle.purchaseReturns) : [];
  const filteredSupplierPayments = canViewInventory ? filterOrgArray(bundle.supplierPayments) : [];

  const filteredOrders = Array.isArray(bundle.orders)
    ? !canViewSalesOrders && !canViewBilling && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : bundle.orders
          .filter((order: any) => matchesExpectedOrganization(order, expectedOrgId))
          .map((order: any) => {
            if (!order || typeof order !== 'object') return order;
            const allowOrderCustomerName = canViewSalesOrders || canViewBilling || canViewCrm;
            if (allowOrderCustomerName && canViewCrm) return order;
            return {
              ...order,
              customerId: canViewCrm ? order.customerId : null,
              customerName: allowOrderCustomerName ? order.customerName : 'Restricted Client',
              notes: canViewSalesOrders ? order.notes : null,
            };
          })
    : bundle.orders;

  const filteredOrderItems = Array.isArray(bundle.orderItems)
    ? !canViewSalesOrders && !canViewBilling && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : filterOrgArray(bundle.orderItems)
    : bundle.orderItems;

  const filteredQuotations = Array.isArray(bundle.quotations)
    ? !canViewBilling && !canViewCrm
      ? []
      : bundle.quotations
          .filter((q: any) => matchesExpectedOrganization(q, expectedOrgId))
          .map((q: any) => {
            if (!q || typeof q !== 'object') return q;
            if (canViewBilling && canViewCrm) return q;
            return {
              ...q,
              customerId: canViewCrm ? q.customerId : null,
              clientName: canViewBilling ? q.clientName : 'Restricted Client',
              clientEmail: canViewBilling ? q.clientEmail : null,
              clientAddress: canViewBilling ? q.clientAddress : null,
              clientTaxId: canViewBilling ? q.clientTaxId : null,
              notes: canViewBilling ? q.notes : null,
            };
          })
    : bundle.quotations;

  const filteredQuotationItems = Array.isArray(bundle.quotationItems)
    ? !canViewBilling && !canViewCrm
      ? []
      : filterOrgArray(bundle.quotationItems)
    : bundle.quotationItems;

  const filteredInvoices = Array.isArray(bundle.invoices)
    ? !canViewBilling && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : bundle.invoices
          .filter((inv: any) => matchesExpectedOrganization(inv, expectedOrgId))
          .map((inv: any) => {
            if (!inv || typeof inv !== 'object') return inv;
            if (canViewBilling && canViewCrm) return inv;
            return {
              ...inv,
              customerId: canViewCrm ? inv.customerId : null,
              clientName: canViewBilling ? inv.clientName : 'Restricted Client',
              clientEmail: canViewBilling ? inv.clientEmail : null,
              clientAddress: canViewBilling ? inv.clientAddress : null,
              clientTaxId: canViewBilling ? inv.clientTaxId : null,
              notes: canViewBilling ? inv.notes : null,
            };
          })
    : bundle.invoices;

  const filteredInvoiceItems = Array.isArray(bundle.invoiceItems)
    ? !canViewBilling && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : filterOrgArray(bundle.invoiceItems)
    : bundle.invoiceItems;

  const filteredPayments = Array.isArray(bundle.payments)
    ? canViewBilling || canViewIncomeExpenses || canViewOverview || canViewAnalytics
      ? filterOrgArray(bundle.payments)
      : []
    : bundle.payments;

  const filteredIncomes = Array.isArray(bundle.incomes)
    ? canViewIncomeExpenses || canViewAnalytics
      ? filterOrgArray(bundle.incomes)
      : []
    : bundle.incomes;

  const filteredExpenses = Array.isArray(bundle.expenses)
    ? canViewIncomeExpenses || canViewAnalytics
      ? filterOrgArray(bundle.expenses)
      : []
    : bundle.expenses;

  // HR & Employee Privacy Filtering
  const canViewEmployeeDirectory =
    canViewHr || canViewAttendance || canViewProjects || canViewLeads;
  const filteredEmployees = Array.isArray(bundle.employees)
    ? canViewFullHrProfiles
      ? rawEmployees
      : canViewEmployeeDirectory
        ? rawEmployees.map((emp: any) =>
            sanitizeDirectoryEmployeeRow(emp, selfEmployeeIds.has(Number(emp?.id)))
          )
        : []
    : bundle.employees;

  const filteredDepartments = Array.isArray(bundle.departments)
    ? canViewEmployeeDirectory
      ? filterOrgArray(bundle.departments)
      : []
    : bundle.departments;

  const filteredEmployeeDocuments = Array.isArray(bundle.employeeDocuments)
    ? canViewFullHrProfiles
      ? filterOrgArray(bundle.employeeDocuments)
      : canViewHr
        ? filterOrgArray(bundle.employeeDocuments).filter((doc: any) =>
            selfEmployeeIds.has(Number(doc?.employeeId))
          )
        : []
    : bundle.employeeDocuments;

  // Attendance & Leave Filtering (self-scoped for non-privileged roles)
  const canViewAnyAttendance = canViewAttendance || canViewHr;
  const canViewOrgWideAttendance = canViewAnyAttendance && (isPrivilegedHrRole || canViewHr);

  const filteredAttendance = Array.isArray(bundle.attendance)
    ? !canViewAnyAttendance
      ? []
      : canViewOrgWideAttendance
        ? filterOrgArray(bundle.attendance)
        : filterOrgArray(bundle.attendance).filter((a: any) =>
            selfEmployeeIds.has(Number(a?.employeeId))
          )
    : bundle.attendance;

  const allowedAttendanceIds = new Set(
    Array.isArray(filteredAttendance)
      ? filteredAttendance.map((a: any) => Number(a?.id)).filter((id: number) => id > 0)
      : []
  );

  const filteredAttendanceBreaks = Array.isArray(bundle.attendanceBreaks)
    ? !canViewAnyAttendance
      ? []
      : canViewOrgWideAttendance
        ? bundle.attendanceBreaks
        : bundle.attendanceBreaks.filter((b: any) =>
            allowedAttendanceIds.has(Number(b?.attendanceId))
          )
    : bundle.attendanceBreaks;

  const filteredLeaveApplications = Array.isArray(bundle.leaveApplications)
    ? !canViewAnyAttendance
      ? []
      : canViewOrgWideAttendance
        ? filterOrgArray(bundle.leaveApplications)
        : filterOrgArray(bundle.leaveApplications).filter((l: any) =>
            selfEmployeeIds.has(Number(l?.employeeId))
          )
    : bundle.leaveApplications;

  const filteredShifts = Array.isArray(bundle.shifts)
    ? canViewAnyAttendance
      ? filterOrgArray(bundle.shifts)
      : []
    : bundle.shifts;

  const filteredLeaveTypes = Array.isArray(bundle.leaveTypes)
    ? canViewAnyAttendance
      ? filterOrgArray(bundle.leaveTypes)
      : []
    : bundle.leaveTypes;

  const filteredHolidays = Array.isArray(bundle.holidays)
    ? canViewAnyAttendance
      ? filterOrgArray(bundle.holidays)
      : []
    : bundle.holidays;

  // Projects & Tasks
  const filteredProjects = Array.isArray(bundle.projects)
    ? !canViewProjects && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : bundle.projects
          .filter((proj: any) => matchesExpectedOrganization(proj, expectedOrgId))
          .map((proj: any) => {
            if (!proj || typeof proj !== 'object') return proj;
            if (canViewProjects) return proj;
            return {
              ...proj,
              clientName: null,
              description: null,
            };
          })
    : bundle.projects;

  const filteredProjectMembers = Array.isArray(bundle.projectMembers)
    ? canViewProjects
      ? bundle.projectMembers
      : []
    : bundle.projectMembers;

  const filteredTasks = Array.isArray(bundle.tasks)
    ? canViewProjects || canViewOverview || canViewAnalytics
      ? filterOrgArray(bundle.tasks)
      : []
    : bundle.tasks;

  const filteredTaskComments = Array.isArray(bundle.taskComments)
    ? canViewProjects
      ? bundle.taskComments
      : []
    : bundle.taskComments;

  const filteredTaskAttachments = Array.isArray(bundle.taskAttachments)
    ? canViewProjects
      ? bundle.taskAttachments
      : []
    : bundle.taskAttachments;

  const filteredTaskDependencies = Array.isArray(bundle.taskDependencies)
    ? canViewProjects
      ? bundle.taskDependencies
      : []
    : bundle.taskDependencies;

  // Marketing, Automation, Subscriptions, Analytics
  const filteredCampaigns = Array.isArray(bundle.campaigns)
    ? canViewMarketing
      ? filterOrgArray(bundle.campaigns)
      : []
    : bundle.campaigns;

  const filteredMarketingSegments = Array.isArray(bundle.marketingSegments)
    ? canViewMarketing
      ? filterOrgArray(bundle.marketingSegments)
      : []
    : bundle.marketingSegments;

  const filteredEmailTemplates = Array.isArray(bundle.emailTemplates)
    ? canViewMarketing
      ? filterOrgArray(bundle.emailTemplates)
      : []
    : bundle.emailTemplates;

  const filteredAutomationWorkflows = Array.isArray(bundle.automationWorkflows)
    ? canViewAutomation
      ? filterOrgArray(bundle.automationWorkflows)
      : []
    : bundle.automationWorkflows;

  const filteredSubscriptions = Array.isArray(bundle.subscriptions)
    ? canViewSubscriptionBilling
      ? filterOrgArray(bundle.subscriptions).map(sanitizeSafeSubscriptionRow)
      : []
    : bundle.subscriptions;

  const filteredSavedReports = Array.isArray(bundle.savedReports)
    ? canViewAnalytics
      ? filterOrgArray(bundle.savedReports)
      : []
    : bundle.savedReports;

  const filteredBusinessInsights = Array.isArray(bundle.businessInsights)
    ? canViewAnalytics || canViewAi || canViewOverview
      ? filterOrgArray(bundle.businessInsights)
      : []
    : bundle.businessInsights;

  // Team Members & Invitations (NEVER expose raw invitation tokens)
  const filteredMembers = Array.isArray(bundle.members)
    ? canViewTeam
      ? bundle.members.map((m: any) => ({
          id: m.id,
          role: m.role,
          status: m.status,
          joinedAt: m.joinedAt,
          userId: m.userId,
          email: m.email,
          fullName: m.fullName,
        }))
      : actorUserId !== null
        ? bundle.members
            .filter((m: any) => Number(m?.userId) === actorUserId)
            .map((m: any) => ({
              id: m.id,
              role: m.role,
              status: m.status,
              joinedAt: m.joinedAt,
              userId: m.userId,
              email: m.email,
              fullName: m.fullName,
            }))
        : []
    : bundle.members;

  const filteredInvitations = Array.isArray(bundle.invitations)
    ? canViewInvitations
      ? bundle.invitations
          .filter((inv: any) => matchesExpectedOrganization(inv, expectedOrgId))
          .map(sanitizeSafeInvitationRow)
      : []
    : bundle.invitations;

  // AI Conversations: strict personal ownership (NEVER bypass even for Super Admin)
  const filteredAiConversations = Array.isArray(bundle.aiConversations)
    ? canViewAi && actorUserId !== null
      ? bundle.aiConversations
          .filter(
            (conv: any) =>
              matchesExpectedOrganization(conv, expectedOrgId) &&
              Number(conv?.userId) === actorUserId
          )
          .map((conv: any) => ({
            id: conv.id,
            organizationId: conv.organizationId,
            userId: conv.userId,
            title: conv.title,
            createdAt: conv.createdAt,
            updatedAt: conv.updatedAt,
          }))
      : []
    : bundle.aiConversations;

  // Notifications: strict personal ownership (even for Super Admin) + RBAC-checked org-wide broadcasts
  const filteredNotifications = Array.isArray(bundle.notifications)
    ? !canViewNotifications
      ? []
      : bundle.notifications.filter((n: any) => {
          if (!n || typeof n !== 'object') return false;
          if (!matchesExpectedOrganization(n, expectedOrgId)) return false;

          // Personal notification: strictly visible ONLY to its owner (no Super Admin / Owner bypass)
          if (n.userId !== null && n.userId !== undefined) {
            if (actorUserId === null) return false;
            return Number(n.userId) === actorUserId;
          }

          // Organization-wide broadcast (userId === null): require module permission if tied to a restricted module
          const { candidateModule } = classifyNotificationCategory({
            type: n.type,
            category: n.category,
            title: n.title,
            message: n.message,
          });
          if (!candidateModule || candidateModule === 'overview') {
            return true;
          }
          return moduleViewMap[candidateModule] === true;
        })
    : bundle.notifications;

  // Notification Preferences: strict personal ownership (even for Super Admin)
  const filteredNotificationPreferences = Array.isArray(bundle.notificationPreferences)
    ? (canViewNotifications || canViewProfileSettings) && actorUserId !== null
      ? bundle.notificationPreferences.filter(
          (pref: any) =>
            pref &&
            typeof pref === 'object' &&
            matchesExpectedOrganization(pref, expectedOrgId) &&
            Number(pref.userId) === actorUserId
        )
      : []
    : bundle.notificationPreferences;

  // WhatsApp Accounts, Templates, Conversations, Messages (NEVER expose secrets in top-level or nested joins)
  const filteredWhatsappAccounts = Array.isArray(bundle.whatsappAccounts)
    ? canViewWhatsapp
      ? bundle.whatsappAccounts
          .filter((acc: any) => matchesExpectedOrganization(acc, expectedOrgId))
          .map(sanitizeSafeWhatsAppAccountRow)
          .filter((acc: any) => acc !== null)
      : []
    : bundle.whatsappAccounts;

  const filteredWhatsappTemplates = Array.isArray(bundle.whatsappTemplates)
    ? canViewWhatsapp
      ? bundle.whatsappTemplates
          .filter((entry: any) => {
            const acc = entry?.whatsapp_accounts || entry?.account;
            return acc ? matchesExpectedOrganization(acc, expectedOrgId) : true;
          })
          .map(sanitizeSafeWhatsAppTemplateEntry)
          .filter((entry: any) => entry !== null)
      : []
    : bundle.whatsappTemplates;

  const filteredConversations = Array.isArray(bundle.conversations)
    ? canViewWhatsapp
      ? bundle.conversations
          .filter((conv: any) => matchesExpectedOrganization(conv, expectedOrgId))
          .map((conv: any) => {
            if (!conv || typeof conv !== 'object') return conv;
            if (canViewCrm && canViewLeads) return conv;
            return {
              ...conv,
              customerId: canViewCrm ? conv.customerId : null,
              leadId: canViewLeads ? conv.leadId : null,
            };
          })
      : []
    : bundle.conversations;

  const filteredMessages = Array.isArray(bundle.messages)
    ? canViewWhatsapp
      ? bundle.messages
          .filter((msg: any) => {
            const nestedConv = msg?.conversations || msg?.conversation;
            return nestedConv ? matchesExpectedOrganization(nestedConv, expectedOrgId) : true;
          })
          .map((msg: any) => {
            if (!msg || typeof msg !== 'object') return msg;
            if (canViewCrm && canViewLeads) return msg;
            if (msg.conversations && typeof msg.conversations === 'object') {
              return {
                ...msg,
                conversations: {
                  ...msg.conversations,
                  customerId: canViewCrm ? msg.conversations.customerId : null,
                  leadId: canViewLeads ? msg.conversations.leadId : null,
                },
              };
            }
            if (msg.conversation && typeof msg.conversation === 'object') {
              return {
                ...msg,
                conversation: {
                  ...msg.conversation,
                  customerId: canViewCrm ? msg.conversation.customerId : null,
                  leadId: canViewLeads ? msg.conversation.leadId : null,
                },
              };
            }
            return msg;
          })
      : []
    : bundle.messages;

  // Audit Logs: module-level filtering + recursive secret & HR metadata scrubbing
  const filteredAuditLogs = Array.isArray(bundle.auditLogs)
    ? bundle.auditLogs
        .filter((log: any) => {
          if (!log || typeof log !== 'object') return false;
          if (!matchesExpectedOrganization(log, expectedOrgId)) return false;
          if (!canViewCrm && isCustomerAuditEntry(log)) return false;
          if (!canViewLeads && isLeadAuditEntry(log)) return false;
          if (!canViewInventory && isInventoryAuditEntry(log)) return false;
          if (!canViewFullHrProfiles && isHrAuditEntry(log)) {
            const isOwnAttendanceLog =
              canViewAttendance &&
              actorUserId !== null &&
              Number(log.actorUserId) === actorUserId &&
              String(log.entityType || '').trim().toLowerCase() === 'attendance';
            if (!isOwnAttendanceLog) return false;
          }
          if (!canViewInvitations && isTeamInvitationAuditEntry(log)) return false;
          if (!canViewWhatsapp && isWhatsappAuditEntry(log)) return false;
          if (!canViewMarketing && isMarketingAuditEntry(log)) return false;
          if (!canViewAutomation && isAutomationAuditEntry(log)) return false;
          if (!canViewIncomeExpenses && !canViewAnalytics && isFinanceAuditEntry(log)) return false;
          if (!canViewSubscriptionBilling && isSubscriptionAuditEntry(log)) return false;
          return true;
        })
        .map((log: any) => {
          let nextLog =
            !canViewCrm || !canViewLeads
              ? redactCrossModuleAuditMetadata(log, canViewCrm, canViewLeads)
              : log;
          nextLog = scrubCommercialAuditMetadata(
            nextLog,
            canViewSalesOrders,
            canViewBilling,
            canViewCrm
          );
          nextLog = scrubSensitiveAuditMetadata(nextLog, canViewFullHrProfiles);
          return nextLog;
        })
    : bundle.auditLogs;

  return {
    ...bundle,
    customers: filteredCustomers,
    leads: filteredLeads,
    contactConsents: filteredConsents,
    products: filteredProducts,
    warehouses: filteredWarehouses,
    warehouseStock: filteredWarehouseStock,
    stockTransfers: filteredStockTransfers,
    stockTransferItems: filteredStockTransferItems,
    inventoryTransactions: filteredInventoryTransactions,
    suppliers: filteredSuppliers,
    purchaseOrders: filteredPurchaseOrders,
    purchaseOrderItems: filteredPurchaseOrderItems,
    goodsReceipts: filteredGoodsReceipts,
    purchaseReturns: filteredPurchaseReturns,
    supplierPayments: filteredSupplierPayments,
    orders: filteredOrders,
    orderItems: filteredOrderItems,
    quotations: filteredQuotations,
    quotationItems: filteredQuotationItems,
    invoices: filteredInvoices,
    invoiceItems: filteredInvoiceItems,
    payments: filteredPayments,
    incomes: filteredIncomes,
    expenses: filteredExpenses,
    employees: filteredEmployees,
    departments: filteredDepartments,
    employeeDocuments: filteredEmployeeDocuments,
    shifts: filteredShifts,
    attendance: filteredAttendance,
    attendanceBreaks: filteredAttendanceBreaks,
    leaveTypes: filteredLeaveTypes,
    leaveApplications: filteredLeaveApplications,
    holidays: filteredHolidays,
    projects: filteredProjects,
    projectMembers: filteredProjectMembers,
    tasks: filteredTasks,
    taskComments: filteredTaskComments,
    taskAttachments: filteredTaskAttachments,
    taskDependencies: filteredTaskDependencies,
    campaigns: filteredCampaigns,
    marketingSegments: filteredMarketingSegments,
    emailTemplates: filteredEmailTemplates,
    automationWorkflows: filteredAutomationWorkflows,
    notifications: filteredNotifications,
    notificationPreferences: filteredNotificationPreferences,
    subscriptions: filteredSubscriptions,
    members: filteredMembers,
    invitations: filteredInvitations,
    aiConversations: filteredAiConversations,
    businessInsights: filteredBusinessInsights,
    savedReports: filteredSavedReports,
    whatsappAccounts: filteredWhatsappAccounts,
    whatsappTemplates: filteredWhatsappTemplates,
    conversations: filteredConversations,
    messages: filteredMessages,
    auditLogs: filteredAuditLogs,
  };
}

export interface CustomerOverviewMetrics {
  activeCount: number;
  archivedCount: number;
  onboardingCount: number;
  churnRiskCount: number;
  businessAccountCount: number;
  individualAccountCount: number;
  totalLifetimeValue: number;
  averageLifetimeValue: number;
  followUpsDueCount: number;
  overdueFollowUpsCount: number;
  taxVerifiedCount: number;
}

export function classifyCustomerCategory(customer: any): 'business' | 'individual' {
  const company = typeof customer?.company === 'string' ? customer.company.trim() : '';
  return company.length > 0 ? 'business' : 'individual';
}

export const PRESET_CUSTOMER_TAGS = [
  '#VIP',
  '#Enterprise',
  '#Wholesale',
  '#Priority',
  '#Retainer',
] as const;

export function extractCustomerNoteHashtags(notes: unknown): string[] {
  if (typeof notes !== 'string' || !notes.trim()) return [];
  const matches = notes.match(/#[A-Za-z0-9_-]{2,24}/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of matches) {
    const lower = raw.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(raw);
    }
  }
  return result;
}

export function extractCustomerTags(customer: any, todayIso = getTodayIsoDate()): string[] {
  if (!customer || typeof customer !== 'object') return [];
  const tags: string[] = [];
  const category = classifyCustomerCategory(customer);
  tags.push(category === 'business' ? 'Business' : 'Individual');

  if (typeof customer.taxId === 'string' && customer.taxId.trim().length > 0) {
    tags.push('GST Verified');
  }
  if (toCents(customer.lifetimeValue) >= 2500000) {
    tags.push('High LTV');
  }
  const followUp = typeof customer.followUpDate === 'string' ? customer.followUpDate.trim() : '';
  if (followUp && ISO_DATE_REGEX.test(followUp) && followUp < todayIso) {
    tags.push('Overdue Follow-Up');
  }

  for (const ht of extractCustomerNoteHashtags(customer.notes)) {
    if (!tags.some((t) => t.toLowerCase() === ht.toLowerCase())) {
      tags.push(ht);
    }
  }
  return tags;
}

export function toggleCustomerNoteTag(notes: string, rawTag: string): string {
  const tag = rawTag.startsWith('#') ? rawTag.trim() : `#${rawTag.trim()}`;
  if (tag.length < 2) return notes;
  const current = String(notes || '');
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, 'i');
  if (regex.test(current)) {
    return current
      .replace(regex, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }
  return current.trim() ? `${current.trim()} ${tag}` : tag;
}

export function computeCustomerOverviewMetrics(
  customers: any[] | undefined | null,
  nowMs = Date.now(),
  timeZone?: string | null
): CustomerOverviewMetrics {
  const list = Array.isArray(customers) ? customers : [];
  const todayIso = getTodayIsoDate(nowMs, timeZone);

  let activeCount = 0;
  let archivedCount = 0;
  let onboardingCount = 0;
  let churnRiskCount = 0;
  let businessAccountCount = 0;
  let individualAccountCount = 0;
  let totalLtvCents = 0;
  let followUpsDueCount = 0;
  let overdueFollowUpsCount = 0;
  let taxVerifiedCount = 0;

  for (const c of list) {
    const archived = Boolean(c?.isArchived || c?.status === 'archived');
    if (archived) {
      archivedCount++;
      continue;
    }

    activeCount++;
    if (c?.status === 'onboarding') onboardingCount++;
    if (c?.status === 'churn_risk') churnRiskCount++;
    if (classifyCustomerCategory(c) === 'business') {
      businessAccountCount++;
    } else {
      individualAccountCount++;
    }

    totalLtvCents += toCents(c?.lifetimeValue);

    const followUp = typeof c?.followUpDate === 'string' ? c.followUpDate.trim() : '';
    if (followUp) {
      followUpsDueCount++;
      if (ISO_DATE_REGEX.test(followUp) && followUp < todayIso) {
        overdueFollowUpsCount++;
      }
    }

    if (typeof c?.taxId === 'string' && c.taxId.trim().length > 0) {
      taxVerifiedCount++;
    }
  }

  const totalLifetimeValue = fromCents(totalLtvCents);
  const averageLifetimeValue =
    activeCount > 0 ? fromCents(Math.round(totalLtvCents / activeCount)) : 0;

  return {
    activeCount,
    archivedCount,
    onboardingCount,
    churnRiskCount,
    businessAccountCount,
    individualAccountCount,
    totalLifetimeValue,
    averageLifetimeValue,
    followUpsDueCount,
    overdueFollowUpsCount,
    taxVerifiedCount,
  };
}

export interface LeadPipelineMetrics {
  totalCount: number;
  openCount: number;
  totalPipelineValue: number;
  openPipelineValue: number;
  wonCount: number;
  convertedCount: number;
  wonValue: number;
  lostCount: number;
  conversionRate: number;
  overdueFollowUpsCount: number;
  dueTodayFollowUpsCount: number;
  followUpsDueCount: number;
  stageCounts: Record<LeadStageId, number>;
}

export function computeLeadPipelineMetrics(
  leads: any[] | undefined | null,
  nowMs = Date.now(),
  timeZone?: string | null
): LeadPipelineMetrics {
  const list = Array.isArray(leads) ? leads : [];
  const todayIso = getTodayIsoDate(nowMs, timeZone);

  const stageCounts: Record<LeadStageId, number> = {
    new: 0,
    qualified: 0,
    proposal: 0,
    negotiation: 0,
    won: 0,
    lost: 0,
  };

  let totalCents = 0;
  let openCents = 0;
  let wonCents = 0;
  let wonCount = 0;
  let convertedCount = 0;
  let lostCount = 0;
  let openCount = 0;
  let overdueFollowUpsCount = 0;
  let dueTodayFollowUpsCount = 0;

  for (const l of list) {
    const stage = (l?.stage || 'qualified') as LeadStageId;
    if (Object.prototype.hasOwnProperty.call(stageCounts, stage)) {
      stageCounts[stage]++;
    }

    const valCents = toCents(l?.estimatedValue);
    totalCents += valCents;

    if (l?.convertedCustomerId) {
      convertedCount++;
    }

    const isWon = stage === 'won' || Boolean(l?.convertedCustomerId);
    const isLost = !isWon && stage === 'lost';

    if (isWon) {
      wonCount++;
      wonCents += valCents;
    } else if (isLost) {
      lostCount++;
    } else {
      openCount++;
      openCents += valCents;
      const followUp = typeof l?.followUpDate === 'string' ? l.followUpDate.trim() : '';
      if (followUp && ISO_DATE_REGEX.test(followUp)) {
        if (followUp < todayIso) {
          overdueFollowUpsCount++;
        } else if (followUp === todayIso) {
          dueTodayFollowUpsCount++;
        }
      }
    }
  }

  const conversionRate =
    list.length > 0 ? Math.round((wonCount / list.length) * 100) : 0;

  return {
    totalCount: list.length,
    openCount,
    totalPipelineValue: fromCents(totalCents),
    openPipelineValue: fromCents(openCents),
    wonCount,
    convertedCount,
    wonValue: fromCents(wonCents),
    lostCount,
    conversionRate,
    overdueFollowUpsCount,
    dueTodayFollowUpsCount,
    followUpsDueCount: overdueFollowUpsCount + dueTodayFollowUpsCount,
    stageCounts,
  };
}

export type CustomerSortKey =
  | 'newest'
  | 'oldest'
  | 'name'
  | 'name_desc'
  | 'company'
  | 'ltv'
  | 'ltv_asc'
  | 'follow_up'
  | 'status';

export type CustomerCategoryFilter = 'all' | 'business' | 'individual' | 'tax_verified';
export type CustomerFollowUpFilter = 'all' | 'overdue' | 'today' | 'upcoming' | 'none';

export interface CustomerFilterOptions {
  archiveTab: 'active' | 'archived';
  statusFilter: 'all' | 'active' | 'onboarding' | 'churn_risk';
  categoryFilter?: CustomerCategoryFilter;
  followUpFilter?: CustomerFollowUpFilter;
  tagFilter?: string;
  todayIso?: string;
  searchQuery: string;
  sortBy: CustomerSortKey;
}

export function filterAndSortCustomers(
  customers: any[] | undefined | null,
  options: CustomerFilterOptions
): any[] {
  const list = Array.isArray(customers) ? customers : [];
  const q = options.searchQuery.trim().toLowerCase();
  const todayIso = options.todayIso || getTodayIsoDate();
  const categoryFilter = options.categoryFilter || 'all';
  const followUpFilter = options.followUpFilter || 'all';
  const tagFilter = (options.tagFilter || 'all').trim();

  const filtered = list.filter((c) => {
    const archived = Boolean(c?.isArchived || c?.status === 'archived');
    if (options.archiveTab === 'active' && archived) return false;
    if (options.archiveTab === 'archived' && !archived) return false;
    if (
      options.archiveTab === 'active' &&
      options.statusFilter !== 'all' &&
      c?.status !== options.statusFilter
    ) {
      return false;
    }

    if (categoryFilter === 'business' && classifyCustomerCategory(c) !== 'business') {
      return false;
    }
    if (categoryFilter === 'individual' && classifyCustomerCategory(c) !== 'individual') {
      return false;
    }
    if (
      categoryFilter === 'tax_verified' &&
      !(typeof c?.taxId === 'string' && c.taxId.trim().length > 0)
    ) {
      return false;
    }

    if (followUpFilter !== 'all') {
      const fState = classifyFollowUpStatus(c?.followUpDate, todayIso);
      if (fState !== followUpFilter) return false;
    }

    if (tagFilter && tagFilter.toLowerCase() !== 'all') {
      const customerTags = extractCustomerTags(c, todayIso).map((t) => t.toLowerCase());
      if (!customerTags.includes(tagFilter.toLowerCase())) {
        return false;
      }
    }

    if (!q) return true;
    return (
      String(c?.name || '').toLowerCase().includes(q) ||
      String(c?.email || '').toLowerCase().includes(q) ||
      String(c?.company || '').toLowerCase().includes(q) ||
      String(c?.phone || '').toLowerCase().includes(q) ||
      String(c?.taxId || '').toLowerCase().includes(q) ||
      String(c?.address || '').toLowerCase().includes(q) ||
      String(c?.notes || '').toLowerCase().includes(q)
    );
  });

  return [...filtered].sort((a, b) => {
    if (options.sortBy === 'name') {
      return String(a?.name || '').localeCompare(String(b?.name || ''));
    }
    if (options.sortBy === 'name_desc') {
      return String(b?.name || '').localeCompare(String(a?.name || ''));
    }
    if (options.sortBy === 'company') {
      const aComp = String(a?.company || 'zzzz');
      const bComp = String(b?.company || 'zzzz');
      const cmp = aComp.localeCompare(bComp);
      return cmp !== 0 ? cmp : String(a?.name || '').localeCompare(String(b?.name || ''));
    }
    if (options.sortBy === 'status') {
      const cmp = String(a?.status || '').localeCompare(String(b?.status || ''));
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (options.sortBy === 'ltv') {
      const diff = toCents(b?.lifetimeValue) - toCents(a?.lifetimeValue);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (options.sortBy === 'ltv_asc') {
      const diff = toCents(a?.lifetimeValue) - toCents(b?.lifetimeValue);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (options.sortBy === 'follow_up') {
      const aDate = String(a?.followUpDate || '9999-12-31');
      const bDate = String(b?.followUpDate || '9999-12-31');
      const cmp = aDate.localeCompare(bDate);
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (options.sortBy === 'oldest') {
      return Number(a?.id || 0) - Number(b?.id || 0);
    }
    return Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export interface Customer360CommercialSummary {
  totalOrdersCount: number;
  totalOrdersValue: number;
  totalQuotationsCount: number;
  openQuotationsCount: number;
  totalQuotationsValue: number;
  totalInvoicesCount: number;
  paidInvoicesCount: number;
  overdueInvoicesCount: number;
  totalBilledAmount: number;
  totalPaidAmount: number;
  outstandingBalance: number;
  totalPaymentsCount: number;
  assignedOwnerName: string | null;
  leadOriginSource: string | null;
}

export function computeCustomer360Summary(
  profile: any,
  todayIso = getTodayIsoDate()
): Customer360CommercialSummary {
  const orders = Array.isArray(profile?.orders) ? profile.orders : [];
  const quotations = Array.isArray(profile?.quotations) ? profile.quotations : [];
  const invoices = Array.isArray(profile?.invoices) ? profile.invoices : [];
  const payments = Array.isArray(profile?.payments) ? profile.payments : [];
  const convertedLeads = Array.isArray(profile?.convertedLeads) ? profile.convertedLeads : [];
  const activities = Array.isArray(profile?.activities) ? profile.activities : [];

  let ordersCents = 0;
  for (const ord of orders) {
    if (String(ord?.status || '').toLowerCase() !== 'cancelled') {
      ordersCents += toCents(ord?.totalAmount);
    }
  }

  let quotesCents = 0;
  let openQuotationsCount = 0;
  for (const q of quotations) {
    const st = String(q?.status || 'draft').toLowerCase();
    if (st !== 'rejected' && st !== 'expired') {
      quotesCents += toCents(q?.totalAmount);
    }
    if (st === 'draft' || st === 'sent' || st === 'pending') {
      openQuotationsCount++;
    }
  }

  let billedCents = 0;
  let paidCents = 0;
  let outstandingCents = 0;
  let paidInvoicesCount = 0;
  let overdueInvoicesCount = 0;

  for (const inv of invoices) {
    const st = String(inv?.status || 'sent').toLowerCase();
    if (st === 'cancelled' || st === 'void') continue;
    const total = toCents(inv?.totalAmount);
    const paid = st === 'paid' ? total : Math.min(total, Math.max(0, toCents(inv?.amountPaid)));
    const bal = Math.max(0, total - paid);
    billedCents += total;
    paidCents += paid;
    outstandingCents += bal;

    if (st === 'paid' || bal === 0) {
      paidInvoicesCount++;
    } else {
      const due = typeof inv?.dueDate === 'string' ? inv.dueDate.trim() : '';
      if (st === 'overdue' || (due && ISO_DATE_REGEX.test(due) && due < todayIso)) {
        overdueInvoicesCount++;
      }
    }
  }

  let paymentsTotalCents = 0;
  for (const p of payments) {
    paymentsTotalCents += toCents(p?.amount);
  }
  const effectivePaidCents = Math.max(paidCents, paymentsTotalCents);

  const primaryLead = convertedLeads[0] || null;
  const assignedOwnerName =
    (typeof primaryLead?.assignedToName === 'string' && primaryLead.assignedToName.trim()) ||
    (typeof activities[activities.length - 1]?.actorEmail === 'string' &&
      activities[activities.length - 1].actorEmail.trim()) ||
    null;

  const leadOriginSource =
    (typeof primaryLead?.source === 'string' && primaryLead.source.trim()) || null;

  return {
    totalOrdersCount: orders.length,
    totalOrdersValue: fromCents(ordersCents),
    totalQuotationsCount: quotations.length,
    openQuotationsCount,
    totalQuotationsValue: fromCents(quotesCents),
    totalInvoicesCount: invoices.length,
    paidInvoicesCount,
    overdueInvoicesCount,
    totalBilledAmount: fromCents(billedCents),
    totalPaidAmount: fromCents(effectivePaidCents),
    outstandingBalance: fromCents(outstandingCents),
    totalPaymentsCount: payments.length,
    assignedOwnerName,
    leadOriginSource,
  };
}

export type LeadSortKey =
  | 'newest'
  | 'oldest'
  | 'value_desc'
  | 'value_asc'
  | 'priority'
  | 'follow_up'
  | 'title';

export type LeadDateRangeFilter = 'all' | '7d' | '30d' | '90d';
export type LeadFollowUpFilter = 'all' | 'due_now' | 'overdue' | 'today' | 'upcoming' | 'none';

export interface LeadFilterOptions {
  stageFilter: string;
  priorityFilter: string;
  assigneeFilter?: string;
  sourceFilter?: string;
  dateRangeFilter?: LeadDateRangeFilter;
  followUpFilter?: LeadFollowUpFilter;
  todayIso?: string;
  nowMs?: number;
  searchQuery: string;
  sortBy?: LeadSortKey;
}

const PRIORITY_RANK: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export function extractLeadSources(leads: any[] | undefined | null): string[] {
  const list = Array.isArray(leads) ? leads : [];
  const map = new Map<string, string>();
  for (const l of list) {
    const raw = typeof l?.source === 'string' ? l.source.trim() : '';
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!map.has(key)) {
      map.set(key, raw);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export interface LeadPipelineStageColumn {
  id: LeadStageId;
  label: string;
  leads: any[];
  count: number;
  totalValue: number;
}

export function groupLeadsByPipelineStage(
  leads: any[] | undefined | null
): LeadPipelineStageColumn[] {
  const list = Array.isArray(leads) ? leads : [];
  const buckets = new Map<LeadStageId, any[]>();
  for (const stage of LEAD_PIPELINE_STAGES) {
    buckets.set(stage.id, []);
  }
  for (const lead of list) {
    const rawStage = String(lead?.stage || 'qualified') as LeadStageId;
    const bucket = buckets.get(rawStage) || buckets.get('qualified')!;
    bucket.push(lead);
  }
  return LEAD_PIPELINE_STAGES.map((stage) => {
    const stageLeads = buckets.get(stage.id) || [];
    let totalCents = 0;
    for (const l of stageLeads) {
      totalCents += toCents(l?.estimatedValue);
    }
    return {
      id: stage.id,
      label: stage.label,
      leads: stageLeads,
      count: stageLeads.length,
      totalValue: fromCents(totalCents),
    };
  });
}

export interface LeadEmailConflictResult {
  duplicateLead: any | null;
  existingCustomer: any | null;
}

export function detectLeadEmailConflict(
  email: string,
  leads: any[] | undefined | null,
  customers: any[] | undefined | null,
  excludeLeadId?: number | null
): LeadEmailConflictResult {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !EMAIL_REGEX.test(normalized)) {
    return { duplicateLead: null, existingCustomer: null };
  }
  const leadList = Array.isArray(leads) ? leads : [];
  const customerList = Array.isArray(customers) ? customers : [];

  const duplicateLead =
    leadList.find(
      (l) =>
        l?.id !== excludeLeadId &&
        String(l?.email || '').trim().toLowerCase() === normalized
    ) || null;

  const existingCustomer =
    customerList.find(
      (c) => String(c?.email || '').trim().toLowerCase() === normalized
    ) || null;

  return { duplicateLead, existingCustomer };
}

export function filterAndSortLeads(
  leads: any[] | undefined | null,
  options: LeadFilterOptions
): any[] {
  const list = Array.isArray(leads) ? leads : [];
  const q = options.searchQuery.trim().toLowerCase();
  const todayIso = options.todayIso || getTodayIsoDate(options.nowMs ?? Date.now());
  const sourceFilter = (options.sourceFilter || 'all').trim();
  const dateRangeFilter = options.dateRangeFilter || 'all';
  const followUpFilter = options.followUpFilter || 'all';

  let minCreatedIso = '';
  if (dateRangeFilter !== 'all') {
    const days = dateRangeFilter === '7d' ? 7 : dateRangeFilter === '30d' ? 30 : 90;
    minCreatedIso = addDaysToIsoDate(todayIso, -days);
  }

  const filtered = list.filter((l) => {
    if (options.stageFilter !== 'all' && l?.stage !== options.stageFilter) {
      return false;
    }
    if (
      options.priorityFilter !== 'all' &&
      (l?.priority || 'medium') !== options.priorityFilter
    ) {
      return false;
    }
    if (options.assigneeFilter && options.assigneeFilter !== 'all') {
      if (options.assigneeFilter === 'unassigned') {
        if (l?.assignedEmployeeId) return false;
      } else if (String(l?.assignedEmployeeId || '') !== options.assigneeFilter) {
        return false;
      }
    }
    if (sourceFilter && sourceFilter.toLowerCase() !== 'all') {
      const leadSource = String(l?.source || '').trim().toLowerCase();
      if (leadSource !== sourceFilter.toLowerCase()) {
        return false;
      }
    }
    if (minCreatedIso) {
      const rawCreated = l?.createdAt ? String(l.createdAt).slice(0, 10) : '';
      if (!rawCreated || rawCreated < minCreatedIso) {
        return false;
      }
    }
    if (followUpFilter !== 'all') {
      const isClosed = l?.stage === 'won' || l?.stage === 'lost' || Boolean(l?.convertedCustomerId);
      const fStatus = classifyFollowUpStatus(l?.followUpDate, todayIso);
      if (followUpFilter === 'due_now') {
        if (isClosed || (fStatus !== 'overdue' && fStatus !== 'today')) return false;
      } else if (followUpFilter === 'overdue') {
        if (isClosed || fStatus !== 'overdue') return false;
      } else if (fStatus !== followUpFilter) {
        return false;
      }
    }
    if (!q) return true;
    return (
      String(l?.title || '').toLowerCase().includes(q) ||
      String(l?.contactName || '').toLowerCase().includes(q) ||
      String(l?.email || '').toLowerCase().includes(q) ||
      String(l?.company || '').toLowerCase().includes(q) ||
      String(l?.phone || '').toLowerCase().includes(q) ||
      String(l?.source || '').toLowerCase().includes(q) ||
      String(l?.assignedToName || '').toLowerCase().includes(q) ||
      String(l?.notes || '').toLowerCase().includes(q)
    );
  });

  const sortBy = options.sortBy || 'newest';
  return [...filtered].sort((a, b) => {
    if (sortBy === 'oldest') {
      return Number(a?.id || 0) - Number(b?.id || 0);
    }
    if (sortBy === 'value_desc') {
      const diff = toCents(b?.estimatedValue) - toCents(a?.estimatedValue);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'value_asc') {
      const diff = toCents(a?.estimatedValue) - toCents(b?.estimatedValue);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'priority') {
      const diff =
        (PRIORITY_RANK[b?.priority || 'medium'] || 2) -
        (PRIORITY_RANK[a?.priority || 'medium'] || 2);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'follow_up') {
      const aDate = String(a?.followUpDate || '9999-12-31');
      const bDate = String(b?.followUpDate || '9999-12-31');
      const cmp = aDate.localeCompare(bDate);
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'title') {
      const cmp = String(a?.title || '').localeCompare(String(b?.title || ''));
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    return Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export interface CrmContactEntry {
  key: string;
  sourceType: 'customer' | 'lead';
  sourceId: number;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  roleOrStage: string;
  followUpDate: string | null;
  emailConsent: 'opt_in' | 'opt_out' | null;
  whatsappConsent: 'opt_in' | 'opt_out' | null;
  isArchived: boolean;
  convertedCustomerId: number | null;
}

/**
 * Derives a unified CRM Contacts Directory strictly from persisted PostgreSQL
 * customers, leads, and contact_consents records without fabricating any records.
 */
export function buildCrmContactsDirectory(
  customers: any[] | undefined | null,
  leads: any[] | undefined | null,
  contactConsents?: any[] | undefined | null
): CrmContactEntry[] {
  const custList = Array.isArray(customers) ? customers : [];
  const leadList = Array.isArray(leads) ? leads : [];
  const consentList = Array.isArray(contactConsents) ? contactConsents : [];

  const getConsent = (
    type: 'customer' | 'lead',
    id: number,
    channel: 'email' | 'whatsapp'
  ): 'opt_in' | 'opt_out' | null => {
    const match = consentList.find(
      (c: any) =>
        c?.channel === channel &&
        (type === 'customer' ? c?.customerId === id : c?.leadId === id)
    );
    if (!match) return null;
    return match.status === 'opt_out' ? 'opt_out' : 'opt_in';
  };

  const entries: CrmContactEntry[] = [];

  for (const c of custList) {
    const id = Number(c?.id || 0);
    if (!id) continue;
    entries.push({
      key: `customer-${id}`,
      sourceType: 'customer',
      sourceId: id,
      name: String(c?.name || ''),
      email: String(c?.email || ''),
      phone: c?.phone || null,
      company: c?.company || null,
      roleOrStage: String(c?.status || 'active'),
      followUpDate: c?.followUpDate || null,
      emailConsent: getConsent('customer', id, 'email'),
      whatsappConsent: getConsent('customer', id, 'whatsapp'),
      isArchived: Boolean(c?.isArchived || c?.status === 'archived'),
      convertedCustomerId: id,
    });
  }

  for (const l of leadList) {
    const id = Number(l?.id || 0);
    if (!id) continue;
    entries.push({
      key: `lead-${id}`,
      sourceType: 'lead',
      sourceId: id,
      name: String(l?.contactName || ''),
      email: String(l?.email || ''),
      phone: l?.phone || null,
      company: l?.company || l?.title || null,
      roleOrStage: String(l?.stage || 'qualified'),
      followUpDate: l?.followUpDate || null,
      emailConsent: getConsent('lead', id, 'email'),
      whatsappConsent: getConsent('lead', id, 'whatsapp'),
      isArchived: false,
      convertedCustomerId: l?.convertedCustomerId ? Number(l.convertedCustomerId) : null,
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export function filterContactsDirectory(
  contacts: CrmContactEntry[],
  options: { sourceFilter: 'all' | 'customer' | 'lead'; searchQuery: string }
): CrmContactEntry[] {
  const q = options.searchQuery.trim().toLowerCase();
  return contacts.filter((c) => {
    if (options.sourceFilter !== 'all' && c.sourceType !== options.sourceFilter) {
      return false;
    }
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      String(c.phone || '').toLowerCase().includes(q) ||
      String(c.company || '').toLowerCase().includes(q)
    );
  });
}

export interface CustomerFormInput {
  name: string;
  email: string;
  company?: string;
  phone?: string;
  address?: string;
  taxId?: string;
  status?: string;
  lifetimeValue?: string | number;
  followUpDate?: string;
  notes?: string;
}

export interface ValidationResult<TFields extends string> {
  isValid: boolean;
  errors: Partial<Record<TFields, string>>;
}

export function validateCustomerForm(
  form: CustomerFormInput
): ValidationResult<'name' | 'email' | 'lifetimeValue' | 'followUpDate'> {
  const errors: Partial<
    Record<'name' | 'email' | 'lifetimeValue' | 'followUpDate', string>
  > = {};

  const name = String(form.name || '').trim();
  const email = String(form.email || '').trim().toLowerCase();

  if (name.length < 2) {
    errors.name = 'Customer name must be at least 2 characters.';
  }
  if (!EMAIL_REGEX.test(email)) {
    errors.email = 'Enter a valid email address (e.g. billing@company.com).';
  }

  if (
    form.lifetimeValue !== undefined &&
    form.lifetimeValue !== null &&
    String(form.lifetimeValue).trim() !== ''
  ) {
    const ltv = Number(form.lifetimeValue);
    if (!Number.isFinite(ltv) || ltv < 0) {
      errors.lifetimeValue = 'Lifetime value must be 0 or greater.';
    }
  }

  const followUp = String(form.followUpDate || '').trim();
  if (followUp && !ISO_DATE_REGEX.test(followUp)) {
    errors.followUpDate = 'Follow-up date must be in YYYY-MM-DD format.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export interface LeadFormInput {
  title: string;
  contactName: string;
  email: string;
  estimatedValue?: string | number;
  followUpDate?: string;
}

export function validateLeadForm(
  form: LeadFormInput
): ValidationResult<'title' | 'contactName' | 'email' | 'estimatedValue' | 'followUpDate'> {
  const errors: Partial<
    Record<'title' | 'contactName' | 'email' | 'estimatedValue' | 'followUpDate', string>
  > = {};

  if (String(form.title || '').trim().length < 2) {
    errors.title = 'Opportunity title must be at least 2 characters.';
  }
  if (String(form.contactName || '').trim().length < 2) {
    errors.contactName = 'Contact person name must be at least 2 characters.';
  }
  if (!EMAIL_REGEX.test(String(form.email || '').trim().toLowerCase())) {
    errors.email = 'Enter a valid contact email address.';
  }

  if (
    form.estimatedValue !== undefined &&
    form.estimatedValue !== null &&
    String(form.estimatedValue).trim() !== ''
  ) {
    const val = Number(form.estimatedValue);
    if (!Number.isFinite(val) || val < 0) {
      errors.estimatedValue = 'Estimated deal value cannot be negative.';
    }
  }

  const followUp = String(form.followUpDate || '').trim();
  if (followUp && !ISO_DATE_REGEX.test(followUp)) {
    errors.followUpDate = 'Follow-up date must be in YYYY-MM-DD format.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Builds an explicit PUT /customers/:id payload for archiving or restoring.
 * Importantly clears status === 'archived' back to 'active' on restore so
 * `upsertCustomerWorkflow` does not keep the customer archived.
 */
export function buildCustomerArchivePayload(
  customer: Record<string, any>,
  archive: boolean
): Record<string, any> {
  const nextStatus = archive
    ? 'archived'
    : customer.status === 'archived' || !customer.status
      ? 'active'
      : customer.status;

  return {
    name: customer.name,
    email: customer.email,
    company: customer.company ?? '',
    phone: customer.phone ?? '',
    address: customer.address ?? '',
    taxId: customer.taxId ?? '',
    status: nextStatus,
    lifetimeValue: customer.lifetimeValue ?? '0',
    followUpDate: customer.followUpDate ?? '',
    notes: customer.notes ?? '',
    isArchived: archive,
  };
}

export interface NormalizedLeadTimelineEntry {
  timestamp: string;
  event: string;
  detail: string;
  actorEmail: string;
}

/**
 * Normalizes lead timeline JSON saved by `upsertLeadWorkflow` / `convertLeadToCustomerWorkflow`
 * (which uses `{ timestamp, actorEmail, event, detail }`) as well as any legacy entries,
 * sorted newest-first.
 */
export function parseLeadTimeline(rawJson: unknown): NormalizedLeadTimelineEntry[] {
  let parsed: any[] = [];
  if (Array.isArray(rawJson)) {
    parsed = rawJson;
  } else if (typeof rawJson === 'string' && rawJson.trim()) {
    try {
      const val = JSON.parse(rawJson);
      if (Array.isArray(val)) parsed = val;
    } catch {
      parsed = [];
    }
  }

  return parsed
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      timestamp: String(item.timestamp || ''),
      event: String(item.event || item.action || 'ACTIVITY'),
      detail: String(item.detail || item.note || ''),
      actorEmail: String(item.actorEmail || item.actor || 'Workspace Member'),
    }))
    .sort((a, b) => {
      const aTime = Date.parse(a.timestamp);
      const bTime = Date.parse(b.timestamp);
      if (!Number.isNaN(aTime) && !Number.isNaN(bTime)) {
        return bTime - aTime;
      }
      return 0;
    });
}

export function classifyFollowUpStatus(
  followUpDate: string | null | undefined,
  todayIso = getTodayIsoDate()
): 'overdue' | 'today' | 'upcoming' | 'none' {
  const clean = typeof followUpDate === 'string' ? followUpDate.trim() : '';
  if (!clean) return 'none';
  if (!ISO_DATE_REGEX.test(clean)) return 'upcoming';
  if (clean < todayIso) return 'overdue';
  if (clean === todayIso) return 'today';
  return 'upcoming';
}

export function buildCustomersCsvContent(customers: any[]): string {
  const headers = [
    'id',
    'name',
    'email',
    'company',
    'phone',
    'taxId',
    'address',
    'status',
    'lifetimeValue',
    'followUpDate',
  ];

  const rows = (Array.isArray(customers) ? customers : []).map((c: any) =>
    headers.map((h) => c?.[h] ?? '')
  );

  return buildCsvDocument(headers, rows);
}

const MAX_CSV_ROWS = 500;

const CSV_HEADER_ALIASES: Record<string, string> = {
  id: 'id',
  name: 'name',
  customername: 'name',
  fullname: 'name',
  contactname: 'name',
  email: 'email',
  emailaddress: 'email',
  company: 'company',
  companyname: 'company',
  organization: 'company',
  account: 'company',
  phone: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
  telephone: 'phone',
  whatsapp: 'phone',
  taxid: 'taxId',
  gst: 'taxId',
  gstin: 'taxId',
  vat: 'taxId',
  vatid: 'taxId',
  address: 'address',
  billingaddress: 'address',
  streetaddress: 'address',
  lifetimevalue: 'lifetimeValue',
  ltv: 'lifetimeValue',
  status: 'status',
  accountstatus: 'status',
  followupdate: 'followUpDate',
  followup: 'followUpDate',
  notes: 'notes',
  note: 'notes',
  comments: 'notes',
};

function normalizeCsvHeaderName(rawHeader: string): string {
  const trimmed = rawHeader.trim();
  const compact = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  return CSV_HEADER_ALIASES[compact] || trimmed;
}

function scanRfc4180CsvMatrix(rawText: string): { rows: string[][]; error?: string } {
  const raw = String(rawText || '');
  const clean = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (!clean.trim()) {
    return {
      rows: [],
      error: 'CSV input is empty. Provide a header row and at least one customer row.',
    };
  }
  if (clean.length > MAX_CSV_BYTES || getUtf8ByteLength(clean) > MAX_CSV_BYTES) {
    return {
      rows: [],
      error: 'CSV payload exceeds the 512 KB maximum size limit.',
    };
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let atFieldStart = true;
  let expectingDelimiter = false;
  let currentRowLine = 1;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];

    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
          expectingDelimiter = true;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (expectingDelimiter) {
      if (ch === ' ' || ch === '\t') {
        continue;
      }
      if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
        atFieldStart = true;
        expectingDelimiter = false;
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && clean[i + 1] === '\n') i++;
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        atFieldStart = true;
        expectingDelimiter = false;
        currentRowLine++;
        continue;
      }
      return {
        rows: [],
        error: `Malformed CSV: unexpected character "${ch}" after closing quote near row ${currentRowLine}.`,
      };
    }

    if (ch === '"') {
      if (atFieldStart && currentField.trim() === '') {
        currentField = '';
        inQuotes = true;
        atFieldStart = false;
        continue;
      }
      return {
        rows: [],
        error: `Malformed CSV: unescaped quote inside unquoted field near row ${currentRowLine}.`,
      };
    }

    if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
      atFieldStart = true;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      atFieldStart = true;
      currentRowLine++;
      continue;
    }

    if (atFieldStart && (ch === ' ' || ch === '\t')) {
      currentField += ch;
    } else {
      atFieldStart = false;
      currentField += ch;
    }
  }

  if (inQuotes) {
    return {
      rows: [],
      error: `Malformed CSV: unclosed quote detected starting around row ${currentRowLine}.`,
    };
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  return { rows };
}

export function parseCustomersCsvText(rawText: string): {
  headers: string[];
  rows: Array<Record<string, string>>;
  error?: string;
} {
  const scanned = scanRfc4180CsvMatrix(rawText);
  if (scanned.error) {
    return {
      headers: [],
      rows: [],
      error: scanned.error,
    };
  }

  if (scanned.rows.length < 2) {
    return {
      headers: [],
      rows: [],
      error: 'CSV must include a header row and at least one customer data row.',
    };
  }

  const headers = scanned.rows[0].map((h) => normalizeCsvHeaderName(h));
  if (!headers.includes('name') || !headers.includes('email')) {
    return {
      headers,
      rows: [],
      error: 'CSV header must include both "name" and "email" columns.',
    };
  }

  const dataRows = scanned.rows.slice(1);
  if (dataRows.length > MAX_CSV_ROWS) {
    return {
      headers,
      rows: [],
      error: `CSV exceeds maximum batch size of ${MAX_CSV_ROWS} customer rows (${dataRows.length} supplied).`,
    };
  }

  const rows = dataRows.map((cols) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) {
        record[h] = cols[idx] ?? '';
      }
    });
    return record;
  });

  return { headers, rows };
}

const CRM_FOCUS_CUSTOMER_STORAGE_KEY = 'nexora_crm_focus_customer_id';

export function requestCrmCustomerFocus(customerId: number): void {
  if (typeof window === 'undefined' || !customerId || customerId <= 0) return;
  try {
    window.sessionStorage.setItem(CRM_FOCUS_CUSTOMER_STORAGE_KEY, String(customerId));
  } catch {
    // ignore storage errors in restricted environments
  }
}

export function consumeCrmCustomerFocus(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(CRM_FOCUS_CUSTOMER_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(CRM_FOCUS_CUSTOMER_STORAGE_KEY);
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}
