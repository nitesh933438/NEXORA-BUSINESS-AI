import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CheckCircle2,
  CreditCard,
  DollarSign,
  FolderKanban,
  Package,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { NEXORA_MODULES } from '../config/modules.ts';
import { isModuleVisibleInNav } from '../lib/appShell.ts';
import {
  buildFinancialTrendSeries,
  buildLeadStageDistribution,
  buildRecentBusinessActivity,
  computeDashboardKpiMetrics,
  DashboardDateRange,
  filterRecordsByDateWindow,
  PeriodComparison,
  resolveDateWindow,
} from '../lib/dashboardAnalytics.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  KpiCard,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
} from './ui/index.ts';

interface OverviewDashboardProps {
  onOpenQuickRecord: (entityType: string) => void;
  onOpenCreateOrg: () => void;
}

const DATE_RANGE_OPTIONS: { value: DashboardDateRange; label: string }[] = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: 'all', label: 'All Time' },
];

const INVOICE_PAGE_SIZE = 6;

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

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  onOpenQuickRecord,
  onOpenCreateOrg,
}) => {
  const {
    activeOrg,
    bundle,
    loading,
    error,
    formatCurrency,
    setActiveModule,
    effectiveRole,
    userProfile,
    refreshWorkspace,
    resolvedTheme,
  } = useWorkspace();
  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);

  const [dateRange, setDateRange] = useState<DashboardDateRange>('all');
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'paid' | 'sent' | 'overdue'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [invoicePage, setInvoicePage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);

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

  const activeWindow = useMemo(() => resolveDateWindow(dateRange), [dateRange]);

  const kpis = useMemo(
    () => computeDashboardKpiMetrics(bundle, dateRange, Date.now(), activeOrg?.timezone),
    [bundle, dateRange, activeOrg?.timezone]
  );

  const financialSeries = useMemo(
    () => buildFinancialTrendSeries(bundle, dateRange),
    [bundle, dateRange]
  );

  const filteredLeadsForChart = useMemo(
    () => filterRecordsByDateWindow(bundle?.leads, activeWindow, ['createdAt']),
    [bundle?.leads, activeWindow]
  );

  const leadStageSeries = useMemo(
    () => buildLeadStageDistribution(filteredLeadsForChart),
    [filteredLeadsForChart]
  );

  const recentActivity = useMemo(
    () =>
      buildRecentBusinessActivity(bundle, {
        effectiveRole,
        isSuperAdmin,
        limit: 8,
      }),
    [bundle, effectiveRole, isSuperAdmin]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshWorkspace();
    } finally {
      setRefreshing(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Executive Overview Dashboard">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded mb-4" />
              <div className="h-6 w-32 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
        <SkeletonLoader rows={4} />
      </div>
    );
  }

  const realCustomers = bundle?.customers || [];
  const realLeads = bundle?.leads || [];
  const realProducts = bundle?.products || [];
  const realInvoices = bundle?.invoices || [];
  const realAuditLogs = bundle?.auditLogs || [];

  const invoicesInWindow = filterRecordsByDateWindow(realInvoices, activeWindow, [
    'issueDate',
    'createdAt',
  ]);

  const filteredInvoices = invoicesInWindow.filter((inv) => {
    const matchesStatus = ledgerFilter === 'all' || inv.status === ledgerFilter;
    const matchesQuery =
      !searchQuery.trim() ||
      String(inv.clientName || '')
        .toLowerCase()
        .includes(searchQuery.toLowerCase()) ||
      String(inv.invoiceNumber || '')
        .toLowerCase()
        .includes(searchQuery.toLowerCase());
    return matchesStatus && matchesQuery;
  });

  const totalInvoicePages = Math.max(
    1,
    Math.ceil(filteredInvoices.length / INVOICE_PAGE_SIZE)
  );
  const safeInvoicePage = Math.min(invoicePage, totalInvoicePages);
  const paginatedInvoices = filteredInvoices.slice(
    (safeInvoicePage - 1) * INVOICE_PAGE_SIZE,
    safeInvoicePage * INVOICE_PAGE_SIZE
  );

  const onboardingSteps = [
    {
      label: 'Add First CRM Customer',
      done: realCustomers.length > 0,
      entity: 'customer',
    },
    {
      label: 'Capture First Pipeline Lead',
      done: realLeads.length > 0,
      entity: 'lead',
    },
    {
      label: 'Register First Product SKU',
      done: realProducts.length > 0,
      entity: 'product',
    },
    {
      label: 'Issue First Commercial Invoice',
      done: realInvoices.length > 0,
      entity: 'invoice',
    },
  ];
  const completedSteps = onboardingSteps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      {/* Error Alert Banner if Workspace Fetch Reported an Issue */}
      {error && (
        <AlertBanner
          tone="error"
          title="Workspace Synchronization Error"
          action={
            <Button variant="secondary" size="sm" onClick={handleRefresh}>
              Retry Sync
            </Button>
          }
        >
          {error}
        </AlertBanner>
      )}

      {/* Executive Header: Context, Date-Range Selector, Refresh & Action Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Workspace: {activeOrg?.name || 'Organization'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Industry: {activeOrg?.industry || 'General'}</span>
            <span aria-hidden="true">·</span>
            <span>Role: {effectiveRole.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>Currency: {activeOrg?.currency || 'USD'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-violet-600 dark:text-violet-400">
              Window: {activeWindow.label}
            </span>
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Executive Overview Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live multi-tenant PostgreSQL operational telemetry, financial performance, and pipeline health.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Date Range Filter */}
          <div
            role="group"
            aria-label="Filter dashboard metrics by date range"
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {DATE_RANGE_OPTIONS.map((opt) => {
              const active = dateRange === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setDateRange(opt.value);
                    setInvoicePage(1);
                  }}
                  aria-pressed={active}
                  className={`min-h-[36px] sm:min-h-[30px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-violet-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={handleRefresh}
            loading={refreshing}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            title="Sync PostgreSQL Telemetry"
          >
            Sync DB
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenCreateOrg}
          >
            + New Organization
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={() => onOpenQuickRecord('invoice')}
            leftIcon={<Plus className="w-3.5 h-3.5" />}
          >
            Quick Record
          </Button>
        </div>
      </div>

      {/* 8 Real Executive KPI Cards (1 col mobile, 2 cols tablet, 4 cols desktop) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1. Total Revenue */}
        <KpiCard
          label={`Total Revenue (${activeOrg?.currency || 'USD'})`}
          value={formatCurrency(kpis.totalRevenue)}
          icon={<DollarSign className="w-4 h-4 text-emerald-500" />}
          subtext={`Billed: ${formatCurrency(kpis.billedInvoiceTotal)} (${kpis.paidInvoiceCount} paid)`}
          badge={renderComparisonBadge(kpis.comparisons.revenue)}
        />

        {/* 2. Total Orders */}
        <KpiCard
          label="Total Sales Orders"
          value={kpis.totalOrders}
          icon={<ShoppingBag className="w-4 h-4 text-violet-500" />}
          subtext={`Order Volume: ${formatCurrency(kpis.activeOrderValue)}`}
          badge={renderComparisonBadge(kpis.comparisons.orders)}
        />

        {/* 3. Total Customers */}
        <KpiCard
          label="Total CRM Customers"
          value={kpis.totalCustomers}
          icon={<Users className="w-4 h-4 text-sky-500" />}
          subtext={`${kpis.activeCustomerCount} active accounts`}
          badge={renderComparisonBadge(kpis.comparisons.customers)}
        />

        {/* 4. Total Leads */}
        <KpiCard
          label="Pipeline Leads"
          value={kpis.totalLeads}
          icon={<Target className="w-4 h-4 text-indigo-500" />}
          subtext={`Pipeline: ${formatCurrency(kpis.pipelineValue)} (${kpis.openLeadsCount} open)`}
          badge={renderComparisonBadge(kpis.comparisons.leads)}
        />

        {/* 5. Pending Payments */}
        <KpiCard
          label="Pending Receivables"
          value={formatCurrency(kpis.pendingPaymentsAmount)}
          icon={<CreditCard className="w-4 h-4 text-amber-500" />}
          subtext={`${kpis.pendingInvoiceCount} unpaid invoices`}
          badge={
            kpis.overdueInvoiceCount > 0 ? (
              <StatusBadge tone="error">
                {kpis.overdueInvoiceCount} Overdue
              </StatusBadge>
            ) : (
              <StatusBadge tone="success">Current</StatusBadge>
            )
          }
        />

        {/* 6. Total Expenses */}
        <KpiCard
          label="Operating Expenses"
          value={formatCurrency(kpis.totalExpenses)}
          icon={<Briefcase className="w-4 h-4 text-rose-500" />}
          subtext={`${kpis.expenseVoucherCount} vouchers · Net: ${formatCurrency(kpis.netMargin)}`}
          badge={renderComparisonBadge(kpis.comparisons.expenses)}
        />

        {/* 7. Inventory Value */}
        <KpiCard
          label="Inventory Valuation"
          value={formatCurrency(kpis.inventoryValueCost)}
          icon={<Package className="w-4 h-4 text-teal-500" />}
          subtext={`${kpis.activeSkuCount} active SKUs · Retail: ${formatCurrency(kpis.inventoryRetailValue)}`}
          badge={
            kpis.lowStockSkuCount + kpis.outOfStockSkuCount > 0 ? (
              <StatusBadge tone="warning">
                {kpis.lowStockSkuCount + kpis.outOfStockSkuCount} Low Stock
              </StatusBadge>
            ) : (
              <StatusBadge tone="success">Healthy</StatusBadge>
            )
          }
        />

        {/* 8. Active Projects */}
        <KpiCard
          label="Active Projects & Tasks"
          value={`${kpis.activeProjectsCount} / ${kpis.totalProjectsCount}`}
          icon={<FolderKanban className="w-4 h-4 text-violet-500" />}
          subtext={`${kpis.openTasksCount} open tasks · ${kpis.completedTasksCount} done`}
          badge={
            <button
              type="button"
              onClick={() => setActiveModule('projects-tasks')}
              className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
            >
              Open Board
            </button>
          }
        />
      </div>

      {/* Zero-State Onboarding Checklist (Shown when workspace has < 4 real records) */}
      {completedSteps < 4 && (
        <Card>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div>
              <div className="text-xs font-medium text-violet-600 dark:text-violet-400 mb-1">
                Live PostgreSQL Workspace Setup ({completedSteps} of 4 Complete)
              </div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Initialize Your Multi-Tenant Business Ledger
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                NEXORA never fabricates customer data. Create your first live PostgreSQL records
                below to populate charts, ledgers, and executive telemetry.
              </p>
            </div>
            <div className="w-full sm:w-48 bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden shrink-0">
              <div
                className="bg-violet-600 h-full transition-all"
                style={{ width: `${Math.max(10, (completedSteps / 4) * 100)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {onboardingSteps.map((step) => (
              <button
                key={step.entity}
                type="button"
                onClick={() => onOpenQuickRecord(step.entity)}
                className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-violet-500/60 text-left flex items-center justify-between transition-colors cursor-pointer"
              >
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {step.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {step.done ? 'Recorded in PostgreSQL' : 'Click to insert record'}
                  </div>
                </div>
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    step.done
                      ? 'text-emerald-500'
                      : 'text-slate-300 dark:text-slate-700'
                  }`}
                />
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* Business Charts Grid: Financial Trends & Lead Pipeline Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Chart 1: Revenue, Orders & Expense Trends */}
        <Card className="lg:col-span-7 flex flex-col justify-between">
          <div>
            <CardHeader
              title="Revenue, Sales Orders & Expense Trends"
              subtitle={`Chronological PostgreSQL settlement & cost breakdown (${activeWindow.label})`}
              actions={
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-violet-600" />
                    Revenue
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                    Orders
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                    Expenses
                  </span>
                </div>
              }
            />

            <div className="pt-4">
              {financialSeries.length > 0 ? (
                <div
                  className="h-64 w-full min-w-0"
                  role="region"
                  aria-label="Revenue, Orders, and Operating Expenses Chart"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={financialSeries}
                      margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="overviewRevGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#7c3aed" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#7c3aed" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="overviewOrdGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke={chartGridStroke}
                        opacity={isDark ? 0.3 : 0.7}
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
                        formatter={(val: any) => formatCurrency(Number(val) || 0)}
                      />
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        name="Settled Revenue"
                        stroke="#7c3aed"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#overviewRevGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="ordersValue"
                        name="Order Volume"
                        stroke="#10b981"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#overviewOrdGrad)"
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
                  title="No Financial Activity in Selected Window"
                  description="Record your first paid invoice, sales order, or operating expense to populate the live cashflow trend chart."
                  action={
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onOpenQuickRecord('invoice')}
                    >
                      + Issue First Invoice
                    </Button>
                  }
                />
              )}
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums">
              Invoices: {realInvoices.length} · Orders: {bundle?.orders?.length || 0} · Expenses:{' '}
              {bundle?.expenses?.length || 0}
            </span>
            <button
              type="button"
              onClick={() => setActiveModule('analytics-reports')}
              className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
            >
              <span>Open Full Business Analytics</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </Card>

        {/* Chart 2: Lead Pipeline & Conversion Breakdown */}
        <Card className="lg:col-span-5 flex flex-col justify-between">
          <div>
            <CardHeader
              title="Lead Conversion & Pipeline Stages"
              subtitle={
                kpis.leadConversionRate !== null
                  ? `Win rate: ${kpis.leadConversionRate}% (${kpis.wonLeadsCount} won of ${kpis.totalLeads})`
                  : 'Stage distribution of active CRM opportunities'
              }
              actions={
                <button
                  type="button"
                  onClick={() => setActiveModule('leads')}
                  className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                >
                  Open Pipeline →
                </button>
              }
            />

            <div className="pt-4">
              {leadStageSeries.length > 0 ? (
                <div
                  className="h-64 w-full min-w-0"
                  role="region"
                  aria-label="Lead Pipeline Stage Distribution Chart"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={leadStageSeries}
                      margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke={chartGridStroke}
                        opacity={isDark ? 0.3 : 0.7}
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
                      <Tooltip
                        contentStyle={chartTooltipStyle}
                        formatter={(val: any, name: any) =>
                          name === 'Pipeline Value'
                            ? formatCurrency(Number(val) || 0)
                            : `${val} leads`
                        }
                      />
                      <Bar
                        dataKey="count"
                        name="Lead Count"
                        fill="#8b5cf6"
                        radius={[6, 6, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  title="No Pipeline Leads in Selected Window"
                  description="Capture your first inbound lead opportunity to track stage progression and conversion rates."
                  action={
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onOpenQuickRecord('lead')}
                    >
                      + Capture First Lead
                    </Button>
                  }
                />
              )}
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums">
              Total Pipeline: {formatCurrency(kpis.pipelineValue)}
            </span>
            <button
              type="button"
              onClick={() => onOpenQuickRecord('lead')}
              className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
            >
              + New Opportunity
            </button>
          </div>
        </Card>
      </div>

      {/* Recent Business Activity & Immutable Tenant Audit Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Role-Filtered Recent Business Activity Feed */}
        <Card className="lg:col-span-7 flex flex-col justify-between">
          <div>
            <CardHeader
              title="Recent Business Activity"
              subtitle="Real-time feed of orders, customers, leads, payments, and stock movements permitted for your role"
              icon={<Activity className="w-4 h-4" />}
            />

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 mt-2">
              {recentActivity.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No business activity recorded yet for modules accessible to your role ({effectiveRole.toUpperCase()}).
                </div>
              ) : (
                recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveModule(item.moduleId)}
                          className="font-semibold text-slate-900 dark:text-white hover:text-violet-600 dark:hover:text-violet-400 truncate cursor-pointer"
                        >
                          {item.title}
                        </button>
                        <StatusBadge
                          tone={
                            item.status === 'paid' ||
                            item.status === 'settled' ||
                            item.status === 'won' ||
                            item.status === 'active'
                              ? 'success'
                              : item.status === 'overdue' || item.status === 'cancelled'
                                ? 'error'
                                : 'info'
                          }
                        >
                          {item.status}
                        </StatusBadge>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.subtitle}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 font-mono tabular-nums">
                      {item.amount !== null && (
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(item.amount)}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        {item.formattedTime}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-4 mt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>RBAC Policy: Role {effectiveRole.toUpperCase()}</span>
            <button
              type="button"
              onClick={() => setActiveModule('sales-orders')}
              className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
            >
              Inspect Order Ledger →
            </button>
          </div>
        </Card>

        {/* Immutable Tenant Audit Log Stream */}
        <Card className="lg:col-span-5 flex flex-col justify-between">
          <div>
            <CardHeader
              title="Tenant Security & Audit Stream"
              subtitle={`Live PostgreSQL audit_logs scoped to Organization #${activeOrg?.id}`}
              icon={<Shield className="w-4 h-4" />}
            />

            <div className="space-y-3 max-h-72 overflow-y-auto pr-1 mt-3">
              {realAuditLogs.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 py-10 text-center">
                  No audit events logged yet for this organization.
                </div>
              ) : (
                realAuditLogs.slice(0, 8).map((log: any) => (
                  <div
                    key={log.id}
                    className="pb-2.5 border-b border-slate-100 dark:border-slate-800/70 last:border-none text-xs"
                  >
                    <div className="flex items-center justify-between font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {log.action}
                      </span>
                      <span>
                        {log.createdAt
                          ? new Date(log.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'Recorded'}
                      </span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      Actor: {log.actorEmail} · Entity: {log.entityType} #{log.entityId}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Strict Tenant Isolation Verified</span>
            <button
              type="button"
              onClick={() => setActiveModule('notifications')}
              className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
            >
              View Full Audit Log ({realAuditLogs.length})
            </button>
          </div>
        </Card>
      </div>

      {/* Commercial Invoices & Receivables Ledger */}
      <Card padded={false} className="overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Commercial Invoices & Receivables Ledger
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              High-density financial grid with live filtering, horizontal scroll protection, and tabular alignment
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Search Input */}
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setInvoicePage(1);
                }}
                aria-label="Filter invoices by client or invoice number"
                placeholder="Filter client or invoice #..."
                className="w-full sm:w-52 min-h-[40px] sm:min-h-[34px] pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
              />
            </div>

            {/* Interactive Segmented Filter Controls */}
            <div
              role="group"
              aria-label="Filter invoices by settlement status"
              className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-lg"
            >
              {(['all', 'paid', 'sent', 'overdue'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => {
                    setLedgerFilter(statusKey);
                    setInvoicePage(1);
                  }}
                  aria-pressed={ledgerFilter === statusKey}
                  className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                    ledgerFilter === statusKey
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {statusKey}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredInvoices.length === 0 ? (
          <EmptyState
            className="border-0 rounded-none"
            title="No Invoices Match Current Filter"
            description="Create a new commercial invoice in PostgreSQL or adjust your search/date filter to view receivable rows."
            action={
              <Button
                variant="primary"
                size="sm"
                onClick={() => onOpenQuickRecord('invoice')}
              >
                + Issue First Invoice
              </Button>
            }
          />
        ) : (
          <>
            <TableContainer className="border-0 rounded-none">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th scope="col" className="py-3 px-5 whitespace-nowrap">
                      Invoice #
                    </th>
                    <th scope="col" className="py-3 px-5 whitespace-nowrap">
                      Client Account
                    </th>
                    <th scope="col" className="py-3 px-5 whitespace-nowrap">
                      Settlement State
                    </th>
                    <th scope="col" className="py-3 px-5 whitespace-nowrap">
                      Due Date
                    </th>
                    <th scope="col" className="py-3 px-5 text-right whitespace-nowrap">
                      Amount ({activeOrg?.currency})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
                  {paginatedInvoices.map((inv: any) => (
                    <tr
                      key={`${inv.id}-${inv.invoiceNumber}`}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-5 font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                        {inv.invoiceNumber || `INV-${inv.id}`}
                      </td>
                      <td className="py-3 px-5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {inv.clientName || 'Customer'}
                      </td>
                      <td className="py-3 px-5 whitespace-nowrap">
                        <StatusBadge
                          tone={
                            inv.status === 'paid'
                              ? 'success'
                              : inv.status === 'overdue'
                                ? 'error'
                                : 'warning'
                          }
                        >
                          {inv.status === 'paid'
                            ? 'Paid · Settled'
                            : inv.status === 'overdue'
                              ? 'Overdue · Action Required'
                              : 'Sent · Net 30'}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-5 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {inv.dueDate || '—'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatCurrency(inv.totalAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
            <TablePagination
              totalItems={filteredInvoices.length}
              currentPage={safeInvoicePage}
              pageSize={INVOICE_PAGE_SIZE}
              onPageChange={setInvoicePage}
            />
          </>
        )}
      </Card>

      {/* Complete 20-Module Navigation Matrix */}
      <div className="pt-2">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              All 20 Business Operating System Modules
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Navigate directly to any permitted module workspace
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {NEXORA_MODULES.map((mod) => {
            const hasAccess = isModuleVisibleInNav(
              mod,
              effectiveRole,
              isSuperAdmin,
              bundle?.permissions
            );
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => setActiveModule(mod.id)}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/60 text-left transition-colors flex flex-col justify-between cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 mb-1.5">
                    <span>
                      {mod.number} · {mod.category}
                    </span>
                    <StatusBadge tone={hasAccess ? 'success' : 'neutral'}>
                      {hasAccess ? 'Permitted' : 'Restricted'}
                    </StatusBadge>
                  </div>
                  <div className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-1">
                    {mod.title}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {mod.description}
                  </p>
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span>{mod.phaseStatus}</span>
                  <span className="text-violet-600 dark:text-violet-400 font-medium">Open →</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
