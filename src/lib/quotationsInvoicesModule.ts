import { RoleType } from '../types/nexora.ts';
import { addDaysToIsoDate, getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';

export type CommercialTabId = 'overview' | 'quotations' | 'invoices' | 'payments';

export type QuotationStatusId = 'draft' | 'sent' | 'accepted' | 'rejected' | 'converted';
export type QuotationDisplayStatusId = QuotationStatusId | 'expired';

export type QuotationTabStatusFilter =
  | 'all'
  | 'draft'
  | 'sent'
  | 'accepted'
  | 'rejected'
  | 'converted'
  | 'expired';

export type InvoiceStatusId =
  | 'draft'
  | 'issued'
  | 'sent'
  | 'paid'
  | 'partially_paid'
  | 'overdue'
  | 'cancelled';

export type InvoicePaymentStatusId =
  | 'paid'
  | 'partially_paid'
  | 'overdue'
  | 'unpaid'
  | 'cancelled';

export type InvoiceTabStatusFilter =
  | 'all'
  | 'unpaid'
  | 'partially_paid'
  | 'paid'
  | 'overdue'
  | 'draft'
  | 'issued'
  | 'sent'
  | 'cancelled';

export type CommercialDateRangeFilter = 'all' | 'today' | '7d' | '30d' | '90d';

export type QuotationSortKey =
  | 'newest'
  | 'oldest'
  | 'valid_until_asc'
  | 'total_desc'
  | 'total_asc'
  | 'customer';

export type InvoiceSortKey =
  | 'newest'
  | 'oldest'
  | 'due_date_asc'
  | 'total_desc'
  | 'balance_desc'
  | 'customer';

export type PaymentSortKey = 'newest' | 'oldest' | 'amount_desc' | 'amount_asc';

export interface QuotationsInvoicesPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewCrm: boolean;
  canViewSalesOrders: boolean;
  canCreateSalesOrder: boolean;
  canViewInventory: boolean;
  canViewNotifications: boolean;
}

export interface CommercialDraftLineInput {
  productId?: number | string | null;
  sku?: string;
  description: string;
  quantity: number;
  unitPrice: number | string;
  discountAmount?: number | string;
  taxRate?: number | string;
}

export interface ComputedDraftLineResult {
  index: number;
  productId: number | null;
  sku: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  taxRate: number;
  taxAmount: number;
  lineTotal: number;
}

