import { RoleType } from '../types/nexora.ts';
import { getTodayIsoDate, addDaysToIsoDate } from './crmModule.ts';

export const ORDER_STATUS_FLOW = [
  'draft',
  'confirmed',
  'processing',
  'completed',
  'cancelled',
] as const;

export type OrderStatusId = (typeof ORDER_STATUS_FLOW)[number];

export const ORDER_ALLOWED_TRANSITIONS: Record<string, OrderStatusId[]> = {
  draft: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'completed', 'cancelled'],
  processing: ['completed', 'cancelled'],
  completed: [],
  fulfilled: [],
  cancelled: [],
};

export type OrderPaymentStatus =
  | 'paid'
  | 'partially_paid'
  | 'overdue'
  | 'unpaid'
  | 'unbilled'
  | 'cancelled';

export type OrderSortKey =
  | 'newest'
  | 'oldest'
  | 'total_desc'
  | 'total_asc'
  | 'customer'
  | 'status';

export type OrderDateRangeFilter = 'all' | 'today' | '7d' | '30d' | '90d';

export type OrderPaymentFilter =
  | 'all'
  | 'outstanding'
  | 'paid'
  | 'partially_paid'
  | 'unpaid'
  | 'overdue'
  | 'unbilled';

export interface SalesOrderPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewCrm: boolean;
  canViewInventory: boolean;
  canViewBilling: boolean;
  canCreateInvoice: boolean;
}

function toCents(val: unknown): number {
  const num = typeof val === 'number' ? val : Number(val ?? 0);
  if (!Number.isFinite(num) || Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

function resolveModuleRow(
  permsList: readonly any[],
  effectiveRole: string,
  moduleKey: string,
  isOwnerOrAdmin: boolean
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  if (isOwnerOrAdmin) {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }
  if (!Array.isArray(permsList) || permsList.length === 0) {
    return { canView: false, canCreate: false, canEdit: false, canDelete: false };
  }
  const row = permsList.find(
    (p: any) =>
      p &&
      typeof p === 'object' &&
      String(p.role || '').toLowerCase().trim() === effectiveRole &&
      (p.moduleKey === moduleKey || p.module === moduleKey)
  );
  if (!row || typeof row.canView !== 'boolean') {
    return { canView: false, canCreate: false, canEdit: false, canDelete: false };
  }
  return {
    canView: row.canView === true,
    canCreate: row.canCreate === true,
    canEdit: row.canEdit === true,
    canDelete: row.canDelete === true,
  };
}

export function resolveSalesOrdersPermissions(
  bundle: any,
  effectiveRole: RoleType | string,
  options?: { isSuperAdmin?: boolean }
): SalesOrderPermissions {
  const normalizedRole = String(effectiveRole || '').toLowerCase().trim();
  const isFullPrivileged =
    normalizedRole === 'owner' ||
    Boolean(options?.isSuperAdmin) ||
    Boolean(bundle?.userProfile?.isSuperAdmin);

  const permsList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];

  const salesPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'sales-orders',
    isFullPrivileged
  );
  const crmPerm = resolveModuleRow(permsList, normalizedRole, 'crm', isFullPrivileged);
  const invPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'products-inventory',
    isFullPrivileged
  );
  const billingPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'quotations-invoices',
    isFullPrivileged
  );

  return {
    canView: salesPerm.canView,
    canCreate: salesPerm.canCreate,
    canEdit: salesPerm.canEdit,
    canDelete: salesPerm.canDelete,
    canViewCrm: crmPerm.canView,
    canViewInventory: invPerm.canView,
    canViewBilling: billingPerm.canView,
    canCreateInvoice: billingPerm.canCreate,
  };
}

export interface OrderPaymentSummary {
  paymentStatus: OrderPaymentStatus;
  linkedInvoices: any[];
  invoicedAmount: number;
  paidAmount: number;
  outstandingAmount: number;
}

