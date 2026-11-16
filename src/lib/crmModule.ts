import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import {
  buildCsvDocument,
  escapeCsvCell,
  getUtf8ByteLength,
  MAX_CSV_BYTES,
  sanitizeCsvCell,
} from './csv.ts';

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

/**
 * Enforces module-level and field-level PII & commercial sensitivity redaction across a workspace bundle:
 * - CRM & Leads collections, consents, and auditLogs strictly respect `crm:view` & `leads:view`.
 * - Converted customer `notes` sanitize embedded lead provenance (`Converted from Lead #...`)
 *   when `leads:view` is denied.
 * - `products-inventory:view` governs warehouse/stock/procurement collections and sensitive cost/stock product data;
 *   when denied, commercial modules (`sales-orders:view` / `quotations-invoices:view`) only receive a minimal
 *   commercial product catalog without `purchasePrice`, inventory balances, or internal notes.
 * - Related commercial modules (`orders`, `quotations`, `invoices`, `projects`) preserve fields
 *   legitimately required by authorized modules while stripping CRM foreign keys / private notes when `crm:view` is denied.
 * - `conversations` & `messages` are redacted when `whatsapp:view` is denied.
 */
export function filterBundleByRolePermissions<T extends Record<string, any>>(
  bundle: T,
  effectiveRole: RoleType,
  isSuperAdmin = false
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
  const canViewProjects = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'projects-tasks',
    isSuperAdmin
  );
  const canViewWhatsapp = resolveBundleModuleViewPermission(
    permsList,
    effectiveRole,
    'whatsapp',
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

  const filteredCustomers = canViewCrm
    ? Array.isArray(bundle.customers)
      ? bundle.customers.map((c: any) => {
          if (!c || typeof c !== 'object') return c;
          const sanitizedNotes = sanitizeCustomerNotesForLeadAccess(c.notes, canViewLeads);
          return sanitizedNotes !== c.notes ? { ...c, notes: sanitizedNotes } : c;
        })
      : bundle.customers
    : [];

  const filteredConsents = Array.isArray(bundle.contactConsents)
    ? bundle.contactConsents.filter((consent: any) => {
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
      ? bundle.products
      : canViewSalesOrders || canViewBilling
        ? bundle.products.map((p: any) => {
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

  const filteredWarehouses = canViewInventory ? bundle.warehouses : [];
  const filteredWarehouseStock = canViewInventory ? bundle.warehouseStock : [];
  const filteredInventoryTransactions = canViewInventory ? bundle.inventoryTransactions : [];
  const filteredSuppliers = canViewInventory ? bundle.suppliers : [];
  const filteredPurchaseOrders = canViewInventory ? bundle.purchaseOrders : [];
  const filteredPurchaseOrderItems = canViewInventory ? bundle.purchaseOrderItems : [];
  const filteredGoodsReceipts = canViewInventory ? bundle.goodsReceipts : [];
  const filteredPurchaseReturns = canViewInventory ? bundle.purchaseReturns : [];
  const filteredSupplierPayments = canViewInventory ? bundle.supplierPayments : [];

  const filteredOrders = Array.isArray(bundle.orders)
    ? !canViewSalesOrders && !canViewBilling && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : bundle.orders.map((order: any) => {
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
      : bundle.orderItems
    : bundle.orderItems;

  const filteredQuotations = Array.isArray(bundle.quotations)
    ? !canViewBilling && !canViewCrm
      ? []
      : bundle.quotations.map((q: any) => {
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
      : bundle.quotationItems
    : bundle.quotationItems;

  const filteredInvoices = Array.isArray(bundle.invoices)
    ? !canViewBilling && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : bundle.invoices.map((inv: any) => {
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
      : bundle.invoiceItems
    : bundle.invoiceItems;

  const filteredProjects = Array.isArray(bundle.projects)
    ? !canViewProjects && !canViewCrm && !canViewOverview && !canViewAnalytics
      ? []
      : bundle.projects.map((proj: any) => {
          if (!proj || typeof proj !== 'object') return proj;
          if (canViewProjects) return proj;
          return {
            ...proj,
            clientName: null,
            description: null,
          };
        })
    : bundle.projects;

  const filteredConversations = Array.isArray(bundle.conversations)
    ? canViewWhatsapp
      ? bundle.conversations.map((conv: any) => {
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
      : []
    : bundle.messages;

  const filteredAuditLogs = Array.isArray(bundle.auditLogs)
    ? bundle.auditLogs
        .filter((log: any) => {
          if (!log || typeof log !== 'object') return false;
          if (!canViewCrm && isCustomerAuditEntry(log)) return false;
          if (!canViewLeads && isLeadAuditEntry(log)) return false;
          if (!canViewInventory && isInventoryAuditEntry(log)) return false;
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
          return nextLog;
        })
    : bundle.auditLogs;

  return {
    ...bundle,
    customers: filteredCustomers,
    leads: canViewLeads ? bundle.leads : [],
    contactConsents: filteredConsents,
    products: filteredProducts,
    warehouses: filteredWarehouses,
    warehouseStock: filteredWarehouseStock,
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
    projects: filteredProjects,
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
  totalLifetimeValue: number;
  followUpsDueCount: number;
  overdueFollowUpsCount: number;
  taxVerifiedCount: number;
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

  return {
    activeCount,
    archivedCount,
    onboardingCount,
    churnRiskCount,
    totalLifetimeValue: fromCents(totalLtvCents),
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
  wonValue: number;
  lostCount: number;
  conversionRate: number;
  overdueFollowUpsCount: number;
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
  let lostCount = 0;
  let openCount = 0;
  let overdueFollowUpsCount = 0;

  for (const l of list) {
    const stage = (l?.stage || 'qualified') as LeadStageId;
    if (Object.prototype.hasOwnProperty.call(stageCounts, stage)) {
      stageCounts[stage]++;
    }

    const valCents = toCents(l?.estimatedValue);
    totalCents += valCents;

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
      if (followUp && ISO_DATE_REGEX.test(followUp) && followUp < todayIso) {
        overdueFollowUpsCount++;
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
    wonValue: fromCents(wonCents),
    lostCount,
    conversionRate,
    overdueFollowUpsCount,
    stageCounts,
  };
}

export type CustomerSortKey = 'newest' | 'name' | 'ltv' | 'follow_up';

export interface CustomerFilterOptions {
  archiveTab: 'active' | 'archived';
  statusFilter: 'all' | 'active' | 'onboarding' | 'churn_risk';
  searchQuery: string;
  sortBy: CustomerSortKey;
}

export function filterAndSortCustomers(
  customers: any[] | undefined | null,
  options: CustomerFilterOptions
): any[] {
  const list = Array.isArray(customers) ? customers : [];
  const q = options.searchQuery.trim().toLowerCase();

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
    if (!q) return true;
    return (
      String(c?.name || '').toLowerCase().includes(q) ||
      String(c?.email || '').toLowerCase().includes(q) ||
      String(c?.company || '').toLowerCase().includes(q) ||
      String(c?.phone || '').toLowerCase().includes(q) ||
      String(c?.taxId || '').toLowerCase().includes(q)
    );
  });

  return [...filtered].sort((a, b) => {
    if (options.sortBy === 'name') {
      return String(a?.name || '').localeCompare(String(b?.name || ''));
    }
    if (options.sortBy === 'ltv') {
      const diff = toCents(b?.lifetimeValue) - toCents(a?.lifetimeValue);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (options.sortBy === 'follow_up') {
      const aDate = String(a?.followUpDate || '9999-12-31');
      const bDate = String(b?.followUpDate || '9999-12-31');
      const cmp = aDate.localeCompare(bDate);
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    return Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export type LeadSortKey = 'newest' | 'value_desc' | 'priority' | 'follow_up';

export interface LeadFilterOptions {
  stageFilter: string;
  priorityFilter: string;
  assigneeFilter?: string;
  searchQuery: string;
  sortBy?: LeadSortKey;
}

const PRIORITY_RANK: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export function filterAndSortLeads(
  leads: any[] | undefined | null,
  options: LeadFilterOptions
): any[] {
  const list = Array.isArray(leads) ? leads : [];
  const q = options.searchQuery.trim().toLowerCase();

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
    if (!q) return true;
    return (
      String(l?.title || '').toLowerCase().includes(q) ||
      String(l?.contactName || '').toLowerCase().includes(q) ||
      String(l?.email || '').toLowerCase().includes(q) ||
      String(l?.company || '').toLowerCase().includes(q) ||
      String(l?.phone || '').toLowerCase().includes(q) ||
      String(l?.source || '').toLowerCase().includes(q) ||
      String(l?.assignedToName || '').toLowerCase().includes(q)
    );
  });

  const sortBy = options.sortBy || 'newest';
  return [...filtered].sort((a, b) => {
    if (sortBy === 'value_desc') {
      const diff = toCents(b?.estimatedValue) - toCents(a?.estimatedValue);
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
