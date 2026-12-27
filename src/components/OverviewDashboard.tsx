import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Briefcase,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  DollarSign,
  FileText,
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
  Wallet,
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
import {
  getPermittedQuickCreateItems,
  isModuleVisibleInNav,
} from '../lib/appShell.ts';
import {
  buildFinancialTrendSeries,
  buildLeadStageDistribution,
  buildOperationalOverviewSummary,
  buildRecentBusinessActivity,
  computeDashboardKpiMetrics,
  CustomDateBounds,
  DashboardDateRange,
  filterRecordsByDateWindow,
  PeriodComparison,
  resolveDateWindow,
} from '../lib/dashboardAnalytics.ts';
import { ModuleId } from '../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  KpiCard,
  Modal,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
} from './ui/index.ts';
import { AuditLogsDashboardView } from './modules/audit/AuditLogsDashboardView.tsx';

interface OverviewDashboardProps {
  onOpenQuickRecord: (entityType: string) => void;
  onOpenCreateOrg: () => void;
}

const DATE_RANGE_OPTIONS: { value: DashboardDateRange; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: '90d', label: '90D' },
  { value: 'this_year', label: 'This Year' },
  { value: 'all', label: 'All Time' },
  { value: 'custom', label: 'Custom' },
];

const QUICK_ACTION_LABELS: Record<string, string> = {
  customer: 'Create Customer',
  lead: 'Create Lead',
  order: 'Create Sales Order',
  invoice: 'Create Invoice',
  product: 'Add Product',
  expense: 'Record Expense',
  task: 'Create Task',
};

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
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');
  const [financialChartMode, setFinancialChartMode] = useState<'trend' | 'comparison'>('trend');
  const [activityCategory, setActivityCategory] = useState<
    'all' | 'order' | 'financial' | 'crm' | 'inventory'
  >('all');
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'paid' | 'sent' | 'overdue'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [invoicePage, setInvoicePage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const [fullAuditModalOpen, setFullAuditModalOpen] = useState(false);
  const [checklistDismissed, setChecklistDismissed] = useState(false);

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

  const customBounds: CustomDateBounds = useMemo(
    () => ({
      startDate: customStartDate || null,
      endDate: customEndDate || null,
      timezone: activeOrg?.timezone || null,
    }),
    [customStartDate, customEndDate, activeOrg?.timezone]
  );

  const activeWindow = useMemo(
    () => resolveDateWindow(dateRange, Date.now(), customBounds),
    [dateRange, customBounds]
  );

  const kpis = useMemo(
    () =>
      computeDashboardKpiMetrics(
        bundle,
        dateRange,
        Date.now(),
        activeOrg?.timezone,
        customBounds
      ),
    [bundle, dateRange, activeOrg?.timezone, customBounds]
  );

  const financialSeries = useMemo(
    () => buildFinancialTrendSeries(bundle, dateRange, Date.now(), customBounds),
    [bundle, dateRange, customBounds]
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
        limit: 12,
        window: dateRange === 'all' ? null : activeWindow,
      }),
    [bundle, effectiveRole, isSuperAdmin, dateRange, activeWindow]
  );

  const filteredRecentActivity = useMemo(() => {
    if (activityCategory === 'all') return recentActivity.slice(0, 8);
    return recentActivity
      .filter((item) => {
        if (activityCategory === 'order') return item.category === 'order';
        if (activityCategory === 'financial') {
          return (
            item.category === 'invoice' ||
            item.category === 'payment' ||
            item.category === 'expense'
          );
        }
        if (activityCategory === 'crm') {
          return item.category === 'customer' || item.category === 'lead';
        }
        if (activityCategory === 'inventory') return item.category === 'inventory';
        return true;
      })
      .slice(0, 8);
  }, [recentActivity, activityCategory]);

  const operationalSummary = useMemo(
    () => buildOperationalOverviewSummary(bundle),
    [bundle]
  );

  const permittedQuickActions = useMemo(() => {
    const allowedItems = getPermittedQuickCreateItems(
      effectiveRole,
      isSuperAdmin,
      bundle?.permissions
    );
    return allowedItems.filter((item) => Boolean(QUICK_ACTION_LABELS[item.entityType]));
  }, [effectiveRole, isSuperAdmin, bundle?.permissions]);

  const canNavigateToModule = (moduleId: ModuleId): boolean => {
    const mod = NEXORA_MODULES.find((m) => m.id === moduleId);
    if (!mod) return false;
    return isModuleVisibleInNav(mod, effectiveRole, isSuperAdmin, bundle?.permissions);
  };

  const navigateIfPermitted = (moduleId: ModuleId) => {
    if (canNavigateToModule(moduleId)) {
      setActiveModule(moduleId);
    }
  };

  const todayFormatted = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return new Date().toLocaleDateString();
    }
  }, []);

  const operatorDisplayName = useMemo(() => {
    if (userProfile?.fullName && userProfile.fullName.trim()) {
      return userProfile.fullName.trim();
    }
    if (userProfile?.email) {
      return userProfile.email.split('@')[0];
    }
    return 'Operator';
  }, [userProfile?.fullName, userProfile?.email]);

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
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3"
            >
              <div className="nx-skeleton h-3 w-24 rounded" />
              <div className="nx-skeleton h-7 w-32 rounded-md" />
              <div className="nx-skeleton h-2.5 w-20 rounded" />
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
  const totalInventoryAlerts = kpis.lowStockSkuCount + kpis.outOfStockSkuCount;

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

      {/* A. Welcome & Workspace Overview + Date Filters + Quick Actions */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Workspace: {activeOrg?.name || 'Organization'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{todayFormatted}</span>
              <span aria-hidden="true">·</span>
              <span>Industry: {activeOrg?.industry || 'General'}</span>
              <span aria-hidden="true">·</span>
              <span>Role: {effectiveRole.toUpperCase()}</span>
              <span aria-hidden="true">·</span>
              <span>Currency: {activeOrg?.currency || 'USD'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-violet-600 dark:text-violet-400 font-medium">
                Window: {activeWindow.label}
              </span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Welcome back, {operatorDisplayName} — Executive Overview Dashboard
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live multi-tenant PostgreSQL operational telemetry, financial performance, inventory health, and commercial pipeline for{' '}
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {activeOrg?.name || 'your business workspace'}
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleRefresh}
              loading={refreshing}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              title="Refresh live workspace data from PostgreSQL"
            >
              Sync DB
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={onOpenCreateOrg}
              title="Provision an additional business workspace"
            >
              + New Organization
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={() => onOpenQuickRecord('invoice')}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              title="Open Quick Record drawer"
            >
              Quick Record
            </Button>
          </div>
        </div>

        {/* Date Range Filters & Custom Range Controls */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1">
              Period:
            </span>
            <div
              role="group"
              aria-label="Filter dashboard metrics by date range"
              className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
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
                    className={`min-h-[32px] sm:min-h-[28px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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

            {dateRange === 'custom' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => {
                    setCustomStartDate(e.target.value);
                    setInvoicePage(1);
                  }}
                  aria-label="Custom start date"
                  className="min-h-[32px] px-2.5 py-1 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => {
                    setCustomEndDate(e.target.value);
                    setInvoicePage(1);
                  }}
                  aria-label="Custom end date"
                  className="min-h-[32px] px-2.5 py-1 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white font-mono"
                />
              </div>
            )}
          </div>

          {/* F. Quick Actions Bar (RBAC-filtered) */}
          {permittedQuickActions.length > 0 && (
            <div
              role="group"
              aria-label="Quick business actions"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1">
                Quick Actions:
              </span>
              {permittedQuickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => onOpenQuickRecord(action.entityType)}
                  title={action.description}
                  className="inline-flex items-center gap-1 min-h-[32px] sm:min-h-[28px] px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-800/80 hover:bg-violet-50 dark:hover:bg-violet-950/50 text-slate-700 dark:text-slate-200 hover:text-violet-700 dark:hover:text-violet-300 border border-slate-200/80 dark:border-slate-700/80 hover:border-violet-400/60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3 h-3 text-violet-600 dark:text-violet-400" />
                  <span>{QUICK_ACTION_LABELS[action.entityType] || action.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* A2. Guided First-Time Business Setup Checklist (shown for new or partially configured workspaces) */}
      {(() => {
        const hasBusinessProfile = Boolean(
          activeOrg?.businessAddress?.trim() || activeOrg?.taxId?.trim()
        );
        const hasCustomers = realCustomers.length > 0;
        const hasProducts = realProducts.length > 0;
        const hasInvoices = realInvoices.length > 0;
        const hasTeamOrStaff = (bundle?.employees?.length || 0) > 0 || (bundle?.invitations?.length || 0) > 0;

        const setupSteps = [
          {
            id: 'profile',
            title: 'Complete Business Profile & Address',
            description: 'Add registered address, tax details, and base currency in Workspace Settings.',
            done: hasBusinessProfile,
            actionLabel: 'Open Settings',
            onAction: () => navigateIfPermitted('profile-settings'),
          },
          {
            id: 'customer',
            title: 'Add Your First Customer',
            description: 'Create or import a customer record in CRM to start tracking relationships.',
            done: hasCustomers,
            actionLabel: 'Add Customer',
            onAction: () => navigateIfPermitted('crm'),
          },
          {
            id: 'product',
            title: 'Add a Product or Service Item',
            description: 'Configure SKUs, pricing, and stock levels in Inventory & Products.',
            done: hasProducts,
            actionLabel: 'Add Product',
            onAction: () => navigateIfPermitted('products-inventory'),
          },
          {
            id: 'invoice',
            title: 'Create Your First Quotation or Invoice',
            description: 'Generate a compliant commercial document linked to your customer ledger.',
            done: hasInvoices,
            actionLabel: 'Open Billing',
            onAction: () => navigateIfPermitted('quotations-invoices'),
          },
          {
            id: 'team',
            title: 'Invite Team Members & Assign Roles',
            description: 'Add admins, managers, or employees with least-privilege RBAC.',
            done: hasTeamOrStaff,
            actionLabel: 'Manage Team',
            onAction: () => navigateIfPermitted('team'),
          },
        ];

        const completedCount = setupSteps.filter((step) => step.done).length;
        const showGuide = !checklistDismissed && completedCount < setupSteps.length;

        if (!showGuide) return null;

        return (
          <div
            role="region"
            aria-label="Guided first-time business setup"
            className="rounded-xl bg-white dark:bg-slate-900 border border-violet-500/25 dark:border-violet-500/30 p-4 sm:p-5 space-y-4 shadow-xs"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-violet-500/10 text-violet-700 dark:text-violet-300">
                    Guided Setup · {completedCount}/{setupSteps.length} Complete
                  </span>
                </div>
                <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Welcome to {activeOrg?.name || 'your workspace'} — Complete Your First-Time Setup
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {completedCount === 0
                    ? 'Your workspace is freshly provisioned and empty. Follow these steps to configure your business operations safely.'
                    : 'Continue completing these core business milestones to unlock full dashboard analytics.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChecklistDismissed(true)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 px-2.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Dismiss Guide
              </button>
            </div>

            <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-violet-600 transition-all duration-300"
                style={{ width: `${Math.round((completedCount / setupSteps.length) * 100)}%` }}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
              {setupSteps.map((step) => (
                <div
                  key={step.id}
                  className={`p-3 rounded-lg border flex flex-col justify-between gap-2.5 transition-colors ${
                    step.done
                      ? 'bg-emerald-500/5 border-emerald-500/25'
                      : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          step.done
                            ? 'text-emerald-500'
                            : 'text-slate-300 dark:text-slate-600'
                        }`}
                      />
                      <span
                        className={`text-xs font-semibold ${
                          step.done
                            ? 'text-emerald-700 dark:text-emerald-400 line-through'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {step.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      {step.description}
                    </p>
                  </div>
                  {!step.done && (
                    <button
                      type="button"
                      onClick={step.onAction}
                      className="self-start inline-flex items-center gap-1 text-[11px] font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      <span>{step.actionLabel}</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* B. 8 Real-Data Executive KPI Cards (1 col mobile, 2 cols tablet, 4 cols desktop) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1. Total Revenue */}
        <KpiCard
          label={`Total Revenue (${activeOrg?.currency || 'USD'})`}
          value={formatCurrency(kpis.totalRevenue)}
          icon={<DollarSign className="w-4 h-4 text-emerald-500" />}
          subtext={`Billed: ${formatCurrency(kpis.billedInvoiceTotal)} (${kpis.paidInvoiceCount} paid)`}
          badge={renderComparisonBadge(kpis.comparisons.revenue)}
          tooltip="Settled revenue from paid invoices and completed payment entries. Click to open Quotations & Invoices."
          onClick={
            canNavigateToModule('quotations-invoices')
              ? () => navigateIfPermitted('quotations-invoices')
              : undefined
          }
        />

        {/* 2. Total Expenses */}
        <KpiCard
          label="Total Expenses"
          value={formatCurrency(kpis.totalExpenses)}
          icon={<Briefcase className="w-4 h-4 text-rose-500" />}
          subtext={`${kpis.expenseVoucherCount} recorded expense vouchers`}
          badge={renderComparisonBadge(kpis.comparisons.expenses)}
          tooltip="Verified operating expenses recorded in PostgreSQL for the selected window. Click to open Income & Expenses."
          onClick={
            canNavigateToModule('income-expenses')
              ? () => navigateIfPermitted('income-expenses')
              : undefined
          }
        />

        {/* 3. Net Profit */}
        <KpiCard
          label="Net Profit"
          value={formatCurrency(kpis.netMargin)}
          icon={<Wallet className="w-4 h-4 text-violet-500" />}
          subtext={
            kpis.totalRevenue > 0
              ? `Margin: ${Math.round((kpis.netMargin / kpis.totalRevenue) * 100)}% of settled revenue`
              : 'Settled revenue minus operating expenses'
          }
          badge={renderComparisonBadge(kpis.comparisons.netProfit)}
          tooltip="Realized Net Profit (Total Settled Revenue minus Operating Expenses). Click to open Income & Expenses."
          onClick={
            canNavigateToModule('income-expenses')
              ? () => navigateIfPermitted('income-expenses')
              : undefined
          }
        />

        {/* 4. Pending Payments */}
        <KpiCard
          label="Pending Payments"
          value={formatCurrency(kpis.pendingPaymentsAmount)}
          icon={<CreditCard className="w-4 h-4 text-amber-500" />}
          subtext={`${kpis.pendingInvoiceCount} unpaid invoices (${kpis.overdueInvoiceCount} overdue)`}
          badge={
            kpis.overdueInvoiceCount > 0 ? (
              <StatusBadge tone="error">
                {kpis.overdueInvoiceCount} Overdue
              </StatusBadge>
            ) : (
              <StatusBadge tone="success">Current</StatusBadge>
            )
          }
          tooltip="Outstanding balance across sent and overdue customer invoices. Click to open Quotations & Invoices."
          onClick={
            canNavigateToModule('quotations-invoices')
              ? () => navigateIfPermitted('quotations-invoices')
              : undefined
          }
        />

        {/* 5. Total Sales / Orders */}
        <KpiCard
          label="Total Sales / Orders"
          value={kpis.totalOrders}
          icon={<ShoppingBag className="w-4 h-4 text-violet-500" />}
          subtext={`Order Volume: ${formatCurrency(kpis.activeOrderValue)}`}
          badge={renderComparisonBadge(kpis.comparisons.orders)}
          tooltip="Total sales orders placed in the selected date window. Click to open Sales & Orders."
          onClick={
            canNavigateToModule('sales-orders')
              ? () => navigateIfPermitted('sales-orders')
              : undefined
          }
        />

        {/* 6. Total Customers */}
        <KpiCard
          label="Total Customers"
          value={kpis.totalCustomers}
          icon={<Users className="w-4 h-4 text-sky-500" />}
          subtext={`${kpis.activeCustomerCount} active CRM accounts`}
          badge={renderComparisonBadge(kpis.comparisons.customers)}
          tooltip="Customer accounts registered in CRM. Click to open CRM Customers."
          onClick={
            canNavigateToModule('crm')
              ? () => navigateIfPermitted('crm')
              : undefined
          }
        />

        {/* 7. Active Leads */}
        <KpiCard
          label="Active Leads"
          value={kpis.openLeadsCount}
          icon={<Target className="w-4 h-4 text-indigo-500" />}
          subtext={`Total: ${kpis.totalLeads} · Pipeline: ${formatCurrency(kpis.pipelineValue)}`}
          badge={renderComparisonBadge(kpis.comparisons.leads)}
          tooltip="Open sales pipeline opportunities excluding won/lost deals. Click to open Leads Pipeline."
          onClick={
            canNavigateToModule('leads')
              ? () => navigateIfPermitted('leads')
              : undefined
          }
        />

        {/* 8. Inventory Alerts */}
        <KpiCard
          label="Inventory Alerts"
          value={totalInventoryAlerts}
          icon={<Package className="w-4 h-4 text-teal-500" />}
          subtext={`${kpis.outOfStockSkuCount} out of stock · ${kpis.lowStockSkuCount} low · Value: ${formatCurrency(kpis.inventoryValueCost)}`}
          badge={
            totalInventoryAlerts > 0 ? (
              <StatusBadge tone="warning">
                {totalInventoryAlerts} Low Stock
              </StatusBadge>
            ) : (
              <StatusBadge tone="success">Healthy</StatusBadge>
            )
          }
          tooltip="Active SKUs at or below reorder threshold. Click to open Products & Inventory."
          onClick={
            canNavigateToModule('products-inventory')
              ? () => navigateIfPermitted('products-inventory')
              : undefined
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

      {/* C. Business Performance Charts: Financial Performance & Lead Pipeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Chart 1: Revenue & Sales Trend / Income vs Expense Comparison */}
        <Card className="lg:col-span-7 flex flex-col justify-between">
          <div>
            <CardHeader
              title={
                financialChartMode === 'trend'
                  ? 'Revenue, Sales Orders & Expense Trends'
                  : 'Income vs Expense Comparison'
              }
              subtitle={`Chronological PostgreSQL settlement & cost breakdown (${activeWindow.label})`}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Select financial chart visualization mode"
                    className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    <button
                      type="button"
                      onClick={() => setFinancialChartMode('trend')}
                      aria-pressed={financialChartMode === 'trend'}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        financialChartMode === 'trend'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Revenue & Sales Trend
                    </button>
                    <button
                      type="button"
                      onClick={() => setFinancialChartMode('comparison')}
                      aria-pressed={financialChartMode === 'comparison'}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        financialChartMode === 'comparison'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Income vs Expense
                    </button>
                  </div>
                </div>
              }
            />

            <div className="pt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-violet-600" />
                Settled Revenue
              </span>
              {financialChartMode === 'trend' && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                  Order Volume
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                Operating Expenses
              </span>
            </div>

            <div className="pt-3">
              {financialSeries.length > 0 ? (
                <div
                  className="h-64 w-full min-w-0"
                  role="region"
                  aria-label="Revenue, Orders, and Operating Expenses Chart"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    {financialChartMode === 'trend' ? (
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
                    ) : (
                      <BarChart
                        data={financialSeries}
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
                          tickFormatter={(val) =>
                            val >= 1000 ? `${Math.round(val / 1000)}k` : String(val)
                          }
                        />
                        <Tooltip
                          contentStyle={chartTooltipStyle}
                          formatter={(val: any) => formatCurrency(Number(val) || 0)}
                        />
                        <Bar
                          dataKey="revenue"
                          name="Settled Revenue"
                          fill="#7c3aed"
                          radius={[4, 4, 0, 0]}
                        />
                        <Bar
                          dataKey="expenses"
                          name="Operating Expenses"
                          fill="#f43f5e"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    )}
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
              {bundle?.expenses?.length || 0} · Net: {formatCurrency(kpis.netMargin)}
            </span>
            <button
              type="button"
              onClick={() => navigateIfPermitted('analytics-reports')}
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
                  onClick={() => navigateIfPermitted('leads')}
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

      {/* E. Operational Overview Grid (6 Real-Data Operational Summary Cards) */}
      <div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Operational Overview & Action Watchlist
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live cross-module operational alerts for stock levels, order fulfillment, receivables, project tasks, attendance, and notifications
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {/* 1. Low Stock Products */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Low Stock Products
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {operationalSummary.lowStockProducts.length} SKUs need replenishment
                    </p>
                  </div>
                </div>
                <StatusBadge
                  tone={operationalSummary.lowStockProducts.length > 0 ? 'warning' : 'success'}
                >
                  {operationalSummary.lowStockProducts.length > 0
                    ? `${operationalSummary.lowStockProducts.length} Alert`
                    : 'Healthy'}
                </StatusBadge>
              </div>

              {operationalSummary.lowStockProducts.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  All active catalog SKUs are above their minimum reorder threshold.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {operationalSummary.lowStockProducts.slice(0, 3).map((sku) => (
                    <div key={sku.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {sku.name}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          SKU: {sku.sku} · Reorder: {sku.reorderLevel}
                        </div>
                      </div>
                      <StatusBadge tone={sku.isOutOfStock ? 'error' : 'warning'}>
                        {sku.isOutOfStock ? 'Out of Stock' : `${sku.availableStock} left`}
                      </StatusBadge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => onOpenQuickRecord('product')}
                className="text-slate-600 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 font-medium cursor-pointer"
              >
                + Add SKU
              </button>
              <button
                type="button"
                onClick={() => navigateIfPermitted('products-inventory')}
                className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
              >
                Manage Inventory →
              </button>
            </div>
          </Card>

          {/* 2. Pending Sales Orders */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400">
                    <ShoppingBag className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Pending Sales Orders
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {operationalSummary.pendingOrders.length} orders awaiting fulfillment
                    </p>
                  </div>
                </div>
                <StatusBadge
                  tone={operationalSummary.pendingOrders.length > 0 ? 'info' : 'neutral'}
                >
                  {operationalSummary.pendingOrders.length} Open
                </StatusBadge>
              </div>

              {operationalSummary.pendingOrders.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  No unfulfilled or pending sales orders in queue.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {operationalSummary.pendingOrders.slice(0, 3).map((ord) => (
                    <div key={ord.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {ord.orderNumber} · {ord.customerName}
                        </div>
                        <div className="text-[11px] text-slate-400 capitalize">
                          Status: {ord.status}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                        {formatCurrency(ord.totalAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => onOpenQuickRecord('order')}
                className="text-slate-600 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 font-medium cursor-pointer"
              >
                + New Order
              </button>
              <button
                type="button"
                onClick={() => navigateIfPermitted('sales-orders')}
                className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
              >
                Open Orders →
              </button>
            </div>
          </Card>

          {/* 3. Due / Overdue Invoices */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Due & Overdue Invoices
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {operationalSummary.outstandingInvoices.length} open receivables
                    </p>
                  </div>
                </div>
                <StatusBadge
                  tone={kpis.overdueInvoiceCount > 0 ? 'error' : 'success'}
                >
                  {kpis.overdueInvoiceCount > 0
                    ? `${kpis.overdueInvoiceCount} Overdue`
                    : 'On Schedule'}
                </StatusBadge>
              </div>

              {operationalSummary.outstandingInvoices.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  All issued customer invoices are settled.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {operationalSummary.outstandingInvoices.slice(0, 3).map((inv) => (
                    <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {inv.invoiceNumber} · {inv.clientName}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          Due: {inv.dueDate}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(inv.outstandingBalance)}
                        </div>
                        <span
                          className={`text-[10px] font-semibold uppercase ${
                            inv.isOverdue
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {inv.isOverdue ? 'overdue' : 'due'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => onOpenQuickRecord('invoice')}
                className="text-slate-600 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 font-medium cursor-pointer"
              >
                + Issue Invoice
              </button>
              <button
                type="button"
                onClick={() => navigateIfPermitted('quotations-invoices')}
                className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
              >
                Receivables →
              </button>
            </div>
          </Card>

          {/* 4. Upcoming Tasks & Active Projects */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400">
                    <ClipboardList className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Upcoming Tasks & Projects
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {kpis.activeProjectsCount} active projects · {kpis.openTasksCount} open tasks
                    </p>
                  </div>
                </div>
                <StatusBadge tone="info">
                  {kpis.completedTasksCount} Done
                </StatusBadge>
              </div>

              {operationalSummary.upcomingTasks.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  No open project tasks pending completion.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {operationalSummary.upcomingTasks.slice(0, 3).map((task) => (
                    <div key={task.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {task.title}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          Due: {task.dueDate} · {task.status}
                        </div>
                      </div>
                      <StatusBadge
                        tone={
                          task.priority === 'high' || task.priority === 'urgent'
                            ? 'error'
                            : 'neutral'
                        }
                      >
                        {task.priority}
                      </StatusBadge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => onOpenQuickRecord('task')}
                className="text-slate-600 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 font-medium cursor-pointer"
              >
                + Create Task
              </button>
              <button
                type="button"
                onClick={() => navigateIfPermitted('projects-tasks')}
                className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
              >
                Project Board →
              </button>
            </div>
          </Card>

          {/* 5. Attendance & Leave Summary */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                    <CalendarCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Attendance & Leave Summary
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {operationalSummary.attendanceSummary.totalRecords} attendance entries recorded
                    </p>
                  </div>
                </div>
                <StatusBadge
                  tone={
                    operationalSummary.attendanceSummary.pendingLeaveRequests > 0
                      ? 'warning'
                      : 'success'
                  }
                >
                  {operationalSummary.attendanceSummary.pendingLeaveRequests} Pending Leave
                </StatusBadge>
              </div>

              <div className="grid grid-cols-3 gap-2 py-2 text-center">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Present</div>
                  <div className="font-mono tabular-nums text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {operationalSummary.attendanceSummary.presentCount}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Late / Remote</div>
                  <div className="font-mono tabular-nums text-sm font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                    {operationalSummary.attendanceSummary.lateCount}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Absent</div>
                  <div className="font-mono tabular-nums text-sm font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                    {operationalSummary.attendanceSummary.absentCount}
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => navigateIfPermitted('employees-hr')}
                className="text-slate-600 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 font-medium cursor-pointer"
              >
                HR Directory
              </button>
              <button
                type="button"
                onClick={() => navigateIfPermitted('attendance')}
                className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
              >
                Attendance Logs →
              </button>
            </div>
          </Card>

          {/* 6. Recent Workspace Notifications */}
          <Card className="flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Recent Notifications
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      System alerts & operational events
                    </p>
                  </div>
                </div>
                <StatusBadge
                  tone={
                    operationalSummary.recentNotifications.some((n) => !n.isRead)
                      ? 'info'
                      : 'neutral'
                  }
                >
                  {operationalSummary.recentNotifications.filter((n) => !n.isRead).length} Unread
                </StatusBadge>
              </div>

              {operationalSummary.recentNotifications.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  No recent workspace notifications.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                  {operationalSummary.recentNotifications.slice(0, 3).map((notif) => (
                    <div key={notif.id} className="py-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {notif.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {notif.message}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {notif.createdAt}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end text-xs">
              <button
                type="button"
                onClick={() => navigateIfPermitted('notifications')}
                className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer"
              >
                Open Notification Center →
              </button>
            </div>
          </Card>
        </div>
      </div>

      {/* D. Recent Business Activity & Immutable Tenant Audit Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Role-Filtered Recent Business Activity Feed */}
        <Card className="lg:col-span-7 flex flex-col justify-between">
          <div>
            <CardHeader
              title="Recent Business Activity"
              subtitle="Real-time feed of orders, invoices, payments, expenses, customers, leads, and stock updates permitted for your role"
              icon={<Activity className="w-4 h-4" />}
              actions={
                <div
                  role="group"
                  aria-label="Filter recent business activity by category"
                  className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800"
                >
                  {(
                    [
                      { key: 'all', label: 'All' },
                      { key: 'order', label: 'Orders' },
                      { key: 'financial', label: 'Invoices & Pay' },
                      { key: 'crm', label: 'CRM & Leads' },
                      { key: 'inventory', label: 'Inventory' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setActivityCategory(tab.key)}
                      aria-pressed={activityCategory === tab.key}
                      className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        activityCategory === tab.key
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              }
            />

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 mt-2">
              {filteredRecentActivity.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No business activity recorded in this category for modules accessible to your role ({effectiveRole.toUpperCase()}).
                </div>
              ) : (
                filteredRecentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => navigateIfPermitted(item.moduleId)}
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
              onClick={() => navigateIfPermitted('sales-orders')}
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
              onClick={() => setFullAuditModalOpen(true)}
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

      {fullAuditModalOpen && (
        <Modal
          isOpen={fullAuditModalOpen}
          onClose={() => setFullAuditModalOpen(false)}
          title="Organization Audit Ledger & Activity Timeline"
          size="xl"
          className="max-w-6xl w-full"
        >
          <div className="max-h-[82vh] overflow-y-auto -m-4 p-2 sm:p-4">
            <AuditLogsDashboardView />
          </div>
        </Modal>
      )}
    </div>
  );
};
