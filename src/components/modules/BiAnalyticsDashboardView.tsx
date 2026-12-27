import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CreditCard,
  DollarSign,
  Download,
  Package,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShoppingCart,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { auth } from '../../lib/firebase.ts';
import { executeApiRequest } from '../../lib/apiClient.ts';
import { resolveAnalyticsReportsPermissions } from '../../lib/endpointWiring.ts';
import {
  BiAnalyticsDashboardResponse,
  BiDatePreset,
  buildBiAnalyticsQueryPath,
  buildBiDashboardCsv,
  validateCustomDateRange,
} from '../../lib/biAnalytics.ts';
import { createAnalyticsRequestGuard } from '../../lib/dashboardAnalytics.ts';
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

const PRESET_OPTIONS: Array<{ value: BiDatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'year', label: 'This Year' },
  { value: 'custom', label: 'Custom' },
];

const EXPENSE_PALETTE = [
  '#7c3aed',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#6366f1',
  '#14b8a6',
  '#64748b',
];

function formatDefaultIsoDate(offsetDays: number = 0): string {
  const dt = new Date(Date.now() + offsetDays * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const BiAnalyticsDashboardView: React.FC = () => {
  const {
    activeOrg,
    bundle,
    effectiveRole,
    formatCurrency,
    resolvedTheme,
    setActiveModule,
  } = useWorkspace();

  const permissions = useMemo(
    () => resolveAnalyticsReportsPermissions(bundle, effectiveRole),
    [bundle, effectiveRole]
  );

  const [preset, setPreset] = useState<BiDatePreset>('month');
  const [customStartDate, setCustomStartDate] = useState<string>(() => formatDefaultIsoDate(-30));
  const [customEndDate, setCustomEndDate] = useState<string>(() => formatDefaultIsoDate(0));
  const [appliedCustomRange, setAppliedCustomRange] = useState<{
    startDate: string;
    endDate: string;
  }>(() => ({
    startDate: formatDefaultIsoDate(-30),
    endDate: formatDefaultIsoDate(0),
  }));
  const [customRangeError, setCustomRangeError] = useState<string | null>(null);

  const [data, setData] = useState<BiAnalyticsDashboardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const requestGuardRef = useRef(createAnalyticsRequestGuard());
  const abortControllerRef = useRef<AbortController | null>(null);

  const activeOrgId = activeOrg?.id ?? null;

  const isDark = resolvedTheme === 'dark';
  const chartGridStroke = isDark ? '#334155' : '#e2e8f0';
  const chartAxisTickColor = isDark ? '#94a3b8' : '#64748b';
  const chartTooltipStyle: React.CSSProperties = isDark
    ? {
        backgroundColor: '#0f172a',
        border: '1px solid #1e293b',
        borderRadius: '8px',
        fontSize: '12px',
        color: '#f1f5f9',
      }
    : {
        backgroundColor: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '8px',
        fontSize: '12px',
        color: '#0f172a',
        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
      };

  const fetchBiData = useCallback(async () => {
    if (!activeOrgId || !permissions.canView) {
      setLoading(false);
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const reqId = requestGuardRef.current.beginRequest(activeOrgId);
    setLoading(true);
    setError(null);

    try {
      const path = buildBiAnalyticsQueryPath(activeOrgId, {
        preset,
        startDate: preset === 'custom' ? appliedCustomRange.startDate : undefined,
        endDate: preset === 'custom' ? appliedCustomRange.endDate : undefined,
      });

      const result = await executeApiRequest<BiAnalyticsDashboardResponse>(path, {
        method: 'GET',
        getAuthToken: async (forceRefresh) =>
          (await auth?.currentUser?.getIdToken(Boolean(forceRefresh))) || null,
        signal: controller.signal,
      });

      if (requestGuardRef.current.isCurrent(activeOrgId, reqId)) {
        setData(result);
        setError(null);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (requestGuardRef.current.isCurrent(activeOrgId, reqId)) {
        setError(err?.message || 'Unable to load Business Intelligence analytics.');
      }
    } finally {
      if (requestGuardRef.current.isCurrent(activeOrgId, reqId)) {
        setLoading(false);
      }
    }
  }, [activeOrgId, permissions.canView, preset, appliedCustomRange.startDate, appliedCustomRange.endDate]);

  useEffect(() => {
    requestGuardRef.current.switchOrganization(activeOrgId);
    setData(null);
    setError(null);
    if (activeOrgId && permissions.canView) {
      void fetchBiData();
    } else {
      setLoading(false);
    }
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [activeOrgId, permissions.canView, fetchBiData]);

  const handleSelectPreset = (nextPreset: BiDatePreset) => {
    setCustomRangeError(null);
    setPreset(nextPreset);
  };

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateCustomDateRange(customStartDate, customEndDate);
    if (!validation.valid) {
      setCustomRangeError(validation.error || 'Invalid date range.');
      return;
    }
    setCustomRangeError(null);
    setAppliedCustomRange({
      startDate: customStartDate.trim(),
      endDate: customEndDate.trim(),
    });
    if (preset !== 'custom') {
      setPreset('custom');
    }
  };

  const handleExportCsv = () => {
    if (!data) return;
    const csv = buildBiDashboardCsv(data);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexora-bi-analytics-org${data.organization.id}-${data.filters.startDate}-to-${data.filters.endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const formatShortAxis = (val: number): string => {
    const abs = Math.abs(val);
    if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${Math.round(val / 1_000)}k`;
    return String(Math.round(val));
  };

  // RBAC Gate
  if (!permissions.canView) {
    return (
      <Card>
        <div className="py-10 text-center space-y-3">
          <div className="mx-auto w-11 h-11 rounded-full bg-amber-50 dark:bg-amber-950/40 flex items-center justify-center text-amber-600 dark:text-amber-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Business Intelligence Restricted
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Your current role does not have permission to view Analytics &amp; Reports. Request
            access from an organization Owner or Admin.
          </p>
        </div>
      </Card>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Business Intelligence Dashboard">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <SkeletonLoader rows={2} />
          <SkeletonLoader rows={2} />
          <SkeletonLoader rows={2} />
          <SkeletonLoader rows={2} />
        </div>
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <ErrorState
        title="Unable to Load Business Intelligence Dashboard"
        message={error}
        onRetry={fetchBiData}
      />
    );
  }

  const kpis = data?.kpis;
  const hasSalesPurchaseData = Boolean(
    data?.salesPurchaseTrends?.some((pt) => pt.sales > 0 || pt.purchases > 0)
  );
  const hasMonthlyRevenueData = Boolean(
    data?.monthlyRevenue?.some((pt) => pt.totalRevenue > 0 || pt.collectedCash > 0)
  );
  const hasProfitTrendData = Boolean(
    data?.profitTrends?.some(
      (pt) =>
        pt.revenue !== 0 ||
        pt.expenses !== 0 ||
        (pt.grossProfit !== null && pt.grossProfit !== 0) ||
        (pt.netProfit !== null && pt.netProfit !== 0)
    )
  );
  const expenseBreakdown = data?.expenseBreakdown ?? null;
  const topSellingProducts = data?.topSellingProducts ?? null;
  const lowStockInsights = data?.lowStockInsights ?? null;
  const isProfitRestricted = Boolean(data?.restrictedSections?.includes('profit'));
  const cogsSummary = data?.cogsSummary ?? null;

  const formatNullableMoney = (
    val: number | null | undefined,
    nullLabel = 'Restricted'
  ): string => {
    if (val === null || val === undefined) return nullLabel;
    return formatCurrency(val);
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* Refresh Error Banner */}
      {error && data && (
        <AlertBanner
          tone="error"
          title="Analytics Refresh Failed"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={fetchBiData}
              loading={loading}
              disabled={loading}
            >
              Retry
            </Button>
          }
        >
          {error}
        </AlertBanner>
      )}

      {/* Partial RBAC Restriction Banner */}
      {data?.restrictedSections && data.restrictedSections.length > 0 && (
        <AlertBanner tone="warning" title="Partial Role-Based Data Visibility">
          Some financial or inventory metrics are hidden for your current role (
          {data.restrictedSections.join(', ')}).
        </AlertBanner>
      )}

      {/* COGS Cost-Basis Transparency Banner */}
      {cogsSummary && (cogsSummary.isEstimated || cogsSummary.hasUnavailableCosts) && (
        <AlertBanner
          tone={cogsSummary.hasUnavailableCosts ? 'warning' : 'info'}
          title="COGS & Margin Cost-Basis Notice"
        >
          {cogsSummary.disclosure}
        </AlertBanner>
      )}

      {/* Header & Time Filter Toolbar */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              Business Intelligence &amp; Analytics
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {data ? (
                <>
                  <span>{data.organization.name}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{data.filters.label}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">
                    {data.filters.startDate} to {data.filters.endDate}
                  </span>
                </>
              ) : (
                'Live PostgreSQL sales, purchasing, profitability, and inventory intelligence'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Filter analytics by date range"
              className="flex flex-wrap bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1 gap-0.5"
            >
              {PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectPreset(opt.value)}
                  aria-pressed={preset === opt.value}
                  className={`min-h-[34px] sm:min-h-[30px] px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    preset === opt.value
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <Button
              variant="secondary"
              size="sm"
              onClick={fetchBiData}
              loading={loading}
              disabled={loading}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              aria-label="Refresh BI analytics"
            >
              Refresh
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              disabled={!data}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              aria-label="Export BI analytics CSV"
            >
              Export CSV
            </Button>
          </div>
        </div>

        {/* Custom Date Range Picker Bar */}
        {preset === 'custom' && (
          <form
            onSubmit={handleApplyCustomRange}
            className="flex flex-col sm:flex-row sm:items-end gap-3 p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 sm:pb-2.5 shrink-0">
              <Calendar className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              <span>Custom Date Range</span>
            </div>

            <div className="flex flex-col gap-1 flex-1 min-w-[140px]">
              <label
                htmlFor="bi-custom-start-date"
                className="text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Start Date
              </label>
              <input
                id="bi-custom-start-date"
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>

            <div className="flex flex-col gap-1 flex-1 min-w-[140px]">
              <label
                htmlFor="bi-custom-end-date"
                className="text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                End Date
              </label>
              <input
                id="bi-custom-end-date"
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>

            <Button type="submit" variant="primary" size="sm" loading={loading}>
              Apply Range
            </Button>

            {customRangeError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 sm:pb-2" role="alert">
                {customRangeError}
              </p>
            )}
          </form>
        )}
      </div>

      {/* 7 Core Business KPI Cards: 4 primary + 3 financial position */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiCard
            label="Total Sales"
            value={formatNullableMoney(kpis?.totalSales)}
            icon={<DollarSign className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
            subtext={
              kpis?.invoiceCount !== null && kpis?.invoiceCount !== undefined
                ? `${kpis.invoiceCount} invoice${kpis.invoiceCount === 1 ? '' : 's'} · Direct income: ${formatCurrency(kpis.directIncome ?? 0)}`
                : 'Requires billing view access'
            }
          />

          <KpiCard
            label="Total Purchases"
            value={formatNullableMoney(kpis?.totalPurchases)}
            icon={<ShoppingCart className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
            subtext={
              kpis?.purchaseOrdersCount !== null && kpis?.purchaseOrdersCount !== undefined
                ? `${kpis.purchaseOrdersCount} purchase order${kpis.purchaseOrdersCount === 1 ? '' : 's'} in range`
                : 'Requires inventory view access'
            }
          />

          <KpiCard
            label="Total Expenses"
            value={formatNullableMoney(kpis?.totalExpenses)}
            icon={<Receipt className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
            subtext={
              kpis?.recognizedExpenseCount !== null && kpis?.recognizedExpenseCount !== undefined
                ? `${kpis.recognizedExpenseCount} approved/paid voucher${kpis.recognizedExpenseCount === 1 ? '' : 's'}`
                : 'Requires expense view access'
            }
          />

          <KpiCard
            label="Gross Profit"
            value={formatNullableMoney(
              kpis?.grossProfit,
              isProfitRestricted ? 'Restricted' : 'Unavailable'
            )}
            icon={<TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
            subtext={
              isProfitRestricted
                ? 'Requires billing & expense access'
                : kpis?.costOfGoodsSold !== null && kpis?.costOfGoodsSold !== undefined
                ? `COGS: ${formatCurrency(kpis.costOfGoodsSold)}${
                    cogsSummary?.isEstimated ? ' (Est. Current)' : ''
                  }`
                : 'COGS unavailable (missing product cost data)'
            }
            badge={
              kpis?.grossMarginPercent !== null && kpis?.grossMarginPercent !== undefined ? (
                <StatusBadge
                  tone={
                    cogsSummary?.isEstimated
                      ? 'warning'
                      : kpis.grossMarginPercent >= 0
                      ? 'success'
                      : 'error'
                  }
                >
                  {kpis.grossMarginPercent}%{cogsSummary?.isEstimated ? ' (Est.)' : ' Margin'}
                </StatusBadge>
              ) : !isProfitRestricted && cogsSummary?.hasUnavailableCosts ? (
                <StatusBadge tone="neutral">Cost Unavailable</StatusBadge>
              ) : undefined
            }
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <KpiCard
            label="Net Profit"
            value={formatNullableMoney(
              kpis?.netProfit,
              isProfitRestricted ? 'Restricted' : 'Unavailable'
            )}
            icon={
              (kpis?.netProfit ?? 0) >= 0 ? (
                <ArrowUpRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ArrowDownRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              )
            }
            subtext={
              kpis?.netMarginPercent !== null && kpis?.netMarginPercent !== undefined
                ? `Net margin: ${kpis.netMarginPercent}%${
                    cogsSummary?.isEstimated ? ' (Est. COGS)' : ' after operating expenses'
                  }`
                : !isProfitRestricted && cogsSummary?.hasUnavailableCosts
                ? 'Unavailable until missing product COGS are recorded'
                : 'Requires billing & expense access'
            }
            badge={
              kpis?.netProfit !== null && kpis?.netProfit !== undefined ? (
                <StatusBadge tone={kpis.netProfit >= 0 ? 'success' : 'error'}>
                  {kpis.netProfit >= 0 ? 'Profitable' : 'Net Deficit'}
                </StatusBadge>
              ) : !isProfitRestricted && cogsSummary?.hasUnavailableCosts ? (
                <StatusBadge tone="neutral">Cost Unavailable</StatusBadge>
              ) : undefined
            }
          />

          <KpiCard
            label="Outstanding Receivables"
            value={formatNullableMoney(kpis?.outstandingReceivables)}
            icon={<Wallet className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
            subtext={
              kpis?.unpaidInvoicesCount !== null && kpis?.unpaidInvoicesCount !== undefined
                ? `${kpis.unpaidInvoicesCount} unpaid invoice${kpis.unpaidInvoicesCount === 1 ? '' : 's'} · ${kpis.overdueInvoicesCount ?? 0} overdue (${formatCurrency(kpis.overdueReceivables ?? 0)})`
                : 'Requires billing view access'
            }
            badge={
              kpis?.overdueInvoicesCount !== null &&
              kpis?.overdueInvoicesCount !== undefined &&
              kpis.overdueInvoicesCount > 0 ? (
                <StatusBadge tone="warning">{kpis.overdueInvoicesCount} Overdue</StatusBadge>
              ) : undefined
            }
          />

          <KpiCard
            label="Outstanding Payables"
            value={formatNullableMoney(kpis?.outstandingPayables)}
            icon={<CreditCard className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
            subtext={
              kpis?.unpaidPurchaseOrdersCount !== null &&
              kpis?.unpaidPurchaseOrdersCount !== undefined
                ? `${kpis.unpaidPurchaseOrdersCount} unpaid PO${kpis.unpaidPurchaseOrdersCount === 1 ? '' : 's'} · ${kpis.suppliersWithBalanceCount ?? 0} supplier balance${(kpis.suppliersWithBalanceCount ?? 0) === 1 ? '' : 's'}`
                : 'Requires inventory view access'
            }
          />
        </div>
      </div>

      {/* Primary Charts Grid: Sales & Purchase Trends + Monthly Revenue Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Sales and Purchase Trends */}
        <Card>
          <CardHeader
            title="Sales &amp; Purchase Trends"
            subtitle={`Invoiced sales vs. purchase order volume (${data?.filters.label || 'Selected period'})`}
          />
          <div className="pt-4">
            {data?.salesPurchaseTrends === null ? (
              <EmptyState
                title="Section Restricted"
                description="Sales and purchase trend visibility requires billing or inventory permissions."
              />
            ) : hasSalesPurchaseData && data?.salesPurchaseTrends ? (
              <div
                className="h-72 w-full min-w-0"
                role="region"
                aria-label="Sales and Purchase Trends Chart"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.salesPurchaseTrends}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={chartGridStroke}
                      opacity={isDark ? 0.25 : 0.7}
                    />
                    <XAxis
                      dataKey="label"
                      fontSize={11}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: chartAxisTickColor }}
                    />
                    <YAxis
                      fontSize={11}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: chartAxisTickColor }}
                      tickFormatter={formatShortAxis}
                    />
                    <Tooltip
                      contentStyle={chartTooltipStyle}
                      formatter={(val: any) => formatCurrency(Number(val) || 0)}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="sales"
                      name="Sales"
                      fill="#7c3aed"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                    <Bar
                      dataKey="purchases"
                      name="Purchases"
                      fill="#0ea5e9"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Sales or Purchase Activity"
                description="No active invoices or purchase orders were recorded in this date window."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('quotations-invoices')}
                  >
                    Create Invoice
                  </Button>
                }
              />
            )}
          </div>
        </Card>

        {/* 2. Monthly Revenue Chart */}
        <Card>
          <CardHeader
            title="Monthly Revenue Chart"
            subtitle="Invoiced revenue, direct income, and actual cash collected by month"
          />
          <div className="pt-4">
            {data?.monthlyRevenue === null ? (
              <EmptyState
                title="Section Restricted"
                description="Monthly revenue reporting requires quotations & invoices view access."
              />
            ) : hasMonthlyRevenueData && data?.monthlyRevenue ? (
              <div
                className="h-72 w-full min-w-0"
                role="region"
                aria-label="Monthly Revenue Chart"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={data.monthlyRevenue}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={chartGridStroke}
                      opacity={isDark ? 0.25 : 0.7}
                    />
                    <XAxis
                      dataKey="label"
                      fontSize={11}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: chartAxisTickColor }}
                    />
                    <YAxis
                      fontSize={11}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: chartAxisTickColor }}
                      tickFormatter={formatShortAxis}
                    />
                    <Tooltip
                      contentStyle={chartTooltipStyle}
                      formatter={(val: any) => formatCurrency(Number(val) || 0)}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="invoicedRevenue"
                      name="Invoiced Revenue"
                      stackId="rev"
                      fill="#7c3aed"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                    />
                    <Bar
                      dataKey="directIncome"
                      name="Direct Income"
                      stackId="rev"
                      fill="#14b8a6"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                    />
                    <Line
                      type="monotone"
                      dataKey="collectedCash"
                      name="Cash Collected"
                      stroke="#10b981"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Monthly Revenue Recorded"
                description="Issue customer invoices or record direct income entries to visualize monthly revenue growth."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('quotations-invoices')}
                  >
                    Open Billing
                  </Button>
                }
              />
            )}
          </div>
        </Card>
      </div>

      {/* Secondary Charts Grid: Profit Trends + Expense Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 3. Profit Trends */}
        <Card>
          <CardHeader
            title="Profit Trends"
            subtitle="Chronological Gross Profit and Net Profit performance"
          />
          <div className="pt-4">
            {data?.profitTrends === null ? (
              <EmptyState
                title="Section Restricted"
                description="Profitability trends require both billing and expense permissions."
              />
            ) : hasProfitTrendData && data?.profitTrends ? (
              <div
                className="h-72 w-full min-w-0"
                role="region"
                aria-label="Profit Trends Chart"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={data.profitTrends}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="biGrossProfitFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={chartGridStroke}
                      opacity={isDark ? 0.25 : 0.7}
                    />
                    <XAxis
                      dataKey="label"
                      fontSize={11}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: chartAxisTickColor }}
                    />
                    <YAxis
                      fontSize={11}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: chartAxisTickColor }}
                      tickFormatter={formatShortAxis}
                    />
                    <Tooltip
                      contentStyle={chartTooltipStyle}
                      formatter={(val: any) =>
                        val !== null && val !== undefined
                          ? formatCurrency(Number(val) || 0)
                          : 'Unavailable'
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Area
                      type="monotone"
                      dataKey="grossProfit"
                      name="Gross Profit"
                      stroke="#10b981"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#biGrossProfitFill)"
                    />
                    <Line
                      type="monotone"
                      dataKey="netProfit"
                      name="Net Profit"
                      stroke="#7c3aed"
                      strokeWidth={2.5}
                      dot={{ r: 3 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="expenses"
                      name="Operating Expenses"
                      stroke="#f43f5e"
                      strokeWidth={1.75}
                      strokeDasharray="4 4"
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Profit Trend Data"
                description="Record invoices, product sales, and operating expenses to track gross and net profit trends."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('income-expenses')}
                  >
                    Open Income &amp; Expenses
                  </Button>
                }
              />
            )}
          </div>
        </Card>

        {/* 4. Expense Breakdown */}
        <Card>
          <CardHeader
            title="Expense Breakdown"
            subtitle="Non-rejected operating expenses grouped by category"
          />
          <div className="pt-4">
            {expenseBreakdown === null ? (
              <EmptyState
                title="Section Restricted"
                description="Expense breakdown requires Income & Expenses view access."
              />
            ) : expenseBreakdown.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-center">
                <div className="sm:col-span-2 h-56 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={expenseBreakdown}
                        dataKey="amount"
                        nameKey="category"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={76}
                        paddingAngle={3}
                      >
                        {expenseBreakdown.map((item, idx) => (
                          <Cell
                            key={item.category}
                            fill={EXPENSE_PALETTE[idx % EXPENSE_PALETTE.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={chartTooltipStyle}
                        formatter={(val: any) => formatCurrency(Number(val) || 0)}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="sm:col-span-3 space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {expenseBreakdown.map((item, idx) => (
                    <div
                      key={item.category}
                      className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 dark:border-slate-800/80 last:border-b-0"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{
                            backgroundColor: EXPENSE_PALETTE[idx % EXPENSE_PALETTE.length],
                          }}
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.category}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {item.count} record{item.count === 1 ? '' : 's'} · {item.sharePercent}%
                          </div>
                        </div>
                      </div>
                      <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                        {formatCurrency(item.amount)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <EmptyState
                title="No Expenses Recorded"
                description="Log vendor expenses in Income & Expenses to inspect spend distribution by category."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('income-expenses')}
                  >
                    Record Expense
                  </Button>
                }
              />
            )}
          </div>
        </Card>
      </div>

      {/* Operational Intelligence Tables: Top-Selling Products + Low-Stock Inventory Insights */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* 5. Top-Selling Products */}
        <Card>
          <CardHeader
            title="Top-Selling Products"
            subtitle={`Highest revenue products across confirmed sales orders and invoices (${data?.filters.label || ''})`}
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setActiveModule('products-inventory')}
              >
                Catalog
              </Button>
            }
          />
          <div className="pt-4">
            {topSellingProducts === null ? (
              <EmptyState
                title="Section Restricted"
                description="Product sales insights require Sales Orders or Billing permissions."
              />
            ) : topSellingProducts.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pr-3">Product</th>
                      <th className="py-2.5 px-3 text-right">Units</th>
                      <th className="py-2.5 px-3 text-right">Revenue</th>
                      <th className="py-2.5 pl-3 text-right">Gross Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {topSellingProducts.map((item) => (
                      <tr
                        key={`${item.productId ?? 'custom'}-${item.sku}-${item.productName}`}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 pr-3 min-w-[160px]">
                          <div className="font-medium text-slate-900 dark:text-white truncate max-w-[220px]">
                            {item.productName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono">{item.sku}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{item.category}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.unitsSold.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                          {formatCurrency(item.revenue)}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div
                            className={`font-mono tabular-nums font-medium ${
                              item.grossProfit === null
                                ? 'text-slate-500 dark:text-slate-400'
                                : item.grossProfit >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {item.grossProfit !== null
                              ? formatCurrency(item.grossProfit)
                              : 'Unavailable'}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 flex items-center justify-end gap-1.5">
                            <span>
                              {item.marginPercent !== null ? `${item.marginPercent}%` : '—'}
                            </span>
                            {item.costBasis && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-sans ${
                                  item.costBasis === 'historical_snapshot'
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : item.costBasis === 'unavailable'
                                    ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                }`}
                              >
                                {item.costBasis === 'historical_snapshot'
                                  ? 'Historical'
                                  : item.costBasis === 'estimated_current_purchase_price'
                                  ? 'Est. Current'
                                  : item.costBasis === 'mixed'
                                  ? 'Mixed'
                                  : 'Unavailable'}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No Product Sales Recorded"
                description="Confirm sales orders or issue product invoices to rank top-performing SKUs."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('sales-orders')}
                  >
                    Open Sales Orders
                  </Button>
                }
              />
            )}
          </div>
        </Card>

        {/* 6. Low-Stock Inventory Insights */}
        <Card>
          <CardHeader
            title="Low-Stock Inventory Insights"
            subtitle="Active SKUs at or below reorder threshold, including in-transit replenishment"
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setActiveModule('products-inventory')}
              >
                Manage Stock
              </Button>
            }
          />
          <div className="pt-4 space-y-4">
            {lowStockInsights === null ? (
              <EmptyState
                title="Section Restricted"
                description="Inventory alerts require Products & Inventory view access."
              />
            ) : (
              <>
                {/* Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Out of Stock</div>
                    <div className="text-lg font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                      {lowStockInsights.summary.outOfStockCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Low Stock</div>
                    <div className="text-lg font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                      {lowStockInsights.summary.lowStockCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">In Transit</div>
                    <div className="text-lg font-mono tabular-nums font-semibold text-sky-600 dark:text-sky-400">
                      {lowStockInsights.summary.inTransitUnitsTotal.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Stock Value</div>
                    <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 dark:text-white truncate">
                      {formatCurrency(lowStockInsights.summary.totalInventoryCostValue)}
                    </div>
                  </div>
                </div>

                {lowStockInsights.items.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-3">SKU / Product</th>
                          <th className="py-2 px-2 text-right">Avail</th>
                          <th className="py-2 px-2 text-right">Reorder</th>
                          <th className="py-2 px-2 text-right">In Transit</th>
                          <th className="py-2 pl-2 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                        {lowStockInsights.items.map((item) => (
                          <tr
                            key={item.productId}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-2.5 pr-3 min-w-[150px]">
                              <div className="font-medium text-slate-900 dark:text-white truncate max-w-[200px]">
                                {item.productName}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                <span className="font-mono">{item.sku}</span>
                                <span aria-hidden="true"> · </span>
                                <span>Restock est: {formatCurrency(item.estimatedRestockCost)}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {item.availableQuantity}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {item.reorderLevel}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-sky-600 dark:text-sky-400">
                              {item.inTransitQuantity}
                            </td>
                            <td className="py-2.5 pl-2 text-right">
                              <StatusBadge
                                tone={
                                  item.status === 'out_of_stock'
                                    ? 'error'
                                    : item.status === 'critical'
                                    ? 'warning'
                                    : 'info'
                                }
                              >
                                {item.status === 'out_of_stock'
                                  ? 'Out of Stock'
                                  : item.status === 'critical'
                                  ? 'Critical'
                                  : 'Low Stock'}
                              </StatusBadge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState
                    title="All Active SKUs Are Healthy"
                    description={
                      lowStockInsights.summary.totalActiveSkus > 0
                        ? `All ${lowStockInsights.summary.totalActiveSkus} active products are above their reorder levels.`
                        : 'Add products to your inventory catalog to monitor reorder thresholds and stock coverage.'
                    }
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setActiveModule('products-inventory')}
                      >
                        <Package className="w-3.5 h-3.5 mr-1.5" />
                        Open Inventory
                      </Button>
                    }
                  />
                )}
              </>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
