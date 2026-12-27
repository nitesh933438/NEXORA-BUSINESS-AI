import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';
import {
  computeInvoiceOutstandingBalance,
  computePeriodComparison,
  CustomDateBounds,
  DashboardDateRange,
  DateWindow,
  extractRecognizedFinancialEventsInBounds,
  isInvoiceOverdue,
  isRecognizedOperatingExpense,
  isSettledPaymentRecord,
  parseRecordTimestamp,
  PeriodComparison,
  resolveDateWindow,
  resolveSafeTimezone,
  roundCurrency,
} from './dashboardAnalytics.ts';

export type FinanceTabId =
  | 'overview'
  | 'income'
  | 'expenses'
  | 'transactions'
  | 'categories'
  | 'cashflow';

export type IncomeStatusId = 'paid' | 'pending' | 'overdue';
export type ExpenseStatusId =
  | 'pending'
  | 'approved'
  | 'paid'
  | 'overdue'
  | 'rejected'
  | 'reimbursed';

export type FinanceTransactionSourceType =
  | 'direct_income'
  | 'expense'
  | 'invoice_payment'
  | 'supplier_payment';

export type FinanceSortKey =
  | 'newest'
  | 'oldest'
  | 'amount_desc'
  | 'amount_asc'
  | 'party'
  | 'category';

export const DEFAULT_INCOME_CATEGORIES = [
  'Operating Revenue',
  'Consulting & Services',
  'Subscription & Retainer',
  'Product Sales',
  'Commission & Referral',
  'Interest & Rebate',
  'Other Income',
] as const;

export const DEFAULT_EXPENSE_CATEGORIES = [
  'Operations & Cloud',
  'Payroll & Contractors',
  'Software & SaaS',
  'Marketing & Ads',
  'Rent & Utilities',
  'Travel & Meals',
  'Office & Supplies',
  'Inventory & COGS',
  'Professional Services',
  'Taxes & Compliance',
  'Other Expense',
] as const;

export const FINANCE_PAYMENT_METHODS = [
  'Bank Transfer',
  'UPI / Instant',
  'Corporate Card',
  'Cash',
  'Cheque',
  'Online Gateway',
  'Other',
] as const;

export const INCOME_STATUS_OPTIONS: readonly IncomeStatusId[] = ['paid', 'pending', 'overdue'];
export const EXPENSE_STATUS_OPTIONS: readonly ExpenseStatusId[] = [
  'pending',
  'approved',
  'paid',
  'overdue',
  'reimbursed',
  'rejected',
];

export interface FinancialsPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApproveExpenses: boolean;
  canViewCrm: boolean;
  canViewBilling: boolean;
  canViewSalesOrders: boolean;
  canViewInventory: boolean;
}

export function toFinanceCents(val: number | string | null | undefined): number {
  if (val === undefined || val === null || val === '') return 0;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

export function fromFinanceCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

export function normalizeDateIso(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : '';
  }
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const ts = parseRecordTimestamp(str);
  return ts !== null ? new Date(ts).toISOString().slice(0, 10) : '';
}

function resolveModuleViewPermission(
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
    (p: any) =>
      p &&
      typeof p === 'object' &&
      p.role === effectiveRole &&
      p.moduleKey === moduleKey
  );
  if (row && typeof row.canView === 'boolean') {
    return row.canView === true;
  }
  return effectiveRole === 'owner';
}

export function resolveFinancialsPermissions(
  bundle: Pick<WorkspaceBundle, 'permissions'> | null | undefined,
  effectiveRole: RoleType,
  options?: { isSuperAdmin?: boolean }
): FinancialsPermissions {
  const isSuperAdmin = Boolean(options?.isSuperAdmin);
  const permsList = Array.isArray(bundle?.permissions) ? bundle!.permissions : [];

  let canView = false;
  let canCreate = false;
  let canEdit = false;
  let canDelete = false;

  if (isSuperAdmin) {
    canView = true;
    canCreate = true;
    canEdit = true;
    canDelete = true;
  } else {
    const row = permsList.find(
      (p: any) =>
        p &&
        typeof p === 'object' &&
        p.role === effectiveRole &&
        p.moduleKey === 'income-expenses'
    );
    if (row && typeof row.canView === 'boolean') {
      canView = row.canView === true;
      canCreate = row.canCreate === true;
      canEdit = row.canEdit === true;
      canDelete = row.canDelete === true;
    } else if (effectiveRole === 'owner' && permsList.length === 0) {
      canView = true;
      canCreate = true;
      canEdit = true;
      canDelete = true;
    }
  }

  const canApproveExpenses =
    (isSuperAdmin || effectiveRole === 'owner' || effectiveRole === 'admin' || effectiveRole === 'manager') &&
    canEdit;

  return {
    canView,
    canCreate,
    canEdit,
    canDelete,
    canApproveExpenses,
    canViewCrm: resolveModuleViewPermission(
      permsList,
      effectiveRole,
      'crm',
      isSuperAdmin
    ),
    canViewBilling: resolveModuleViewPermission(
      permsList,
      effectiveRole,
      'quotations-invoices',
      isSuperAdmin
    ),
    canViewSalesOrders: resolveModuleViewPermission(
      permsList,
      effectiveRole,
      'sales-orders',
      isSuperAdmin
    ),
    canViewInventory: resolveModuleViewPermission(
      permsList,
      effectiveRole,
      'products-inventory',
      isSuperAdmin
    ),
  };
}

export interface IncomeDraftInput {
  category: string;
  sourceName: string;
  amount: number | string;
  taxAmount?: number | string;
  status?: string;
  incomeDate: string;
  dueDate?: string;
  paymentMethod?: string;
  referenceNumber?: string;
  description?: string;
  customerId?: number | string | null;
  supplierId?: number | string | null;
  attachmentUrl?: string | null;
  attachmentName?: string | null;
}