export function computeOrderPaymentSummary(
  order: any,
  invoices: any[] | undefined | null,
  todayIso = getTodayIsoDate()
): OrderPaymentSummary {
  const orderId = Number(order?.id || 0);
  const orderStatus = String(order?.status || 'confirmed').toLowerCase();
  const orderTotalCents = Math.max(0, toCents(order?.totalAmount));
  const invList = Array.isArray(invoices) ? invoices : [];

  const linkedInvoices = invList.filter(
    (inv) =>
      Number(inv?.orderId || 0) === orderId &&
      String(inv?.status || '').toLowerCase() !== 'cancelled'
  );

  if (orderStatus === 'cancelled') {
    return {
      paymentStatus: 'cancelled',
      linkedInvoices,
      invoicedAmount: 0,
      paidAmount: 0,
      outstandingAmount: 0,
    };
  }

  if (linkedInvoices.length === 0) {
    return {
      paymentStatus: 'unbilled',
      linkedInvoices: [],
      invoicedAmount: 0,
      paidAmount: 0,
      outstandingAmount: fromCents(orderTotalCents),
    };
  }

  let invoicedCents = 0;
  let paidCents = 0;
  let balanceDueCents = 0;
  let hasOverdue = false;

  for (const inv of linkedInvoices) {
    const st = String(inv?.status || 'issued').toLowerCase();
    const total = Math.max(0, toCents(inv?.totalAmount));
    const paid =
      st === 'paid'
        ? total
        : Math.min(total, Math.max(0, toCents(inv?.amountPaid)));
    const bal =
      inv?.balanceDue !== undefined && inv?.balanceDue !== null
        ? Math.max(0, toCents(inv.balanceDue))
        : Math.max(0, total - paid);

    invoicedCents += total;
    paidCents += paid;
    balanceDueCents += bal;

    const dueDate = typeof inv?.dueDate === 'string' ? inv.dueDate.trim() : '';
    if (bal > 0 && (st === 'overdue' || (dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && dueDate < todayIso))) {
      hasOverdue = true;
    }
  }

  let paymentStatus: OrderPaymentStatus = 'unpaid';
  if (balanceDueCents === 0 && invoicedCents > 0) {
    paymentStatus = 'paid';
  } else if (hasOverdue) {
    paymentStatus = 'overdue';
  } else if (paidCents > 0) {
    paymentStatus = 'partially_paid';
  }

  return {
    paymentStatus,
    linkedInvoices,
    invoicedAmount: fromCents(invoicedCents),
    paidAmount: fromCents(paidCents),
    outstandingAmount: fromCents(balanceDueCents),
  };
}

export interface SalesOrderOverviewMetrics {
  totalCount: number;
  ordersTodayCount: number;
  draftCount: number;
  confirmedCount: number;
  processingCount: number;
  completedCount: number;
  cancelledCount: number;
  stockDeductedCount: number;
  totalOrderValue: number;
  completedOrderValue: number;
  outstandingOrderAmount: number;
  unbilledCount: number;
  unpaidInvoiceOrdersCount: number;
  overdueInvoiceOrdersCount: number;
}

export function computeSalesOrderOverviewMetrics(
  orders: any[] | undefined | null,
  invoices: any[] | undefined | null,
  nowMs = Date.now(),
  timeZone?: string | null
): SalesOrderOverviewMetrics {
  const list = Array.isArray(orders) ? orders : [];
  const todayIso = getTodayIsoDate(nowMs, timeZone);

  let ordersTodayCount = 0;
  let draftCount = 0;
  let confirmedCount = 0;
  let processingCount = 0;
  let completedCount = 0;
  let cancelledCount = 0;
  let stockDeductedCount = 0;

  let totalValueCents = 0;
  let completedValueCents = 0;
  let outstandingCents = 0;
  let unbilledCount = 0;
  let unpaidInvoiceOrdersCount = 0;
  let overdueInvoiceOrdersCount = 0;

  for (const ord of list) {
    const status = String(ord?.status || 'confirmed').toLowerCase();
    const totalCents = Math.max(0, toCents(ord?.totalAmount));

    if (ord?.createdAt) {
      const createdMs = Date.parse(String(ord.createdAt));
      if (!Number.isNaN(createdMs)) {
        const createdIso = getTodayIsoDate(createdMs, timeZone);
        if (createdIso === todayIso) {
          ordersTodayCount++;
        }
      }
    }

    if (ord?.stockDeducted) {
      stockDeductedCount++;
    }

    if (status === 'draft') draftCount++;
    else if (status === 'confirmed') confirmedCount++;
    else if (status === 'processing') processingCount++;
    else if (status === 'completed' || status === 'fulfilled') completedCount++;
    else if (status === 'cancelled') cancelledCount++;

    if (status !== 'cancelled') {
      totalValueCents += totalCents;
      if (status === 'completed' || status === 'fulfilled') {
        completedValueCents += totalCents;
      }

      const pay = computeOrderPaymentSummary(ord, invoices, todayIso);
      outstandingCents += toCents(pay.outstandingAmount);
      if (pay.paymentStatus === 'unbilled') {
        unbilledCount++;
      } else if (pay.paymentStatus === 'overdue') {
        overdueInvoiceOrdersCount++;
        unpaidInvoiceOrdersCount++;
      } else if (
        pay.paymentStatus === 'unpaid' ||
        pay.paymentStatus === 'partially_paid'
      ) {
        unpaidInvoiceOrdersCount++;
      }
    }
  }

  return {
    totalCount: list.length,
    ordersTodayCount,
    draftCount,
    confirmedCount,
    processingCount,
    completedCount,
    cancelledCount,
    stockDeductedCount,
    totalOrderValue: fromCents(totalValueCents),
    completedOrderValue: fromCents(completedValueCents),
    outstandingOrderAmount: fromCents(outstandingCents),
    unbilledCount,
    unpaidInvoiceOrdersCount,
    overdueInvoiceOrdersCount,
  };
}