export interface CommercialDraftTotals {
  items: ComputedDraftLineResult[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

export interface InvoiceFinancialState {
  rawStatus: string;
  paymentStatus: InvoicePaymentStatusId;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  isCancelled: boolean;
  isPaid: boolean;
  isPartiallyPaid: boolean;
  isOverdue: boolean;
  overdueDays: number;
}

export interface QuotationDisplayState {
  rawStatus: string;
  displayStatus: QuotationDisplayStatusId | string;
  isExpired: boolean;
  isConverted: boolean;
  convertedOrderId: number | null;
  convertedInvoiceId: number | null;
}

export interface CommercialActivityEntry {
  id: string;
  kind: 'quotation' | 'invoice' | 'payment';
  entityId: number;
  title: string;
  subtitle: string;
  amount: number;
  status: string;
  timestamp: string;
  ms: number;
}

export interface QuotationsInvoicesOverviewMetrics {
  totalQuotations: number;
  draftQuotations: number;
  sentQuotations: number;
  acceptedQuotations: number;
  rejectedQuotations: number;
  expiredQuotations: number;
  rejectedOrExpiredQuotations: number;
  convertedQuotations: number;
  openQuotationPipelineValue: number;
  totalInvoices: number;
  paidInvoices: number;
  partiallyPaidInvoices: number;
  unpaidInvoices: number;
  overdueInvoices: number;
  cancelledInvoices: number;
  totalInvoicedAmount: number;
  totalCollectedAmount: number;
  outstandingAmount: number;
  collectionRatePct: number;
  totalPaymentsCount: number;
  paymentMethodBreakdown: Array<{ method: string; count: number; totalAmount: number }>;
  recentActivities: CommercialActivityEntry[];
}

export function toCents(val: unknown): number {
  const num = typeof val === 'number' ? val : Number(val ?? 0);
  if (!Number.isFinite(num) || Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

function resolveModuleRow(
  permsList: readonly any[],
  effectiveRole: string,
  moduleKey: string,
  isFullPrivileged: boolean
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  if (isFullPrivileged) {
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

/**
 * Resolves strict fail-closed permissions for Quotations & Invoices and linked modules.
 */
export function resolveQuotationsInvoicesPermissions(
  bundle: any,
  effectiveRole: RoleType | string,
  options?: { isSuperAdmin?: boolean }
): QuotationsInvoicesPermissions {
  const normalizedRole = String(effectiveRole || '').toLowerCase().trim();
  const isFullPrivileged =
    normalizedRole === 'owner' ||
    Boolean(options?.isSuperAdmin) ||
    Boolean(bundle?.userProfile?.isSuperAdmin);

  const permsList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];

  const qiPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'quotations-invoices',
    isFullPrivileged
  );
  const crmPerm = resolveModuleRow(permsList, normalizedRole, 'crm', isFullPrivileged);
  const salesPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'sales-orders',
    isFullPrivileged
  );
  const invPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'products-inventory',
    isFullPrivileged
  );
  const notifPerm = resolveModuleRow(
    permsList,
    normalizedRole,
    'notifications',
    isFullPrivileged
  );

  return {
    canView: qiPerm.canView,
    canCreate: qiPerm.canCreate,
    canEdit: qiPerm.canEdit,
    canDelete: qiPerm.canDelete,
    canViewCrm: crmPerm.canView,
    canViewSalesOrders: salesPerm.canView,
    canCreateSalesOrder: salesPerm.canCreate,
    canViewInventory: invPerm.canView,
    canViewNotifications: notifPerm.canView,
  };
}

/**
 * Mirrors `computeServerLineItems` in src/db/workflows.ts using exact integer-cent math.
 */
export function computeCommercialDraftTotals(
  rawLines: readonly CommercialDraftLineInput[],
  defaultTaxRate = 0
): CommercialDraftTotals {
  let subtotalCents = 0;
  let totalDiscountCents = 0;
  let totalTaxCents = 0;
  let grandTotalCents = 0;
  let fallbackRate = Number.isFinite(Number(defaultTaxRate))
    ? Math.max(0, Number(defaultTaxRate))
    : 0;

  const items: ComputedDraftLineResult[] = (Array.isArray(rawLines) ? rawLines : []).map(
    (raw, idx) => {
      const qtyNum = Math.floor(Number(raw?.quantity ?? 0));
      const qty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 0;
      const unitPriceCents = Math.max(0, toCents(raw?.unitPrice));
      const rawDiscountCents = Math.max(0, toCents(raw?.discountAmount));
      const grossLineCents = qty * unitPriceCents;
      const discountCents = Math.min(grossLineCents, rawDiscountCents);

      const parsedRate =
        raw?.taxRate !== undefined && raw?.taxRate !== null && String(raw.taxRate).trim() !== ''
          ? Number(raw.taxRate)
          : fallbackRate;
      const taxRateNum =
        Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 100
          ? parsedRate
          : fallbackRate;
      fallbackRate = taxRateNum;

      const taxableLineCents = grossLineCents - discountCents;
      const lineTaxCents = Math.round((taxableLineCents * taxRateNum) / 100);
      const lineTotalCents = taxableLineCents + lineTaxCents;

      subtotalCents += grossLineCents;
      totalDiscountCents += discountCents;
      totalTaxCents += lineTaxCents;
      grandTotalCents += lineTotalCents;

      const parsedProdId = Number(raw?.productId ?? 0);
      return {
        index: idx,
        productId: Number.isFinite(parsedProdId) && parsedProdId > 0 ? parsedProdId : null,
        sku: String(raw?.sku || '').trim() || null,
        description: String(raw?.description || '').trim(),
        quantity: qty,
        unitPrice: fromCents(unitPriceCents),
        discountAmount: fromCents(discountCents),
        taxRate: taxRateNum,
        taxAmount: fromCents(lineTaxCents),
        lineTotal: fromCents(lineTotalCents),
      };
    }
  );

  return {
    items,
    subtotal: fromCents(subtotalCents),
    discount: fromCents(totalDiscountCents),
    tax: fromCents(totalTaxCents),
    total: fromCents(grandTotalCents),
  };
}

export function validateCommercialDraft(input: {
  mode: 'quotation' | 'invoice';
  clientName: string;
  dueDateOrValidUntil: string;
  lines: readonly CommercialDraftLineInput[];
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const name = String(input.clientName || '').trim();
  if (name.length < 2) {
    errors.push('Customer or client name must be at least 2 characters.');
  }

  const targetDate = String(input.dueDateOrValidUntil || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    errors.push(
      input.mode === 'quotation'
        ? 'Valid-until date must be in YYYY-MM-DD format.'
        : 'Invoice due date must be in YYYY-MM-DD format.'
    );
  }

  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (lines.length === 0) {
    errors.push('Add at least one line item before submitting.');
  }

  lines.forEach((line, idx) => {
    const label = String(line?.description || '').trim();
    if (!label) {
      errors.push(`Line #${idx + 1}: item description is required.`);
    }
    const qtyRaw = Number(line?.quantity);
    if (!Number.isFinite(qtyRaw) || qtyRaw < 1 || !Number.isInteger(qtyRaw) || qtyRaw > 1_000_000) {
      errors.push(`Line #${idx + 1}: quantity must be a whole number of at least 1.`);
    }
    const unitPriceRaw = Number(line?.unitPrice);
    if (!Number.isFinite(unitPriceRaw) || unitPriceRaw < 0) {
      errors.push(`Line #${idx + 1}: unit price cannot be negative.`);
    }
    const discountRaw = Number(line?.discountAmount ?? 0);
    if (!Number.isFinite(discountRaw) || discountRaw < 0) {
      errors.push(`Line #${idx + 1}: discount cannot be negative.`);
    } else if (
      Number.isFinite(qtyRaw) &&
      qtyRaw >= 1 &&
      Number.isFinite(unitPriceRaw) &&
      toCents(discountRaw) > Math.floor(qtyRaw) * toCents(unitPriceRaw)
    ) {
      errors.push(`Line #${idx + 1}: discount cannot exceed gross line subtotal.`);
    }
    const taxRaw = Number(line?.taxRate ?? 0);
    if (!Number.isFinite(taxRaw) || taxRaw < 0 || taxRaw > 100) {
      errors.push(`Line #${idx + 1}: tax rate must be between 0% and 100%.`);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validatePaymentPayload(input: {
  amount: number | string;
  balanceDue: number | string;
  invoiceStatus: string;
}): { valid: boolean; error: string | null; parsedAmount: number } {
  const status = String(input.invoiceStatus || '').toLowerCase();
  if (status === 'cancelled') {
    return {
      valid: false,
      error: 'Cannot record a payment against a cancelled invoice.',
      parsedAmount: 0,
    };
  }

  const balance = Math.max(0, fromCents(toCents(input.balanceDue)));
  if (status === 'paid' || balance <= 0) {
    return {
      valid: false,
      error: 'This invoice is already fully settled.',
      parsedAmount: 0,
    };
  }

  const parsed = Number(input.amount);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed) || parsed <= 0) {
    return {
      valid: false,
      error: 'Enter a valid payment amount greater than zero.',
      parsedAmount: 0,
    };
  }

  if (parsed > balance + 0.01) {
    return {
      valid: false,
      error: `Payment amount (${parsed.toFixed(2)}) cannot exceed remaining balance (${balance.toFixed(2)}).`,
      parsedAmount: parsed,
    };
  }

  return {
    valid: true,
    error: null,
    parsedAmount: fromCents(toCents(parsed)),
  };
}

export function isQuotationExpired(quotation: any, todayIso = getTodayIsoDate()): boolean {
  const status = String(quotation?.status || 'sent').toLowerCase();
  if (status !== 'draft' && status !== 'sent') return false;
  const validUntil = typeof quotation?.validUntil === 'string' ? quotation.validUntil.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) return false;
  return validUntil < todayIso;
}

export function getQuotationDisplayStatus(
  quotation: any,
  todayIso = getTodayIsoDate()
): QuotationDisplayState {
  const rawStatus = String(quotation?.status || 'sent').toLowerCase();
  const convertedOrderId =
    Number(quotation?.convertedOrderId || 0) > 0 ? Number(quotation.convertedOrderId) : null;
  const convertedInvoiceId =
    Number(quotation?.convertedInvoiceId || 0) > 0 ? Number(quotation.convertedInvoiceId) : null;
  const isConverted =
    rawStatus === 'converted' || convertedOrderId !== null || convertedInvoiceId !== null;
  const expired = !isConverted && isQuotationExpired(quotation, todayIso);
  const displayStatus: QuotationDisplayStatusId | string = isConverted
    ? 'converted'
    : expired
    ? 'expired'
    : rawStatus;

  return {
    rawStatus,
    displayStatus,
    isExpired: expired,
    isConverted,
    convertedOrderId,
    convertedInvoiceId,
  };
}

export function getQuotationAllowedStatusTransitions(
  quotation: any
): Array<'draft' | 'sent' | 'accepted' | 'rejected'> {
  const status = String(quotation?.status || '').toLowerCase();
  const isConverted =
    status === 'converted' ||
    Number(quotation?.convertedOrderId || 0) > 0 ||
    Number(quotation?.convertedInvoiceId || 0) > 0;
  if (isConverted) return [];

  if (status === 'draft') return ['sent', 'accepted', 'rejected'];
  if (status === 'sent') return ['accepted', 'rejected', 'draft'];
  if (status === 'accepted') return ['rejected', 'sent'];
  if (status === 'rejected') return ['draft', 'sent'];
  return [];
}

function diffIsoCalendarDays(fromIso: string, toIso: string): number {
  const m1 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromIso);
  const m2 = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toIso);
  if (!m1 || !m2) return 0;
  const utc1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]));
  const utc2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
  return Math.max(0, Math.round((utc2 - utc1) / 86400000));
}

