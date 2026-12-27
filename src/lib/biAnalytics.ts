import { buildCsvDocument } from './csv.ts';

export type BiDatePreset = 'today' | 'week' | 'month' | 'year' | 'custom';
export type BiGranularity = '4hour' | 'day' | 'month';

export interface BiKpis {
  totalSales: number | null;
  invoicedSalesNet: number | null;
  directIncome: number | null;
  salesOrdersTotal: number | null;
  invoiceCount: number | null;
  totalPurchases: number | null;
  purchaseOrdersCount: number | null;
  totalExpenses: number | null;
  totalExpensesNet: number | null;
  recognizedExpenseCount: number | null;
  costOfGoodsSold: number | null;
  grossProfit: number | null;
  grossMarginPercent: number | null;
  netProfit: number | null;
  netMarginPercent: number | null;
  outstandingReceivables: number | null;
  unpaidInvoicesCount: number | null;
  overdueInvoicesCount: number | null;
  overdueReceivables: number | null;
  outstandingPayables: number | null;
  supplierLedgerPayables: number | null;
  unpaidPurchaseOrdersBalance: number | null;
  unpaidPurchaseOrdersCount: number | null;
  suppliersWithBalanceCount: number | null;
}

export interface BiSalesPurchaseTrendPoint {
  key: string;
  label: string;
  sales: number;
  purchases: number;
  expenses: number;
}

export interface BiMonthlyRevenuePoint {
  monthKey: string;
  label: string;
  invoicedRevenue: number;
  directIncome: number;
  totalRevenue: number;
  collectedCash: number;
  invoiceCount: number;
}

export interface BiExpenseBreakdownItem {
  category: string;
  count: number;
  amount: number;
  taxAmount: number;
  sharePercent: number;
}

export type ProductCostBasis =
  | 'historical_snapshot'
  | 'estimated_current_purchase_price'
  | 'mixed'
  | 'unavailable';

export type OverallCostBasis = ProductCostBasis | 'not_applicable';

export interface BiCostBasisSummary {
  costBasis: OverallCostBasis;
  isEstimated: boolean;
  hasEstimatedCosts: boolean;
  hasUnavailableCosts: boolean;
  historicalUnits: number;
  estimatedUnits: number;
  unavailableUnits: number;
  totalSoldUnits: number;
  disclosure: string;
}

export interface BiProfitTrendPoint {
  key: string;
  label: string;
  revenue: number;
  cogs: number | null;
  expenses: number;
  grossProfit: number | null;
  netProfit: number | null;
  grossMarginPercent: number | null;
  netMarginPercent: number | null;
  costBasis?: OverallCostBasis;
}

export interface BiTopProductItem {
  productId: number | null;
  sku: string;
  productName: string;
  category: string;
  unitsSold: number;
  revenue: number;
  cogs: number | null;
  grossProfit: number | null;
  marginPercent: number | null;
  costBasis?: ProductCostBasis;
  currentStock: number | null;
}

export interface BiLowStockItem {
  productId: number;
  sku: string;
  productName: string;
  category: string;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  inTransitQuantity: number;
  reorderLevel: number;
  deficit: number;
  status: 'out_of_stock' | 'critical' | 'low_stock';
  unitCost: number;
  estimatedRestockCost: number;
}

export interface BiInventoryInsightsResponse {
  summary: {
    totalActiveSkus: number;
    outOfStockCount: number;
    criticalStockCount: number;
    lowStockCount: number;
    healthyStockCount: number;
    totalInventoryCostValue: number;
    totalInventoryRetailValue: number;
    inTransitUnitsTotal: number;
  };
  items: BiLowStockItem[];
}

