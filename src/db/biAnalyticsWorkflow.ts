import { and, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  expenses,
  incomes,
  inventoryTransactions,
  invoiceItems,
  invoices,
  orderItems,
  orders,
  organizations,
  payments,
  products,
  purchaseOrders,
  stockTransferItems,
  stockTransfers,
  suppliers,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import {
  aggregateCanonicalProductCogs,
  buildSalesCostSnapshotIndex,
  collectCanonicalPeriodSalesLines,
  resolveOverallCostBasisFromCounts,
} from './cogsResolver.ts';
import type {
  BiAnalyticsDashboardResponse,
  BiCostBasisSummary,
  BiDatePreset,
  BiExpenseBreakdownItem,
  BiGranularity,
  BiInventoryInsightsResponse,
  BiKpis,
  BiLowStockItem,
  BiMonthlyRevenuePoint,
  BiProfitTrendPoint,
  BiSalesPurchaseTrendPoint,
  BiTopProductItem,
} from '../lib/biAnalytics.ts';
export type { BiAnalyticsDashboardResponse };

const ALLOWED_PRESETS = new Set<BiDatePreset>(['today', 'week', 'month', 'year', 'custom']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toCents(val: unknown): number {
  if (val === null || val === undefined || val === '') return 0;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function centsToNumber(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseStrictIsoDateUtc(raw: string, fieldName: string): Date {
  const trimmed = sanitizeText(raw, 20);
  if (!ISO_DATE_RE.test(trimmed)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      `${fieldName} must be formatted as YYYY-MM-DD.`
    );
  }
  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const parsed = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      `${fieldName} is not a valid calendar date.`
    );
  }
  return parsed;
}

export interface ResolvedBiDateRange {
  preset: BiDatePreset;
  startDate: string;
  endDate: string;
  startMs: number;
  endMs: number;
  label: string;
  granularity: BiGranularity;
}

export function resolveBiDateRange(
  params: {
    preset?: string | null;
    startDate?: string | null;
    endDate?: string | null;
  } = {},
  nowMs: number = Date.now()
): ResolvedBiDateRange {
  const rawPreset = params.preset
    ? sanitizeText(params.preset, 20).toLowerCase()
    : params.startDate && params.endDate
      ? 'custom'
      : 'month';
  if (!ALLOWED_PRESETS.has(rawPreset as BiDatePreset)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_PRESET',
      `Unsupported date filter preset "${rawPreset}". Allowed: today, week, month, year, custom.`
    );
  }
  const preset = rawPreset as BiDatePreset;
  const now = new Date(nowMs);
  const todayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  );
  const todayEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
  );

  let start: Date;
  let end: Date;
  let label: string;

  if (preset === 'today') {
    start = todayStart;
    end = todayEnd;
    label = 'Today';
  } else if (preset === 'week') {
    // ISO week start (Monday)
    const utcDay = todayStart.getUTCDay();
    const diffToMonday = utcDay === 0 ? 6 : utcDay - 1;
    start = new Date(todayStart.getTime() - diffToMonday * 86_400_000);
    end = todayEnd;
    label = 'This Week';
  } else if (preset === 'month') {
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    end = todayEnd;
    label = 'This Month';
  } else if (preset === 'year') {
    start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0));
    end = todayEnd;
    label = 'This Year';
  } else {
    if (!params.startDate || !params.endDate) {
      throw new AppSecurityError(
        400,
        'INVALID_DATE_RANGE',
        'Custom date range requires both startDate and endDate (YYYY-MM-DD).'
      );
    }
    start = parseStrictIsoDateUtc(params.startDate, 'startDate');
    const parsedEnd = parseStrictIsoDateUtc(params.endDate, 'endDate');
    end = new Date(
      Date.UTC(
        parsedEnd.getUTCFullYear(),
        parsedEnd.getUTCMonth(),
        parsedEnd.getUTCDate(),
        23,
        59,
        59,
        999
      )
    );
    if (start.getTime() > end.getTime()) {
      throw new AppSecurityError(
        400,
        'INVALID_DATE_RANGE',
        'startDate must be earlier than or equal to endDate.'
      );
    }
    label = `${formatIsoDateUtc(start)} to ${formatIsoDateUtc(end)}`;
  }

  const spanDays = Math.max(1, Math.ceil((end.getTime() - start.getTime() + 1) / 86_400_000));
  const granularity: BiGranularity =
    spanDays <= 1 ? '4hour' : spanDays <= 45 ? 'day' : 'month';

  return {
    preset,
    startDate: formatIsoDateUtc(start),
    endDate: formatIsoDateUtc(end),
    startMs: start.getTime(),
    endMs: end.getTime(),
    label,
    granularity,
  };
}

function parseRecordTimestampMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isNaN(t) ? null : t;
  }
  const str = String(value).trim();
  if (!str) return null;
  if (ISO_DATE_RE.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return Date.UTC(y, m - 1, d, 12, 0, 0, 0);
  }
  const t = Date.parse(str);
  return Number.isNaN(t) ? null : t;
}

