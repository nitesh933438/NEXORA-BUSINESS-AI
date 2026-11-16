import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  DollarSign,
  Download,
  FolderKanban,
  Package,
  RefreshCw,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { buildCsvDocument } from '../lib/csv.ts';
import { auth } from '../lib/firebase.ts';
import {
  buildCustomerGrowthSeries,
  buildFinancialTrendSeries,
  buildInventoryMovementSummary,
  buildLeadStageDistribution,
  buildProjectStatusDistribution,
  computeDashboardKpiMetrics,
  computeRecognizedIncomeTotal,
  createAnalyticsRequestGuard,
  DashboardDateRange,
  filterRecordsByDateWindow,
  PeriodComparison,
  resolveAnalyticsErrorViewState,
  resolveDateWindow,
} from '../lib/dashboardAnalytics.ts';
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
} from './ui/index.ts';

const COLORS = ['#7c3aed', '#10b981', '#f43f5e', '#f59e0b', '#0ea5e9'];

const DATE_RANGE_OPTIONS: { value: DashboardDateRange; label: string }[] = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
  { value: 'all', label: 'All' },
];

function renderComparisonBadge(comp: PeriodComparison): React.ReactNode {
  if (!comp.hasBaseline || comp.deltaPercent === null) {
    return (
      <span className="text-[11px] text-slate-400 dark:text-slate-500">
        {comp.label}
      </span>
    );
  }
  if (comp.direction === 'up') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
        <TrendingUp className="w-3 h-3" />
        <span>{comp.label}</span>
      </span>
    );
  }
  if (comp.direction === 'down') {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
        <TrendingDown className="w-3 h-3" />
        <span>{comp.label}</span>
      </span>
    );
  }
  return (
    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
      {comp.label}
    </span>
  );
}

