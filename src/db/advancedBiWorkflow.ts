import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  customers,
  expenses,
  incomes,
  inventoryTransactions,
  invoiceItems,
  invoices,
  orderItems,
  orders,
  payments,
  products,
} from './schema.ts';
import { AppSecurityError } from '../lib/validation.ts';
import type { OverallCostBasis, ProductCostBasis } from '../lib/biAnalytics.ts';
import {
  aggregateCanonicalProductCogs,
  buildSalesCostSnapshotIndex,
  cogsCentsToNumber,
  collectCanonicalPeriodSalesLines,
} from './cogsResolver.ts';
import {
  BiAnalyticsDashboardResponse,
  BiAnalyticsWorkflowOptions,
  getBiAnalyticsDashboardWorkflow,
  resolveBiDateRange,
} from './biAnalyticsWorkflow.ts';
export type { ProductCostBasis, OverallCostBasis };

export interface CashFlowIntelligence {
  summary: {
    totalCashInflow: number;
    totalCashOutflow: number;
    netCashFlow: number;
    customerCollections: number;
    paidDirectIncomes: number;
    supplierDisbursements: number;
    paidExpenses: number;
    outstandingReceivables: number;
    outstandingPayables: number;
  };
  monthlyCashFlow: Array<{
    monthKey: string;
    label: string;
    inflow: number;
    outflow: number;
    netCashFlow: number;
  }>;
}

export interface SalesForecastPoint {
  key: string;
  label: string;
  historicalActual: number | null;
  forecastedSales: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  isPrediction: boolean;
}

export interface SalesForecastingResponse {
  horizonDays: number;
  historicalPointsUsed: number;
  baselineDailyAverage: number;
  growthFactorApplied: number;
  forecastSeries: SalesForecastPoint[];
  methodologyNote: string;
}

export interface CustomerIntelligenceResponse {
  summary: {
    totalCustomers: number;
    activeCustomersCount: number;
    newCustomersCount: number;
    repeatCustomersCount: number;
    averageOrderValue: number;
    overallRetentionRatePercent: number;
  };
  topCustomers: Array<{
    customerId: number | null;
    customerName: string;
    email: string | null;
    totalOrders: number;
    totalRevenue: number;
    averageOrderValue: number;
    lastPurchaseDate: string | null;
  }>;
}

export interface ProductProfitabilityResponse {
  summary: {
    totalActiveProducts: number;
    profitableProductsCount: number;
    lowMarginProductsCount: number;
    slowMovingProductsCount: number;
    historicalSnapshotProductsCount: number;
    estimatedCostProductsCount: number;
    mixedCostProductsCount: number;
    unavailableCostProductsCount: number;
    totalProductRevenue: number;
    totalProductCogs: number | null;
    totalProductGrossProfit: number | null;
    productGrossMarginPercent: number | null;
    costBasis: OverallCostBasis;
    hasEstimatedCosts: boolean;
    hasUnavailableCosts: boolean;
    costBasisDisclosure: string;
  };
  items: Array<{
    productId: number | null;
    sku: string;
    productName: string;
    category: string;
    unitsSold: number;
    revenue: number;
    cogs: number | null;
    grossProfit: number | null;
    marginPercent: number | null;
    costBasis: ProductCostBasis;
    costBreakdown: {
      historicalUnits: number;
      estimatedUnits: number;
      unavailableUnits: number;
    };
    turnoverVelocity: 'fast' | 'moderate' | 'slow';
    status: 'best_selling' | 'high_profit' | 'low_margin' | 'slow_moving' | 'cost_unavailable';
  }>;
}

export interface BusinessHealthIndicatorsResponse {
  indicators: {
    grossMarginPercent: number | null;
    netMarginPercent: number | null;
    expenseToRevenueRatioPercent: number | null;
    receivablesToRevenueRatioPercent: number | null;
    payablesToPurchasesRatioPercent: number | null;
    inventoryStockHealthScore: number | null; // 0 to 100
  };
  costBasis: OverallCostBasis;
  hasEstimatedCosts: boolean;
  hasUnavailableCosts: boolean;
  costBasisDisclosure: string;
  explanations: Record<string, string>;
  overallHealthStatus: 'healthy' | 'watch' | 'critical' | 'unavailable';
}