function isTimestampInRange(ms: number | null, startMs: number, endMs: number): boolean {
  if (ms === null) return false;
  return ms >= startMs && ms <= endMs;
}

interface BucketSlot {
  key: string;
  label: string;
  salesCents: number;
  purchasesCents: number;
  revenueCents: number;
  cogsCents: number;
  expensesNetCents: number;
  expensesGrossCents: number;
  historicalUnits: number;
  estimatedUnits: number;
  unavailableUnits: number;
  soldUnits: number;
}

function buildTimeBuckets(range: ResolvedBiDateRange): BucketSlot[] {
  const buckets: BucketSlot[] = [];

  if (range.granularity === '4hour') {
    for (let h = 0; h < 24; h += 4) {
      const hh = String(h).padStart(2, '0');
      buckets.push({
        key: `${range.startDate}T${hh}`,
        label: `${hh}:00`,
        salesCents: 0,
        purchasesCents: 0,
        revenueCents: 0,
        cogsCents: 0,
        expensesNetCents: 0,
        expensesGrossCents: 0,
        historicalUnits: 0,
        estimatedUnits: 0,
        unavailableUnits: 0,
        soldUnits: 0,
      });
    }
    return buckets;
  }

  if (range.granularity === 'day') {
    let cursor = new Date(range.startMs);
    const endDayStr = range.endDate;
    while (formatIsoDateUtc(cursor) <= endDayStr) {
      const iso = formatIsoDateUtc(cursor);
      const monthName = MONTH_NAMES[cursor.getUTCMonth()];
      const dayNum = String(cursor.getUTCDate()).padStart(2, '0');
      buckets.push({
        key: iso,
        label: `${monthName} ${dayNum}`,
        salesCents: 0,
        purchasesCents: 0,
        revenueCents: 0,
        cogsCents: 0,
        expensesNetCents: 0,
        expensesGrossCents: 0,
        historicalUnits: 0,
        estimatedUnits: 0,
        unavailableUnits: 0,
        soldUnits: 0,
      });
      cursor = new Date(cursor.getTime() + 86_400_000);
      if (buckets.length > 62) break;
    }
    return buckets;
  }

  // Monthly granularity
  const startDt = new Date(range.startMs);
  const endDt = new Date(range.endMs);
  let y = startDt.getUTCFullYear();
  let m = startDt.getUTCMonth();
  const endY = endDt.getUTCFullYear();
  const endM = endDt.getUTCMonth();

  while (y < endY || (y === endY && m <= endM)) {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    const shortYear = String(y).slice(-2);
    buckets.push({
      key,
      label: `${MONTH_NAMES[m]} ${shortYear}`,
      salesCents: 0,
      purchasesCents: 0,
      revenueCents: 0,
      cogsCents: 0,
      expensesNetCents: 0,
      expensesGrossCents: 0,
      historicalUnits: 0,
      estimatedUnits: 0,
      unavailableUnits: 0,
      soldUnits: 0,
    });
    m += 1;
    if (m >= 12) {
      m = 0;
      y += 1;
    }
    if (buckets.length > 60) break;
  }
  return buckets;
}

function getBucketKeyForTimestamp(ms: number, granularity: BiGranularity): string {
  const dt = new Date(ms);
  const iso = formatIsoDateUtc(dt);
  if (granularity === '4hour') {
    const block = Math.floor(dt.getUTCHours() / 4) * 4;
    return `${iso}T${String(block).padStart(2, '0')}`;
  }
  if (granularity === 'day') {
    return iso;
  }
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export interface BiAnalyticsWorkflowOptions {
  preset?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  topProductsLimit?: number;
  lowStockLimit?: number;
  allowedModules?: Record<string, boolean>;
  nowMs?: number;
}

function clampBoundedInt(val: unknown, fallback: number, min: number, max: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new AppSecurityError(
      400,
      'INVALID_LIMIT_PARAM',
      `Limit parameter must be an integer between ${min} and ${max}.`
    );
  }
  return n;
}

export async function getBiAnalyticsDashboardWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
): Promise<BiAnalyticsDashboardResponse> {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Invalid organization ID.');
  }

  const accessMap = options.allowedModules;
  if (accessMap && accessMap['analytics-reports'] !== true) {
    throw new AppSecurityError(
      403,
      'ANALYTICS_ACCESS_DENIED',
      'Permission denied: Analytics & Reports view access is required.'
    );
  }

  const nowMs = options.nowMs ?? Date.now();
  const range = resolveBiDateRange(
    {
      preset: options.preset,
      startDate: options.startDate,
      endDate: options.endDate,
    },
    nowMs
  );
  const topProductsLimit = clampBoundedInt(options.topProductsLimit, 10, 1, 50);
  const lowStockLimit = clampBoundedInt(options.lowStockLimit, 20, 1, 100);

  const allowSales = !accessMap || accessMap['quotations-invoices'] === true;
  const allowOrders = !accessMap || accessMap['sales-orders'] === true;
  const allowInventory = !accessMap || accessMap['products-inventory'] === true;
  const allowExpenses = !accessMap || accessMap['income-expenses'] === true;

  const restrictedSections: string[] = [];
  const restrictionReasons: Record<string, string> = {};

  if (!allowSales) {
    restrictedSections.push('sales', 'monthlyRevenue', 'receivables');
    restrictionReasons.sales = 'Permission denied: quotations-invoices:view required.';
  }
  if (!allowInventory) {
    restrictedSections.push('purchases', 'payables', 'lowStockInsights');
    restrictionReasons.inventory = 'Permission denied: products-inventory:view required.';
  }
  if (!allowExpenses) {
    restrictedSections.push('expenses', 'expenseBreakdown');
    restrictionReasons.expenses = 'Permission denied: income-expenses:view required.';
  }
  if (!allowSales || !allowExpenses) {
    restrictedSections.push('profit');
    restrictionReasons.profit =
      'Permission denied: quotations-invoices:view and income-expenses:view required.';
  }
  if (!allowSales && !allowOrders) {
    restrictedSections.push('topSellingProducts');
    restrictionReasons.topSellingProducts =
      'Permission denied: sales-orders:view or quotations-invoices:view required.';
  }

  // Load only authorized organization-scoped records in parallel (strictly parameterized)
  const [
    orgRows,
    allInvoices,
    allInvoiceItems,
    allPayments,
    allOrders,
    allOrderItems,
    allPurchaseOrders,
    allSuppliers,
    allExpenses,
    allIncomes,
    allProducts,
    allOutgoingInventoryTx,
    activeTransfers,
  ] = await Promise.all([
    db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
    allowSales
      ? db.select().from(invoices).where(eq(invoices.organizationId, organizationId))
      : Promise.resolve([]),
    allowSales
      ? db.select().from(invoiceItems).where(eq(invoiceItems.organizationId, organizationId))
      : Promise.resolve([]),
    allowSales
      ? db.select().from(payments).where(eq(payments.organizationId, organizationId))
      : Promise.resolve([]),
    allowOrders || allowSales
      ? db.select().from(orders).where(eq(orders.organizationId, organizationId))
      : Promise.resolve([]),
    allowOrders || allowSales
      ? db.select().from(orderItems).where(eq(orderItems.organizationId, organizationId))
      : Promise.resolve([]),
    allowInventory
      ? db.select().from(purchaseOrders).where(eq(purchaseOrders.organizationId, organizationId))
      : Promise.resolve([]),
    allowInventory
      ? db.select().from(suppliers).where(eq(suppliers.organizationId, organizationId))
      : Promise.resolve([]),
    allowExpenses
      ? db.select().from(expenses).where(eq(expenses.organizationId, organizationId))
      : Promise.resolve([]),
    allowSales && allowExpenses
      ? db.select().from(incomes).where(eq(incomes.organizationId, organizationId))
      : Promise.resolve([]),
    allowInventory || allowSales || allowOrders
      ? db.select().from(products).where(eq(products.organizationId, organizationId))
      : Promise.resolve([]),
    allowSales || allowOrders
      ? db
          .select()
          .from(inventoryTransactions)
          .where(
            and(
              eq(inventoryTransactions.organizationId, organizationId),
              eq(inventoryTransactions.type, 'out')
            )
          )
      : Promise.resolve([]),
    allowInventory
      ? db
          .select()
          .from(stockTransfers)
          .where(
            and(
              eq(stockTransfers.organizationId, organizationId),
              inArray(stockTransfers.status, ['dispatched', 'in_transit', 'partially_received'])
            )
          )
      : Promise.resolve([]),
  ]);

  const org = orgRows[0] || null;
  if (!org) {
    throw new AppSecurityError(404, 'ORG_NOT_FOUND', 'Organization not found.');
  }

  // Load in-transit transfer items only if there are active transfers in transit
  const activeTransferIds = activeTransfers.map((t) => t.id);
  const inTransitItems =
    allowInventory && activeTransferIds.length > 0
      ? await db
          .select()
          .from(stockTransferItems)
          .where(
            and(
              eq(stockTransferItems.organizationId, organizationId),
              inArray(stockTransferItems.stockTransferId, activeTransferIds)
            )
          )
      : [];

  const productMap = new Map(allProducts.map((p) => [p.id, p]));

  // Build time-series buckets for selected range
  const buckets = buildTimeBuckets(range);
  const bucketMap = new Map(buckets.map((b) => [b.key, b]));

  // -------------------------------------------------------------------------
  // 1. SALES, REVENUE & RECEIVABLES
  // -------------------------------------------------------------------------
  const activeInvoicesAll = allInvoices.filter((inv) => inv.status !== 'cancelled');
  const invoicesInRange = activeInvoicesAll.filter((inv) =>
    isTimestampInRange(parseRecordTimestampMs(inv.createdAt), range.startMs, range.endMs)
  );

  const nonReversedIncomesAll = allIncomes.filter((inc) => inc.status !== 'reversed');
  const incomesInRange = nonReversedIncomesAll.filter((inc) =>
    isTimestampInRange(
      parseRecordTimestampMs(inc.incomeDate || inc.createdAt),
      range.startMs,
      range.endMs
    )
  );

  let invoicedSalesGrossCents = 0;
  let invoicedSalesNetCents = 0;
  for (const inv of invoicesInRange) {
    const grossCents = toCents(inv.totalAmount);
    const netCents = Math.max(0, toCents(inv.subtotalAmount) - toCents(inv.discountAmount));
    invoicedSalesGrossCents += grossCents;
    invoicedSalesNetCents += netCents;

    const ts = parseRecordTimestampMs(inv.createdAt);
    if (ts !== null) {
      const slot = bucketMap.get(getBucketKeyForTimestamp(ts, range.granularity));
      if (slot) {
        slot.salesCents += grossCents;
        slot.revenueCents += netCents;
      }
    }
  }

  let directIncomeGrossCents = 0;
  let directIncomeNetCents = 0;
  for (const inc of incomesInRange) {
    const grossCents = toCents(inc.amount);
    const netCents = Math.max(0, grossCents - toCents(inc.taxAmount));
    directIncomeGrossCents += grossCents;
    directIncomeNetCents += netCents;

    const ts = parseRecordTimestampMs(inc.incomeDate || inc.createdAt);
    if (ts !== null) {
      const slot = bucketMap.get(getBucketKeyForTimestamp(ts, range.granularity));
      if (slot) {
        slot.revenueCents += netCents;
      }
    }
  }

  const totalOperatingRevenueCents = invoicedSalesNetCents + directIncomeNetCents;

  const activeOrdersInRange = allOrders.filter(
    (o) =>
      ['confirmed', 'processing', 'completed', 'fulfilled'].includes(o.status) &&
      isTimestampInRange(parseRecordTimestampMs(o.createdAt), range.startMs, range.endMs)
  );
  const salesOrdersTotalCents = activeOrdersInRange.reduce(
    (sum, o) => sum + toCents(o.totalAmount),
    0
  );

  // Outstanding Receivables (current unpaid balance across non-cancelled invoices)
  const todayIso = formatIsoDateUtc(new Date(nowMs));
  let outstandingReceivablesCents = 0;
  let unpaidInvoicesCount = 0;
  let overdueInvoicesCount = 0;
  let overdueReceivablesCents = 0;

  for (const inv of activeInvoicesAll) {
    const balanceCents = toCents(inv.balanceDue);
    if (balanceCents > 0) {
      outstandingReceivablesCents += balanceCents;
      unpaidInvoicesCount += 1;
      const isOverdue =
        inv.status === 'overdue' || (inv.dueDate && ISO_DATE_RE.test(inv.dueDate) && inv.dueDate < todayIso);
      if (isOverdue) {
        overdueInvoicesCount += 1;
        overdueReceivablesCents += balanceCents;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. PURCHASES & PAYABLES
  // -------------------------------------------------------------------------
  const activePurchaseOrdersAll = allPurchaseOrders.filter((po) => po.status !== 'cancelled');
  const purchaseOrdersInRange = activePurchaseOrdersAll.filter((po) =>
    isTimestampInRange(parseRecordTimestampMs(po.createdAt), range.startMs, range.endMs)
  );

  let totalPurchasesCents = 0;
  for (const po of purchaseOrdersInRange) {
    const poTotalCents = toCents(po.totalAmount);
    totalPurchasesCents += poTotalCents;

    const ts = parseRecordTimestampMs(po.createdAt);
    if (ts !== null) {
      const slot = bucketMap.get(getBucketKeyForTimestamp(ts, range.granularity));
      if (slot) {
        slot.purchasesCents += poTotalCents;
      }
    }
  }

  let supplierLedgerPayablesCents = 0;
  let suppliersWithBalanceCount = 0;
  for (const sup of allSuppliers) {
    const bal = toCents(sup.outstandingBalance);
    if (bal > 0) {
      supplierLedgerPayablesCents += bal;
      suppliersWithBalanceCount += 1;
    }
  }

  let unpaidPurchaseOrdersBalanceCents = 0;
  let unpaidPurchaseOrdersCount = 0;
  for (const po of activePurchaseOrdersAll) {
    const bal = toCents(po.balanceDue);
    if (bal > 0) {
      unpaidPurchaseOrdersBalanceCents += bal;
      unpaidPurchaseOrdersCount += 1;
    }
  }

  // Match FinancialReportsView when supplier ledger payables exist; fall back to unpaid POs when POs haven't posted GRN yet
  const outstandingPayablesCents =
    supplierLedgerPayablesCents > 0
      ? supplierLedgerPayablesCents
      : unpaidPurchaseOrdersBalanceCents;

  // -------------------------------------------------------------------------
  // 3. EXPENSES & EXPENSE BREAKDOWN
  // -------------------------------------------------------------------------
  const nonRejectedExpensesInRange = allExpenses.filter(
    (exp) =>
      exp.status !== 'rejected' &&
      isTimestampInRange(
        parseRecordTimestampMs(exp.expenseDate || exp.incurredAt),
        range.startMs,
        range.endMs
      )
  );

  const recognizedExpensesInRange = nonRejectedExpensesInRange.filter((exp) =>
    ['approved', 'paid', 'reimbursed'].includes(exp.status)
  );

  let totalExpensesGrossCents = 0;
  let totalExpensesNetCents = 0;
  for (const exp of recognizedExpensesInRange) {
    const grossCents = toCents(exp.amount);
    const netCents = Math.max(0, grossCents - toCents(exp.taxAmount));
    totalExpensesGrossCents += grossCents;
    totalExpensesNetCents += netCents;

    const ts = parseRecordTimestampMs(exp.expenseDate || exp.incurredAt);
    if (ts !== null) {
      const slot = bucketMap.get(getBucketKeyForTimestamp(ts, range.granularity));
      if (slot) {
        slot.expensesGrossCents += grossCents;
        slot.expensesNetCents += netCents;
      }
    }
  }

  const expenseCategoryMap = new Map<
    string,
    { category: string; count: number; amountCents: number; taxCents: number }
  >();
  let breakdownTotalCents = 0;
  for (const exp of nonRejectedExpensesInRange) {
    const category = (exp.category || 'Uncategorized').trim() || 'Uncategorized';
    const amt = toCents(exp.amount);
    const tax = toCents(exp.taxAmount);
    breakdownTotalCents += amt;
    const entry = expenseCategoryMap.get(category) || {
      category,
      count: 0,
      amountCents: 0,
      taxCents: 0,
    };
    entry.count += 1;
    entry.amountCents += amt;
    entry.taxCents += tax;
    expenseCategoryMap.set(category, entry);
  }

  const expenseBreakdown: BiExpenseBreakdownItem[] | null = allowExpenses
    ? Array.from(expenseCategoryMap.values())
        .sort((a, b) => b.amountCents - a.amountCents)
        .map((c) => ({
          category: c.category,
          count: c.count,
          amount: centsToNumber(c.amountCents),
          taxAmount: centsToNumber(c.taxCents),
          sharePercent:
            breakdownTotalCents > 0
              ? Number(((c.amountCents / breakdownTotalCents) * 100).toFixed(1))
              : 0,
        }))
    : null;

  // -------------------------------------------------------------------------
  // 4. COGS, GROSS PROFIT, NET PROFIT & TOP-SELLING PRODUCTS (Shared Resolver)
  // -------------------------------------------------------------------------
  const snapshotIndex = buildSalesCostSnapshotIndex(allOutgoingInventoryTx);
  const canonicalSalesLines = collectCanonicalPeriodSalesLines({
    allInvoices,
    allInvoiceItems,
    allOrders,
    allOrderItems,
    productMap,
    range,
    includeUninvoicedOrders: true,
  });
  const cogsAgg = aggregateCanonicalProductCogs({
    lines: canonicalSalesLines,
    snapshotIndex,
    productMap,
    includeZeroSaleActiveProducts: false,
  });

  for (const resolved of cogsAgg.resolvedLines) {
    if (resolved.timestampMs !== null) {
      const slot = bucketMap.get(getBucketKeyForTimestamp(resolved.timestampMs, range.granularity));
      if (slot) {
        slot.soldUnits += resolved.quantity;
        if (resolved.lineBasis === 'historical_snapshot' && resolved.lineCogsCents !== null) {
          slot.historicalUnits += resolved.quantity;
          slot.cogsCents += resolved.lineCogsCents;
        } else if (
          resolved.lineBasis === 'estimated_current_purchase_price' &&
          resolved.lineCogsCents !== null
        ) {
          slot.estimatedUnits += resolved.quantity;
          slot.cogsCents += resolved.lineCogsCents;
        } else {
          slot.unavailableUnits += resolved.quantity;
        }
      }
    }
  }

  const totalCogsCents = cogsAgg.totalCogsCents;
  const grossProfitCents =
    totalCogsCents !== null ? totalOperatingRevenueCents - totalCogsCents : null;
  const grossMarginPercent =
    grossProfitCents === null
      ? null
      : totalOperatingRevenueCents > 0
      ? Number(((grossProfitCents / totalOperatingRevenueCents) * 100).toFixed(2))
      : 0;

  const netProfitCents =
    grossProfitCents !== null ? grossProfitCents - totalExpensesNetCents : null;
  const netMarginPercent =
    netProfitCents === null
      ? null
      : totalOperatingRevenueCents > 0
      ? Number(((netProfitCents / totalOperatingRevenueCents) * 100).toFixed(2))
      : 0;

  const topSellingProducts: BiTopProductItem[] | null =
    allowSales || allowOrders
      ? Array.from(cogsAgg.productRollups.values())
          .sort((a, b) => b.revenueCents - a.revenueCents || b.unitsSold - a.unitsSold)
          .slice(0, topProductsLimit)
          .map((item) => ({
            productId: item.productId,
            sku: item.sku,
            productName: item.productName,
            category: item.category,
            unitsSold: item.unitsSold,
            revenue: centsToNumber(item.revenueCents),
            cogs: item.cogsCents !== null ? centsToNumber(item.cogsCents) : null,
            grossProfit:
              item.grossProfitCents !== null ? centsToNumber(item.grossProfitCents) : null,
            marginPercent: item.marginPercent,
            costBasis: item.costBasis,
            currentStock: item.currentStock,
          }))
      : null;

  // -------------------------------------------------------------------------
  // 5. MONTHLY REVENUE CHART (Trailing 12 months or selected custom/year months)
  // -------------------------------------------------------------------------
  let monthlyRevenue: BiMonthlyRevenuePoint[] | null = null;
  if (allowSales) {
    const monthlySlots: Array<{
      monthKey: string;
      label: string;
      invoicedRevenueCents: number;
      directIncomeCents: number;
      collectedCashCents: number;
      invoiceCount: number;
    }> = [];

    if (range.preset === 'custom') {
      const startDt = new Date(range.startMs);
      const endDt = new Date(range.endMs);
      let y = startDt.getUTCFullYear();
      let m = startDt.getUTCMonth();
      const endY = endDt.getUTCFullYear();
      const endM = endDt.getUTCMonth();
      while (y < endY || (y === endY && m <= endM)) {
        monthlySlots.push({
          monthKey: `${y}-${String(m + 1).padStart(2, '0')}`,
          label: `${MONTH_NAMES[m]} ${String(y).slice(-2)}`,
          invoicedRevenueCents: 0,
          directIncomeCents: 0,
          collectedCashCents: 0,
          invoiceCount: 0,
        });
        m += 1;
        if (m >= 12) {
          m = 0;
          y += 1;
        }
        if (monthlySlots.length >= 24) break;
      }
    } else if (range.preset === 'year') {
      const currentYear = new Date(nowMs).getUTCFullYear();
      const currentMonth = new Date(nowMs).getUTCMonth();
      for (let m = 0; m <= currentMonth; m++) {
        monthlySlots.push({
          monthKey: `${currentYear}-${String(m + 1).padStart(2, '0')}`,
          label: `${MONTH_NAMES[m]} ${String(currentYear).slice(-2)}`,
          invoicedRevenueCents: 0,
          directIncomeCents: 0,
          collectedCashCents: 0,
          invoiceCount: 0,
        });
      }
    } else {
      // Trailing 12 months ending in current month
      const nowDt = new Date(nowMs);
      for (let offset = 11; offset >= 0; offset--) {
        const dt = new Date(Date.UTC(nowDt.getUTCFullYear(), nowDt.getUTCMonth() - offset, 1));
        const y = dt.getUTCFullYear();
        const m = dt.getUTCMonth();
        monthlySlots.push({
          monthKey: `${y}-${String(m + 1).padStart(2, '0')}`,
          label: `${MONTH_NAMES[m]} ${String(y).slice(-2)}`,
          invoicedRevenueCents: 0,
          directIncomeCents: 0,
          collectedCashCents: 0,
          invoiceCount: 0,
        });
      }
    }

    const monthlyMap = new Map(monthlySlots.map((s) => [s.monthKey, s]));

    for (const inv of activeInvoicesAll) {
      const ts = parseRecordTimestampMs(inv.createdAt);
      if (ts === null) continue;
      if (range.preset === 'custom' && !isTimestampInRange(ts, range.startMs, range.endMs)) continue;
      const dt = new Date(ts);
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      const slot = monthlyMap.get(key);
      if (slot) {
        slot.invoicedRevenueCents += toCents(inv.totalAmount);
        slot.invoiceCount += 1;
      }
    }

    for (const inc of nonReversedIncomesAll) {
      const ts = parseRecordTimestampMs(inc.incomeDate || inc.createdAt);
      if (ts === null) continue;
      if (range.preset === 'custom' && !isTimestampInRange(ts, range.startMs, range.endMs)) continue;
      const dt = new Date(ts);
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      const slot = monthlyMap.get(key);
      if (slot) {
        slot.directIncomeCents += toCents(inc.amount);
        if (inc.status === 'paid') {
          slot.collectedCashCents += toCents(inc.amount);
        }
      }
    }

    for (const pmt of allPayments) {
      const ts = parseRecordTimestampMs(pmt.paidAt);
      if (ts === null) continue;
      if (range.preset === 'custom' && !isTimestampInRange(ts, range.startMs, range.endMs)) continue;
      const dt = new Date(ts);
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      const slot = monthlyMap.get(key);
      if (slot) {
        slot.collectedCashCents += toCents(pmt.amount);
      }
    }

    monthlyRevenue = monthlySlots.map((slot) => ({
      monthKey: slot.monthKey,
      label: slot.label,
      invoicedRevenue: centsToNumber(slot.invoicedRevenueCents),
      directIncome: centsToNumber(slot.directIncomeCents),
      totalRevenue: centsToNumber(slot.invoicedRevenueCents + slot.directIncomeCents),
      collectedCash: centsToNumber(slot.collectedCashCents),
      invoiceCount: slot.invoiceCount,
    }));
  }

  // -------------------------------------------------------------------------
  // 6. SALES/PURCHASE TRENDS & PROFIT TRENDS
  // -------------------------------------------------------------------------
  const salesPurchaseTrends: BiSalesPurchaseTrendPoint[] | null =
    allowSales || allowInventory
      ? buckets.map((b) => ({
          key: b.key,
          label: b.label,
          sales: allowSales ? centsToNumber(b.salesCents) : 0,
          purchases: allowInventory ? centsToNumber(b.purchasesCents) : 0,
          expenses: allowExpenses ? centsToNumber(b.expensesGrossCents) : 0,
        }))
      : null;

  const profitTrends: BiProfitTrendPoint[] | null =
    allowSales && allowExpenses
      ? buckets.map((b) => {
          const bucketCostBasis = resolveOverallCostBasisFromCounts({
            totalSoldUnits: b.soldUnits,
            historicalUnits: b.historicalUnits,
            estimatedUnits: b.estimatedUnits,
            unavailableUnits: b.unavailableUnits,
          });
          if (b.unavailableUnits > 0) {
            return {
              key: b.key,
              label: b.label,
              revenue: centsToNumber(b.revenueCents),
              cogs: null,
              expenses: centsToNumber(b.expensesNetCents),
              grossProfit: null,
              netProfit: null,
              grossMarginPercent: null,
              netMarginPercent: null,
              costBasis: bucketCostBasis,
            };
          }
          const gp = b.revenueCents - b.cogsCents;
          const np = gp - b.expensesNetCents;
          return {
            key: b.key,
            label: b.label,
            revenue: centsToNumber(b.revenueCents),
            cogs: centsToNumber(b.cogsCents),
            expenses: centsToNumber(b.expensesNetCents),
            grossProfit: centsToNumber(gp),
            netProfit: centsToNumber(np),
            grossMarginPercent:
              b.revenueCents > 0 ? Number(((gp / b.revenueCents) * 100).toFixed(1)) : 0,
            netMarginPercent:
              b.revenueCents > 0 ? Number(((np / b.revenueCents) * 100).toFixed(1)) : 0,
            costBasis: bucketCostBasis,
          };
        })
      : null;

  // -------------------------------------------------------------------------
  // 7. LOW-STOCK INVENTORY INSIGHTS (Live warehouse/catalog health + in-transit)
  // -------------------------------------------------------------------------
  let lowStockInsights: BiInventoryInsightsResponse | null = null;
  if (allowInventory) {
    const inTransitByProduct = new Map<number, number>();
    let inTransitUnitsTotal = 0;
    for (const item of inTransitItems) {
      const remaining = Math.max(
        0,
        item.dispatchedQuantity - item.receivedQuantity - item.damagedQuantity
      );
      if (remaining > 0) {
        inTransitByProduct.set(
          item.productId,
          (inTransitByProduct.get(item.productId) || 0) + remaining
        );
        inTransitUnitsTotal += remaining;
      }
    }

    const activeProducts = allProducts.filter((p) => !p.isArchived);
    let outOfStockCount = 0;
    let criticalStockCount = 0;
    let lowStockCount = 0;
    let healthyStockCount = 0;
    let totalInventoryCostCents = 0;
    let totalInventoryRetailCents = 0;
    const alertItems: BiLowStockItem[] = [];

    for (const p of activeProducts) {
      const onHand = p.stockQuantity;
      const reserved = p.reservedQuantity || 0;
      const available = onHand - reserved;
      const inTransit = inTransitByProduct.get(p.id) || 0;
      const unitCostCents = toCents(p.purchasePrice);
      const retailPriceCents = toCents(p.unitPrice);

      totalInventoryCostCents += Math.max(0, onHand) * unitCostCents;
      totalInventoryRetailCents += Math.max(0, onHand) * retailPriceCents;

      if (available <= p.reorderLevel) {
        let status: BiLowStockItem['status'];
        if (available <= 0) {
          status = 'out_of_stock';
          outOfStockCount += 1;
        } else if (available <= Math.max(1, Math.floor(p.reorderLevel * 0.5))) {
          status = 'critical';
          criticalStockCount += 1;
          lowStockCount += 1;
        } else {
          status = 'low_stock';
          lowStockCount += 1;
        }
        const deficit = Math.max(0, p.reorderLevel - available);
        const restockQty = Math.max(deficit, available <= 0 ? Math.max(p.reorderLevel, 1) : 1);
        alertItems.push({
          productId: p.id,
          sku: p.sku,
          productName: p.name,
          category: p.category,
          stockQuantity: onHand,
          reservedQuantity: reserved,
          availableQuantity: available,
          inTransitQuantity: inTransit,
          reorderLevel: p.reorderLevel,
          deficit,
          status,
          unitCost: centsToNumber(unitCostCents),
          estimatedRestockCost: centsToNumber(restockQty * unitCostCents),
        });
      } else {
        healthyStockCount += 1;
      }
    }

    const severityRank: Record<BiLowStockItem['status'], number> = {
      out_of_stock: 0,
      critical: 1,
      low_stock: 2,
    };

    alertItems.sort(
      (a, b) =>
        severityRank[a.status] - severityRank[b.status] ||
        b.deficit - a.deficit ||
        a.availableQuantity - b.availableQuantity
    );

    lowStockInsights = {
      summary: {
        totalActiveSkus: activeProducts.length,
        outOfStockCount,
        criticalStockCount,
        lowStockCount,
        healthyStockCount,
        totalInventoryCostValue: centsToNumber(totalInventoryCostCents),
        totalInventoryRetailValue: centsToNumber(totalInventoryRetailCents),
        inTransitUnitsTotal,
      },
      items: alertItems.slice(0, lowStockLimit),
    };
  }

  const canComputeProfit = allowSales && allowExpenses;
  const cogsSummary: BiCostBasisSummary | null =
    allowSales || allowOrders ? cogsAgg.summary : null;

  const kpis: BiKpis = {
    totalSales: allowSales ? centsToNumber(invoicedSalesGrossCents) : null,
    invoicedSalesNet: allowSales ? centsToNumber(invoicedSalesNetCents) : null,
    directIncome: allowSales && allowExpenses ? centsToNumber(directIncomeGrossCents) : null,
    salesOrdersTotal: allowOrders || allowSales ? centsToNumber(salesOrdersTotalCents) : null,
    invoiceCount: allowSales ? invoicesInRange.length : null,
    totalPurchases: allowInventory ? centsToNumber(totalPurchasesCents) : null,
    purchaseOrdersCount: allowInventory ? purchaseOrdersInRange.length : null,
    totalExpenses: allowExpenses ? centsToNumber(totalExpensesGrossCents) : null,
    totalExpensesNet: allowExpenses ? centsToNumber(totalExpensesNetCents) : null,
    recognizedExpenseCount: allowExpenses ? recognizedExpensesInRange.length : null,
    costOfGoodsSold:
      canComputeProfit && totalCogsCents !== null ? centsToNumber(totalCogsCents) : null,
    grossProfit:
      canComputeProfit && grossProfitCents !== null ? centsToNumber(grossProfitCents) : null,
    grossMarginPercent: canComputeProfit ? grossMarginPercent : null,
    netProfit:
      canComputeProfit && netProfitCents !== null ? centsToNumber(netProfitCents) : null,
    netMarginPercent: canComputeProfit ? netMarginPercent : null,
    outstandingReceivables: allowSales ? centsToNumber(outstandingReceivablesCents) : null,
    unpaidInvoicesCount: allowSales ? unpaidInvoicesCount : null,
    overdueInvoicesCount: allowSales ? overdueInvoicesCount : null,
    overdueReceivables: allowSales ? centsToNumber(overdueReceivablesCents) : null,
    outstandingPayables: allowInventory ? centsToNumber(outstandingPayablesCents) : null,
    supplierLedgerPayables: allowInventory ? centsToNumber(supplierLedgerPayablesCents) : null,
    unpaidPurchaseOrdersBalance: allowInventory
      ? centsToNumber(unpaidPurchaseOrdersBalanceCents)
      : null,
    unpaidPurchaseOrdersCount: allowInventory ? unpaidPurchaseOrdersCount : null,
    suppliersWithBalanceCount: allowInventory ? suppliersWithBalanceCount : null,
  };

  return {
    organization: {
      id: org.id,
      name: org.name,
      currency: org.currency || 'USD',
      timezone: org.timezone || 'UTC',
    },
    filters: {
      preset: range.preset,
      startDate: range.startDate,
      endDate: range.endDate,
      label: range.label,
      granularity: range.granularity,
    },
    kpis,
    cogsSummary,
    salesPurchaseTrends,
    monthlyRevenue,
    expenseBreakdown,
    profitTrends,
    topSellingProducts,
    lowStockInsights,
    ...(restrictedSections.length > 0 ? { restrictedSections, restrictionReasons } : {}),
  };
}

export async function getBiKpisWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
) {
  const full = await getBiAnalyticsDashboardWorkflow(organizationId, options);
  return {
    organization: full.organization,
    filters: full.filters,
    kpis: full.kpis,
    cogsSummary: full.cogsSummary ?? null,
    ...(full.restrictedSections ? { restrictedSections: full.restrictedSections } : {}),
    ...(full.restrictionReasons ? { restrictionReasons: full.restrictionReasons } : {}),
  };
}

export async function getBiTrendsWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
) {
  const full = await getBiAnalyticsDashboardWorkflow(organizationId, options);
  return {
    organization: full.organization,
    filters: full.filters,
    salesPurchaseTrends: full.salesPurchaseTrends,
    monthlyRevenue: full.monthlyRevenue,
    expenseBreakdown: full.expenseBreakdown,
    profitTrends: full.profitTrends,
    ...(full.restrictedSections ? { restrictedSections: full.restrictedSections } : {}),
    ...(full.restrictionReasons ? { restrictionReasons: full.restrictionReasons } : {}),
  };
}

export async function getBiInventoryInsightsWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
) {
  const full = await getBiAnalyticsDashboardWorkflow(organizationId, options);
  return {
    organization: full.organization,
    filters: full.filters,
    topSellingProducts: full.topSellingProducts,
    lowStockInsights: full.lowStockInsights,
    ...(full.restrictedSections ? { restrictedSections: full.restrictedSections } : {}),
    ...(full.restrictionReasons ? { restrictionReasons: full.restrictionReasons } : {}),
  };
}