export interface OrderFilterOptions {
  statusFilter: string;
  paymentFilter?: OrderPaymentFilter;
  dateRangeFilter?: OrderDateRangeFilter;
  searchQuery?: string;
  sortBy?: OrderSortKey;
  todayIso?: string;
  timeZone?: string | null;
  orderItems?: any[];
  invoices?: any[];
}

export function filterAndSortOrders(
  orders: any[] | undefined | null,
  options: OrderFilterOptions
): any[] {
  const list = Array.isArray(orders) ? orders : [];
  const itemsList = Array.isArray(options.orderItems) ? options.orderItems : [];
  const invoicesList = Array.isArray(options.invoices) ? options.invoices : [];
  const q = (options.searchQuery || '').trim().toLowerCase();
  const todayIso = options.todayIso || getTodayIsoDate(Date.now(), options.timeZone);
  const paymentFilter = options.paymentFilter || 'all';
  const dateRangeFilter = options.dateRangeFilter || 'all';

  let minDateIso = '';
  if (dateRangeFilter === 'today') {
    minDateIso = todayIso;
  } else if (dateRangeFilter !== 'all') {
    const days = dateRangeFilter === '7d' ? 7 : dateRangeFilter === '30d' ? 30 : 90;
    minDateIso = addDaysToIsoDate(todayIso, -days);
  }

  const filtered = list.filter((ord) => {
    const status = String(ord?.status || 'confirmed').toLowerCase();
    if (options.statusFilter !== 'all') {
      if (options.statusFilter === 'completed') {
        if (status !== 'completed' && status !== 'fulfilled') return false;
      } else if (status !== options.statusFilter) {
        return false;
      }
    }

    if (minDateIso) {
      let createdIso = '';
      if (ord?.createdAt) {
        const ms = Date.parse(String(ord.createdAt));
        createdIso = !Number.isNaN(ms)
          ? getTodayIsoDate(ms, options.timeZone)
          : String(ord.createdAt).slice(0, 10);
      }
      if (!createdIso || createdIso < minDateIso) {
        return false;
      }
    }

    if (paymentFilter !== 'all') {
      const pay = computeOrderPaymentSummary(ord, invoicesList, todayIso);
      if (paymentFilter === 'outstanding') {
        if (
          pay.paymentStatus === 'paid' ||
          pay.paymentStatus === 'cancelled'
        ) {
          return false;
        }
      } else if (pay.paymentStatus !== paymentFilter) {
        return false;
      }
    }

    if (!q) return true;

    const directMatch =
      String(ord?.orderNumber || '').toLowerCase().includes(q) ||
      String(ord?.customerName || '').toLowerCase().includes(q) ||
      String(ord?.status || '').toLowerCase().includes(q) ||
      String(ord?.notes || '').toLowerCase().includes(q);
    if (directMatch) return true;

    const itemMatch = itemsList.some(
      (it) =>
        Number(it?.orderId) === Number(ord?.id) &&
        (String(it?.productName || '').toLowerCase().includes(q) ||
          String(it?.sku || '').toLowerCase().includes(q))
    );
    if (itemMatch) return true;

    return invoicesList.some(
      (inv) =>
        Number(inv?.orderId) === Number(ord?.id) &&
        String(inv?.invoiceNumber || '').toLowerCase().includes(q)
    );
  });

  const sortBy = options.sortBy || 'newest';
  return [...filtered].sort((a, b) => {
    if (sortBy === 'oldest') {
      return Number(a?.id || 0) - Number(b?.id || 0);
    }
    if (sortBy === 'total_desc') {
      const diff = toCents(b?.totalAmount) - toCents(a?.totalAmount);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'total_asc') {
      const diff = toCents(a?.totalAmount) - toCents(b?.totalAmount);
      return diff !== 0 ? diff : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'customer') {
      const cmp = String(a?.customerName || '').localeCompare(
        String(b?.customerName || '')
      );
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    if (sortBy === 'status') {
      const cmp = String(a?.status || '').localeCompare(String(b?.status || ''));
      return cmp !== 0 ? cmp : Number(b?.id || 0) - Number(a?.id || 0);
    }
    return Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export interface OrderDraftLineInput {
  productId: string;
  sku: string;
  productName: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
}

export interface OrderDraftComputation {
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  lineTotals: number[];
}

export function computeOrderDraftTotals(
  lines: readonly OrderDraftLineInput[]
): OrderDraftComputation {
  let subtotalCents = 0;
  let discountCents = 0;
  let taxCents = 0;
  const lineTotals: number[] = [];

  for (const line of lines) {
    const qty = Math.max(1, Math.trunc(Number(line.quantity || 1)));
    const priceCents = Math.max(0, toCents(line.unitPrice));
    const rawDiscCents = Math.max(0, toCents(line.discountAmount));
    const rate = Math.min(100, Math.max(0, Number(line.taxRate || 0)));

    const grossCents = qty * priceCents;
    const appliedDiscCents = Math.min(grossCents, rawDiscCents);
    const netCents = Math.max(0, grossCents - appliedDiscCents);
    const lineTaxCents = Math.round((netCents * rate) / 100);
    const lineTotalCents = netCents + lineTaxCents;

    subtotalCents += grossCents;
    discountCents += appliedDiscCents;
    taxCents += lineTaxCents;
    lineTotals.push(fromCents(lineTotalCents));
  }

  return {
    subtotal: fromCents(subtotalCents),
    discount: fromCents(discountCents),
    tax: fromCents(taxCents),
    total: fromCents(subtotalCents - discountCents + taxCents),
    lineTotals,
  };
}

export function validateSalesOrderDraft(params: {
  customerName: string;
  lines: readonly OrderDraftLineInput[];
}): { isValid: boolean; error?: string } {
  const cleanCustomer = String(params.customerName || '').trim();
  if (cleanCustomer.length < 2) {
    return {
      isValid: false,
      error: 'Customer name must be at least 2 characters.',
    };
  }
  if (!Array.isArray(params.lines) || params.lines.length === 0) {
    return {
      isValid: false,
      error: 'Add at least one order line item before submitting.',
    };
  }

  for (let i = 0; i < params.lines.length; i++) {
    const ln = params.lines[i];
    const label = `Line ${i + 1}`;
    if (String(ln.productName || '').trim().length < 2) {
      return {
        isValid: false,
        error: `${label}: Product or service description is required.`,
      };
    }
    const qty = Number(ln.quantity);
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 1) {
      return {
        isValid: false,
        error: `${label}: Quantity must be a whole number of at least 1.`,
      };
    }
    const price = Number(ln.unitPrice);
    if (!Number.isFinite(price) || price < 0) {
      return {
        isValid: false,
        error: `${label}: Unit price cannot be negative.`,
      };
    }
    const disc = Number(ln.discountAmount || 0);
    if (!Number.isFinite(disc) || disc < 0) {
      return {
        isValid: false,
        error: `${label}: Discount cannot be negative.`,
      };
    }
    if (toCents(disc) > qty * toCents(price)) {
      return {
        isValid: false,
        error: `${label}: Discount cannot exceed line gross subtotal.`,
      };
    }
    const rate = Number(ln.taxRate || 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      return {
        isValid: false,
        error: `${label}: Tax rate must be between 0% and 100%.`,
      };
    }
  }

  return { isValid: true };
}

export function canTransitionOrderStatus(
  currentStatus: string,
  nextStatus: OrderStatusId
): boolean {
  const cur = String(currentStatus || '').toLowerCase();
  const allowed = ORDER_ALLOWED_TRANSITIONS[cur] || [];
  return allowed.includes(nextStatus);
}

export interface NormalizedOrderStatusHistoryEntry {
  timestamp: string;
  status: string;
  note: string;
  actorEmail: string;
}

export function parseOrderStatusHistory(
  order: any
): NormalizedOrderStatusHistoryEntry[] {
  const raw = order?.statusHistoryJson ?? order?.statusHistory ?? '[]';
  let parsed: any[] = [];
  if (Array.isArray(raw)) {
    parsed = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const candidate = JSON.parse(raw);
      if (Array.isArray(candidate)) parsed = candidate;
    } catch {
      parsed = [];
    }
  }
  return parsed
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      timestamp: String(item.timestamp || ''),
      status: String(item.status || 'updated'),
      note: String(item.note || ''),
      actorEmail: String(item.actorEmail || 'Workspace Member'),
    }))
    .sort((a, b) => {
      const aMs = Date.parse(a.timestamp);
      const bMs = Date.parse(b.timestamp);
      if (!Number.isNaN(aMs) && !Number.isNaN(bMs)) return bMs - aMs;
      return 0;
    });
}
