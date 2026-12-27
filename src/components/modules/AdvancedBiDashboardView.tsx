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
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Cpu,
  CreditCard,
  DollarSign,
  Download,
  HelpCircle,
  Package,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShoppingCart,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { auth } from '../../lib/firebase.ts';
import { executeApiRequest } from '../../lib/apiClient.ts';
import { resolveAnalyticsReportsPermissions } from '../../lib/endpointWiring.ts';
import {
  BiDatePreset,
  buildBiDashboardCsv,
  validateCustomDateRange,
} from '../../lib/biAnalytics.ts';
import type { AdvancedBiDashboardResponse } from '../../db/advancedBiWorkflow.ts';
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

export const AdvancedBiDashboardView: React.FC = () => {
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

  const [data, setData] = useState<AdvancedBiDashboardResponse | null>(null);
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

  const fetchAdvancedBiData = useCallback(async () => {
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
      const qs = new URLSearchParams();
      qs.set('preset', preset);
      if (preset === 'custom') {
        qs.set('startDate', appliedCustomRange.startDate);
        qs.set('endDate', appliedCustomRange.endDate);
      }
      const path = `/api/organizations/${activeOrgId}/analytics/advanced-bi?${qs.toString()}`;

      const result = await executeApiRequest<AdvancedBiDashboardResponse>(path, {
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
        setError(err?.message || 'Unable to load Advanced Business Intelligence.');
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
      void fetchAdvancedBiData();
    } else {
      setLoading(false);
    }
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [activeOrgId, permissions.canView, fetchAdvancedBiData]);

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
    link.download = `nexora-advanced-bi-org${data.organization.id}-${data.filters.startDate}-to-${data.filters.endDate}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const formatShortAxis = (val: number): string => {
    const abs = Math.abs(val);
    if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${Math.round(val / 1_000)}k`;
    return String(Math.round(val));
  };

  if (!permissions.canView) {
    return (
      <Card>
        <div className="py-10 text-center space-y-3">
          <div className="mx-auto w-11 h-11 rounded-full bg-amber-50 dark:bg-amber-950/40 flex items-center justify-center text-amber-600 dark:text-amber-400">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Advanced Intelligence Restricted
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Your current role does not have permission to view Analytics &amp; Reports.
          </p>
        </div>
      </Card>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Advanced BI Dashboard">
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
        title="Unable to Load Advanced BI Dashboard"
        message={error}
        onRetry={fetchAdvancedBiData}
      />
    );
  }

  const kpis = data?.kpis;
  const cashFlow = data?.cashFlowIntelligence;
  const forecasting = data?.salesForecasting;
  const customerIntel = data?.customerIntelligence;
  const productProf = data?.productProfitability;
  const health = data?.businessHealth;

  const formatNullableMoney = (val: number | null | undefined): string => {
    if (val === null || val === undefined) return 'Restricted';
    return formatCurrency(val);
  };

  return (
    <div className="space-y-8 min-w-0">
      {/* Refresh Error Banner */}
      {error && data && (
        <AlertBanner
          tone="error"
          title="Advanced Analytics Refresh Failed"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={fetchAdvancedBiData}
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

      {/* Header & Controls */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                Advanced Intelligence &amp; Decision Support
              </h1>
              {health && (
                <StatusBadge
                  tone={
                    health.overallHealthStatus === 'healthy'
                      ? 'success'
                      : health.overallHealthStatus === 'watch'
                      ? 'warning'
                      : health.overallHealthStatus === 'unavailable'
                      ? 'neutral'
                      : 'error'
                  }
                >
                  Health: {health.overallHealthStatus.toUpperCase()}
                </StatusBadge>
              )}
            </div>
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
                'Cash flow intelligence, OLS sales forecasts, customer retention, product profitability, and health diagnostics'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Filter advanced analytics date range"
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
              onClick={fetchAdvancedBiData}
              loading={loading}
              disabled={loading}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              aria-label="Refresh advanced BI"
            >
              Refresh
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              disabled={!data}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              aria-label="Export advanced BI CSV"
            >
              Export CSV
            </Button>
          </div>
        </div>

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
              <label htmlFor="adv-start-date" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Start Date
              </label>
              <input
                id="adv-start-date"
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>

            <div className="flex flex-col gap-1 flex-1 min-w-[140px]">
              <label htmlFor="adv-end-date" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                End Date
              </label>
              <input
                id="adv-end-date"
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

      {/* ==================================================================== */}
      {/* MODULE 1: CASH FLOW INTELLIGENCE                                    */}
      {/* ==================================================================== */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Wallet className="w-5 h-5 text-violet-600 dark:text-violet-400" />
            <span>01. Cash Flow Intelligence</span>
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Real cash inflows vs cash outflows ({data?.filters.label})
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiCard
            label="Total Cash Inflow"
            value={formatNullableMoney(cashFlow?.summary.totalCashInflow)}
            icon={<ArrowUpRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
            subtext={`Collections: ${formatCurrency(cashFlow?.summary.customerCollections ?? 0)} · Direct: ${formatCurrency(cashFlow?.summary.paidDirectIncomes ?? 0)}`}
          />

          <KpiCard
            label="Total Cash Outflow"
            value={formatNullableMoney(cashFlow?.summary.totalCashOutflow)}
            icon={<ArrowDownRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
            subtext={`Paid Expenses: ${formatCurrency(cashFlow?.summary.paidExpenses ?? 0)}`}
          />

          <KpiCard
            label="Net Cash Flow"
            value={formatNullableMoney(cashFlow?.summary.netCashFlow)}
            icon={<Activity className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
            subtext="Inflows minus outflows in date range"
            badge={
              <StatusBadge tone={(cashFlow?.summary.netCashFlow ?? 0) >= 0 ? 'success' : 'error'}>
                {(cashFlow?.summary.netCashFlow ?? 0) >= 0 ? 'Positive Net' : 'Negative Net'}
              </StatusBadge>
            }
          />

          <KpiCard
            label="Working Capital Gap"
            value={formatCurrency(
              (cashFlow?.summary.outstandingReceivables ?? 0) -
                (cashFlow?.summary.outstandingPayables ?? 0)
            )}
            icon={<CreditCard className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
            subtext={`Receivables: ${formatCurrency(cashFlow?.summary.outstandingReceivables ?? 0)} · Payables: ${formatCurrency(cashFlow?.summary.outstandingPayables ?? 0)}`}
          />
        </div>

        <Card>
          <CardHeader
            title="Monthly Cash Flow Analysis"
            subtitle="Trailing 12-month cash inflows versus cash disbursements"
          />
          <div className="pt-4">
            {cashFlow?.monthlyCashFlow && cashFlow.monthlyCashFlow.length > 0 ? (
              <div className="h-72 w-full min-w-0" role="region" aria-label="Monthly Cash Flow Chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={cashFlow.monthlyCashFlow}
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
                    <Bar dataKey="inflow" name="Cash Inflow" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    <Bar dataKey="outflow" name="Cash Outflow" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState title="No Cash Flow History" description="Record invoice payments and expense disbursements to track monthly cash flow." />
            )}
          </div>
        </Card>
      </div>

      {/* ==================================================================== */}
      {/* MODULE 2: SALES FORECASTING                                         */}
      {/* ==================================================================== */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <span>02. Statistical Sales Forecasting (30 / 60 / 90 Day Projections)</span>
          </h2>
          <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
            * Statistical predictions only · Not guaranteed projections
          </span>
        </div>

        <Card>
          <CardHeader
            title="Revenue Forecast &amp; Confidence Band"
            subtitle={forecasting?.methodologyNote || 'Transparent linear regression forecasting'}
          />
          <div className="pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Historical Months Analyzed</div>
                <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {forecasting?.historicalPointsUsed ?? 0} months
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Baseline Daily Run-Rate</div>
                <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                  {formatCurrency(forecasting?.baselineDailyAverage ?? 0)} / day
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Calculated Trend Slope (OLS)</div>
                <div className="text-lg font-mono tabular-nums font-semibold text-violet-600 dark:text-violet-400">
                  {formatCurrency(forecasting?.growthFactorApplied ?? 0)} / mo
                </div>
              </div>
            </div>

            {forecasting?.forecastSeries && forecasting.forecastSeries.length > 0 ? (
              <div className="h-72 w-full min-w-0" role="region" aria-label="Sales Forecasting Chart">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={forecasting.forecastSeries}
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
                      formatter={(val: any, name: any) => [
                        val !== null && val !== undefined ? formatCurrency(Number(val) || 0) : 'N/A',
                        String(name ?? ''),
                      ]}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="historicalActual"
                      name="Historical Actual Sales"
                      fill="#7c3aed"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={28}
                    />
                    <Line
                      type="monotone"
                      dataKey="forecastedSales"
                      name="Projected Sales (Prediction)"
                      stroke="#f59e0b"
                      strokeWidth={2.5}
                      strokeDasharray="5 5"
                      dot={{ r: 4, fill: '#f59e0b' }}
                    />
                    <Area
                      type="monotone"
                      dataKey="upperBound"
                      name="Upper Confidence Band (+18%)"
                      stroke="none"
                      fill="#f59e0b"
                      fillOpacity={0.1}
                    />
                    <Area
                      type="monotone"
                      dataKey="lowerBound"
                      name="Lower Confidence Band (-18%)"
                      stroke="none"
                      fill="#ffffff"
                      fillOpacity={isDark ? 0.05 : 0.8}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState title="Insufficient Data for Forecasting" description="Record at least 2 months of invoice revenue to generate transparent statistical sales forecasts." />
            )}
          </div>
        </Card>
      </div>

      {/* ==================================================================== */}
      {/* MODULE 3: CUSTOMER INTELLIGENCE                                     */}
      {/* ==================================================================== */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            <span>03. Customer Intelligence &amp; Retention</span>
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Repeat purchase frequency and lifetime value contribution
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiCard
            label="Active Customers"
            value={customerIntel?.summary.activeCustomersCount ?? 0}
            icon={<Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
            subtext={`Total accounts: ${customerIntel?.summary.totalCustomers ?? 0}`}
          />

          <KpiCard
            label="Repeat vs New"
            value={`${customerIntel?.summary.repeatCustomersCount ?? 0} Repeat`}
            icon={<UserCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
            subtext={`New customer accounts: ${customerIntel?.summary.newCustomersCount ?? 0}`}
          />

          <KpiCard
            label="Customer Retention Rate"
            value={`${customerIntel?.summary.overallRetentionRatePercent ?? 0}%`}
            icon={<CheckCircle2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
            subtext="Percentage of customers with >1 order"
            badge={<StatusBadge tone="success">Loyalty Metric</StatusBadge>}
          />

          <KpiCard
            label="Average Order Value (AOV)"
            value={formatCurrency(customerIntel?.summary.averageOrderValue ?? 0)}
            icon={<DollarSign className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
            subtext="Average revenue per customer transaction"
          />
        </div>

        <Card>
          <CardHeader
            title="Top Customers by Revenue Contribution"
            subtitle="Leading CRM customer accounts ranked by total billed invoice value"
            actions={
              <Button variant="ghost" size="sm" onClick={() => setActiveModule('crm')}>
                CRM Accounts
              </Button>
            }
          />
          <div className="pt-4">
            {customerIntel?.topCustomers && customerIntel.topCustomers.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pr-3">Customer Name</th>
                      <th className="py-2.5 px-3 text-right">Orders</th>
                      <th className="py-2.5 px-3 text-right">Total Revenue</th>
                      <th className="py-2.5 px-3 text-right">Average Order</th>
                      <th className="py-2.5 pl-3 text-right">Last Purchase</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {customerIntel.topCustomers.map((c) => (
                      <tr key={c.customerId ?? c.customerName} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-2.5 pr-3 min-w-[160px]">
                          <div className="font-medium text-slate-900 dark:text-white">{c.customerName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">{c.email || 'No email on file'}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {c.totalOrders}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(c.totalRevenue)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {formatCurrency(c.averageOrderValue)}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                          {c.lastPurchaseDate || 'Never'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No Customer Revenue Data" description="Link invoices to CRM customer accounts to track top revenue contributors." action={<Button variant="secondary" size="sm" onClick={() => setActiveModule('crm')}>Open CRM</Button>} />
            )}
          </div>
        </Card>
      </div>

      {/* ==================================================================== */}
      {/* MODULE 4: PRODUCT PROFITABILITY & INVENTORY TURNOVER                */}
      {/* ==================================================================== */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Package className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <span>04. Product Profitability &amp; Inventory Velocity</span>
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Gross margins, COGS cost basis, turnover velocity, and slow-moving SKU indicators
          </span>
        </div>

        {(productProf?.summary.hasEstimatedCosts || productProf?.summary.hasUnavailableCosts) && (
          <AlertBanner tone="warning" title="COGS &amp; Gross Margin Cost Basis Notice">
            {productProf.summary.costBasisDisclosure}
          </AlertBanner>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiCard
            label="Profitable SKUs"
            value={productProf?.summary.profitableProductsCount ?? 0}
            icon={<Package className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
            subtext={`Total active catalog: ${productProf?.summary.totalActiveProducts ?? 0} products`}
          />

          <KpiCard
            label="Low Margin SKUs (<15%)"
            value={productProf?.summary.lowMarginProductsCount ?? 0}
            icon={<AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
            subtext="Products requiring pricing or cost review"
          />

          <KpiCard
            label="Slow-Moving SKUs"
            value={productProf?.summary.slowMovingProductsCount ?? 0}
            icon={<Cpu className="w-4 h-4 text-slate-500" />}
            subtext="Low sales velocity in historical window"
          />

          <KpiCard
            label="Cost Basis Coverage"
            value={`${productProf?.summary.historicalSnapshotProductsCount ?? 0} Historical`}
            icon={<TrendingUp className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
            subtext={`Est. Current: ${productProf?.summary.estimatedCostProductsCount ?? 0} · Mixed: ${productProf?.summary.mixedCostProductsCount ?? 0} · Unavailable: ${productProf?.summary.unavailableCostProductsCount ?? 0}`}
            badge={
              <StatusBadge tone={productProf?.summary.hasUnavailableCosts ? 'warning' : 'success'}>
                {productProf?.summary.hasUnavailableCosts
                  ? 'Partial Cost Data'
                  : productProf?.summary.hasEstimatedCosts
                  ? 'Includes Estimates'
                  : 'Verified'}
              </StatusBadge>
            }
          />
        </div>

        <Card>
          <CardHeader
            title="Catalog Profitability &amp; Velocity Matrix"
            subtitle="Granular product-level revenue, COGS, gross profit margins, cost provenance, and turnover velocity"
            actions={
              <Button variant="ghost" size="sm" onClick={() => setActiveModule('products-inventory')}>
                Inventory Catalog
              </Button>
            }
          />
          <div className="pt-4">
            {productProf?.items && productProf.items.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pr-3">Product / SKU</th>
                      <th className="py-2.5 px-3 text-right">Units Sold</th>
                      <th className="py-2.5 px-3 text-right">Revenue</th>
                      <th className="py-2.5 px-3 text-right">COGS</th>
                      <th className="py-2.5 px-3 text-right">Gross Profit</th>
                      <th className="py-2.5 px-3 text-right">Margin %</th>
                      <th className="py-2.5 px-3 text-right">Cost Basis</th>
                      <th className="py-2.5 pl-3 text-right">Velocity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {productProf.items.map((item) => (
                      <tr key={item.productId ?? item.sku} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-2.5 pr-3 min-w-[160px]">
                          <div className="font-medium text-slate-900 dark:text-white">{item.productName}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono">{item.sku}</span> · {item.category}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.unitsSold.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                          {formatCurrency(item.revenue)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.cogs !== null ? (
                            formatCurrency(item.cogs)
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500">Unavailable</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                          {item.grossProfit !== null ? (
                            formatCurrency(item.grossProfit)
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500">Unavailable</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {item.marginPercent !== null ? (
                            `${item.marginPercent}%`
                          ) : (
                            <span className="text-xs text-slate-400 dark:text-slate-500">Unavailable</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <StatusBadge
                            tone={
                              item.costBasis === 'historical_snapshot'
                                ? 'success'
                                : item.costBasis === 'estimated_current_purchase_price'
                                ? 'warning'
                                : item.costBasis === 'mixed'
                                ? 'info'
                                : 'neutral'
                            }
                          >
                            {item.costBasis === 'historical_snapshot'
                              ? 'Historical'
                              : item.costBasis === 'estimated_current_purchase_price'
                              ? 'Est. Current'
                              : item.costBasis === 'mixed'
                              ? 'Mixed'
                              : 'Unavailable'}
                          </StatusBadge>
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <StatusBadge
                            tone={
                              item.turnoverVelocity === 'fast'
                                ? 'success'
                                : item.turnoverVelocity === 'moderate'
                                ? 'info'
                                : 'warning'
                            }
                          >
                            {item.turnoverVelocity.toUpperCase()}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No Product Profitability Data" description="Record sales items to calculate gross margins and inventory velocity." action={<Button variant="secondary" size="sm" onClick={() => setActiveModule('products-inventory')}>Open Inventory</Button>} />
            )}
          </div>
        </Card>
      </div>

      {/* ==================================================================== */}
      {/* MODULE 5: BUSINESS HEALTH INDICATORS                                  */}
      {/* ==================================================================== */}
      <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <span>05. Business Health Indicators &amp; Explainable Diagnostics</span>
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Composite financial health scoring and benchmark ratios
          </span>
        </div>

        {health && (health.hasEstimatedCosts || health.hasUnavailableCosts) && (
          <AlertBanner
            tone={health.hasUnavailableCosts ? 'warning' : 'info'}
            title="Business Health Cost-Basis Notice"
          >
            {health.costBasisDisclosure}
          </AlertBanner>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          <Card>
            <CardHeader title="Gross Margin %" subtitle={health?.explanations.grossMarginPercent} />
            <div className="pt-2">
              <div className="text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                {health?.indicators.grossMarginPercent !== null &&
                health?.indicators.grossMarginPercent !== undefined
                  ? `${health.indicators.grossMarginPercent}%`
                  : 'Unavailable'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Benchmark target: &gt;35%</div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Net Profit Margin %" subtitle={health?.explanations.netMarginPercent} />
            <div className="pt-2">
              <div className="text-2xl font-mono tabular-nums font-bold text-violet-600 dark:text-violet-400">
                {health?.indicators.netMarginPercent !== null &&
                health?.indicators.netMarginPercent !== undefined
                  ? `${health.indicators.netMarginPercent}%`
                  : 'Unavailable'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Benchmark target: &gt;15%</div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Expense-to-Revenue Ratio" subtitle={health?.explanations.expenseToRevenueRatioPercent} />
            <div className="pt-2">
              <div className="text-2xl font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400">
                {health?.indicators.expenseToRevenueRatioPercent !== null &&
                health?.indicators.expenseToRevenueRatioPercent !== undefined
                  ? `${health.indicators.expenseToRevenueRatioPercent}%`
                  : 'Unavailable'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Benchmark target: &lt;60%</div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Receivables Ratio" subtitle={health?.explanations.receivablesToRevenueRatioPercent} />
            <div className="pt-2">
              <div className="text-2xl font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
                {health?.indicators.receivablesToRevenueRatioPercent !== null &&
                health?.indicators.receivablesToRevenueRatioPercent !== undefined
                  ? `${health.indicators.receivablesToRevenueRatioPercent}%`
                  : 'Unavailable'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">Benchmark target: &lt;30%</div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Inventory Health Score" subtitle={health?.explanations.inventoryStockHealthScore} />
            <div className="pt-2 flex items-center justify-between">
              <div className="text-2xl font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                {health?.indicators.inventoryStockHealthScore !== null &&
                health?.indicators.inventoryStockHealthScore !== undefined
                  ? `${health.indicators.inventoryStockHealthScore} / 100`
                  : 'Unavailable'}
              </div>
              {health?.indicators.inventoryStockHealthScore !== null &&
              health?.indicators.inventoryStockHealthScore !== undefined ? (
                <StatusBadge tone={health.indicators.inventoryStockHealthScore >= 70 ? 'success' : 'warning'}>
                  {health.indicators.inventoryStockHealthScore >= 70 ? 'Optimal' : 'Needs Review'}
                </StatusBadge>
              ) : (
                <StatusBadge tone="neutral">Unavailable</StatusBadge>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Overall Health Status" subtitle="Composite diagnostic classification" />
            <div className="pt-2 flex items-center justify-between">
              <div className="text-xl font-bold uppercase tracking-wide text-slate-900 dark:text-white">
                {health?.overallHealthStatus ?? 'unavailable'}
              </div>
              <StatusBadge
                tone={
                  health?.overallHealthStatus === 'healthy'
                    ? 'success'
                    : health?.overallHealthStatus === 'watch'
                    ? 'warning'
                    : health?.overallHealthStatus === 'unavailable' || !health
                    ? 'neutral'
                    : 'error'
                }
              >
                {(health?.overallHealthStatus ?? 'unavailable').toUpperCase()}
              </StatusBadge>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