export interface BiAnalyticsDashboardResponse {
  organization: {
    id: number;
    name: string;
    currency: string;
    timezone: string;
  };
  filters: {
    preset: BiDatePreset;
    startDate: string;
    endDate: string;
    label: string;
    granularity: BiGranularity;
  };
  kpis: BiKpis;
  cogsSummary?: BiCostBasisSummary | null;
  salesPurchaseTrends: BiSalesPurchaseTrendPoint[] | null;
  monthlyRevenue: BiMonthlyRevenuePoint[] | null;
  expenseBreakdown: BiExpenseBreakdownItem[] | null;
  profitTrends: BiProfitTrendPoint[] | null;
  topSellingProducts: BiTopProductItem[] | null;
  lowStockInsights: BiInventoryInsightsResponse | null;
  restrictedSections?: string[];
  restrictionReasons?: Record<string, string>;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateCustomDateRange(
  startDate: string,
  endDate: string
): { valid: boolean; error?: string } {
  const s = startDate.trim();
  const e = endDate.trim();
  if (!s || !e) {
    return { valid: false, error: 'Select both a start date and an end date.' };
  }
  if (!ISO_DATE_RE.test(s) || !ISO_DATE_RE.test(e)) {
    return { valid: false, error: 'Dates must follow YYYY-MM-DD format.' };
  }
  if (s > e) {
    return { valid: false, error: 'Start date must be on or before end date.' };
  }
  return { valid: true };
}

export function buildBiAnalyticsQueryPath(
  orgId: number,
  params: {
    preset: BiDatePreset;
    startDate?: string;
    endDate?: string;
    topProductsLimit?: number;
    lowStockLimit?: number;
  }
): string {
  const qs = new URLSearchParams();
  qs.set('preset', params.preset);
  if (params.preset === 'custom' && params.startDate && params.endDate) {
    qs.set('startDate', params.startDate);
    qs.set('endDate', params.endDate);
  }
  if (params.topProductsLimit) {
    qs.set('topProductsLimit', String(params.topProductsLimit));
  }
  if (params.lowStockLimit) {
    qs.set('lowStockLimit', String(params.lowStockLimit));
  }
  return `/api/organizations/${orgId}/analytics/bi-dashboard?${qs.toString()}`;
}

export function buildBiDashboardCsv(data: BiAnalyticsDashboardResponse): string {
  const currency = data.organization.currency || 'USD';
  const period = `${data.filters.startDate} to ${data.filters.endDate} (${data.filters.label})`;
  const headers = ['Section', 'Metric', 'Value', 'Unit', 'Period'];
  const rows: Array<Array<string | number>> = [];

  if (data.kpis.totalSales !== null) {
    rows.push(['KPI', 'Total Sales (Invoiced)', data.kpis.totalSales, currency, period]);
  }
  if (data.kpis.totalPurchases !== null) {
    rows.push(['KPI', 'Total Purchases', data.kpis.totalPurchases, currency, period]);
  }
  if (data.kpis.totalExpenses !== null) {
    rows.push(['KPI', 'Total Expenses', data.kpis.totalExpenses, currency, period]);
  }
  if (data.kpis.costOfGoodsSold !== null) {
    rows.push(['KPI', 'Cost of Goods Sold', data.kpis.costOfGoodsSold, currency, period]);
  }
  if (data.kpis.grossProfit !== null) {
    rows.push(['KPI', 'Gross Profit', data.kpis.grossProfit, currency, period]);
  }
  if (data.kpis.netProfit !== null) {
    rows.push(['KPI', 'Net Profit', data.kpis.netProfit, currency, period]);
  }
  if (data.cogsSummary) {
    rows.push(['Methodology', 'COGS Cost Basis', data.cogsSummary.costBasis, 'classification', period]);
  }
  if (data.kpis.outstandingReceivables !== null) {
    rows.push(['KPI', 'Outstanding Receivables', data.kpis.outstandingReceivables, currency, 'Current']);
  }
  if (data.kpis.outstandingPayables !== null) {
    rows.push(['KPI', 'Outstanding Payables', data.kpis.outstandingPayables, currency, 'Current']);
  }

  for (const exp of data.expenseBreakdown || []) {
    rows.push(['Expense Breakdown', exp.category, exp.amount, currency, period]);
  }
  for (const prod of data.topSellingProducts || []) {
    rows.push([
      'Top Selling Product',
      `${prod.sku} — ${prod.productName} (${prod.unitsSold} units)`,
      prod.revenue,
      currency,
      period,
    ]);
  }
  for (const item of data.lowStockInsights?.items || []) {
    rows.push([
      'Low Stock Alert',
      `${item.sku} — ${item.productName} (${item.status})`,
      item.availableQuantity,
      `Avail / Reorder ${item.reorderLevel}`,
      'Current',
    ]);
  }

  return buildCsvDocument(headers, rows);
}