export const AnalyticsDashboardView: React.FC = () => {
  const {
    activeOrg,
    bundle,
    error: workspaceBundleError,
    formatCurrency,
    resolvedTheme,
    setActiveModule,
    refreshWorkspace,
  } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [summaryData, setSummaryData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState<DashboardDateRange>('all');

  const requestGuardRef = useRef(createAnalyticsRequestGuard());
  const abortControllerRef = useRef<AbortController | null>(null);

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
  const chartTooltipItemStyle: React.CSSProperties = {
    color: isDark ? '#a78bfa' : '#6d28d9',
  };

  const activeOrgId = activeOrg?.id ?? null;

  const fetchSummary = useCallback(async () => {
    if (!activeOrgId) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const reqId = requestGuardRef.current.beginRequest(activeOrgId);
    setLoading(true);
    setError(null);

    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/organizations/${activeOrgId}/analytics/summary`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(result.error || 'Failed to load analytics summary');
      }
      if (requestGuardRef.current.isCurrent(activeOrgId, reqId)) {
        setSummaryData(result);
        setError(null);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (requestGuardRef.current.isCurrent(activeOrgId, reqId)) {
        setError(err.message || 'Unable to load analytics summary');
      }
    } finally {
      if (requestGuardRef.current.isCurrent(activeOrgId, reqId)) {
        setLoading(false);
      }
    }
  }, [activeOrgId]);

  useEffect(() => {
    requestGuardRef.current.switchOrganization(activeOrgId);
    setSummaryData(null);
    setError(null);
    if (activeOrgId) {
      fetchSummary();
    } else {
      setLoading(false);
    }
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [activeOrgId, fetchSummary]);

  const activeWindow = useMemo(() => resolveDateWindow(dateRange), [dateRange]);

  const kpis = useMemo(
    () => computeDashboardKpiMetrics(bundle, dateRange, Date.now(), activeOrg?.timezone),
    [bundle, dateRange, activeOrg?.timezone]
  );

  const financialTrendSeries = useMemo(
    () => buildFinancialTrendSeries(bundle, dateRange),
    [bundle, dateRange]
  );

  const filteredLeads = useMemo(
    () => filterRecordsByDateWindow(bundle?.leads, activeWindow, ['createdAt']),
    [bundle?.leads, activeWindow]
  );

  const leadStageSeries = useMemo(
    () => buildLeadStageDistribution(filteredLeads),
    [filteredLeads]
  );

  const filteredCustomers = useMemo(
    () => filterRecordsByDateWindow(bundle?.customers, activeWindow, ['createdAt']),
    [bundle?.customers, activeWindow]
  );

  const customerGrowthSeries = useMemo(
    () => buildCustomerGrowthSeries(filteredCustomers, dateRange),
    [filteredCustomers, dateRange]
  );

  const filteredInventoryTxs = useMemo(
    () => filterRecordsByDateWindow(bundle?.inventoryTransactions, activeWindow, ['createdAt']),
    [bundle?.inventoryTransactions, activeWindow]
  );

  const inventoryMovementSeries = useMemo(
    () => buildInventoryMovementSummary(filteredInventoryTxs),
    [filteredInventoryTxs]
  );

  const projectStatusSeries = useMemo(
    () => buildProjectStatusDistribution(bundle?.projects),
    [bundle?.projects]
  );

  // LOW-2: Recognized income strictly sums settled invoice/payment collections + settled ('paid') non-duplicate direct incomes
  const recognizedIncome = useMemo(
    () => computeRecognizedIncomeTotal(bundle, dateRange),
    [bundle, dateRange]
  );

  const profitLossData = useMemo(() => {
    const inc = recognizedIncome.totalRecognizedIncome;
    const exp = kpis.totalExpenses;

    if (inc === 0 && exp === 0) return [];
    return [
      { name: 'Total Income & Revenue', value: inc },
      { name: 'Operating Expenses', value: exp },
    ];
  }, [recognizedIncome.totalRecognizedIncome, kpis.totalExpenses]);

  const handleExportCsv = () => {
    const headers = ['Metric', 'Value', 'Window', 'Currency'];
    const rows = [
      ['Settled Revenue', kpis.totalRevenue, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Settled Invoice Revenue', kpis.settledInvoiceRevenue, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Settled Direct Income', kpis.settledDirectIncome, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Billed Invoices Total', kpis.billedInvoiceTotal, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Total Sales Orders', kpis.totalOrders, activeWindow.label, 'Count'],
      ['Active Order Volume', kpis.activeOrderValue, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Total CRM Customers', kpis.totalCustomers, activeWindow.label, 'Count'],
      ['Active CRM Customers', kpis.activeCustomerCount, activeWindow.label, 'Count'],
      ['Total Leads', kpis.totalLeads, activeWindow.label, 'Count'],
      ['Pipeline Value', kpis.pipelineValue, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Pending Receivables', kpis.pendingPaymentsAmount, 'Current', activeOrg?.currency || 'USD'],
      ['Pending Invoices Count', kpis.pendingInvoiceCount, 'Current', 'Count'],
      ['Overdue Invoices Count', kpis.overdueInvoiceCount, 'Current', 'Count'],
      ['Operating Expenses', kpis.totalExpenses, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Net Margin', kpis.netMargin, activeWindow.label, activeOrg?.currency || 'USD'],
      ['Inventory Valuation (Cost)', kpis.inventoryValueCost, 'Current', activeOrg?.currency || 'USD'],
      ['Active Projects', kpis.activeProjectsCount, 'Current', 'Count'],
    ];
    const csvContent = buildCsvDocument(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-analytics-${activeOrg?.id || 'org'}-${dateRange}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const errorViewState = resolveAnalyticsErrorViewState({
    summaryError: error,
    hasBundle: Boolean(bundle),
  });

  if (loading && !summaryData && !bundle) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Business Analytics">
        <SkeletonLoader rows={4} />
      </div>
    );
  }

  if (errorViewState.showFullPageError) {
    return (
      <ErrorState
        title="Unable to Load Business Analytics"
        message={errorViewState.errorMessage || 'Failed to load analytics summary'}
        onRetry={fetchSummary}
      />
    );
  }

  const netProfitValue = kpis.netMargin;

  return (
    <div className="space-y-6">
      {/* Workspace Bundle Error Banner (if workspace bundle sync failed) */}
      {workspaceBundleError && (
        <AlertBanner
          tone="error"
          title="Workspace Bundle Synchronization Error"
          action={
            <Button variant="secondary" size="sm" onClick={refreshWorkspace}>
              Retry Workspace Sync
            </Button>
          }
        >
          {workspaceBundleError}
        </AlertBanner>
      )}

      {/* MEDIUM-3: Analytics Summary API Error Banner (Always visible even when bundle is loaded) */}
      {errorViewState.showErrorBanner && (
        <AlertBanner
          tone="error"
          title="Analytics Summary API Error"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={fetchSummary}
              loading={loading}
              disabled={loading}
            >
              Retry
            </Button>
          }
        >
          {errorViewState.errorMessage}
        </AlertBanner>
      )}

      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Business Analytics
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Grounded multi-tenant PostgreSQL performance metrics ({activeWindow.label})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Select analytics time window"
            className="flex bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-1"
          >
            {DATE_RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDateRange(opt.value)}
                aria-pressed={dateRange === opt.value}
                className={`min-h-[34px] sm:min-h-[28px] px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  dateRange === opt.value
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
            onClick={fetchSummary}
            loading={loading}
            disabled={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            aria-label="Refresh analytics summary"
          >
            Refresh
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleExportCsv}
            leftIcon={<Download className="w-3.5 h-3.5" />}
            aria-label="Export analytics CSV"
          >
            Export CSV
          </Button>
        </div>
      </div>

      {/* Primary KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Settled Revenue"
          value={formatCurrency(kpis.totalRevenue)}
          icon={<DollarSign className="w-4 h-4 text-emerald-500" />}
          subtext={`Billed: ${formatCurrency(kpis.billedInvoiceTotal)} (${kpis.paidInvoiceCount} paid)`}
          badge={renderComparisonBadge(kpis.comparisons.revenue)}
        />

        <KpiCard
          label="Net Operating Margin"
          value={formatCurrency(netProfitValue)}
          icon={<TrendingUp className="w-4 h-4 text-violet-500" />}
          subtext={`Expenses: ${formatCurrency(kpis.totalExpenses)}`}
          badge={
            <StatusBadge tone={netProfitValue >= 0 ? 'success' : 'warning'}>
              {netProfitValue >= 0 ? 'Positive' : 'Deficit'}
            </StatusBadge>
          }
        />

        <KpiCard
          label="Lead Pipeline & Conversion"
          value={formatCurrency(kpis.pipelineValue)}
          icon={<Target className="w-4 h-4 text-sky-500" />}
          subtext={`${kpis.totalLeads} leads (${kpis.openLeadsCount} open)`}
          badge={
            kpis.leadConversionRate !== null ? (
              <StatusBadge tone="info">{kpis.leadConversionRate}% Win Rate</StatusBadge>
            ) : (
              renderComparisonBadge(kpis.comparisons.leads)
            )
          }
        />

        <KpiCard
          label="Inventory Alerts & Valuation"
          value={`${kpis.lowStockSkuCount + kpis.outOfStockSkuCount} SKUs`}
          icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}
          subtext={`Cost Value: ${formatCurrency(kpis.inventoryValueCost)}`}
          badge={
            <StatusBadge
              tone={kpis.lowStockSkuCount + kpis.outOfStockSkuCount > 0 ? 'warning' : 'success'}
            >
              {kpis.lowStockSkuCount + kpis.outOfStockSkuCount > 0
                ? 'Restock Needed'
                : 'Stock Healthy'}
            </StatusBadge>
          }
        />
      </div>

      {/* Primary Charts Row: Revenue & Order Trends + Income vs Expenses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Revenue, Sales & Expense Trends */}
        <Card>
          <CardHeader
            title="Revenue, Sales Order & Expense Trends"
            subtitle={`Real chronological series derived from invoices, orders, and expenses (${activeWindow.label})`}
          />
          <div className="pt-4">
            {financialTrendSeries.length > 0 ? (
              <div className="h-64 w-full min-w-0" role="region" aria-label="Revenue and Order Growth Chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={financialTrendSeries}>
                    <defs>
                      <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#7c3aed" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#7c3aed" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="colorOrders" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.22} />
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
                      tickFormatter={(val) =>
                        val >= 1000 ? `${Math.round(val / 1000)}k` : String(val)
                      }
                    />
                    <Tooltip
                      contentStyle={chartTooltipStyle}
                      itemStyle={chartTooltipItemStyle}
                      formatter={(val: any) => formatCurrency(Number(val) || 0)}
                    />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      name="Settled Revenue"
                      stroke="#7c3aed"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#colorValue)"
                    />
                    <Area
                      type="monotone"
                      dataKey="ordersValue"
                      name="Sales Order Volume"
                      stroke="#10b981"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#colorOrders)"
                    />
                    <Area
                      type="monotone"
                      dataKey="expenses"
                      name="Operating Expenses"
                      stroke="#f43f5e"
                      strokeWidth={2}
                      fillOpacity={0}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Revenue or Order Trend Data"
                description="No paid invoices, sales orders, or operating expenses were recorded during the selected date window."
              />
            )}
          </div>
        </Card>

        {/* 2. Income vs Operating Expenses */}
        <Card>
          <CardHeader
            title="Income vs. Operating Expenses"
            subtitle="Proportional comparison of settled revenue & direct income against operating expenditures"
          />
          <div className="pt-4">
            {profitLossData.length > 0 ? (
              <div className="h-64 w-full min-w-0 flex flex-col justify-between">
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={profitLossData}
                        cx="50%"
                        cy="50%"
                        innerRadius={55}
                        outerRadius={78}
                        paddingAngle={5}
                        dataKey="value"
                      >
                        {profitLossData.map((_, index) => (
                          <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={chartTooltipStyle}
                        itemStyle={chartTooltipItemStyle}
                        formatter={(val: any) => formatCurrency(Number(val) || 0)}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap justify-center gap-6 pt-2">
                  {profitLossData.map((item, i) => (
                    <div key={item.name} className="flex items-center gap-2 text-xs">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: COLORS[i % COLORS.length] }}
                      />
                      <span className="text-slate-600 dark:text-slate-400">{item.name}:</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(item.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <EmptyState
                title="No Income or Expense Records"
                description="Record commercial invoices, settled direct income, or operating expense vouchers to view P&L allocation."
              />
            )}
          </div>
        </Card>
      </div>

      {/* Secondary Charts Row: Lead Conversion & Customer Growth */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 3. Lead Stage & Conversion Breakdown */}
        <Card>
          <CardHeader
            title="Lead Stage & Conversion Breakdown"
            subtitle="Active opportunity count and estimated pipeline valuation by stage"
            icon={<Target className="w-4 h-4" />}
          />
          <div className="pt-4">
            {leadStageSeries.length > 0 ? (
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={leadStageSeries}>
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
                      allowDecimals={false}
                    />
                    <Tooltip contentStyle={chartTooltipStyle} />
                    <Bar dataKey="count" name="Leads" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Leads Recorded"
                description="Add pipeline opportunities in the Leads module to inspect conversion distribution."
                action={
                  <Button variant="secondary" size="sm" onClick={() => setActiveModule('leads')}>
                    Open Leads Module
                  </Button>
                }
              />
            )}
          </div>
        </Card>

        {/* 4. Customer Growth Series */}
        <Card>
          <CardHeader
            title="Customer Account Growth"
            subtitle="Cumulative CRM account onboarding over time"
            icon={<Users className="w-4 h-4" />}
          />
          <div className="pt-4">
            {customerGrowthSeries.length > 0 ? (
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={customerGrowthSeries}>
                    <defs>
                      <linearGradient id="custGrowthGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0} />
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
                      allowDecimals={false}
                    />
                    <Tooltip contentStyle={chartTooltipStyle} />
                    <Area
                      type="monotone"
                      dataKey="cumulativeCustomers"
                      name="Cumulative Customers"
                      stroke="#0ea5e9"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#custGrowthGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Customer Growth History"
                description="Onboard CRM customer accounts to view cumulative customer acquisition trends."
                action={
                  <Button variant="secondary" size="sm" onClick={() => setActiveModule('crm')}>
                    Open CRM Module
                  </Button>
                }
              />
            )}
          </div>
        </Card>
      </div>

      {/* Tertiary Charts Row: Inventory Movement & Project Status Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 5. Inventory Movement Summary */}
        <Card>
          <CardHeader
            title="Inventory Movement & Stock Ledger"
            subtitle="Stock receipts, order fulfillments, transfers, and audit adjustments"
            icon={<Package className="w-4 h-4" />}
          />
          <div className="pt-4">
            {inventoryMovementSeries.length > 0 ? (
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={inventoryMovementSeries}>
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
                      allowDecimals={false}
                    />
                    <Tooltip contentStyle={chartTooltipStyle} />
                    <Bar
                      dataKey="totalUnits"
                      name="Total Units Moved"
                      fill="#10b981"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Inventory Transactions Recorded"
                description={`Catalog holds ${kpis.activeSkuCount} active SKUs valued at ${formatCurrency(kpis.inventoryValueCost)}. Record stock movements in Products & Inventory to view ledger velocity.`}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('products-inventory')}
                  >
                    Open Inventory
                  </Button>
                }
              />
            )}
          </div>
        </Card>

        {/* 6. Project Status Distribution */}
        <Card>
          <CardHeader
            title="Project Status & Execution Summary"
            subtitle={`${kpis.activeProjectsCount} active projects · ${kpis.openTasksCount} open tasks`}
            icon={<FolderKanban className="w-4 h-4" />}
          />
          <div className="pt-4">
            {projectStatusSeries.length > 0 ? (
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={projectStatusSeries}>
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
                      allowDecimals={false}
                    />
                    <Tooltip contentStyle={chartTooltipStyle} />
                    <Bar
                      dataKey="count"
                      name="Projects"
                      fill="#f59e0b"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                title="No Projects Created Yet"
                description="Create delivery projects and operational tasks to monitor execution status and resource allocation."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveModule('projects-tasks')}
                  >
                    Open Projects & Tasks
                  </Button>
                }
              />
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