export interface AdvancedBiDashboardResponse extends BiAnalyticsDashboardResponse {
  cashFlowIntelligence: CashFlowIntelligence;
  salesForecasting: SalesForecastingResponse;
  customerIntelligence: CustomerIntelligenceResponse;
  productProfitability: ProductProfitabilityResponse;
  businessHealth: BusinessHealthIndicatorsResponse;
}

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

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * MODULE 1 — CASH FLOW INTELLIGENCE WORKFLOW (Strict Explicit-ID Deduplication)
 */
export async function getCashFlowIntelligenceWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
): Promise<CashFlowIntelligence> {
  const [allPayments, allIncomes, allExpenses, allInvoices] = await Promise.all([
    db.select().from(payments).where(eq(payments.organizationId, organizationId)),
    db.select().from(incomes).where(eq(incomes.organizationId, organizationId)),
    db.select().from(expenses).where(eq(expenses.organizationId, organizationId)),
    db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
  ]);

  const range = resolveBiDateRange(options, options.nowMs ?? Date.now());

  // Customer collections via completed payments
  const paymentsInRange = allPayments.filter((p) => {
    const t = p.paidAt ? new Date(p.paidAt).getTime() : NaN;
    return !Number.isNaN(t) && t >= range.startMs && t <= range.endMs;
  });

  const incomesInRange = allIncomes.filter((inc) => {
    if (inc.status !== 'paid') return false;
    const t = inc.incomeDate ? new Date(inc.incomeDate).getTime() : (inc.createdAt ? new Date(inc.createdAt).getTime() : NaN);
    if (Number.isNaN(t) || t < range.startMs || t > range.endMs) return false;
    return true;
  });

  // CRITICAL: Approved or unpaid expenses are NOT cash outflows. Only 'paid' or 'reimbursed'.
  const expensesInRange = allExpenses.filter((e) => {
    if (!['paid', 'reimbursed'].includes(e.status)) return false;
    const t = e.expenseDate ? new Date(e.expenseDate).getTime() : (e.incurredAt ? new Date(e.incurredAt).getTime() : NaN);
    return !Number.isNaN(t) && t >= range.startMs && t <= range.endMs;
  });

  const customerCollectionsCents = paymentsInRange.reduce((s, p) => s + toCents(p.amount), 0);
  const paidDirectIncomesCents = incomesInRange.reduce((s, i) => s + toCents(i.amount), 0);
  const totalCashInflowCents = customerCollectionsCents + paidDirectIncomesCents;

  // Supplier disbursements strictly via supplierId !== null AND status is paid/reimbursed
  const supplierDisbursementsCents = expensesInRange
    .filter((e) => e.supplierId !== null)
    .reduce((s, e) => s + toCents(e.amount), 0);

  const paidExpensesCents = expensesInRange
    .filter((e) => e.supplierId === null)
    .reduce((s, e) => s + toCents(e.amount), 0);

  const totalCashOutflowCents = paidExpensesCents + supplierDisbursementsCents;
  const netCashFlowCents = totalCashInflowCents - totalCashOutflowCents;

  // Outstanding receivables and payables kept strictly separate from cash movements
  const outstandingReceivablesCents = allInvoices
    .filter((i) => i.status !== 'cancelled')
    .reduce((s, i) => s + toCents(i.balanceDue), 0);

  const outstandingPayablesCents = allExpenses
    .filter((e) => ['pending', 'overdue', 'approved'].includes(e.status))
    .reduce((s, e) => s + toCents(e.amount), 0);

  // Monthly cash flow buckets (trailing 12 months)
  const monthlyMap = new Map<
    string,
    { monthKey: string; label: string; inflowCents: number; outflowCents: number }
  >();

  const nowDt = new Date(options.nowMs ?? Date.now());
  for (let offset = 11; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(nowDt.getUTCFullYear(), nowDt.getUTCMonth() - offset, 1));
    const y = dt.getUTCFullYear();
    const key = `${y}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    monthlyMap.set(key, {
      monthKey: key,
      label: `${MONTH_NAMES[dt.getUTCMonth()]} ${String(y).slice(-2)}`,
      inflowCents: 0,
      outflowCents: 0,
    });
  }

  for (const p of allPayments) {
    if (!p.paidAt) continue;
    const dt = new Date(p.paidAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const slot = monthlyMap.get(key);
    if (slot) slot.inflowCents += toCents(p.amount);
  }

  for (const inc of allIncomes) {
    if (inc.status !== 'paid') continue;
    const dtStr = inc.incomeDate || inc.createdAt;
    if (!dtStr) continue;
    const dt = new Date(dtStr);
    if (Number.isNaN(dt.getTime())) continue;
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const slot = monthlyMap.get(key);
    if (slot) slot.inflowCents += toCents(inc.amount);
  }

  for (const e of allExpenses) {
    if (!['paid', 'reimbursed'].includes(e.status)) continue;
    const dtStr = e.expenseDate || e.incurredAt;
    if (!dtStr) continue;
    const dt = new Date(dtStr);
    if (Number.isNaN(dt.getTime())) continue;
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    const slot = monthlyMap.get(key);
    if (slot) slot.outflowCents += toCents(e.amount);
  }

  const monthlyCashFlow = Array.from(monthlyMap.values()).map((slot) => ({
    monthKey: slot.monthKey,
    label: slot.label,
    inflow: centsToNumber(slot.inflowCents),
    outflow: centsToNumber(slot.outflowCents),
    netCashFlow: centsToNumber(slot.inflowCents - slot.outflowCents),
  }));

  return {
    summary: {
      totalCashInflow: centsToNumber(totalCashInflowCents),
      totalCashOutflow: centsToNumber(totalCashOutflowCents),
      netCashFlow: centsToNumber(netCashFlowCents),
      customerCollections: centsToNumber(customerCollectionsCents),
      paidDirectIncomes: centsToNumber(paidDirectIncomesCents),
      supplierDisbursements: centsToNumber(supplierDisbursementsCents),
      paidExpenses: centsToNumber(paidExpensesCents),
      outstandingReceivables: centsToNumber(outstandingReceivablesCents),
      outstandingPayables: centsToNumber(outstandingPayablesCents),
    },
    monthlyCashFlow,
  };
}

/**
 * MODULE 2 — SALES FORECASTING WORKFLOW (Transparent OLS Linear Regression & Scenario Ranges)
 */
export async function getSalesForecastingWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
): Promise<SalesForecastingResponse> {
  const allInvoices = await db
    .select()
    .from(invoices)
    .where(eq(invoices.organizationId, organizationId));

  const activeInvoices = allInvoices.filter((inv) => inv.status !== 'cancelled' && inv.status !== 'draft');

  // Aggregate historical monthly sales over trailing 12 months
  const monthlyRevenueMap = new Map<string, number>();
  const nowMs = options.nowMs ?? Date.now();
  const nowDt = new Date(nowMs);

  for (let offset = 11; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(nowDt.getUTCFullYear(), nowDt.getUTCMonth() - offset, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    monthlyRevenueMap.set(key, 0);
  }

  for (const inv of activeInvoices) {
    const dtStr = inv.createdAt;
    if (!dtStr) continue;
    const dt = new Date(dtStr);
    if (Number.isNaN(dt.getTime())) continue;
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    if (monthlyRevenueMap.has(key)) {
      monthlyRevenueMap.set(key, (monthlyRevenueMap.get(key) || 0) + toCents(inv.totalAmount));
    }
  }

  const sortedMonths = Array.from(monthlyRevenueMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const historicalValues = sortedMonths.map(([_, cents]) => centsToNumber(cents));

  // OLS Linear Regression (y = mx + c)
  const n = historicalValues.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (let i = 0; i < n; i++) {
    const x = i + 1;
    const y = historicalValues[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }

  const denominator = n * sumXX - sumX * sumX;
  const slope = denominator !== 0 ? (n * sumXY - sumX * sumY) / denominator : 0;
  const intercept = (sumY - slope * sumX) / n;

  const baselineDailyAverage = n > 0 ? sumY / (n * 30) : 0;
  const growthFactorApplied = Number(slope.toFixed(2));

  const forecastSeries: SalesForecastPoint[] = [];

  for (let i = 0; i < n; i++) {
    const [ym] = sortedMonths[i];
    const [yStr, mStr] = ym.split('-');
    const mIdx = Number(mStr) - 1;
    forecastSeries.push({
      key: ym,
      label: `${MONTH_NAMES[mIdx]} ${yStr.slice(-2)}`,
      historicalActual: historicalValues[i],
      forecastedSales: null,
      lowerBound: null,
      upperBound: null,
      isPrediction: false,
    });
  }

  // 3 Future projection months (30, 60, 90 days out) with illustrative scenario band
  let lastDt = new Date(Date.UTC(nowDt.getUTCFullYear(), nowDt.getUTCMonth(), 1));
  for (let step = 1; step <= 3; step++) {
    lastDt = new Date(Date.UTC(lastDt.getUTCFullYear(), lastDt.getUTCMonth() + 1, 1));
    const y = lastDt.getUTCFullYear();
    const m = lastDt.getUTCMonth();
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    const futureX = n + step;
    const predicted = Math.max(0, slope * futureX + intercept);
    const margin = predicted * 0.15; // 15% illustrative scenario variation band

    forecastSeries.push({
      key,
      label: `${MONTH_NAMES[m]} ${String(y).slice(-2)} (Proj)`,
      historicalActual: null,
      forecastedSales: Number(predicted.toFixed(2)),
      lowerBound: Number(Math.max(0, predicted - margin).toFixed(2)),
      upperBound: Number((predicted + margin).toFixed(2)),
      isPrediction: true,
    });
  }

  return {
    horizonDays: 90,
    historicalPointsUsed: n,
    baselineDailyAverage: Number(baselineDailyAverage.toFixed(2)),
    growthFactorApplied,
    forecastSeries,
    methodologyNote:
      'Transparent Ordinary Least Squares (OLS) linear regression model trained on historical monthly revenue records. Projections include a 15% illustrative scenario variation band and do not constitute guaranteed financial predictions or AI/ML inference.',
  };
}

/**
 * MODULE 3 — CUSTOMER INTELLIGENCE WORKFLOW (Strict Date Filters & New vs Repeat Rules)
 */
export async function getCustomerIntelligenceWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
): Promise<CustomerIntelligenceResponse> {
  const [allCustomers, allInvoices] = await Promise.all([
    db.select().from(customers).where(eq(customers.organizationId, organizationId)),
    db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
  ]);

  const range = resolveBiDateRange(options, options.nowMs ?? Date.now());
  const activeCustomers = allCustomers.filter((c) => !c.isArchived);
  const activeInvoices = allInvoices.filter((i) => i.status !== 'cancelled' && i.status !== 'draft');

  const customerMap = new Map<
    number,
    {
      customerId: number;
      customerName: string;
      email: string | null;
      totalOrdersAllTime: number;
      totalOrdersInRange: number;
      totalRevenueInRangeCents: number;
      totalRevenueAllTimeCents: number;
      firstPurchaseDateMs: number | null;
      lastPurchaseDate: string | null;
    }
  >();

  for (const c of activeCustomers) {
    customerMap.set(c.id, {
      customerId: c.id,
      customerName: c.name,
      email: c.email || null,
      totalOrdersAllTime: 0,
      totalOrdersInRange: 0,
      totalRevenueInRangeCents: 0,
      totalRevenueAllTimeCents: 0,
      firstPurchaseDateMs: null,
      lastPurchaseDate: null,
    });
  }

  for (const inv of activeInvoices) {
    if (inv.customerId === null) continue;
    const entry = customerMap.get(inv.customerId);
    if (!entry) continue;

    const dtStr = inv.createdAt;
    const t = dtStr ? new Date(dtStr).getTime() : NaN;
    const revCents = toCents(inv.totalAmount);

    entry.totalOrdersAllTime += 1;
    entry.totalRevenueAllTimeCents += revCents;

    if (!Number.isNaN(t)) {
      if (entry.firstPurchaseDateMs === null || t < entry.firstPurchaseDateMs) {
        entry.firstPurchaseDateMs = t;
      }
      if (t >= range.startMs && t <= range.endMs) {
        entry.totalOrdersInRange += 1;
        entry.totalRevenueInRangeCents += revCents;
        const dStr = formatIsoDateUtc(new Date(t));
        if (!entry.lastPurchaseDate || dStr > entry.lastPurchaseDate) {
          entry.lastPurchaseDate = dStr;
        }
      }
    }
  }

  let newCustomersCount = 0;
  let repeatCustomersCount = 0;
  let totalOrderCountInRange = 0;
  let totalRevenueInRangeCents = 0;

  for (const entry of customerMap.values()) {
    // CRITICAL: Customers with zero purchases in range are NOT counted as new or repeat.
    if (entry.totalOrdersInRange > 0) {
      totalOrderCountInRange += entry.totalOrdersInRange;
      totalRevenueInRangeCents += entry.totalRevenueInRangeCents;

      // New vs Repeat: If first ever purchase date falls within the date range, classify as New; otherwise Repeat.
      if (
        entry.firstPurchaseDateMs !== null &&
        entry.firstPurchaseDateMs >= range.startMs &&
        entry.firstPurchaseDateMs <= range.endMs &&
        entry.totalOrdersAllTime === entry.totalOrdersInRange
      ) {
        newCustomersCount += 1;
      } else {
        repeatCustomersCount += 1;
      }
    }
  }

  const activeCustomersCount = customerMap.size;
  const purchasingCustomersCount = newCustomersCount + repeatCustomersCount;
  const averageOrderValue =
    totalOrderCountInRange > 0 ? centsToNumber(Math.round(totalRevenueInRangeCents / totalOrderCountInRange)) : 0;
  const overallRetentionRatePercent =
    purchasingCustomersCount > 0
      ? Number(((repeatCustomersCount / purchasingCustomersCount) * 100).toFixed(1))
      : 0;

  const topCustomers = Array.from(customerMap.values())
    .filter((c) => c.totalRevenueInRangeCents > 0 || c.totalOrdersInRange > 0)
    .sort((a, b) => b.totalRevenueInRangeCents - a.totalRevenueInRangeCents || b.totalOrdersInRange - a.totalOrdersInRange)
    .slice(0, 10)
    .map((c) => ({
      customerId: c.customerId,
      customerName: c.customerName,
      email: c.email ? c.email.replace(/(^.+)(@.+)$/, (_, a, b) => a[0] + '***' + b) : null, // Mask email for privacy
      totalOrders: c.totalOrdersInRange,
      totalRevenue: centsToNumber(c.totalRevenueInRangeCents),
      averageOrderValue: c.totalOrdersInRange > 0 ? centsToNumber(Math.round(c.totalRevenueInRangeCents / c.totalOrdersInRange)) : 0,
      lastPurchaseDate: c.lastPurchaseDate,
    }));

  return {
    summary: {
      totalCustomers: allCustomers.length,
      activeCustomersCount,
      newCustomersCount,
      repeatCustomersCount,
      averageOrderValue,
      overallRetentionRatePercent,
    },
    topCustomers,
  };
}

/**
 * MODULE 4 — PRODUCT PROFITABILITY & INVENTORY TURNOVER WORKFLOW (Shared COGS Resolver)
 */
export async function getProductProfitabilityWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
): Promise<ProductProfitabilityResponse> {
  const accessMap = options.allowedModules;
  if (accessMap && accessMap['analytics-reports'] !== true) {
    throw new AppSecurityError(
      403,
      'ANALYTICS_ACCESS_DENIED',
      'Permission denied: Analytics & Reports view access is required.'
    );
  }
  const allowSales = !accessMap || accessMap['quotations-invoices'] === true;
  const allowOrders = !accessMap || accessMap['sales-orders'] === true;
  const allowInventory = !accessMap || accessMap['products-inventory'] === true;

  const [
    allProducts,
    allOrders,
    allOrderItems,
    allInvoices,
    allInvoiceItems,
    allInventoryTx,
  ] = await Promise.all([
    allowInventory || allowSales || allowOrders
      ? db.select().from(products).where(eq(products.organizationId, organizationId))
      : Promise.resolve([]),
    allowOrders || allowSales
      ? db.select().from(orders).where(eq(orders.organizationId, organizationId))
      : Promise.resolve([]),
    allowOrders || allowSales
      ? db.select().from(orderItems).where(eq(orderItems.organizationId, organizationId))
      : Promise.resolve([]),
    allowSales
      ? db.select().from(invoices).where(eq(invoices.organizationId, organizationId))
      : Promise.resolve([]),
    allowSales
      ? db.select().from(invoiceItems).where(eq(invoiceItems.organizationId, organizationId))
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
  ]);

  const range = resolveBiDateRange(options, options.nowMs ?? Date.now());
  const activeProducts = allProducts.filter((p) => !p.isArchived);
  const productMap = new Map(activeProducts.map((p) => [p.id, p]));

  const snapshotIndex = buildSalesCostSnapshotIndex(allInventoryTx);
  const canonicalLines = collectCanonicalPeriodSalesLines({
    allInvoices,
    allInvoiceItems,
    allOrders,
    allOrderItems,
    productMap,
    range,
    includeUninvoicedOrders: true,
  });
  const agg = aggregateCanonicalProductCogs({
    lines: canonicalLines,
    activeProducts,
    snapshotIndex,
    productMap,
    includeZeroSaleActiveProducts: true,
  });

  let profitableCount = 0;
  let lowMarginCount = 0;
  let slowMovingCount = 0;
  let historicalSnapshotProductsCount = 0;
  let estimatedCostProductsCount = 0;
  let mixedCostProductsCount = 0;
  let unavailableCostProductsCount = 0;

  const items: ProductProfitabilityResponse['items'] = Array.from(agg.productRollups.values()).map(
    (item) => {
      let velocity: 'fast' | 'moderate' | 'slow' = 'moderate';
      if (item.unitsSold >= 20) velocity = 'fast';
      else if (item.unitsSold <= 2) velocity = 'slow';

      if (item.unitsSold > 0) {
        if (item.costBasis === 'historical_snapshot') historicalSnapshotProductsCount += 1;
        else if (item.costBasis === 'estimated_current_purchase_price')
          estimatedCostProductsCount += 1;
        else if (item.costBasis === 'mixed') mixedCostProductsCount += 1;
        else if (item.costBasis === 'unavailable') unavailableCostProductsCount += 1;
      }

      let status: ProductProfitabilityResponse['items'][number]['status'] = 'high_profit';
      if (item.unitsSold > 0 && item.costBasis === 'unavailable') {
        status = 'cost_unavailable';
        if (velocity === 'slow') {
          slowMovingCount += 1;
        }
      } else if (item.marginPercent !== null && item.marginPercent < 15 && item.unitsSold > 0) {
        status = 'low_margin';
        lowMarginCount += 1;
      } else if (item.unitsSold === 0 || velocity === 'slow') {
        status = 'slow_moving';
        slowMovingCount += 1;
      } else if (
        item.marginPercent !== null &&
        (item.marginPercent >= 40 || item.unitsSold >= 10)
      ) {
        status = 'best_selling';
        profitableCount += 1;
      } else {
        profitableCount += 1;
      }

      return {
        productId: item.productId,
        sku: item.sku,
        productName: item.productName,
        category: item.category,
        unitsSold: item.unitsSold,
        revenue: cogsCentsToNumber(item.revenueCents),
        cogs: item.cogsCents !== null ? cogsCentsToNumber(item.cogsCents) : null,
        grossProfit:
          item.grossProfitCents !== null ? cogsCentsToNumber(item.grossProfitCents) : null,
        marginPercent: item.marginPercent,
        costBasis: item.costBasis,
        costBreakdown: {
          historicalUnits: item.historicalUnits,
          estimatedUnits: item.estimatedUnits,
          unavailableUnits: item.unavailableUnits,
        },
        turnoverVelocity: velocity,
        status,
      };
    }
  );

  items.sort((a, b) => {
    const gpA = a.grossProfit ?? -Infinity;
    const gpB = b.grossProfit ?? -Infinity;
    return gpB - gpA || b.revenue - a.revenue || b.unitsSold - a.unitsSold;
  });

  return {
    summary: {
      totalActiveProducts: activeProducts.length,
      profitableProductsCount: profitableCount,
      lowMarginProductsCount: lowMarginCount,
      slowMovingProductsCount: slowMovingCount,
      historicalSnapshotProductsCount,
      estimatedCostProductsCount,
      mixedCostProductsCount,
      unavailableCostProductsCount,
      totalProductRevenue: cogsCentsToNumber(agg.totalProductRevenueCents),
      totalProductCogs:
        agg.totalCogsCents !== null ? cogsCentsToNumber(agg.totalCogsCents) : null,
      totalProductGrossProfit:
        agg.totalProductGrossProfitCents !== null
          ? cogsCentsToNumber(agg.totalProductGrossProfitCents)
          : null,
      productGrossMarginPercent: agg.productGrossMarginPercent,
      costBasis: agg.summary.costBasis,
      hasEstimatedCosts: agg.summary.hasEstimatedCosts,
      hasUnavailableCosts: agg.summary.hasUnavailableCosts,
      costBasisDisclosure: agg.summary.disclosure,
    },
    items,
  };
}

/**
 * MODULE 5 — BUSINESS HEALTH INDICATORS WORKFLOW (Consistent Shared COGS & Margin Alignment)
 */
export async function getBusinessHealthWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {},
  precomputed?: {
    baseDashboard?: BiAnalyticsDashboardResponse;
    productProfitability?: ProductProfitabilityResponse;
  }
): Promise<BusinessHealthIndicatorsResponse> {
  const [baseDashboard, productProfitability] = await Promise.all([
    precomputed?.baseDashboard
      ? Promise.resolve(precomputed.baseDashboard)
      : getBiAnalyticsDashboardWorkflow(organizationId, options),
    precomputed?.productProfitability
      ? Promise.resolve(precomputed.productProfitability)
      : getProductProfitabilityWorkflow(organizationId, options),
  ]);

  const kpis = baseDashboard.kpis;
  const profSummary = productProfitability.summary;
  const baseCogsSummary = baseDashboard.cogsSummary;

  const hasSalesAccess = kpis.totalSales !== null;
  const hasExpenseAccess = kpis.totalExpenses !== null;
  const hasInventoryAccess = baseDashboard.lowStockInsights !== null;

  const operatingRevenue = (kpis.invoicedSalesNet ?? 0) + (kpis.directIncome ?? 0);
  const invoicedGrossSales = kpis.totalSales ?? 0;
  const purchases = kpis.totalPurchases ?? 0;
  const expensesNet = kpis.totalExpensesNet ?? kpis.totalExpenses ?? 0;
  const receivables = kpis.outstandingReceivables ?? 0;
  const payables = kpis.outstandingPayables ?? 0;

  const hasUnavailableCosts =
    profSummary.hasUnavailableCosts || Boolean(baseCogsSummary?.hasUnavailableCosts);
  const hasEstimatedCosts =
    profSummary.hasEstimatedCosts || Boolean(baseCogsSummary?.hasEstimatedCosts);
  const costBasis: OverallCostBasis = profSummary.costBasis;

  // Gross Margin aligns directly with Product Profitability for product sales populations,
  // and never invents a margin when COGS is unavailable, sales are restricted, or revenue is zero.
  let grossMarginPercent: number | null = null;
  if (hasSalesAccess && !hasUnavailableCosts) {
    if (profSummary.totalProductRevenue > 0) {
      grossMarginPercent = profSummary.productGrossMarginPercent;
    } else if (operatingRevenue > 0 && kpis.grossMarginPercent !== null) {
      grossMarginPercent = Number(kpis.grossMarginPercent.toFixed(1));
    }
  }

  // Net Margin requires both sales + expenses access, complete COGS, and positive operating revenue.
  let netMarginPercent: number | null = null;
  if (
    hasSalesAccess &&
    hasExpenseAccess &&
    !hasUnavailableCosts &&
    kpis.netProfit !== null &&
    operatingRevenue > 0
  ) {
    netMarginPercent = Number(((kpis.netProfit / operatingRevenue) * 100).toFixed(1));
  }

  const expenseToRevenueRatioPercent =
    hasSalesAccess && hasExpenseAccess && operatingRevenue > 0
      ? Number(((expensesNet / operatingRevenue) * 100).toFixed(1))
      : null;

  const receivablesToRevenueRatioPercent =
    hasSalesAccess && invoicedGrossSales > 0
      ? Number(((receivables / invoicedGrossSales) * 100).toFixed(1))
      : null;

  const payablesToPurchasesRatioPercent =
    hasInventoryAccess && purchases > 0
      ? Number(((payables / purchases) * 100).toFixed(1))
      : null;

  let inventoryStockHealthScore: number | null = null;
  const lowStockSummary = baseDashboard.lowStockInsights?.summary;
  if (hasInventoryAccess && lowStockSummary && lowStockSummary.totalActiveSkus > 0) {
    const totalSkus = lowStockSummary.totalActiveSkus;
    const issues = lowStockSummary.outOfStockCount * 3 + lowStockSummary.lowStockCount;
    inventoryStockHealthScore = Math.max(
      10,
      Math.min(100, Math.round(100 - (issues / totalSkus) * 60))
    );
  }

  let overallHealthStatus: BusinessHealthIndicatorsResponse['overallHealthStatus'];
  if (
    (lowStockSummary?.outOfStockCount ?? 0) > 3 ||
    (netMarginPercent !== null && netMarginPercent < 0) ||
    (grossMarginPercent !== null && grossMarginPercent < 0)
  ) {
    overallHealthStatus = 'critical';
  } else if (grossMarginPercent === null || netMarginPercent === null) {
    overallHealthStatus = 'unavailable';
  } else if (
    netMarginPercent < 10 ||
    (receivablesToRevenueRatioPercent !== null && receivablesToRevenueRatioPercent > 50) ||
    (inventoryStockHealthScore !== null && inventoryStockHealthScore < 65)
  ) {
    overallHealthStatus = 'watch';
  } else {
    overallHealthStatus = 'healthy';
  }

  const grossBasisSuffix = !hasSalesAccess
    ? ' Unavailable due to role permissions.'
    : hasUnavailableCosts
    ? ' Unavailable because one or more sold items lack transaction cost snapshots and current purchasePrice.'
    : hasEstimatedCosts
    ? ` Includes estimated COGS from current products.purchasePrice (${costBasis}).`
    : costBasis === 'historical_snapshot'
    ? ' Backed by historical transaction-time inventory snapshots.'
    : ' No product sales recorded in selected period.';

  const netSuffix = !hasSalesAccess || !hasExpenseAccess
    ? ' Unavailable due to role permissions.'
    : hasUnavailableCosts
    ? ' Unavailable because complete COGS is required for net profitability.'
    : hasEstimatedCosts
    ? ' Includes estimated COGS fallback; treat net margin as directional.'
    : '';

  const explanations = {
    grossMarginPercent:
      'Gross Margin measures revenue remaining after Cost of Goods Sold (COGS) using the shared BI product-sales cost resolver. Target: >35%.' +
      grossBasisSuffix,
    netMarginPercent:
      'Net Margin represents bottom-line profitability after operating expenses over period revenue. Target: >15%.' +
      netSuffix,
    expenseToRevenueRatioPercent:
      'Expense-to-Revenue Ratio reflects operating overhead efficiency relative to period revenue. Target: <60%.',
    receivablesToRevenueRatioPercent:
      'Receivables Ratio indicates uncollected customer revenue relative to period invoiced sales. Target: <30%.',
    inventoryStockHealthScore:
      'Inventory Health Score rates stock availability relative to reorder thresholds and out-of-stock risk. Target: >80/100.',
  };

  return {
    indicators: {
      grossMarginPercent,
      netMarginPercent,
      expenseToRevenueRatioPercent,
      receivablesToRevenueRatioPercent,
      payablesToPurchasesRatioPercent,
      inventoryStockHealthScore,
    },
    costBasis,
    hasEstimatedCosts,
    hasUnavailableCosts,
    costBasisDisclosure: profSummary.costBasisDisclosure,
    explanations,
    overallHealthStatus,
  };
}

/**
 * COMPREHENSIVE ADVANCED BI DASHBOARD AGGREGATOR
 */
export async function getAdvancedBiDashboardWorkflow(
  organizationId: number,
  options: BiAnalyticsWorkflowOptions = {}
): Promise<AdvancedBiDashboardResponse> {
  const [
    baseDashboard,
    cashFlowIntelligence,
    salesForecasting,
    customerIntelligence,
    productProfitability,
  ] = await Promise.all([
    getBiAnalyticsDashboardWorkflow(organizationId, options),
    getCashFlowIntelligenceWorkflow(organizationId, options),
    getSalesForecastingWorkflow(organizationId, options),
    getCustomerIntelligenceWorkflow(organizationId, options),
    getProductProfitabilityWorkflow(organizationId, options),
  ]);

  const businessHealth = await getBusinessHealthWorkflow(organizationId, options, {
    baseDashboard,
    productProfitability,
  });

  return {
    ...baseDashboard,
    cashFlowIntelligence,
    salesForecasting,
    customerIntelligence,
    productProfitability,
    businessHealth,
  };
}