export function computeInvoiceFinancialState(
  invoice: any,
  todayIso = getTodayIsoDate()
): InvoiceFinancialState {
  const rawStatus = String(invoice?.status || 'issued').toLowerCase();
  const totalCents = Math.max(0, toCents(invoice?.totalAmount));

  if (rawStatus === 'cancelled') {
    return {
      rawStatus,
      paymentStatus: 'cancelled',
      totalAmount: fromCents(totalCents),
      amountPaid: 0,
      balanceDue: 0,
      isCancelled: true,
      isPaid: false,
      isPartiallyPaid: false,
      isOverdue: false,
      overdueDays: 0,
    };
  }

  const rawPaidCents = Math.max(0, toCents(invoice?.amountPaid));
  const paidCents = rawStatus === 'paid' ? totalCents : Math.min(totalCents, rawPaidCents);
  const rawBalanceCents =
    invoice?.balanceDue !== undefined && invoice?.balanceDue !== null
      ? Math.max(0, toCents(invoice.balanceDue))
      : Math.max(0, totalCents - paidCents);

  const isPaid = rawStatus === 'paid' || (totalCents > 0 && rawBalanceCents === 0 && paidCents >= totalCents);
  const balanceCents = isPaid ? 0 : rawBalanceCents;
  const dueDate = typeof invoice?.dueDate === 'string' ? invoice.dueDate.trim() : '';
  const pastDueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && dueDate < todayIso;
  const isOverdue = !isPaid && balanceCents > 0 && (rawStatus === 'overdue' || pastDueDate);
  const overdueDays = isOverdue && pastDueDate ? diffIsoCalendarDays(dueDate, todayIso) : 0;
  const isPartiallyPaid = !isPaid && paidCents > 0;

  let paymentStatus: InvoicePaymentStatusId = 'unpaid';
  if (isPaid) {
    paymentStatus = 'paid';
  } else if (isOverdue) {
    paymentStatus = 'overdue';
  } else if (isPartiallyPaid || rawStatus === 'partially_paid') {
    paymentStatus = 'partially_paid';
  }

  return {
    rawStatus,
    paymentStatus,
    totalAmount: fromCents(totalCents),
    amountPaid: fromCents(paidCents),
    balanceDue: fromCents(balanceCents),
    isCancelled: false,
    isPaid,
    isPartiallyPaid,
    isOverdue,
    overdueDays,
  };
}