export interface ExpenseDraftInput {
  category: string;
  vendor: string;
  amount: number | string;
  taxAmount?: number | string;
  status?: string;
  expenseDate: string;
  dueDate?: string;
  paymentMethod?: string;
  referenceNumber?: string;
  description?: string;
  supplierId?: number | string | null;
  customerId?: number | string | null;
  receiptUrl?: string | null;
  receiptName?: string | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(val: string): boolean {
  if (!ISO_DATE_RE.test(val)) return false;
  return parseRecordTimestamp(val) !== null;
}

export function validateIncomeDraft(
  draft: IncomeDraftInput,
  existingIncomes: readonly Record<string, any>[] = []
): ValidationResult {
  const errors: string[] = [];
  const category = String(draft.category || '').trim();
  const sourceName = String(draft.sourceName || '').trim();
  const amount = Number(draft.amount);
  const taxAmount =
    draft.taxAmount !== undefined && draft.taxAmount !== null && String(draft.taxAmount).trim() !== ''
      ? Number(draft.taxAmount)
      : 0;
  const incomeDate = String(draft.incomeDate || '').trim();
  const dueDate = String(draft.dueDate || '').trim();
  const ref = String(draft.referenceNumber || '').trim();
  const status = String(draft.status || 'paid').trim().toLowerCase();

  if (category.length < 2 || category.length > 80) {
    errors.push('Income category must be between 2 and 80 characters.');
  }
  if (sourceName.length < 2 || sourceName.length > 140) {
    errors.push('Payer / source name is required (at least 2 characters).');
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    errors.push('Income amount must be a valid positive number greater than 0.');
  }
  if (!Number.isFinite(taxAmount) || taxAmount < 0) {
    errors.push('Tax amount cannot be negative.');
  }
  if (!isValidIsoCalendarDate(incomeDate)) {
    errors.push('Income date must be a valid YYYY-MM-DD calendar date.');
  }
  if (dueDate && !isValidIsoCalendarDate(dueDate)) {
    errors.push('Due date must be a valid YYYY-MM-DD calendar date.');
  }
  if (dueDate && isValidIsoCalendarDate(incomeDate) && isValidIsoCalendarDate(dueDate) && dueDate < incomeDate) {
    errors.push('Due date cannot be earlier than the income date.');
  }
  if (!['paid', 'pending', 'overdue'].includes(status)) {
    errors.push('Income status must be paid, pending, or overdue.');
  }
  if (ref) {
    const dup = existingIncomes.some(
      (inc) => String(inc?.referenceNumber || '').trim().toLowerCase() === ref.toLowerCase()
    );
    if (dup) {
      errors.push(`An income record with reference '${ref}' already exists in this workspace.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateExpenseDraft(
  draft: ExpenseDraftInput,
  existingExpenses: readonly Record<string, any>[] = []
): ValidationResult {
  const errors: string[] = [];
  const category = String(draft.category || '').trim();
  const vendor = String(draft.vendor || '').trim();
  const amount = Number(draft.amount);
  const taxAmount =
    draft.taxAmount !== undefined && draft.taxAmount !== null && String(draft.taxAmount).trim() !== ''
      ? Number(draft.taxAmount)
      : 0;
  const expenseDate = String(draft.expenseDate || '').trim();
  const dueDate = String(draft.dueDate || '').trim();
  const ref = String(draft.referenceNumber || '').trim();
  const status = String(draft.status || 'pending').trim().toLowerCase();

  if (category.length < 2 || category.length > 80) {
    errors.push('Expense category must be between 2 and 80 characters.');
  }
  if (vendor.length < 2 || vendor.length > 140) {
    errors.push('Vendor / payee name is required (at least 2 characters).');
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    errors.push('Expense amount must be a valid positive number greater than 0.');
  }
  if (!Number.isFinite(taxAmount) || taxAmount < 0) {
    errors.push('Tax amount cannot be negative.');
  }
  if (!isValidIsoCalendarDate(expenseDate)) {
    errors.push('Expense date must be a valid YYYY-MM-DD calendar date.');
  }
  if (dueDate && !isValidIsoCalendarDate(dueDate)) {
    errors.push('Due date must be a valid YYYY-MM-DD calendar date.');
  }
  if (dueDate && isValidIsoCalendarDate(expenseDate) && isValidIsoCalendarDate(dueDate) && dueDate < expenseDate) {
    errors.push('Due date cannot be earlier than the expense date.');
  }
  if (!['pending', 'approved', 'paid', 'overdue', 'rejected', 'reimbursed'].includes(status)) {
    errors.push('Invalid expense status.');
  }
  if (ref) {
    const dup = existingExpenses.some(
      (exp) => String(exp?.referenceNumber || '').trim().toLowerCase() === ref.toLowerCase()
    );
    if (dup) {
      errors.push(`An expense record with reference '${ref}' already exists in this workspace.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface UnifiedTransactionItem {
  uid: string;
  id: number | string;
  sourceType: FinanceTransactionSourceType;
  direction: 'inflow' | 'outflow';
  docNumber: string;
  title: string;
  category: string;
  partyName: string;
  date: string;
  dueDate: string | null;
  timestampMs: number;
  amount: number;
  taxAmount: number;
  netAmount: number;
  status: string;
  paymentMethod: string;
  referenceNumber: string | null;
  description: string | null;
  attachmentUrl: string | null;
  attachmentName: string | null;
  customerId: number | null;
  supplierId: number | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  purchaseOrderId: number | null;
  approvedByEmail: string | null;
  approvedAt: string | null;
  isRecognizedInPnl: boolean;
  isSettledCash: boolean;
  rawRecord: Record<string, any>;
}

export function buildUnifiedTransactionsLedger(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  permissions: Pick<FinancialsPermissions, 'canViewInventory' | 'canViewCrm' | 'canViewBilling'>
): UnifiedTransactionItem[] {
  if (!bundle) return [];

  const invoicesById = new Map<number, Record<string, any>>();
  for (const inv of Array.isArray(bundle.invoices) ? bundle.invoices : []) {
    if (inv?.id !== undefined && inv?.id !== null) {
      invoicesById.set(Number(inv.id), inv);
    }
  }

  const suppliersById = new Map<number, Record<string, any>>();
  if (permissions.canViewInventory) {
    for (const sup of Array.isArray(bundle.suppliers) ? bundle.suppliers : []) {
      if (sup?.id !== undefined && sup?.id !== null) {
        suppliersById.set(Number(sup.id), sup);
      }
    }
  }

  const purchaseOrdersById = new Map<number, Record<string, any>>();
  if (permissions.canViewInventory) {
    for (const po of Array.isArray(bundle.purchaseOrders) ? bundle.purchaseOrders : []) {
      if (po?.id !== undefined && po?.id !== null) {
        purchaseOrdersById.set(Number(po.id), po);
      }
    }
  }

  const items: UnifiedTransactionItem[] = [];

  // 1. Direct Incomes
  const seenIncomeIds = new Set<string>();
  for (const inc of Array.isArray(bundle.incomes) ? bundle.incomes : []) {
    if (!inc) continue;
    const idKey = inc.id !== undefined && inc.id !== null ? String(inc.id) : '';
    if (idKey && seenIncomeIds.has(idKey)) continue;
    if (idKey) seenIncomeIds.add(idKey);

    const amount = fromFinanceCents(toFinanceCents(inc.amount));
    const taxAmount = fromFinanceCents(toFinanceCents(inc.taxAmount));
    const netAmount = fromFinanceCents(Math.max(0, toFinanceCents(inc.amount) - toFinanceCents(inc.taxAmount)));
    const status = String(inc.status || 'paid').trim().toLowerCase();
    const dateIso = normalizeDateIso(inc.incomeDate || inc.createdAt) || normalizeDateIso(inc.createdAt);
    const ts = parseRecordTimestamp(inc.incomeDate ?? inc.createdAt) ?? 0;

    items.push({
      uid: `income-${inc.id ?? items.length}`,
      id: inc.id,
      sourceType: 'direct_income',
      direction: 'inflow',
      docNumber: String(inc.incomeNumber || `INC-${inc.id}`),
      title: String(inc.description || inc.category || inc.incomeNumber || 'Direct Income'),
      category: String(inc.category || 'Operating Revenue'),
      partyName: String(inc.sourceName || 'Direct Client'),
      date: dateIso,
      dueDate: normalizeDateIso(inc.dueDate) || null,
      timestampMs: ts,
      amount,
      taxAmount,
      netAmount,
      status,
      paymentMethod: String(inc.paymentMethod || 'Bank Transfer'),
      referenceNumber: inc.referenceNumber ? String(inc.referenceNumber) : null,
      description: inc.description ? String(inc.description) : null,
      attachmentUrl: inc.attachmentUrl ? String(inc.attachmentUrl) : null,
      attachmentName: inc.attachmentName ? String(inc.attachmentName) : null,
      customerId: permissions.canViewCrm && inc.customerId ? Number(inc.customerId) : null,
      supplierId: permissions.canViewInventory && inc.supplierId ? Number(inc.supplierId) : null,
      invoiceId: null,
      invoiceNumber: null,
      purchaseOrderId: null,
      approvedByEmail: null,
      approvedAt: null,
      isRecognizedInPnl: status === 'paid',
      isSettledCash: status === 'paid',
      rawRecord: inc,
    });
  }

  // 2. Operating Expenses
  const seenExpenseIds = new Set<string>();
  for (const exp of Array.isArray(bundle.expenses) ? bundle.expenses : []) {
    if (!exp) continue;
    const idKey = exp.id !== undefined && exp.id !== null ? String(exp.id) : '';
    if (idKey && seenExpenseIds.has(idKey)) continue;
    if (idKey) seenExpenseIds.add(idKey);

    const amount = fromFinanceCents(toFinanceCents(exp.amount));
    const taxAmount = fromFinanceCents(toFinanceCents(exp.taxAmount));
    const netAmount = fromFinanceCents(Math.max(0, toFinanceCents(exp.amount) - toFinanceCents(exp.taxAmount)));
    const status = String(exp.status || 'approved').trim().toLowerCase();
    const dateIso = normalizeDateIso(exp.expenseDate || exp.incurredAt || exp.createdAt);
    const ts = parseRecordTimestamp(exp.incurredAt ?? exp.expenseDate ?? exp.createdAt) ?? 0;

    items.push({
      uid: `expense-${exp.id ?? items.length}`,
      id: exp.id,
      sourceType: 'expense',
      direction: 'outflow',
      docNumber: `EXP-${exp.id ?? ''}`,
      title: String(exp.description || exp.category || `Expense #${exp.id}`),
      category: String(exp.category || 'Operations & Cloud'),
      partyName: String(exp.vendor || 'Vendor / Payee'),
      date: dateIso,
      dueDate: normalizeDateIso(exp.dueDate) || null,
      timestampMs: ts,
      amount,
      taxAmount,
      netAmount,
      status,
      paymentMethod: String(exp.paymentMethod || 'Bank Transfer'),
      referenceNumber: exp.referenceNumber ? String(exp.referenceNumber) : null,
      description: exp.description ? String(exp.description) : null,
      attachmentUrl: exp.receiptUrl ? String(exp.receiptUrl) : null,
      attachmentName: exp.receiptName ? String(exp.receiptName) : null,
      customerId: permissions.canViewCrm && exp.customerId ? Number(exp.customerId) : null,
      supplierId: permissions.canViewInventory && exp.supplierId ? Number(exp.supplierId) : null,
      invoiceId: null,
      invoiceNumber: null,
      purchaseOrderId: null,
      approvedByEmail: exp.approvedByEmail ? String(exp.approvedByEmail) : null,
      approvedAt: exp.approvedAt ? String(exp.approvedAt) : null,
      isRecognizedInPnl: isRecognizedOperatingExpense(exp),
      isSettledCash: status === 'paid' || status === 'reimbursed',
      rawRecord: exp,
    });
  }

  // 3. Settled Invoice Payments (from `payments` ledger — never duplicated into `incomes`)
  const seenPaymentIds = new Set<string>();
  for (const pay of Array.isArray(bundle.payments) ? bundle.payments : []) {
    if (!isSettledPaymentRecord(pay)) continue;
    const idKey = pay.id !== undefined && pay.id !== null ? String(pay.id) : '';
    if (idKey && seenPaymentIds.has(idKey)) continue;
    if (idKey) seenPaymentIds.add(idKey);

    const invId = pay.invoiceId ? Number(pay.invoiceId) : null;
    const linkedInv = invId ? invoicesById.get(invId) : undefined;
    const linkedInvStatus = linkedInv ? String(linkedInv.status || '').trim().toLowerCase() : '';
    if (linkedInv && (linkedInvStatus === 'cancelled' || linkedInvStatus === 'draft')) {
      continue;
    }

    const amount = fromFinanceCents(toFinanceCents(pay.amount));
    const dateIso = normalizeDateIso(pay.paidAt || pay.createdAt);
    const ts = parseRecordTimestamp(pay.paidAt ?? pay.createdAt) ?? 0;
    const invNum = linkedInv?.invoiceNumber ? String(linkedInv.invoiceNumber) : null;
    const clientName = linkedInv?.clientName
      ? String(linkedInv.clientName)
      : invId
        ? `Invoice #${invId}`
        : 'Customer Payment';

    items.push({
      uid: `invpay-${pay.id ?? items.length}`,
      id: pay.id,
      sourceType: 'invoice_payment',
      direction: 'inflow',
      docNumber: String(pay.paymentNumber || `PAY-${pay.id}`),
      title: invNum ? `Payment for ${invNum}` : `Invoice Collection ${pay.paymentNumber || `#${pay.id}`}`,
      category: 'Invoice Collection',
      partyName: clientName,
      date: dateIso,
      dueDate: null,
      timestampMs: ts,
      amount,
      taxAmount: 0,
      netAmount: amount,
      status: String(pay.status || 'settled').trim().toLowerCase(),
      paymentMethod: String(pay.method || 'Bank Transfer'),
      referenceNumber: pay.referenceNumber ? String(pay.referenceNumber) : null,
      description: pay.notes ? String(pay.notes) : null,
      attachmentUrl: null,
      attachmentName: null,
      customerId: permissions.canViewCrm && linkedInv?.customerId ? Number(linkedInv.customerId) : null,
      supplierId: null,
      invoiceId: invId,
      invoiceNumber: invNum,
      purchaseOrderId: null,
      approvedByEmail: null,
      approvedAt: null,
      isRecognizedInPnl: true,
      isSettledCash: true,
      rawRecord: pay,
    });
  }

  // 4. Supplier Payments (procurement cash disbursements — only when `products-inventory:view` is allowed)
  if (permissions.canViewInventory) {
    const seenSupPayIds = new Set<string>();
    for (const sp of Array.isArray(bundle.supplierPayments) ? bundle.supplierPayments : []) {
      if (!sp) continue;
      const idKey = sp.id !== undefined && sp.id !== null ? String(sp.id) : '';
      if (idKey && seenSupPayIds.has(idKey)) continue;
      if (idKey) seenSupPayIds.add(idKey);

      const amount = fromFinanceCents(toFinanceCents(sp.amount));
      if (amount <= 0) continue;
      const supplierId = sp.supplierId ? Number(sp.supplierId) : null;
      const poId = sp.purchaseOrderId ? Number(sp.purchaseOrderId) : null;
      const supplier = supplierId ? suppliersById.get(supplierId) : undefined;
      const po = poId ? purchaseOrdersById.get(poId) : undefined;
      const dateIso = normalizeDateIso(sp.paidAt || sp.createdAt);
      const ts = parseRecordTimestamp(sp.paidAt ?? sp.createdAt) ?? 0;

      items.push({
        uid: `suppay-${sp.id ?? items.length}`,
        id: sp.id,
        sourceType: 'supplier_payment',
        direction: 'outflow',
        docNumber: String(sp.paymentNumber || `SPAY-${sp.id}`),
        title: po?.poNumber ? `PO Settlement (${po.poNumber})` : `Supplier Payment ${sp.paymentNumber || `#${sp.id}`}`,
        category: 'Supplier & Procurement',
        partyName: supplier?.name ? String(supplier.name) : `Supplier #${supplierId ?? ''}`,
        date: dateIso,
        dueDate: null,
        timestampMs: ts,
        amount,
        taxAmount: 0,
        netAmount: amount,
        status: 'paid',
        paymentMethod: String(sp.method || 'Bank Transfer'),
        referenceNumber: sp.referenceNumber ? String(sp.referenceNumber) : null,
        description: sp.notes ? String(sp.notes) : null,
        attachmentUrl: null,
        attachmentName: null,
        customerId: null,
        supplierId,
        invoiceId: null,
        invoiceNumber: null,
        purchaseOrderId: poId,
        approvedByEmail: null,
        approvedAt: null,
        isRecognizedInPnl: false, // AP settlement affects cashflow rather than duplicating operating expense accrual
        isSettledCash: true,
        rawRecord: sp,
      });
    }
  }

  return items.sort((a, b) => b.timestampMs - a.timestampMs);
}

export interface LedgerFilterOptions {
  search?: string;
  direction?: 'all' | 'inflow' | 'outflow';
  sourceType?: 'all' | FinanceTransactionSourceType;
  status?: string;
  category?: string;
  paymentMethod?: string;
  window?: DateWindow | null;
  sortKey?: FinanceSortKey;
}

function isTimestampInDateWindow(ts: number, window?: DateWindow | null): boolean {
  if (!window || window.startMs === null) return true;
  if (!ts || ts <= 0) return false;
  return ts >= window.startMs && ts <= window.endMs;
}

export function filterAndSortTransactions(
  items: readonly UnifiedTransactionItem[],
  options: LedgerFilterOptions = {}
): UnifiedTransactionItem[] {
  const q = String(options.search || '').trim().toLowerCase();
  const direction = options.direction || 'all';
  const sourceType = options.sourceType || 'all';
  const statusFilter = String(options.status || 'all').trim().toLowerCase();
  const categoryFilter = String(options.category || 'all').trim().toLowerCase();
  const methodFilter = String(options.paymentMethod || 'all').trim().toLowerCase();
  const sortKey = options.sortKey || 'newest';

  const filtered = items.filter((item) => {
    if (direction !== 'all' && item.direction !== direction) return false;
    if (sourceType !== 'all' && item.sourceType !== sourceType) return false;
    if (statusFilter !== 'all' && item.status.toLowerCase() !== statusFilter) return false;
    if (categoryFilter !== 'all' && item.category.toLowerCase() !== categoryFilter) return false;
    if (methodFilter !== 'all' && item.paymentMethod.toLowerCase() !== methodFilter) return false;
    if (!isTimestampInDateWindow(item.timestampMs, options.window)) return false;

    if (!q) return true;
    return (
      item.docNumber.toLowerCase().includes(q) ||
      item.title.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.partyName.toLowerCase().includes(q) ||
      (item.referenceNumber || '').toLowerCase().includes(q) ||
      (item.description || '').toLowerCase().includes(q) ||
      (item.invoiceNumber || '').toLowerCase().includes(q) ||
      String(item.id).includes(q)
    );
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (sortKey) {
      case 'oldest':
        return a.timestampMs - b.timestampMs;
      case 'amount_desc':
        return b.amount - a.amount;
      case 'amount_asc':
        return a.amount - b.amount;
      case 'party':
        return a.partyName.localeCompare(b.partyName);
      case 'category':
        return a.category.localeCompare(b.category);
      case 'newest':
      default:
        return b.timestampMs - a.timestampMs;
    }
  });
  return sorted;
}

export interface FinanceTrendPoint {
  periodKey: string;
  label: string;
  income: number;
  expenses: number;
  netProfit: number;
  cashIn: number;
  cashOut: number;
  netCashflow: number;
  runningCashBalance: number;
}

export interface FinanceCategoryMetric {
  category: string;
  kind: 'income' | 'expense';
  count: number;
  recognizedTotal: number;
  pendingTotal: number;
  settledCashTotal: number;
  taxTotal: number;
  sharePercent: number;
}

export interface UpcomingDueItem {
  uid: string;
  kind: 'receivable_invoice' | 'receivable_income' | 'payable_expense';
  docNumber: string;
  partyName: string;
  category: string;
  dueDate: string;
  amount: number;
  status: string;
  isOverdue: boolean;
  recordId: number | string;
}

export interface FinanceOverviewMetrics {
  totalIncome: number;
  settledInvoiceRevenue: number;
  settledDirectIncome: number;
  totalExpenses: number;
  recognizedExpenseCount: number;
  netProfit: number;
  profitMarginPct: number | null;
  pendingReceivables: number;
  unpaidInvoicesReceivable: number;
  pendingDirectIncome: number;
  overdueReceivablesCount: number;
  pendingPayables: number;
  awaitingApprovalExpenses: number;
  approvedUnpaidExpenses: number;
  unpaidPurchaseOrders: number;
  pendingExpenseCount: number;
  overdueExpenseCount: number;
  thisMonthIncome: number;
  thisMonthExpenses: number;
  cashIn: number;
  cashOut: number;
  disbursedExpenseCash: number;
  supplierPaymentsOut: number;
  netCashflow: number;
  transactionCount: number;
  incomeEntryCount: number;
  expenseEntryCount: number;
  comparisons: {
    income: PeriodComparison;
    expenses: PeriodComparison;
    netProfit: PeriodComparison;
  };
  trendSeries: FinanceTrendPoint[];
  incomeCategories: FinanceCategoryMetric[];
  expenseCategories: FinanceCategoryMetric[];
  upcomingDueItems: UpcomingDueItem[];
}

function formatMonthOrDayBucket(ts: number, range: DashboardDateRange): { key: string; label: string } {
  const d = new Date(ts);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const shortMonths = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const monthName = shortMonths[d.getUTCMonth()] || 'M';

  if (
    range === 'today' ||
    range === '7d' ||
    range === '30d' ||
    range === 'this_month' ||
    range === 'last_month'
  ) {
    return {
      key: `${year}-${month}-${day}`,
      label: `${monthName} ${d.getUTCDate()}`,
    };
  }
  return {
    key: `${year}-${month}`,
    label: `${monthName} ${year}`,
  };
}

export function computeCategoryAnalytics(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  permissions: Pick<FinancialsPermissions, 'canViewInventory' | 'canViewCrm' | 'canViewBilling'>,
  window?: DateWindow | null
): {
  incomeCategories: FinanceCategoryMetric[];
  expenseCategories: FinanceCategoryMetric[];
} {
  const ledger = buildUnifiedTransactionsLedger(bundle, permissions);
  const scoped = window ? ledger.filter((item) => isTimestampInDateWindow(item.timestampMs, window)) : ledger;

  const incomeMap = new Map<
    string,
    {
      count: number;
      recognizedCents: number;
      pendingCents: number;
      cashCents: number;
      taxCents: number;
    }
  >();
  const expenseMap = new Map<
    string,
    {
      count: number;
      recognizedCents: number;
      pendingCents: number;
      cashCents: number;
      taxCents: number;
    }
  >();

  let totalIncomeCents = 0;
  let totalExpenseCents = 0;

  for (const item of scoped) {
    if (item.sourceType === 'direct_income' || item.sourceType === 'invoice_payment') {
      const entry = incomeMap.get(item.category) || {
        count: 0,
        recognizedCents: 0,
        pendingCents: 0,
        cashCents: 0,
        taxCents: 0,
      };
      entry.count += 1;
      const amtCents = toFinanceCents(item.amount);
      const taxCents = toFinanceCents(item.taxAmount);
      entry.taxCents += taxCents;
      if (item.isRecognizedInPnl) {
        entry.recognizedCents += amtCents;
        totalIncomeCents += amtCents;
      } else {
        entry.pendingCents += amtCents;
      }
      if (item.isSettledCash) {
        entry.cashCents += amtCents;
      }
      incomeMap.set(item.category, entry);
    } else if (item.sourceType === 'expense') {
      const entry = expenseMap.get(item.category) || {
        count: 0,
        recognizedCents: 0,
        pendingCents: 0,
        cashCents: 0,
        taxCents: 0,
      };
      entry.count += 1;
      const amtCents = toFinanceCents(item.amount);
      const taxCents = toFinanceCents(item.taxAmount);
      entry.taxCents += taxCents;
      if (item.isRecognizedInPnl) {
        entry.recognizedCents += amtCents;
        totalExpenseCents += amtCents;
      } else if (item.status === 'pending' || item.status === 'overdue') {
        entry.pendingCents += amtCents;
      }
      if (item.isSettledCash) {
        entry.cashCents += amtCents;
      }
      expenseMap.set(item.category, entry);
    }
  }

  const incomeCategories: FinanceCategoryMetric[] = Array.from(incomeMap.entries())
    .map(([category, stats]) => {
      const basisCents = stats.recognizedCents > 0 ? stats.recognizedCents : stats.pendingCents;
      return {
        category,
        kind: 'income' as const,
        count: stats.count,
        recognizedTotal: fromFinanceCents(stats.recognizedCents),
        pendingTotal: fromFinanceCents(stats.pendingCents),
        settledCashTotal: fromFinanceCents(stats.cashCents),
        taxTotal: fromFinanceCents(stats.taxCents),
        sharePercent:
          totalIncomeCents > 0
            ? Math.round((stats.recognizedCents / totalIncomeCents) * 1000) / 10
            : basisCents > 0
              ? 0
              : 0,
      };
    })
    .sort((a, b) => b.recognizedTotal - a.recognizedTotal || b.pendingTotal - a.pendingTotal);

  const expenseCategories: FinanceCategoryMetric[] = Array.from(expenseMap.entries())
    .map(([category, stats]) => ({
      category,
      kind: 'expense' as const,
      count: stats.count,
      recognizedTotal: fromFinanceCents(stats.recognizedCents),
      pendingTotal: fromFinanceCents(stats.pendingCents),
      settledCashTotal: fromFinanceCents(stats.cashCents),
      taxTotal: fromFinanceCents(stats.taxCents),
      sharePercent:
        totalExpenseCents > 0
          ? Math.round((stats.recognizedCents / totalExpenseCents) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.recognizedTotal - a.recognizedTotal || b.pendingTotal - a.pendingTotal);

  return { incomeCategories, expenseCategories };
}

export function computeFinanceOverviewMetrics(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  permissions: Pick<FinancialsPermissions, 'canViewInventory' | 'canViewCrm' | 'canViewBilling'>,
  range: DashboardDateRange = 'all',
  nowMs: number = Date.now(),
  timezone?: string | null,
  customBounds?: CustomDateBounds
): FinanceOverviewMetrics {
  const effectiveTimezone = resolveSafeTimezone(
    timezone ?? bundle?.organization?.timezone ?? 'UTC'
  );
  const window = resolveDateWindow(range, nowMs, {
    ...customBounds,
    timezone: customBounds?.timezone ?? effectiveTimezone,
  });

  const currentLedger = extractRecognizedFinancialEventsInBounds(
    bundle,
    window.startMs,
    window.endMs,
    true
  );
  const prevLedger =
    window.prevStartMs !== null && window.prevEndMs !== null
      ? extractRecognizedFinancialEventsInBounds(
          bundle,
          window.prevStartMs,
          window.prevEndMs,
          false
        )
      : null;

  // This-Month Income & Expenses (independent of filter window)
  const thisMonthWindow = resolveDateWindow('this_month', nowMs, {
    timezone: effectiveTimezone,
  });
  const thisMonthLedger = extractRecognizedFinancialEventsInBounds(
    bundle,
    thisMonthWindow.startMs,
    thisMonthWindow.endMs,
    true
  );

  const totalIncome = currentLedger.totalRecognizedIncome;
  const totalExpenses = currentLedger.totalExpenses;
  const netProfit = roundCurrency(totalIncome - totalExpenses);
  const profitMarginPct =
    totalIncome > 0 ? Math.round((netProfit / totalIncome) * 1000) / 10 : null;

  // Pending Receivables: unpaid active invoices + pending/overdue direct incomes
  const todayIso = getTodayIsoDate(nowMs, effectiveTimezone);
  const unpaidInvoices = currentLedger.uniqueInvoices.filter(
    (inv) => computeInvoiceOutstandingBalance(inv) > 0
  );
  const unpaidInvoicesReceivableCents = unpaidInvoices.reduce(
    (sum, inv) => sum + toFinanceCents(computeInvoiceOutstandingBalance(inv)),
    0
  );

  const allIncomes = Array.isArray(bundle?.incomes) ? bundle!.incomes : [];
  const allExpenses = Array.isArray(bundle?.expenses) ? bundle!.expenses : [];

  let pendingDirectIncomeCents = 0;
  let overdueReceivablesCount = unpaidInvoices.filter((inv) =>
    isInvoiceOverdue(inv, nowMs, effectiveTimezone)
  ).length;

  for (const inc of allIncomes) {
    if (!inc) continue;
    const st = String(inc.status || '').trim().toLowerCase();
    if (st === 'pending' || st === 'overdue') {
      pendingDirectIncomeCents += toFinanceCents(inc.amount);
      const dueIso = normalizeDateIso(inc.dueDate);
      if (st === 'overdue' || (dueIso && dueIso < todayIso)) {
        overdueReceivablesCount += 1;
      }
    }
  }

  // Pending Payables: pending/overdue expenses + approved unpaid expenses + unpaid PO balances (if permitted)
  let awaitingApprovalCents = 0;
  let approvedUnpaidCents = 0;
  let pendingExpenseCount = 0;
  let overdueExpenseCount = 0;

  for (const exp of allExpenses) {
    if (!exp) continue;
    const st = String(exp.status || '').trim().toLowerCase();
    const amtCents = toFinanceCents(exp.amount);
    if (amtCents <= 0) continue;
    const dueIso = normalizeDateIso(exp.dueDate);
    if (st === 'pending' || st === 'overdue') {
      awaitingApprovalCents += amtCents;
      pendingExpenseCount += 1;
      if (st === 'overdue' || (dueIso && dueIso < todayIso)) {
        overdueExpenseCount += 1;
      }
    } else if (st === 'approved') {
      approvedUnpaidCents += amtCents;
      if (dueIso && dueIso < todayIso) {
        overdueExpenseCount += 1;
      }
    }
  }

  let unpaidPurchaseOrdersCents = 0;
  if (permissions.canViewInventory) {
    for (const po of Array.isArray(bundle?.purchaseOrders) ? bundle!.purchaseOrders : []) {
      if (!po) continue;
      const st = String(po.status || '').trim().toLowerCase();
      if (st === 'cancelled' || st === 'draft') continue;
      const balCents = toFinanceCents(po.balanceDue ?? 0);
      if (balCents > 0) {
        unpaidPurchaseOrdersCents += balCents;
      }
    }
  }

  // Cashflow in selected window:
  // Cash In = settled invoice revenue + settled direct income
  // Cash Out = paid/reimbursed expenses in window + supplierPayments in window (if permitted)
  let disbursedExpenseCashCents = 0;
  for (const exp of allExpenses) {
    if (!exp) continue;
    const st = String(exp.status || '').trim().toLowerCase();
    if (st !== 'paid' && st !== 'reimbursed') continue;
    const ts = parseRecordTimestamp(exp.incurredAt ?? exp.expenseDate ?? exp.createdAt) ?? 0;
    if (!isTimestampInDateWindow(ts, window)) continue;
    disbursedExpenseCashCents += toFinanceCents(exp.amount);
  }

  let supplierPaymentsOutCents = 0;
  if (permissions.canViewInventory) {
    for (const sp of Array.isArray(bundle?.supplierPayments) ? bundle!.supplierPayments : []) {
      if (!sp) continue;
      const ts = parseRecordTimestamp(sp.paidAt ?? sp.createdAt) ?? 0;
      if (!isTimestampInDateWindow(ts, window)) continue;
      supplierPaymentsOutCents += toFinanceCents(sp.amount);
    }
  }

  const cashIn = currentLedger.totalRecognizedIncome;
  const disbursedExpenseCash = fromFinanceCents(disbursedExpenseCashCents);
  const supplierPaymentsOut = fromFinanceCents(supplierPaymentsOutCents);
  const cashOut = fromFinanceCents(disbursedExpenseCashCents + supplierPaymentsOutCents);
  const netCashflow = roundCurrency(cashIn - cashOut);

  // Build chronological bucketed Trend Series (both Accrual Income/Expense & Cashflow)
  const bucketMap = new Map<
    string,
    {
      periodKey: string;
      label: string;
      incomeCents: number;
      expenseCents: number;
      cashInCents: number;
      cashOutCents: number;
    }
  >();

  const ensureBucket = (ts: number) => {
    const { key, label } = formatMonthOrDayBucket(ts, range);
    if (!bucketMap.has(key)) {
      bucketMap.set(key, {
        periodKey: key,
        label,
        incomeCents: 0,
        expenseCents: 0,
        cashInCents: 0,
        cashOutCents: 0,
      });
    }
    return bucketMap.get(key)!;
  };

  for (const ev of currentLedger.invoiceRevenueEvents) {
    const ts = ev.timestampMs ?? window.endMs;
    const bucket = ensureBucket(ts);
    const cents = toFinanceCents(ev.amount);
    bucket.incomeCents += cents;
    bucket.cashInCents += cents;
  }

  for (const ev of currentLedger.directIncomeEvents) {
    const ts = ev.timestampMs ?? window.endMs;
    const bucket = ensureBucket(ts);
    const cents = toFinanceCents(ev.amount);
    bucket.incomeCents += cents;
    bucket.cashInCents += cents;
  }

  for (const ev of currentLedger.expenseEvents) {
    const ts = ev.timestampMs ?? window.endMs;
    const bucket = ensureBucket(ts);
    bucket.expenseCents += toFinanceCents(ev.amount);
  }

  for (const exp of allExpenses) {
    if (!exp) continue;
    const st = String(exp.status || '').trim().toLowerCase();
    if (st !== 'paid' && st !== 'reimbursed') continue;
    const ts = parseRecordTimestamp(exp.incurredAt ?? exp.expenseDate ?? exp.createdAt);
    if (ts === null || !isTimestampInDateWindow(ts, window)) continue;
    ensureBucket(ts).cashOutCents += toFinanceCents(exp.amount);
  }

  if (permissions.canViewInventory) {
    for (const sp of Array.isArray(bundle?.supplierPayments) ? bundle!.supplierPayments : []) {
      if (!sp) continue;
      const ts = parseRecordTimestamp(sp.paidAt ?? sp.createdAt);
      if (ts === null || !isTimestampInDateWindow(ts, window)) continue;
      ensureBucket(ts).cashOutCents += toFinanceCents(sp.amount);
    }
  }

  let runningCents = 0;
  const trendSeries: FinanceTrendPoint[] = Array.from(bucketMap.values())
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey))
    .map((b) => {
      const netCashCents = b.cashInCents - b.cashOutCents;
      runningCents += netCashCents;
      return {
        periodKey: b.periodKey,
        label: b.label,
        income: fromFinanceCents(b.incomeCents),
        expenses: fromFinanceCents(b.expenseCents),
        netProfit: fromFinanceCents(b.incomeCents - b.expenseCents),
        cashIn: fromFinanceCents(b.cashInCents),
        cashOut: fromFinanceCents(b.cashOutCents),
        netCashflow: fromFinanceCents(netCashCents),
        runningCashBalance: fromFinanceCents(runningCents),
      };
    });

  // Upcoming & Overdue items (Receivables & Payables)
  const upcomingDueItems: UpcomingDueItem[] = [];
  for (const inv of unpaidInvoices) {
    const bal = computeInvoiceOutstandingBalance(inv);
    if (bal <= 0) continue;
    const dueIso = normalizeDateIso(inv.dueDate) || normalizeDateIso(inv.issueDate) || todayIso;
    upcomingDueItems.push({
      uid: `inv-due-${inv.id}`,
      kind: 'receivable_invoice',
      docNumber: String(inv.invoiceNumber || `INV-${inv.id}`),
      partyName: String(inv.clientName || 'Customer'),
      category: 'Invoice Receivable',
      dueDate: dueIso,
      amount: bal,
      status: isInvoiceOverdue(inv, nowMs, effectiveTimezone) ? 'overdue' : String(inv.status || 'sent'),
      isOverdue: isInvoiceOverdue(inv, nowMs, effectiveTimezone),
      recordId: inv.id,
    });
  }
  for (const inc of allIncomes) {
    if (!inc) continue;
    const st = String(inc.status || '').trim().toLowerCase();
    if (st !== 'pending' && st !== 'overdue') continue;
    const dueIso = normalizeDateIso(inc.dueDate) || normalizeDateIso(inc.incomeDate) || todayIso;
    upcomingDueItems.push({
      uid: `inc-due-${inc.id}`,
      kind: 'receivable_income',
      docNumber: String(inc.incomeNumber || `INC-${inc.id}`),
      partyName: String(inc.sourceName || 'Client'),
      category: String(inc.category || 'Operating Revenue'),
      dueDate: dueIso,
      amount: fromFinanceCents(toFinanceCents(inc.amount)),
      status: st === 'overdue' || dueIso < todayIso ? 'overdue' : 'pending',
      isOverdue: st === 'overdue' || dueIso < todayIso,
      recordId: inc.id,
    });
  }
  for (const exp of allExpenses) {
    if (!exp) continue;
    const st = String(exp.status || '').trim().toLowerCase();
    if (!['pending', 'overdue', 'approved'].includes(st)) continue;
    const dueIso = normalizeDateIso(exp.dueDate) || normalizeDateIso(exp.expenseDate) || todayIso;
    upcomingDueItems.push({
      uid: `exp-due-${exp.id}`,
      kind: 'payable_expense',
      docNumber: `EXP-${exp.id}`,
      partyName: String(exp.vendor || 'Vendor'),
      category: String(exp.category || 'Operating Expense'),
      dueDate: dueIso,
      amount: fromFinanceCents(toFinanceCents(exp.amount)),
      status: st,
      isOverdue: st === 'overdue' || dueIso < todayIso,
      recordId: exp.id,
    });
  }
  upcomingDueItems.sort((a, b) => {
    if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
    return a.dueDate.localeCompare(b.dueDate);
  });

  const { incomeCategories, expenseCategories } = computeCategoryAnalytics(
    bundle,
    permissions,
    window
  );

  const fullLedger = buildUnifiedTransactionsLedger(bundle, permissions);
  const scopedLedger = fullLedger.filter((item) => isTimestampInDateWindow(item.timestampMs, window));

  const prevIncome = prevLedger ? prevLedger.totalRecognizedIncome : null;
  const prevExpenses = prevLedger ? prevLedger.totalExpenses : null;
  const prevNetProfit =
    prevIncome !== null && prevExpenses !== null
      ? roundCurrency(prevIncome - prevExpenses)
      : null;

  return {
    totalIncome,
    settledInvoiceRevenue: currentLedger.settledInvoiceRevenue,
    settledDirectIncome: currentLedger.settledDirectIncome,
    totalExpenses,
    recognizedExpenseCount: currentLedger.recognizedExpenseCount,
    netProfit,
    profitMarginPct,
    pendingReceivables: fromFinanceCents(unpaidInvoicesReceivableCents + pendingDirectIncomeCents),
    unpaidInvoicesReceivable: fromFinanceCents(unpaidInvoicesReceivableCents),
    pendingDirectIncome: fromFinanceCents(pendingDirectIncomeCents),
    overdueReceivablesCount,
    pendingPayables: fromFinanceCents(
      awaitingApprovalCents + approvedUnpaidCents + unpaidPurchaseOrdersCents
    ),
    awaitingApprovalExpenses: fromFinanceCents(awaitingApprovalCents),
    approvedUnpaidExpenses: fromFinanceCents(approvedUnpaidCents),
    unpaidPurchaseOrders: fromFinanceCents(unpaidPurchaseOrdersCents),
    pendingExpenseCount,
    overdueExpenseCount,
    thisMonthIncome: thisMonthLedger.totalRecognizedIncome,
    thisMonthExpenses: thisMonthLedger.totalExpenses,
    cashIn,
    cashOut,
    disbursedExpenseCash,
    supplierPaymentsOut,
    netCashflow,
    transactionCount: scopedLedger.length,
    incomeEntryCount: scopedLedger.filter(
      (x) => x.sourceType === 'direct_income' || x.sourceType === 'invoice_payment'
    ).length,
    expenseEntryCount: scopedLedger.filter((x) => x.sourceType === 'expense').length,
    comparisons: {
      income: computePeriodComparison(totalIncome, prevIncome, range),
      expenses: computePeriodComparison(totalExpenses, prevExpenses, range),
      netProfit: computePeriodComparison(netProfit, prevNetProfit, range),
    },
    trendSeries,
    incomeCategories,
    expenseCategories,
    upcomingDueItems,
  };
}

export function buildIncomesCsv(items: readonly UnifiedTransactionItem[]): string {
  const headers = [
    'Income Number',
    'Source Type',
    'Date',
    'Due Date',
    'Category',
    'Payer / Source',
    'Status',
    'Payment Method',
    'Reference #',
    'Gross Amount',
    'Tax Amount',
    'Net Amount',
    'Notes',
  ];
  const rows = items.map((tx) => [
    tx.docNumber,
    tx.sourceType === 'invoice_payment' ? 'Invoice Payment' : 'Direct Income',
    tx.date,
    tx.dueDate || '',
    tx.category,
    tx.partyName,
    tx.status,
    tx.paymentMethod,
    tx.referenceNumber || '',
    tx.amount.toFixed(2),
    tx.taxAmount.toFixed(2),
    tx.netAmount.toFixed(2),
    tx.description || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildExpensesCsv(items: readonly UnifiedTransactionItem[]): string {
  const headers = [
    'Voucher #',
    'Date',
    'Due Date',
    'Category',
    'Vendor / Payee',
    'Status',
    'Payment Method',
    'Reference #',
    'Total Amount',
    'Tax Amount',
    'Net Ex-Tax',
    'Approved By',
    'Notes',
  ];
  const rows = items.map((tx) => [
    tx.docNumber,
    tx.date,
    tx.dueDate || '',
    tx.category,
    tx.partyName,
    tx.status,
    tx.paymentMethod,
    tx.referenceNumber || '',
    tx.amount.toFixed(2),
    tx.taxAmount.toFixed(2),
    tx.netAmount.toFixed(2),
    tx.approvedByEmail || '',
    tx.description || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildTransactionsCsv(items: readonly UnifiedTransactionItem[]): string {
  const headers = [
    'Document #',
    'Direction',
    'Ledger Source',
    'Date',
    'Category',
    'Counterparty',
    'Status',
    'Payment Method',
    'Reference #',
    'Signed Amount',
    'Tax Amount',
    'Notes',
  ];
  const rows = items.map((tx) => [
    tx.docNumber,
    tx.direction.toUpperCase(),
    tx.sourceType,
    tx.date,
    tx.category,
    tx.partyName,
    tx.status,
    tx.paymentMethod,
    tx.referenceNumber || '',
    (tx.direction === 'inflow' ? tx.amount : -tx.amount).toFixed(2),
    tx.taxAmount.toFixed(2),
    tx.description || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function extractStorageFileIdFromDownloadUrl(url: string | null | undefined): number | null {
  if (!url) return null;
  const match = String(url)
    .trim()
    .match(/\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/i);
  if (!match) return null;
  const id = Number(match[2]);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function collectWorkspaceCategories(
  bundle: Partial<WorkspaceBundle> | null | undefined
): {
  incomeCategories: string[];
  expenseCategories: string[];
} {
  const incSet = new Set<string>(DEFAULT_INCOME_CATEGORIES);
  const expSet = new Set<string>(DEFAULT_EXPENSE_CATEGORIES);

  for (const inc of Array.isArray(bundle?.incomes) ? bundle!.incomes : []) {
    const cat = String(inc?.category || '').trim();
    if (cat) incSet.add(cat);
  }
  for (const exp of Array.isArray(bundle?.expenses) ? bundle!.expenses : []) {
    const cat = String(exp?.category || '').trim();
    if (cat) expSet.add(cat);
  }

  return {
    incomeCategories: Array.from(incSet),
    expenseCategories: Array.from(expSet),
  };
}
