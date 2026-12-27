import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  Calculator,
  Calendar,
  DollarSign,
  Download,
  FileText,
  Landmark,
  Package,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { buildCsvDocument } from '../../lib/csv.ts';
import {
  buildFinancialReportsQueryPath,
  resolveAnalyticsReportsPermissions,
} from '../../lib/endpointWiring.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  KpiCard,
  SkeletonLoader,
  StatusBadge,
} from '../ui/index.ts';

interface FinancialReportsResponse {
  filters?: { startDate?: string | null; endDate?: string | null };
  costingMethod?: string;
  currency?: string;
  profitAndLoss?: {
    invoicedRevenueNet: string;
    directIncomeNet: string;
    totalOperatingRevenue: string;
    costOfGoodsSold: string;
    grossProfit: string;
    grossMarginPercent: number;
    operatingExpensesNet: string;
    operatingExpensesGross: string;
    pendingExpensesAmount: string;
    netProfit: string;
    netMarginPercent: number;
  };
  cashFlow?: {
    customerPaymentsCollected: string;
    paidDirectIncomes: string;
    totalCashInflow: string;
    supplierPaymentsDisbursed: string;
    paidOperatingExpenses: string;
    totalCashOutflow: string;
    netCashFlow: string;
    uncollectedInvoiceReceivables: string;
  };
  salesPurchaseSummary?: {
    salesOrdersCount: number;
    salesOrdersTotal: string;
    quotationsCount: number;
    quotationsTotal: string;
    invoicesCount: number;
    invoicesTotal: string;
    purchaseOrdersCount: number;
    purchaseOrdersTotal: string;
    goodsReceiptsCount: number;
    purchaseReturnsCount: number;
    purchaseReturnsTotalCredit: string;
  };
  accountsReceivable?: {
    totalReceivable: string;
    invoiceCount: number;
    invoices: Array<{
      id: number;
      invoiceNumber: string;
      clientName: string;
      status: string;
      dueDate?: string | null;
      totalAmount: string;
      amountPaid: string;
      balanceDue: string;
    }>;
  };
  accountsPayable?: {
    totalPayable: string;
    supplierCount: number;
    suppliers: Array<{
      id: number;
      supplierCode: string;
      name: string;
      company?: string | null;
      outstandingBalance: string;
      totalPurchased: string;
    }>;
    unpaidPurchaseOrders?: Array<{
      id: number;
      poNumber: string;
      supplierName: string;
      status: string;
      totalAmount: string;
      amountPaid: string;
      balanceDue: string;
    }>;
  };
  taxSummary?: {
    outputInvoiceTax: string;
    outputIncomeTax: string;
    totalOutputTax: string;
    inputPurchaseTax: string;
    inputExpenseTax: string;
    totalInputTax: string;
    netTaxPayable: string;
  };
  inventoryValuation?: {
    costingMethod: string;
    totalSkus: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalValuationCost: string;
    totalRetailValue: string;
    estimatedGrossMargin: string;
  };
  topSellingProducts?: Array<{
    productId: number | null;
    sku: string;
    productName: string;
    unitsSold: number;
    revenue: string;
    cogs: string;
    grossProfit: string;
  }>;
  expenseCategoryBreakdown?: Array<{
    category: string;
    count: number;
    amount: string;
    taxAmount: string;
    sharePercent: number;
  }>;
  recentInventoryMovementsCount?: number;
}