export function getInvoiceAllowedStatusUpdates(
  invoice: any,
  todayIso = getTodayIsoDate()
): Array<'issued' | 'sent' | 'overdue' | 'cancelled'> {
  const fin = computeInvoiceFinancialState(invoice, todayIso);
  if (fin.isCancelled || fin.isPaid) return [];

  if (fin.isPartiallyPaid || fin.rawStatus === 'partially_paid') {
    const next: Array<'issued' | 'sent' | 'overdue' | 'cancelled'> = ['sent'];
    if (fin.rawStatus !== 'overdue') next.push('overdue');
    return next;
  }

  if (fin.rawStatus === 'draft') return ['issued', 'sent', 'cancelled'];
  if (fin.rawStatus === 'issued') return ['sent', 'overdue', 'cancelled'];
  if (fin.rawStatus === 'sent') return ['overdue', 'cancelled'];
  if (fin.rawStatus === 'overdue') return ['sent', 'cancelled'];
  return [];
}

function getRecordTimestampMs(row: any): number {
  const candidates = [row?.paidAt, row?.createdAt, row?.updatedAt, row?.validUntil, row?.dueDate];
  for (const val of candidates) {
    if (!val) continue;
    const ms = new Date(String(val)).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function matchesDateRange(
  row: any,
  range: CommercialDateRangeFilter,
  todayIso: string,
  timeZone?: string | null
): boolean {
  if (range === 'all') return true;
  const createdIso = row?.createdAt
    ? getTodayIsoDate(new Date(String(row.createdAt)).getTime() || Date.now(), timeZone)
    : row?.paidAt
    ? getTodayIsoDate(new Date(String(row.paidAt)).getTime() || Date.now(), timeZone)
    : '';
  if (!createdIso || !/^\d{4}-\d{2}-\d{2}$/.test(createdIso)) return true;
  if (range === 'today') return createdIso === todayIso;
  const daysBack = range === '7d' ? -7 : range === '30d' ? -30 : -90;
  const cutoff = addDaysToIsoDate(todayIso, daysBack);
  return createdIso >= cutoff && createdIso <= todayIso;
}

export function filterAndSortQuotations(input: {
  quotations: any[];
  quotationItems?: any[];
  searchQuery: string;
  statusFilter: QuotationTabStatusFilter;
  customerIdFilter?: string;
  dateRange?: CommercialDateRangeFilter;
  sortKey?: QuotationSortKey;
  todayIso?: string;
  timeZone?: string | null;
}): any[] {
  const todayIso = input.todayIso || getTodayIsoDate(Date.now(), input.timeZone);
  const q = String(input.searchQuery || '').trim().toLowerCase();
  const itemsByQuoteId = new Map<number, any[]>();
  (input.quotationItems || []).forEach((item) => {
    const qId = Number(item?.quotationId || 0);
    if (!qId) return;
    const list = itemsByQuoteId.get(qId) || [];
    list.push(item);
    itemsByQuoteId.set(qId, list);
  });

  const filtered = (Array.isArray(input.quotations) ? input.quotations : []).filter((qt) => {
    const state = getQuotationDisplayStatus(qt, todayIso);

    if (input.statusFilter !== 'all') {
      if (input.statusFilter === 'expired') {
        if (!state.isExpired) return false;
      } else if (input.statusFilter === 'converted') {
        if (!state.isConverted) return false;
      } else if (state.displayStatus !== input.statusFilter) {
        return false;
      }
    }

    if (input.customerIdFilter && input.customerIdFilter !== 'all') {
      if (String(qt?.customerId ?? '') !== input.customerIdFilter) return false;
    }

    if (
      input.dateRange &&
      input.dateRange !== 'all' &&
      !matchesDateRange(qt, input.dateRange, todayIso, input.timeZone)
    ) {
      return false;
    }

    if (!q) return true;
    const itemMatch = (itemsByQuoteId.get(Number(qt?.id || 0)) || []).some((it) =>
      `${it?.description || ''} ${it?.sku || ''}`.toLowerCase().includes(q)
    );
    return (
      itemMatch ||
      String(qt?.quotationNumber || '').toLowerCase().includes(q) ||
      String(qt?.clientName || qt?.customerName || '').toLowerCase().includes(q) ||
      String(qt?.clientEmail || qt?.customerEmail || '').toLowerCase().includes(q) ||
      String(qt?.notes || '').toLowerCase().includes(q) ||
      state.displayStatus.toLowerCase().includes(q)
    );
  });

  const sortKey = input.sortKey || 'newest';
  return filtered.sort((a, b) => {
    if (sortKey === 'oldest') {
      return getRecordTimestampMs(a) - getRecordTimestampMs(b);
    }
    if (sortKey === 'valid_until_asc') {
      return String(a?.validUntil || '9999-12-31').localeCompare(
        String(b?.validUntil || '9999-12-31')
      );
    }
    if (sortKey === 'total_desc') {
      return toCents(b?.totalAmount) - toCents(a?.totalAmount);
    }
    if (sortKey === 'total_asc') {
      return toCents(a?.totalAmount) - toCents(b?.totalAmount);
    }
    if (sortKey === 'customer') {
      return String(a?.clientName || a?.customerName || '').localeCompare(
        String(b?.clientName || b?.customerName || '')
      );
    }
    return getRecordTimestampMs(b) - getRecordTimestampMs(a) || Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export function filterAndSortInvoices(input: {
  invoices: any[];
  invoiceItems?: any[];
  orders?: any[];
  quotations?: any[];
  searchQuery: string;
  statusFilter: InvoiceTabStatusFilter;
  customerIdFilter?: string;
  dateRange?: CommercialDateRangeFilter;
  sortKey?: InvoiceSortKey;
  todayIso?: string;
  timeZone?: string | null;
}): any[] {
  const todayIso = input.todayIso || getTodayIsoDate(Date.now(), input.timeZone);
  const q = String(input.searchQuery || '').trim().toLowerCase();

  const itemsByInvId = new Map<number, any[]>();
  (input.invoiceItems || []).forEach((item) => {
    const iId = Number(item?.invoiceId || 0);
    if (!iId) return;
    const list = itemsByInvId.get(iId) || [];
    list.push(item);
    itemsByInvId.set(iId, list);
  });

  const orderMap = new Map<number, string>();
  (input.orders || []).forEach((o) => {
    if (o?.id) orderMap.set(Number(o.id), String(o.orderNumber || `#${o.id}`));
  });
  const quoteMap = new Map<number, string>();
  (input.quotations || []).forEach((qt) => {
    if (qt?.id) quoteMap.set(Number(qt.id), String(qt.quotationNumber || `#${qt.id}`));
  });

  const filtered = (Array.isArray(input.invoices) ? input.invoices : []).filter((inv) => {
    const fin = computeInvoiceFinancialState(inv, todayIso);

    if (input.statusFilter !== 'all') {
      if (input.statusFilter === 'paid') {
        if (!fin.isPaid) return false;
      } else if (input.statusFilter === 'unpaid') {
        if (fin.isCancelled || fin.isPaid) return false;
      } else if (input.statusFilter === 'overdue') {
        if (!fin.isOverdue) return false;
      } else if (input.statusFilter === 'partially_paid') {
        if (!fin.isPartiallyPaid) return false;
      } else if (fin.rawStatus !== input.statusFilter) {
        return false;
      }
    }

    if (input.customerIdFilter && input.customerIdFilter !== 'all') {
      if (String(inv?.customerId ?? '') !== input.customerIdFilter) return false;
    }

    if (
      input.dateRange &&
      input.dateRange !== 'all' &&
      !matchesDateRange(inv, input.dateRange, todayIso, input.timeZone)
    ) {
      return false;
    }

    if (!q) return true;
    const linkedOrder = inv?.orderId ? orderMap.get(Number(inv.orderId)) || '' : '';
    const linkedQuote = inv?.quotationId ? quoteMap.get(Number(inv.quotationId)) || '' : '';
    const itemMatch = (itemsByInvId.get(Number(inv?.id || 0)) || []).some((it) =>
      `${it?.description || ''} ${it?.sku || ''}`.toLowerCase().includes(q)
    );

    return (
      itemMatch ||
      linkedOrder.toLowerCase().includes(q) ||
      linkedQuote.toLowerCase().includes(q) ||
      String(inv?.invoiceNumber || '').toLowerCase().includes(q) ||
      String(inv?.clientName || '').toLowerCase().includes(q) ||
      String(inv?.clientEmail || '').toLowerCase().includes(q) ||
      String(inv?.notes || '').toLowerCase().includes(q) ||
      fin.paymentStatus.toLowerCase().includes(q)
    );
  });

  const sortKey = input.sortKey || 'newest';
  return filtered.sort((a, b) => {
    if (sortKey === 'oldest') {
      return getRecordTimestampMs(a) - getRecordTimestampMs(b);
    }
    if (sortKey === 'due_date_asc') {
      return String(a?.dueDate || '9999-12-31').localeCompare(String(b?.dueDate || '9999-12-31'));
    }
    if (sortKey === 'total_desc') {
      return toCents(b?.totalAmount) - toCents(a?.totalAmount);
    }
    if (sortKey === 'balance_desc') {
      return (
        toCents(computeInvoiceFinancialState(b, todayIso).balanceDue) -
        toCents(computeInvoiceFinancialState(a, todayIso).balanceDue)
      );
    }
    if (sortKey === 'customer') {
      return String(a?.clientName || '').localeCompare(String(b?.clientName || ''));
    }
    return getRecordTimestampMs(b) - getRecordTimestampMs(a) || Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export function filterAndSortPayments(input: {
  payments: any[];
  invoices: any[];
  searchQuery: string;
  methodFilter?: string;
  dateRange?: CommercialDateRangeFilter;
  sortKey?: PaymentSortKey;
  todayIso?: string;
  timeZone?: string | null;
}): any[] {
  const todayIso = input.todayIso || getTodayIsoDate(Date.now(), input.timeZone);
  const q = String(input.searchQuery || '').trim().toLowerCase();
  const invMap = new Map<number, any>();
  (input.invoices || []).forEach((inv) => {
    if (inv?.id) invMap.set(Number(inv.id), inv);
  });

  const filtered = (Array.isArray(input.payments) ? input.payments : []).filter((p) => {
    if (input.methodFilter && input.methodFilter !== 'all') {
      if (String(p?.method || '') !== input.methodFilter) return false;
    }

    if (
      input.dateRange &&
      input.dateRange !== 'all' &&
      !matchesDateRange(p, input.dateRange, todayIso, input.timeZone)
    ) {
      return false;
    }

    if (!q) return true;
    const inv = invMap.get(Number(p?.invoiceId || 0));
    return (
      String(p?.referenceNumber || '').toLowerCase().includes(q) ||
      String(p?.method || '').toLowerCase().includes(q) ||
      String(p?.notes || '').toLowerCase().includes(q) ||
      String(inv?.invoiceNumber || '').toLowerCase().includes(q) ||
      String(inv?.clientName || '').toLowerCase().includes(q)
    );
  });

  const sortKey = input.sortKey || 'newest';
  return filtered.sort((a, b) => {
    if (sortKey === 'oldest') return getRecordTimestampMs(a) - getRecordTimestampMs(b);
    if (sortKey === 'amount_desc') return toCents(b?.amount) - toCents(a?.amount);
    if (sortKey === 'amount_asc') return toCents(a?.amount) - toCents(b?.amount);
    return getRecordTimestampMs(b) - getRecordTimestampMs(a) || Number(b?.id || 0) - Number(a?.id || 0);
  });
}

export function computeQuotationsInvoicesOverview(
  quotationsInput: any[],
  invoicesInput: any[],
  paymentsInput: any[],
  nowMs = Date.now(),
  timeZone?: string | null
): QuotationsInvoicesOverviewMetrics {
  const quotations = Array.isArray(quotationsInput) ? quotationsInput : [];
  const invoices = Array.isArray(invoicesInput) ? invoicesInput : [];
  const payments = Array.isArray(paymentsInput) ? paymentsInput : [];
  const todayIso = getTodayIsoDate(nowMs, timeZone);

  let draftQuotations = 0;
  let sentQuotations = 0;
  let acceptedQuotations = 0;
  let rejectedQuotations = 0;
  let expiredQuotations = 0;
  let convertedQuotations = 0;
  let openPipelineCents = 0;

  for (const qt of quotations) {
    const state = getQuotationDisplayStatus(qt, todayIso);
    if (state.isConverted) {
      convertedQuotations += 1;
    } else if (state.displayStatus === 'expired') {
      expiredQuotations += 1;
    } else if (state.rawStatus === 'draft') {
      draftQuotations += 1;
      openPipelineCents += Math.max(0, toCents(qt?.totalAmount));
    } else if (state.rawStatus === 'sent') {
      sentQuotations += 1;
      openPipelineCents += Math.max(0, toCents(qt?.totalAmount));
    } else if (state.rawStatus === 'accepted') {
      acceptedQuotations += 1;
      openPipelineCents += Math.max(0, toCents(qt?.totalAmount));
    } else if (state.rawStatus === 'rejected') {
      rejectedQuotations += 1;
    }
  }

  let paidInvoices = 0;
  let partiallyPaidInvoices = 0;
  let unpaidInvoices = 0;
  let overdueInvoices = 0;
  let cancelledInvoices = 0;
  let totalInvoicedCents = 0;
  let totalCollectedCents = 0;
  let outstandingCents = 0;

  for (const inv of invoices) {
    const fin = computeInvoiceFinancialState(inv, todayIso);
    if (fin.isCancelled) {
      cancelledInvoices += 1;
      continue;
    }
    const tCents = toCents(fin.totalAmount);
    const pCents = toCents(fin.amountPaid);
    const bCents = toCents(fin.balanceDue);
    totalInvoicedCents += tCents;
    totalCollectedCents += pCents;
    outstandingCents += bCents;

    if (fin.isPaid) {
      paidInvoices += 1;
    } else {
      unpaidInvoices += 1;
      if (fin.isPartiallyPaid) partiallyPaidInvoices += 1;
      if (fin.isOverdue) overdueInvoices += 1;
    }
  }

  const collectionRatePct =
    totalInvoicedCents > 0
      ? Math.min(100, Math.round((totalCollectedCents / totalInvoicedCents) * 1000) / 10)
      : 0;

  const methodBuckets = new Map<string, { count: number; cents: number }>();
  for (const p of payments) {
    const method = String(p?.method || 'Other').trim() || 'Other';
    const current = methodBuckets.get(method) || { count: 0, cents: 0 };
    current.count += 1;
    current.cents += Math.max(0, toCents(p?.amount));
    methodBuckets.set(method, current);
  }
  const paymentMethodBreakdown = Array.from(methodBuckets.entries())
    .map(([method, data]) => ({
      method,
      count: data.count,
      totalAmount: fromCents(data.cents),
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const invoiceLookup = new Map<number, any>();
  invoices.forEach((inv) => {
    if (inv?.id) invoiceLookup.set(Number(inv.id), inv);
  });

  const activities: CommercialActivityEntry[] = [
    ...quotations.map((qt) => {
      const state = getQuotationDisplayStatus(qt, todayIso);
      const ts = String(qt?.updatedAt || qt?.createdAt || qt?.validUntil || '');
      return {
        id: `qt-${qt.id}`,
        kind: 'quotation' as const,
        entityId: Number(qt.id),
        title: qt.quotationNumber || `Quotation #${qt.id}`,
        subtitle: qt.clientName || qt.customerName || 'Client',
        amount: fromCents(toCents(qt?.totalAmount)),
        status: state.displayStatus,
        timestamp: ts,
        ms: getRecordTimestampMs(qt),
      };
    }),
    ...invoices.map((inv) => {
      const fin = computeInvoiceFinancialState(inv, todayIso);
      const ts = String(inv?.updatedAt || inv?.createdAt || inv?.dueDate || '');
      return {
        id: `inv-${inv.id}`,
        kind: 'invoice' as const,
        entityId: Number(inv.id),
        title: inv.invoiceNumber || `Invoice #${inv.id}`,
        subtitle: inv.clientName || 'Client',
        amount: fin.totalAmount,
        status: fin.isCancelled ? 'cancelled' : fin.paymentStatus,
        timestamp: ts,
        ms: getRecordTimestampMs(inv),
      };
    }),
    ...payments.map((p) => {
      const inv = invoiceLookup.get(Number(p?.invoiceId || 0));
      const ts = String(p?.paidAt || p?.createdAt || '');
      return {
        id: `pay-${p.id}`,
        kind: 'payment' as const,
        entityId: Number(p.invoiceId || p.id),
        title: `Payment · ${inv?.invoiceNumber || `Invoice #${p.invoiceId}`}`,
        subtitle: `${p.method || 'Transfer'}${inv?.clientName ? ` · ${inv.clientName}` : ''}`,
        amount: fromCents(toCents(p?.amount)),
        status: 'settled',
        timestamp: ts,
        ms: getRecordTimestampMs(p),
      };
    }),
  ]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 12);

  return {
    totalQuotations: quotations.length,
    draftQuotations,
    sentQuotations,
    acceptedQuotations,
    rejectedQuotations,
    expiredQuotations,
    rejectedOrExpiredQuotations: rejectedQuotations + expiredQuotations,
    convertedQuotations,
    openQuotationPipelineValue: fromCents(openPipelineCents),
    totalInvoices: invoices.length,
    paidInvoices,
    partiallyPaidInvoices,
    unpaidInvoices,
    overdueInvoices,
    cancelledInvoices,
    totalInvoicedAmount: fromCents(totalInvoicedCents),
    totalCollectedAmount: fromCents(totalCollectedCents),
    outstandingAmount: fromCents(outstandingCents),
    collectionRatePct,
    totalPaymentsCount: payments.length,
    paymentMethodBreakdown,
    recentActivities: activities,
  };
}

export function parseAuditMetadata(raw: unknown): Record<string, any> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function filterDocumentAuditLogs(
  entityType: 'quotation' | 'invoice',
  entityId: number,
  auditLogs: any[] | undefined | null
): Array<{
  id: number;
  action: string;
  actorEmail: string;
  createdAt: string;
  metadata: Record<string, any> | null;
}> {
  if (!Array.isArray(auditLogs) || !entityId) return [];
  const targetId = String(entityId);
  return auditLogs
    .filter(
      (log) =>
        log &&
        String(log.entityType || '').toLowerCase() === entityType &&
        String(log.entityId || '') === targetId
    )
    .map((log) => ({
      id: Number(log.id || 0),
      action: String(log.action || 'UPDATED'),
      actorEmail: String(log.actorEmail || 'system'),
      createdAt: String(log.createdAt || ''),
      metadata: parseAuditMetadata(log.metadataJson),
    }))
    .sort((a, b) => {
      const aMs = new Date(a.createdAt || 0).getTime() || 0;
      const bMs = new Date(b.createdAt || 0).getTime() || 0;
      return bMs - aMs || b.id - a.id;
    });
}

export function extractDocumentCreatorEmail(
  entityType: 'quotation' | 'invoice',
  entityId: number,
  auditLogs: any[] | undefined | null
): string | null {
  const createdAction = entityType === 'quotation' ? 'QUOTATION_CREATED' : 'INVOICE_CREATED';
  const entries = filterDocumentAuditLogs(entityType, entityId, auditLogs);
  const created = entries.find((e) => e.action === createdAction) || entries[entries.length - 1];
  return created?.actorEmail || null;
}

export function buildQuotationsCsv(
  quotations: any[],
  auditLogs: any[],
  todayIso = getTodayIsoDate()
) {
  const headers = [
    'Quotation Number',
    'Customer',
    'Email',
    'Created Date',
    'Valid Until',
    'Status',
    'Subtotal',
    'Discount',
    'Tax',
    'Total Amount',
    'Created By',
  ];
  const rows = quotations.map((qt) => {
    const state = getQuotationDisplayStatus(qt, todayIso);
    const creator = extractDocumentCreatorEmail('quotation', Number(qt.id), auditLogs) || '';
    return [
      qt.quotationNumber || '',
      qt.clientName || qt.customerName || '',
      qt.clientEmail || qt.customerEmail || '',
      qt.createdAt ? String(qt.createdAt).slice(0, 10) : '',
      qt.validUntil || '',
      state.displayStatus.toUpperCase(),
      Number(qt.subtotalAmount ?? qt.totalAmount ?? 0).toFixed(2),
      Number(qt.discountAmount ?? 0).toFixed(2),
      Number(qt.taxAmount ?? 0).toFixed(2),
      Number(qt.totalAmount ?? 0).toFixed(2),
      creator,
    ];
  });
  return buildCsvDocument(headers, rows);
}

export function buildInvoicesCsv(
  invoices: any[],
  orders: any[],
  quotations: any[],
  todayIso = getTodayIsoDate()
) {
  const orderMap = new Map<number, string>();
  (orders || []).forEach((o) => o?.id && orderMap.set(Number(o.id), o.orderNumber || `#${o.id}`));
  const quoteMap = new Map<number, string>();
  (quotations || []).forEach(
    (qt) => qt?.id && quoteMap.set(Number(qt.id), qt.quotationNumber || `#${qt.id}`)
  );

  const headers = [
    'Invoice Number',
    'Customer',
    'Linked Order',
    'Linked Quotation',
    'Issue Date',
    'Due Date',
    'Invoice Status',
    'Payment Status',
    'Total Amount',
    'Amount Paid',
    'Balance Due',
  ];
  const rows = invoices.map((inv) => {
    const fin = computeInvoiceFinancialState(inv, todayIso);
    return [
      inv.invoiceNumber || '',
      inv.clientName || '',
      inv.orderId ? orderMap.get(Number(inv.orderId)) || `#${inv.orderId}` : '',
      inv.quotationId ? quoteMap.get(Number(inv.quotationId)) || `#${inv.quotationId}` : '',
      inv.createdAt ? String(inv.createdAt).slice(0, 10) : '',
      inv.dueDate || '',
      fin.rawStatus.toUpperCase(),
      fin.paymentStatus.toUpperCase(),
      fin.totalAmount.toFixed(2),
      fin.amountPaid.toFixed(2),
      fin.balanceDue.toFixed(2),
    ];
  });
  return buildCsvDocument(headers, rows);
}