export const FinancialReportsView: React.FC = () => {
  const { activeOrg, bundle, effectiveRole, userProfile, apiRequest, formatCurrency } =
    useWorkspace();

  const permissions = useMemo(
    () =>
      resolveAnalyticsReportsPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );

  const [startDateInput, setStartDateInput] = useState('');
  const [endDateInput, setEndDateInput] = useState('');
  const [appliedFilters, setAppliedFilters] = useState<{
    startDate: string;
    endDate: string;
  }>({ startDate: '', endDate: '' });
  const [filterError, setFilterError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<FinancialReportsResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const activeOrgId = activeOrg?.id ?? null;

  const fetchFinancialReports = useCallback(
    async (filters: { startDate?: string; endDate?: string }) => {
      if (!activeOrgId || !permissions.canView) {
        setLoading(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setLoading(true);
      setError(null);

      try {
        const path = buildFinancialReportsQueryPath(activeOrgId, filters);
        const data = await apiRequest<FinancialReportsResponse>(path, {
          method: 'GET',
          skipRefresh: true,
          signal: controller.signal,
        });

        if (requestSeqRef.current === reqId) {
          setReport(data);
          setError(null);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        if (requestSeqRef.current === reqId) {
          setError(err?.message || 'Unable to load financial reports.');
        }
      } finally {
        if (requestSeqRef.current === reqId) {
          setLoading(false);
        }
      }
    },
    [activeOrgId, permissions.canView, apiRequest]
  );

  useEffect(() => {
    setReport(null);
    setError(null);
    if (activeOrgId && permissions.canView) {
      fetchFinancialReports(appliedFilters);
    } else {
      setLoading(false);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [activeOrgId, permissions.canView, appliedFilters, fetchFinancialReports]);

  const handleApplyFilters = (e: React.FormEvent) => {
    e.preventDefault();
    if (startDateInput && endDateInput && startDateInput > endDateInput) {
      setFilterError('Start date cannot be after end date.');
      return;
    }
    setFilterError(null);
    setAppliedFilters({ startDate: startDateInput, endDate: endDateInput });
  };

  const handleResetFilters = () => {
    setFilterError(null);
    setStartDateInput('');
    setEndDateInput('');
    setAppliedFilters({ startDate: '', endDate: '' });
  };

  const handleExportCsv = () => {
    if (!report) return;
    const pnl = report.profitAndLoss;
    const cf = report.cashFlow;
    const tax = report.taxSummary;
    const ar = report.accountsReceivable;
    const ap = report.accountsPayable;
    const inv = report.inventoryValuation;
    const headers = ['Section', 'Metric', 'Value', 'Period'];
    const period =
      report.filters?.startDate || report.filters?.endDate
        ? `${report.filters?.startDate || 'Start'} to ${report.filters?.endDate || 'Present'}`
        : 'All Time';

    const rows: Array<Array<string | number>> = [
      ['Profit & Loss', 'Operating Revenue', pnl?.totalOperatingRevenue || '0.00', period],
      ['Profit & Loss', 'Cost of Goods Sold', pnl?.costOfGoodsSold || '0.00', period],
      ['Profit & Loss', 'Gross Profit', pnl?.grossProfit || '0.00', period],
      ['Profit & Loss', 'Operating Expenses (Net)', pnl?.operatingExpensesNet || '0.00', period],
      ['Profit & Loss', 'Net Profit', pnl?.netProfit || '0.00', period],
      ['Cash Flow', 'Customer Payments Collected', cf?.customerPaymentsCollected || '0.00', period],
      ['Cash Flow', 'Total Cash Inflow', cf?.totalCashInflow || '0.00', period],
      ['Cash Flow', 'Supplier Payments Disbursed', cf?.supplierPaymentsDisbursed || '0.00', period],
      ['Cash Flow', 'Total Cash Outflow', cf?.totalCashOutflow || '0.00', period],
      ['Cash Flow', 'Net Cash Flow', cf?.netCashFlow || '0.00', period],
      ['Tax Summary', 'Total Output Tax', tax?.totalOutputTax || '0.00', period],
      ['Tax Summary', 'Total Input Tax', tax?.totalInputTax || '0.00', period],
      ['Tax Summary', 'Net Tax Payable', tax?.netTaxPayable || '0.00', period],
      ['Receivables & Payables', 'Accounts Receivable', ar?.totalReceivable || '0.00', 'Current'],
      ['Receivables & Payables', 'Accounts Payable', ap?.totalPayable || '0.00', 'Current'],
      ['Inventory', 'Valuation Cost', inv?.totalValuationCost || '0.00', 'Current'],
      ['Inventory', 'Retail Valuation', inv?.totalRetailValue || '0.00', 'Current'],
    ];

    const csv = buildCsvDocument(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-financial-statements-${activeOrg?.id || 'org'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!permissions.canView) {
    return (
      <EmptyState
        icon={<ShieldAlert className="w-5 h-5 text-amber-500" />}
        title="Financial Reports Restricted"
        description={`Your active role (${effectiveRole.toUpperCase()}) does not have permission to view Analytics & Financial Statements.`}
      />
    );
  }

  if (loading && !report) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Financial Reports">
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !report) {
    return (
      <ErrorState
        title="Unable to Load Financial Statements"
        message={error}
        onRetry={() => fetchFinancialReports(appliedFilters)}
      />
    );
  }

  const pnl = report?.profitAndLoss;
  const cf = report?.cashFlow;
  const tax = report?.taxSummary;
  const ar = report?.accountsReceivable;
  const ap = report?.accountsPayable;
  const inv = report?.inventoryValuation;
  const sp = report?.salesPurchaseSummary;

  const netProfitNum = Number(pnl?.netProfit || 0);
  const netCashFlowNum = Number(cf?.netCashFlow || 0);

  return (
    <div className="space-y-6">
      {error && (
        <AlertBanner
          tone="error"
          title="Financial Reports Refresh Failed"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fetchFinancialReports(appliedFilters)}
              loading={loading}
            >
              Retry
            </Button>
          }
        >
          {error}
        </AlertBanner>
      )}

      {filterError && (
        <AlertBanner tone="warning" onDismiss={() => setFilterError(null)}>
          {filterError}
        </AlertBanner>
      )}

      {/* Header & Date Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Financial Statements & Accounting Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Integer-cents P&L, cash flow, tax summary, receivables, payables, and inventory valuation ({report?.costingMethod || activeOrg?.costingMethod || 'WEIGHTED_AVERAGE'})
          </p>
        </div>

        <form onSubmit={handleApplyFilters} className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="date"
              aria-label="Start date"
              value={startDateInput}
              onChange={(e) => setStartDateInput(e.target.value)}
              className="bg-transparent text-xs text-slate-700 dark:text-slate-200 focus:outline-none"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              aria-label="End date"
              value={endDateInput}
              onChange={(e) => setEndDateInput(e.target.value)}
              className="bg-transparent text-xs text-slate-700 dark:text-slate-200 focus:outline-none"
            />
          </div>

          <Button type="submit" variant="secondary" size="sm" disabled={loading}>
            Apply
          </Button>
          {(appliedFilters.startDate || appliedFilters.endDate) && (
            <Button type="button" variant="ghost" size="sm" onClick={handleResetFilters}>
              Clear
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fetchFinancialReports(appliedFilters)}
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleExportCsv}
            disabled={!report}
            leftIcon={<Download className="w-3.5 h-3.5" />}
          >
            Export CSV
          </Button>
        </form>
      </div>

      {/* Executive Statement KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Operating Revenue (Net)"
          value={formatCurrency(pnl?.totalOperatingRevenue || 0)}
          icon={<TrendingUp className="w-4 h-4 text-violet-500" />}
          subtext={`Gross Margin: ${pnl?.grossMarginPercent ?? 0}% · COGS: ${formatCurrency(pnl?.costOfGoodsSold || 0)}`}
        />
        <KpiCard
          label="Net Profit (P&L)"
          value={formatCurrency(pnl?.netProfit || 0)}
          icon={<DollarSign className="w-4 h-4 text-emerald-500" />}
          subtext={`Net Margin: ${pnl?.netMarginPercent ?? 0}% · Expenses: ${formatCurrency(pnl?.operatingExpensesNet || 0)}`}
          badge={
            <StatusBadge tone={netProfitNum >= 0 ? 'success' : 'warning'}>
              {netProfitNum >= 0 ? 'Profitable' : 'Operating Loss'}
            </StatusBadge>
          }
        />
        <KpiCard
          label="Net Cash Flow"
          value={formatCurrency(cf?.netCashFlow || 0)}
          icon={<ArrowDownUp className="w-4 h-4 text-sky-500" />}
          subtext={`Inflow: ${formatCurrency(cf?.totalCashInflow || 0)} · Outflow: ${formatCurrency(cf?.totalCashOutflow || 0)}`}
          badge={
            <StatusBadge tone={netCashFlowNum >= 0 ? 'success' : 'warning'}>
              {netCashFlowNum >= 0 ? 'Cash Positive' : 'Net Outflow'}
            </StatusBadge>
          }
        />
        <KpiCard
          label="Receivables vs Payables"
          value={formatCurrency(ar?.totalReceivable || 0)}
          icon={<Landmark className="w-4 h-4 text-amber-500" />}
          subtext={`AR (${ar?.invoiceCount ?? 0} inv) · AP: ${formatCurrency(ap?.totalPayable || 0)} (${ap?.supplierCount ?? 0} vendors)`}
        />
      </div>

      {/* P&L + Cash Flow + Tax Statement Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader
            title="Profit & Loss Statement"
            subtitle="Accrual-basis revenue, COGS & operating expenses"
            icon={<FileText className="w-4 h-4" />}
          />
          <dl className="pt-4 space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Invoiced Revenue (Net)</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(pnl?.invoicedRevenueNet || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Direct Income (Net)</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(pnl?.directIncomeNet || 0)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2">
              <dt className="text-slate-500 dark:text-slate-400">Cost of Goods Sold (COGS)</dt>
              <dd className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                -{formatCurrency(pnl?.costOfGoodsSold || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-medium text-slate-700 dark:text-slate-200">Gross Profit</dt>
              <dd className="font-mono font-bold text-slate-900 dark:text-white">
                {formatCurrency(pnl?.grossProfit || 0)} ({pnl?.grossMarginPercent ?? 0}%)
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Operating Expenses (Net)</dt>
              <dd className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                -{formatCurrency(pnl?.operatingExpensesNet || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Pending / Overdue Vouchers</dt>
              <dd className="font-mono text-amber-600 dark:text-amber-400">
                {formatCurrency(pnl?.pendingExpensesAmount || 0)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2.5 text-sm">
              <dt className="font-bold text-slate-900 dark:text-white">Net Profit</dt>
              <dd className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                {formatCurrency(pnl?.netProfit || 0)}
              </dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardHeader
            title="Cash Flow Statement"
            subtitle="Strictly settled collections & disbursements"
            icon={<ArrowDownUp className="w-4 h-4" />}
          />
          <dl className="pt-4 space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Customer Payments Collected</dt>
              <dd className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {formatCurrency(cf?.customerPaymentsCollected || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Paid Direct Incomes</dt>
              <dd className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {formatCurrency(cf?.paidDirectIncomes || 0)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2">
              <dt className="text-slate-500 dark:text-slate-400">Supplier Payments Disbursed</dt>
              <dd className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                -{formatCurrency(cf?.supplierPaymentsDisbursed || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Paid Operating Expenses</dt>
              <dd className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                -{formatCurrency(cf?.paidOperatingExpenses || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Uncollected Receivables</dt>
              <dd className="font-mono text-amber-600 dark:text-amber-400">
                {formatCurrency(cf?.uncollectedInvoiceReceivables || 0)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2.5 text-sm">
              <dt className="font-bold text-slate-900 dark:text-white">Net Cash Flow</dt>
              <dd className="font-mono font-bold text-slate-900 dark:text-white">
                {formatCurrency(cf?.netCashFlow || 0)}
              </dd>
            </div>
          </dl>
        </Card>

        <Card>
          <CardHeader
            title="Tax & Inventory Valuation"
            subtitle="Output vs input tax & stock asset balance"
            icon={<Calculator className="w-4 h-4" />}
          />
          <dl className="pt-4 space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Output Tax (Invoices & Income)</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(tax?.totalOutputTax || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Input Tax Credits (POs & Expenses)</dt>
              <dd className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                -{formatCurrency(tax?.totalInputTax || 0)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2">
              <dt className="font-semibold text-slate-700 dark:text-slate-200">Net Tax Payable</dt>
              <dd className="font-mono font-bold text-slate-900 dark:text-white">
                {formatCurrency(tax?.netTaxPayable || 0)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2">
              <dt className="text-slate-500 dark:text-slate-400">
                Inventory Cost ({inv?.totalSkus ?? 0} SKUs)
              </dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(inv?.totalValuationCost || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Inventory Retail Value</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(inv?.totalRetailValue || 0)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500 dark:text-slate-400">Commercial Volume</dt>
              <dd className="font-mono text-slate-600 dark:text-slate-300">
                {sp?.salesOrdersCount ?? 0} orders · {sp?.purchaseOrdersCount ?? 0} POs
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* Top Selling Products & Expense Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title="Top-Selling Products (Margin Report)"
            subtitle="Ranked by order revenue within selected period"
            icon={<Package className="w-4 h-4" />}
          />
          <div className="pt-4 overflow-x-auto">
            {(report?.topSellingProducts || []).length === 0 ? (
              <EmptyState
                title="No Product Sales in Period"
                description="Confirmed sales order line items will appear here with revenue and gross margin."
              />
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 px-2 text-right">Units</th>
                    <th className="py-2 px-2 text-right">Revenue</th>
                    <th className="py-2 pl-2 text-right">Gross Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(report?.topSellingProducts || []).map((item, idx) => (
                    <tr key={`${item.sku}-${idx}`}>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {item.productName}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">{item.sku}</div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">{item.unitsSold}</td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold">
                        {formatCurrency(item.revenue)}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(item.grossProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Expense Category Breakdown"
            subtitle="Share of operating spend across non-rejected categories"
            icon={<DollarSign className="w-4 h-4" />}
          />
          <div className="pt-4 overflow-x-auto">
            {(report?.expenseCategoryBreakdown || []).length === 0 ? (
              <EmptyState
                title="No Expenses in Period"
                description="Approved, paid, or pending operating expenses will be summarized by category here."
              />
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 px-2 text-right">Vouchers</th>
                    <th className="py-2 px-2 text-right">Share</th>
                    <th className="py-2 pl-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(report?.expenseCategoryBreakdown || []).map((cat) => (
                    <tr key={cat.category}>
                      <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-white">
                        {cat.category}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">{cat.count}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-500">
                        {cat.sharePercent}%
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono font-semibold">
                        {formatCurrency(cat.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>

      {/* Open Receivables & Open Payables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader
            title={`Open Customer Receivables (${ar?.invoiceCount ?? 0})`}
            subtitle={`Total outstanding: ${formatCurrency(ar?.totalReceivable || 0)}`}
          />
          <div className="pt-4 overflow-x-auto">
            {(ar?.invoices || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No unpaid customer invoice balances.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-2">Invoice</th>
                    <th className="py-2 px-2">Client</th>
                    <th className="py-2 px-2">Status</th>
                    <th className="py-2 pl-2 text-right">Balance Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(ar?.invoices || []).slice(0, 8).map((invRow) => (
                    <tr key={invRow.id}>
                      <td className="py-2 pr-2 font-mono font-semibold text-slate-900 dark:text-white">
                        {invRow.invoiceNumber}
                      </td>
                      <td className="py-2 px-2 text-slate-600 dark:text-slate-300">
                        {invRow.clientName}
                      </td>
                      <td className="py-2 px-2">
                        <StatusBadge tone={invRow.status === 'overdue' ? 'warning' : 'info'}>
                          {invRow.status}
                        </StatusBadge>
                      </td>
                      <td className="py-2 pl-2 text-right font-mono font-semibold text-amber-600 dark:text-amber-400">
                        {formatCurrency(invRow.balanceDue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title={`Vendor Accounts Payable (${ap?.supplierCount ?? 0})`}
            subtitle={`Total payable: ${formatCurrency(ap?.totalPayable || 0)}`}
          />
          <div className="pt-4 overflow-x-auto">
            {(ap?.suppliers || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No outstanding supplier payables.
              </p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-2">Supplier</th>
                    <th className="py-2 px-2 text-right">Purchased</th>
                    <th className="py-2 pl-2 text-right">Balance Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(ap?.suppliers || []).slice(0, 8).map((sup) => (
                    <tr key={sup.id}>
                      <td className="py-2 pr-2">
                        <div className="font-medium text-slate-900 dark:text-white">{sup.name}</div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {sup.supplierCode}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-500">
                        {formatCurrency(sup.totalPurchased)}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
                        {formatCurrency(sup.outstandingBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
