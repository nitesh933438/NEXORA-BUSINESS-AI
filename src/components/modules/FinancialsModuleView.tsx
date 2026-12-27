import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowRight,
  ArrowUpCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  Layers,
  List,
  Paperclip,
  Plus,
  Receipt,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  buildExpensesCsv,
  buildIncomesCsv,
  buildTransactionsCsv,
  buildUnifiedTransactionsLedger,
  collectWorkspaceCategories,
  computeFinanceOverviewMetrics,
  EXPENSE_STATUS_OPTIONS,
  filterAndSortTransactions,
  FINANCE_PAYMENT_METHODS,
  FinanceSortKey,
  FinanceTabId,
  FinanceTransactionSourceType,
  INCOME_STATUS_OPTIONS,
  resolveFinancialsPermissions,
  UnifiedTransactionItem,
} from '../../lib/financialsModule.ts';
import {
  DashboardDateRange,
  resolveDateWindow,
  resolveSafeTimezone,
} from '../../lib/dashboardAnalytics.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
  Tabs,
  ToastNotification,
} from '../ui/index.ts';
import {
  formatFinanceDate,
  formatFinanceStatusLabel,
  formatSourceTypeLabel,
  getFinanceStatusTone,
} from './financials/FinanceStatusBadges.tsx';
import { FinanceRecordModal } from './financials/FinanceRecordModal.tsx';
import { FinanceDetailDrawer } from './financials/FinanceDetailDrawer.tsx';

const PAGE_SIZE = 10;

interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  execute: () => Promise<void>;
}

function downloadCsvFile(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const FinancialsModuleView: React.FC = () => {
  const {
    bundle,
    activeOrg,
    effectiveRole,
    userProfile,
    loading,
    error,
    refreshWorkspace,
    setActiveModule,
    apiRequest,
    formatCurrency,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<FinanceTabId>('overview');

  // Shared Date Range Filter
  const [dateRange, setDateRange] = useState<DashboardDateRange>('all');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');

  // Income Tab Filters & Pagination
  const [incomeSearch, setIncomeSearch] = useState('');
  const [incomeStatusFilter, setIncomeStatusFilter] = useState('all');
  const [incomeSourceFilter, setIncomeSourceFilter] = useState<
    'all' | 'direct_income' | 'invoice_payment'
  >('all');
  const [incomeCategoryFilter, setIncomeCategoryFilter] = useState('all');
  const [incomeMethodFilter, setIncomeMethodFilter] = useState('all');
  const [incomeSortKey, setIncomeSortKey] = useState<FinanceSortKey>('newest');
  const [incomePage, setIncomePage] = useState(1);

  // Expense Tab Filters & Pagination
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseStatusFilter, setExpenseStatusFilter] = useState('all');
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('all');
  const [expenseMethodFilter, setExpenseMethodFilter] = useState('all');
  const [expenseSortKey, setExpenseSortKey] = useState<FinanceSortKey>('newest');
  const [expensePage, setExpensePage] = useState(1);

  // Unified Transactions Tab Filters & Pagination
  const [txSearch, setTxSearch] = useState('');
  const [txDirectionFilter, setTxDirectionFilter] = useState<'all' | 'inflow' | 'outflow'>('all');
  const [txSourceFilter, setTxSourceFilter] = useState<'all' | FinanceTransactionSourceType>('all');
  const [txStatusFilter, setTxStatusFilter] = useState('all');
  const [txCategoryFilter, setTxCategoryFilter] = useState('all');
  const [txSortKey, setTxSortKey] = useState<FinanceSortKey>('newest');
  const [txPage, setTxPage] = useState(1);

  // Modals, Drawer & Feedback State
  const [recordModalMode, setRecordModalMode] = useState<'income' | 'expense' | null>(null);
  const [selectedTxUid, setSelectedTxUid] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [actionSubmitting, setActionSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const permissions = useMemo(
    () =>
      resolveFinancialsPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );

  const effectiveTimezone = useMemo(
    () => resolveSafeTimezone(activeOrg?.timezone ?? bundle?.organization?.timezone ?? 'UTC'),
    [activeOrg?.timezone, bundle?.organization?.timezone]
  );

  const activeWindow = useMemo(
    () =>
      resolveDateWindow(dateRange, Date.now(), {
        startDate: customStartDate || null,
        endDate: customEndDate || null,
        timezone: effectiveTimezone,
      }),
    [dateRange, customStartDate, customEndDate, effectiveTimezone]
  );

  const overview = useMemo(
    () =>
      computeFinanceOverviewMetrics(
        bundle,
        permissions,
        dateRange,
        Date.now(),
        effectiveTimezone,
        {
          startDate: customStartDate || null,
          endDate: customEndDate || null,
          timezone: effectiveTimezone,
        }
      ),
    [bundle, permissions, dateRange, effectiveTimezone, customStartDate, customEndDate]
  );

  const unifiedLedger = useMemo(
    () => buildUnifiedTransactionsLedger(bundle, permissions),
    [bundle, permissions]
  );

  const workspaceCategories = useMemo(
    () => collectWorkspaceCategories(bundle),
    [bundle]
  );

  const allObservedCategories = useMemo(() => {
    const set = new Set<string>([
      ...workspaceCategories.incomeCategories,
      ...workspaceCategories.expenseCategories,
      ...unifiedLedger.map((tx) => tx.category),
    ]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [workspaceCategories, unifiedLedger]);

  // Filtered Income rows (Direct Incomes + Invoice Payments)
  const filteredIncomeRows = useMemo(() => {
    const base = unifiedLedger.filter(
      (tx) => tx.sourceType === 'direct_income' || tx.sourceType === 'invoice_payment'
    );
    return filterAndSortTransactions(base, {
      search: incomeSearch,
      sourceType: incomeSourceFilter === 'all' ? 'all' : incomeSourceFilter,
      status: incomeStatusFilter,
      category: incomeCategoryFilter,
      paymentMethod: incomeMethodFilter,
      window: activeWindow,
      sortKey: incomeSortKey,
    });
  }, [
    unifiedLedger,
    incomeSearch,
    incomeSourceFilter,
    incomeStatusFilter,
    incomeCategoryFilter,
    incomeMethodFilter,
    activeWindow,
    incomeSortKey,
  ]);

  const incomePagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredIncomeRows.length,
        currentPage: incomePage,
        pageSize: PAGE_SIZE,
      }),
    [filteredIncomeRows.length, incomePage]
  );

  const pagedIncomeRows = useMemo(() => {
    const start = (incomePagination.currentPage - 1) * PAGE_SIZE;
    return filteredIncomeRows.slice(start, start + PAGE_SIZE);
  }, [filteredIncomeRows, incomePagination.currentPage]);

  // Filtered Expense rows
  const filteredExpenseRows = useMemo(() => {
    const base = unifiedLedger.filter((tx) => tx.sourceType === 'expense');
    return filterAndSortTransactions(base, {
      search: expenseSearch,
      status: expenseStatusFilter,
      category: expenseCategoryFilter,
      paymentMethod: expenseMethodFilter,
      window: activeWindow,
      sortKey: expenseSortKey,
    });
  }, [
    unifiedLedger,
    expenseSearch,
    expenseStatusFilter,
    expenseCategoryFilter,
    expenseMethodFilter,
    activeWindow,
    expenseSortKey,
  ]);

  const expensePagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredExpenseRows.length,
        currentPage: expensePage,
        pageSize: PAGE_SIZE,
      }),
    [filteredExpenseRows.length, expensePage]
  );

  const pagedExpenseRows = useMemo(() => {
    const start = (expensePagination.currentPage - 1) * PAGE_SIZE;
    return filteredExpenseRows.slice(start, start + PAGE_SIZE);
  }, [filteredExpenseRows, expensePagination.currentPage]);

  // Filtered Unified Transactions
  const filteredTxRows = useMemo(() => {
    return filterAndSortTransactions(unifiedLedger, {
      search: txSearch,
      direction: txDirectionFilter,
      sourceType: txSourceFilter,
      status: txStatusFilter,
      category: txCategoryFilter,
      window: activeWindow,
      sortKey: txSortKey,
    });
  }, [
    unifiedLedger,
    txSearch,
    txDirectionFilter,
    txSourceFilter,
    txStatusFilter,
    txCategoryFilter,
    activeWindow,
    txSortKey,
  ]);

  const txPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredTxRows.length,
        currentPage: txPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredTxRows.length, txPage]
  );

  const pagedTxRows = useMemo(() => {
    const start = (txPagination.currentPage - 1) * PAGE_SIZE;
    return filteredTxRows.slice(start, start + PAGE_SIZE);
  }, [filteredTxRows, txPagination.currentPage]);

  const selectedTx = useMemo(
    () => unifiedLedger.find((tx) => tx.uid === selectedTxUid) || null,
    [unifiedLedger, selectedTxUid]
  );

  // Reset pagination on filter changes
  useEffect(() => setIncomePage(1), [
    incomeSearch,
    incomeStatusFilter,
    incomeSourceFilter,
    incomeCategoryFilter,
    incomeMethodFilter,
    dateRange,
    customStartDate,
    customEndDate,
    incomeSortKey,
  ]);

  useEffect(() => setExpensePage(1), [
    expenseSearch,
    expenseStatusFilter,
    expenseCategoryFilter,
    expenseMethodFilter,
    dateRange,
    customStartDate,
    customEndDate,
    expenseSortKey,
  ]);

  useEffect(() => setTxPage(1), [
    txSearch,
    txDirectionFilter,
    txSourceFilter,
    txStatusFilter,
    txCategoryFilter,
    dateRange,
    customStartDate,
    customEndDate,
    txSortKey,
  ]);

  const requestIncomeStatusChange = (
    incomeId: number,
    nextStatus: 'paid' | 'pending' | 'overdue',
    docNumber: string
  ) => {
    if (!permissions.canEdit) return;
    setPendingConfirm({
      title: `Update ${docNumber} Status`,
      description: `Change the settlement status of ${docNumber} to ${nextStatus.toUpperCase()}?`,
      confirmLabel: `Mark ${formatFinanceStatusLabel(nextStatus)}`,
      danger: nextStatus === 'overdue',
      execute: async () => {
        await apiRequest(`/incomes/${incomeId}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        setToast({
          tone: 'success',
          message: `Income ${docNumber} updated to ${nextStatus}.`,
        });
      },
    });
  };

  const requestExpenseStatusChange = (
    expenseId: number,
    nextStatus: 'pending' | 'approved' | 'paid' | 'reimbursed' | 'rejected',
    vendorName: string
  ) => {
    if (!permissions.canApproveExpenses) return;
    setPendingConfirm({
      title: `${formatFinanceStatusLabel(nextStatus)} Expense Voucher`,
      description: `Confirm updating expense #${expenseId} (${vendorName}) to ${nextStatus.toUpperCase()}?`,
      confirmLabel: formatFinanceStatusLabel(nextStatus),
      danger: nextStatus === 'rejected',
      execute: async () => {
        await apiRequest(`/expenses/${expenseId}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        setToast({
          tone: 'success',
          message: `Expense voucher #${expenseId} marked as ${nextStatus}.`,
        });
      },
    });
  };

  const handleConfirmExecute = async () => {
    if (!pendingConfirm) return;
    setActionSubmitting(true);
    setActionError(null);
    try {
      await pendingConfirm.execute();
      setPendingConfirm(null);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to complete financial status update.');
      setPendingConfirm(null);
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleNavigateModule = (moduleId: ModuleId) => {
    setActiveModule(moduleId);
  };

  const currency = activeOrg?.currency || 'USD';

  // Loading & Error & Fail-Closed RBAC Guards
  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <SkeletonLoader rows={6} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Income & Expenses"
        message={error}
        onRetry={refreshWorkspace}
      />
    );
  }

  if (!permissions.canView) {
    return (
      <ErrorState
        title="Access Restricted"
        message="Your current role does not have permission to view the Income & Expenses module in this workspace."
      />
    );
  }

  const incomeTabDirectTotal = filteredIncomeRows
    .filter((r) => r.sourceType === 'direct_income' && r.isSettledCash)
    .reduce((sum, r) => sum + r.amount, 0);
  const incomeTabInvoiceTotal = filteredIncomeRows
    .filter((r) => r.sourceType === 'invoice_payment')
    .reduce((sum, r) => sum + r.amount, 0);
  const incomeTabPendingTotal = filteredIncomeRows
    .filter((r) => r.sourceType === 'direct_income' && !r.isSettledCash)
    .reduce((sum, r) => sum + r.amount, 0);
  const incomeTabTaxTotal = filteredIncomeRows.reduce((sum, r) => sum + r.taxAmount, 0);

  const expenseTabRecognizedTotal = filteredExpenseRows
    .filter((r) => r.isRecognizedInPnl)
    .reduce((sum, r) => sum + r.amount, 0);
  const expenseTabPendingTotal = filteredExpenseRows
    .filter((r) => r.status === 'pending' || r.status === 'overdue')
    .reduce((sum, r) => sum + r.amount, 0);
  const expenseTabPaidCashTotal = filteredExpenseRows
    .filter((r) => r.isSettledCash)
    .reduce((sum, r) => sum + r.amount, 0);
  const expenseTabTaxTotal = filteredExpenseRows.reduce((sum, r) => sum + r.taxAmount, 0);

  const maxTrendBarValue = Math.max(
    1,
    ...overview.trendSeries.map((pt) => Math.max(pt.income, pt.expenses, pt.cashIn, pt.cashOut))
  );

  const financeTabs = [
    { id: 'overview' as FinanceTabId, label: 'Overview', icon: <BarChart3 className="w-4 h-4" /> },
    {
      id: 'income' as FinanceTabId,
      label: 'Income',
      icon: <ArrowUpCircle className="w-4 h-4" />,
      badge: overview.incomeEntryCount,
    },
    {
      id: 'expenses' as FinanceTabId,
      label: 'Expenses',
      icon: <ArrowDownCircle className="w-4 h-4" />,
      badge: overview.pendingExpenseCount > 0 ? overview.pendingExpenseCount : undefined,
    },
    {
      id: 'transactions' as FinanceTabId,
      label: 'Transactions',
      icon: <List className="w-4 h-4" />,
      badge: overview.transactionCount,
    },
    {
      id: 'categories' as FinanceTabId,
      label: 'Categories',
      icon: <Layers className="w-4 h-4" />,
    },
    {
      id: 'cashflow' as FinanceTabId,
      label: 'Cashflow',
      icon: <Wallet className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-violet-600/10 border border-violet-500/20 flex items-center justify-center text-violet-600 dark:text-violet-400 shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Income &amp; Expenses
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Track direct income, reconcile invoice collections, approve expense vouchers, and monitor net cashflow in {currency}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="w-40">
            <Select
              aria-label="Reporting period"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DashboardDateRange)}
              className="text-xs py-1.5"
            >
              <option value="all">All Time</option>
              <option value="this_month">This Month</option>
              <option value="last_month">Last Month</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="this_year">This Year</option>
              <option value="custom">Custom Range</option>
            </Select>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => refreshWorkspace()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            className="whitespace-nowrap shrink-0"
          >
            Sync
          </Button>

          {permissions.canCreate && (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setRecordModalMode('income')}
                leftIcon={<Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />}
                className="whitespace-nowrap shrink-0"
              >
                Add Income
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setRecordModalMode('expense')}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                className="whitespace-nowrap shrink-0"
              >
                Add Expense
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Custom Date Range Pickers */}
      {dateRange === 'custom' && (
        <Card className="p-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-44">
              <Input
                label="Start Date"
                type="date"
                mono
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
              />
            </div>
            <div className="w-44">
              <Input
                label="End Date"
                type="date"
                mono
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
              />
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 pb-2">
              Active window: <span className="font-medium text-slate-800 dark:text-slate-200">{activeWindow.label}</span>
            </div>
          </div>
        </Card>
      )}

      {actionError && (
        <AlertBanner tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </AlertBanner>
      )}

      {/* Navigation Tabs */}
      <Tabs
        tabs={financeTabs}
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Income and expenses sections"
        variant="underline"
      />

      {/* ===================================================================== */}
      {/* TAB 1: OVERVIEW                                                       */}
      {/* ===================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 8 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              label="Total Income"
              value={formatCurrency(overview.totalIncome)}
              subtext={`Invoices ${formatCurrency(overview.settledInvoiceRevenue)} · Direct ${formatCurrency(overview.settledDirectIncome)}`}
              icon={<ArrowUpCircle className="w-4 h-4 text-emerald-500" />}
              badge={
                overview.comparisons.income.hasBaseline ? (
                  <span
                    className={`font-mono font-semibold ${
                      overview.comparisons.income.direction === 'up'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : overview.comparisons.income.direction === 'down'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500'
                    }`}
                  >
                    {overview.comparisons.income.label}
                  </span>
                ) : undefined
              }
              onClick={() => setActiveTab('income')}
            />

            <KpiCard
              label="Total Expenses"
              value={formatCurrency(overview.totalExpenses)}
              subtext={`${overview.recognizedExpenseCount} recognized expense vouchers`}
              icon={<ArrowDownCircle className="w-4 h-4 text-rose-500" />}
              badge={
                overview.comparisons.expenses.hasBaseline ? (
                  <span className="font-mono text-slate-500">
                    {overview.comparisons.expenses.label}
                  </span>
                ) : undefined
              }
              onClick={() => setActiveTab('expenses')}
            />

            <KpiCard
              label="Net Profit / Loss"
              value={formatCurrency(overview.netProfit)}
              subtext={
                overview.netProfit >= 0
                  ? 'Operating surplus in active window'
                  : 'Net operating deficit in active window'
              }
              icon={
                overview.netProfit >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-emerald-500" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-rose-500" />
                )
              }
              badge={
                <StatusBadge tone={overview.netProfit >= 0 ? 'success' : 'error'}>
                  {overview.netProfit >= 0 ? 'Profit' : 'Loss'}
                </StatusBadge>
              }
              onClick={() => setActiveTab('cashflow')}
            />

            <KpiCard
              label="Profit Margin"
              value={
                overview.profitMarginPct !== null
                  ? `${overview.profitMarginPct.toFixed(1)}%`
                  : '—'
              }
              subtext={
                overview.totalIncome > 0
                  ? `Net cashflow ${formatCurrency(overview.netCashflow)}`
                  : 'Awaiting settled income'
              }
              icon={<BarChart3 className="w-4 h-4 text-violet-500" />}
            />

            <KpiCard
              label="Pending Receivables"
              value={formatCurrency(overview.pendingReceivables)}
              subtext={`Invoices ${formatCurrency(overview.unpaidInvoicesReceivable)} · Direct ${formatCurrency(overview.pendingDirectIncome)}`}
              icon={<Clock className="w-4 h-4 text-amber-500" />}
              badge={
                overview.overdueReceivablesCount > 0 ? (
                  <StatusBadge tone="error">
                    {overview.overdueReceivablesCount} Overdue
                  </StatusBadge>
                ) : undefined
              }
            />

            <KpiCard
              label="Pending Payables"
              value={formatCurrency(overview.pendingPayables)}
              subtext={`Approval ${formatCurrency(overview.awaitingApprovalExpenses)} · Unpaid ${formatCurrency(overview.approvedUnpaidExpenses)}`}
              icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}
              badge={
                overview.pendingExpenseCount > 0 ? (
                  <StatusBadge tone="warning">
                    {overview.pendingExpenseCount} Pending
                  </StatusBadge>
                ) : undefined
              }
              onClick={() => setActiveTab('expenses')}
            />

            <KpiCard
              label="This Month Income"
              value={formatCurrency(overview.thisMonthIncome)}
              subtext="Current calendar month inflows"
              icon={<ArrowUpCircle className="w-4 h-4 text-emerald-500" />}
            />

            <KpiCard
              label="This Month Expenses"
              value={formatCurrency(overview.thisMonthExpenses)}
              subtext="Current calendar month operating expenses"
              icon={<ArrowDownCircle className="w-4 h-4 text-rose-500" />}
            />
          </div>

          {/* Charts Row: Income vs Expense Trend + Expense Category Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Income vs Expenses Trend"
                subtitle={`Recognized operating inflows vs outflows (${activeWindow.label})`}
                icon={<BarChart3 className="w-4 h-4" />}
                actions={
                  <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                      Income
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                      Expenses
                    </span>
                  </div>
                }
              />

              {overview.trendSeries.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  No recognized income or expense activity recorded in this period.
                </div>
              ) : (
                <div className="pt-5 space-y-4">
                  <div className="h-56 flex items-end gap-2 sm:gap-3 overflow-x-auto pb-2 px-1">
                    {overview.trendSeries.slice(-12).map((pt) => {
                      const incHeight = Math.max(4, Math.round((pt.income / maxTrendBarValue) * 168));
                      const expHeight = Math.max(4, Math.round((pt.expenses / maxTrendBarValue) * 168));
                      return (
                        <div
                          key={pt.periodKey}
                          className="flex-1 min-w-[54px] flex flex-col items-center gap-2 group"
                          title={`${pt.label}: Income ${formatCurrency(pt.income)} | Expenses ${formatCurrency(pt.expenses)} | Net ${formatCurrency(pt.netProfit)}`}
                        >
                          <div className="w-full h-44 flex items-end justify-center gap-1.5">
                            <div
                              style={{ height: `${pt.income > 0 ? incHeight : 2}px` }}
                              className="w-3.5 sm:w-4 rounded-t bg-emerald-500/85 hover:bg-emerald-500 transition-all"
                            />
                            <div
                              style={{ height: `${pt.expenses > 0 ? expHeight : 2}px` }}
                              className="w-3.5 sm:w-4 rounded-t bg-rose-500/85 hover:bg-rose-500 transition-all"
                            />
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {pt.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Period Profit / Loss Summary Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
                    <div className="flex items-center justify-between sm:block">
                      <span className="text-slate-500 dark:text-slate-400">Settled Cash In</span>
                      <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                        {formatCurrency(overview.cashIn)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:block">
                      <span className="text-slate-500 dark:text-slate-400">Disbursed Cash Out</span>
                      <div className="font-mono font-bold text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                        {formatCurrency(overview.cashOut)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:block">
                      <span className="text-slate-500 dark:text-slate-400">Net Cashflow</span>
                      <div
                        className={`font-mono font-bold mt-0.5 tabular-nums ${
                          overview.netCashflow >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatCurrency(overview.netCashflow)}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </Card>

            {/* Category Breakdown Card */}
            <Card>
              <CardHeader
                title="Top Expense Categories"
                subtitle="Recognized operating spend"
                icon={<Layers className="w-4 h-4" />}
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveTab('categories')}
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    All
                  </Button>
                }
              />

              {overview.expenseCategories.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No recognized expense categories in this period.
                </div>
              ) : (
                <div className="pt-4 space-y-3.5">
                  {overview.expenseCategories.slice(0, 6).map((cat) => (
                    <div key={cat.category} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {cat.category}
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white shrink-0 tabular-nums">
                          {formatCurrency(cat.recognizedTotal)}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500"
                          style={{ width: `${Math.min(100, Math.max(4, cat.sharePercent))}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                        <span>{cat.count} voucher(s)</span>
                        <span className="font-mono tabular-nums">{cat.sharePercent.toFixed(1)}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Recent Transactions & Upcoming Receivables/Payables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader
                title="Recent Financial Activity"
                subtitle="Unified inflows, expenses, and invoice settlements"
                icon={<List className="w-4 h-4" />}
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveTab('transactions')}
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  >
                    Full Ledger
                  </Button>
                }
              />

              {unifiedLedger.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No financial entries recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-2">
                  {unifiedLedger.slice(0, 6).map((tx) => (
                    <button
                      key={tx.uid}
                      type="button"
                      onClick={() => setSelectedTxUid(tx.uid)}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 px-2 rounded-lg transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {tx.partyName} · <span className="font-normal text-slate-500 dark:text-slate-400">{tx.category}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2">
                          <span className="font-mono">{tx.docNumber}</span>
                          <span>·</span>
                          <span>{formatFinanceDate(tx.date)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                          {formatFinanceStatusLabel(tx.status)}
                        </StatusBadge>
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            tx.direction === 'inflow'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {tx.direction === 'inflow' ? '+' : '-'}
                          {formatCurrency(tx.amount)}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Upcoming & Overdue Receivables / Payables"
                subtitle="Open invoice balances, pending receipts, and unpaid vouchers"
                icon={<Clock className="w-4 h-4" />}
              />

              {overview.upcomingDueItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No open receivables or unpaid expense payables.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-2">
                  {overview.upcomingDueItems.slice(0, 6).map((item) => (
                    <div
                      key={item.uid}
                      className="py-3 flex items-center justify-between gap-3 px-1"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {item.docNumber} · {item.partyName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.kind === 'payable_expense' ? 'Payable' : 'Receivable'} · Due{' '}
                          <span className="font-mono">{formatFinanceDate(item.dueDate)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <StatusBadge
                          tone={
                            item.isOverdue
                              ? 'error'
                              : item.kind === 'payable_expense'
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {item.isOverdue ? 'Overdue' : formatFinanceStatusLabel(item.status)}
                        </StatusBadge>
                        <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatCurrency(item.amount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: INCOME                                                         */}
      {/* ===================================================================== */}
      {activeTab === 'income' && (
        <div className="space-y-4">
          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Settled Direct Income"
              value={formatCurrency(incomeTabDirectTotal)}
              subtext="Direct income receipts paid"
              icon={<ArrowUpCircle className="w-4 h-4 text-emerald-500" />}
            />
            <KpiCard
              label="Invoice Collections"
              value={formatCurrency(incomeTabInvoiceTotal)}
              subtext="Payments linked to invoices"
              icon={<Receipt className="w-4 h-4 text-violet-500" />}
            />
            <KpiCard
              label="Pending / Overdue Income"
              value={formatCurrency(incomeTabPendingTotal)}
              subtext="Awaiting settlement"
              icon={<Clock className="w-4 h-4 text-amber-500" />}
            />
            <KpiCard
              label="Tax Component"
              value={formatCurrency(incomeTabTaxTotal)}
              subtext="Recorded across income rows"
              icon={<FileSpreadsheet className="w-4 h-4 text-slate-500" />}
            />
          </div>

          {/* Filter Bar */}
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <SearchInput
                  placeholder="Search payer, category, ref #, notes..."
                  value={incomeSearch}
                  onChange={(e) => setIncomeSearch(e.target.value)}
                  onClear={() => setIncomeSearch('')}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Source"
                  value={incomeSourceFilter}
                  onChange={(e) => setIncomeSourceFilter(e.target.value as any)}
                >
                  <option value="all">All Sources</option>
                  <option value="direct_income">Direct Income</option>
                  <option value="invoice_payment">Invoice Payments</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Status"
                  value={incomeStatusFilter}
                  onChange={(e) => setIncomeStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  <option value="paid">Paid</option>
                  <option value="settled">Settled</option>
                  <option value="pending">Pending</option>
                  <option value="overdue">Overdue</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Category"
                  value={incomeCategoryFilter}
                  onChange={(e) => setIncomeCategoryFilter(e.target.value)}
                >
                  <option value="all">All Categories</option>
                  {allObservedCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Sort"
                  value={incomeSortKey}
                  onChange={(e) => setIncomeSortKey(e.target.value as FinanceSortKey)}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="amount_desc">Highest Amount</option>
                  <option value="amount_asc">Lowest Amount</option>
                  <option value="party">Payer (A–Z)</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-44">
                  <Select
                    aria-label="Filter by payment method"
                    value={incomeMethodFilter}
                    onChange={(e) => setIncomeMethodFilter(e.target.value)}
                    className="text-xs"
                  >
                    <option value="all">All Payment Methods</option>
                    {FINANCE_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredIncomeRows.length} income record(s)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={() =>
                    downloadCsvFile(
                      `nexora_income_ledger_${Date.now()}.csv`,
                      buildIncomesCsv(filteredIncomeRows)
                    )
                  }
                  className="whitespace-nowrap shrink-0"
                >
                  Export CSV
                </Button>
                {permissions.canCreate && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                    onClick={() => setRecordModalMode('income')}
                    className="whitespace-nowrap shrink-0"
                  >
                    Add Income
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {filteredIncomeRows.length === 0 ? (
            <EmptyState
              icon={<ArrowUpCircle className="w-6 h-6 text-emerald-500" />}
              title="No income records match your filters"
              description="Adjust your search or date range, or record a new direct income entry."
              action={
                permissions.canCreate ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setRecordModalMode('income')}
                    leftIcon={<Plus className="w-4 h-4" />}
                  >
                    Record Income
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <TableContainer className="hidden md:block">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Ref / Title</th>
                      <th className="py-3 px-4">Payer / Source</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Method</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {pagedIncomeRows.map((tx) => (
                      <tr
                        key={tx.uid}
                        onClick={() => setSelectedTxUid(tx.uid)}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatFinanceDate(tx.date)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>{tx.docNumber}</span>
                            {tx.attachmentUrl && (
                              <Paperclip className="w-3 h-3 text-slate-400 shrink-0" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                            {tx.sourceType === 'invoice_payment'
                              ? `Invoice Payment${tx.invoiceNumber ? ` · ${tx.invoiceNumber}` : ''}`
                              : tx.description || 'Direct Income Receipt'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-800 dark:text-slate-200 font-medium">
                          {tx.partyName}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {tx.category}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {tx.paymentMethod}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                            {formatFinanceStatusLabel(tx.status)}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                          +{formatCurrency(tx.amount)}
                        </td>
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            {tx.sourceType === 'direct_income' &&
                              permissions.canEdit &&
                              tx.status !== 'paid' && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    requestIncomeStatusChange(
                                      Number(tx.id),
                                      'paid',
                                      tx.docNumber
                                    )
                                  }
                                >
                                  Mark Paid
                                </Button>
                              )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedTxUid(tx.uid)}
                              aria-label={`Inspect ${tx.docNumber}`}
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                            >
                              View
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <TablePagination
                  totalItems={filteredIncomeRows.length}
                  currentPage={incomePagination.currentPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setIncomePage}
                />
              </TableContainer>

              {/* Mobile Cards */}
              <div className="md:hidden space-y-3">
                {pagedIncomeRows.map((tx) => (
                  <Card key={tx.uid} className="p-4 space-y-2.5" onClick={() => setSelectedTxUid(tx.uid)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {tx.partyName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {tx.docNumber} · {formatFinanceDate(tx.date)}
                        </div>
                      </div>
                      <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                        {formatFinanceStatusLabel(tx.status)}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="text-slate-500 dark:text-slate-400">{tx.category}</span>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        +{formatCurrency(tx.amount)}
                      </span>
                    </div>
                  </Card>
                ))}
                <TablePagination
                  totalItems={filteredIncomeRows.length}
                  currentPage={incomePagination.currentPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setIncomePage}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: EXPENSES                                                       */}
      {/* ===================================================================== */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Recognized Expenses"
              value={formatCurrency(expenseTabRecognizedTotal)}
              subtext="Approved, paid & reimbursed"
              icon={<ArrowDownCircle className="w-4 h-4 text-rose-500" />}
            />
            <KpiCard
              label="Pending / Overdue Approval"
              value={formatCurrency(expenseTabPendingTotal)}
              subtext="Awaiting manager review"
              icon={<Clock className="w-4 h-4 text-amber-500" />}
            />
            <KpiCard
              label="Disbursed Cash"
              value={formatCurrency(expenseTabPaidCashTotal)}
              subtext="Paid & reimbursed vouchers"
              icon={<CreditCard className="w-4 h-4 text-violet-500" />}
            />
            <KpiCard
              label="Tax Paid"
              value={formatCurrency(expenseTabTaxTotal)}
              subtext="Input tax across vouchers"
              icon={<FileSpreadsheet className="w-4 h-4 text-slate-500" />}
            />
          </div>

          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <SearchInput
                  placeholder="Search vendor, category, ref #, notes..."
                  value={expenseSearch}
                  onChange={(e) => setExpenseSearch(e.target.value)}
                  onClear={() => setExpenseSearch('')}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Status"
                  value={expenseStatusFilter}
                  onChange={(e) => setExpenseStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses</option>
                  {EXPENSE_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {formatFinanceStatusLabel(st)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Category"
                  value={expenseCategoryFilter}
                  onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                >
                  <option value="all">All Categories</option>
                  {allObservedCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Payment Method"
                  value={expenseMethodFilter}
                  onChange={(e) => setExpenseMethodFilter(e.target.value)}
                >
                  <option value="all">All Methods</option>
                  {FINANCE_PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Sort"
                  value={expenseSortKey}
                  onChange={(e) => setExpenseSortKey(e.target.value as FinanceSortKey)}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="amount_desc">Highest Amount</option>
                  <option value="amount_asc">Lowest Amount</option>
                  <option value="party">Vendor (A–Z)</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {filteredExpenseRows.length} expense voucher(s)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={() =>
                    downloadCsvFile(
                      `nexora_expenses_ledger_${Date.now()}.csv`,
                      buildExpensesCsv(filteredExpenseRows)
                    )
                  }
                  className="whitespace-nowrap shrink-0"
                >
                  Export CSV
                </Button>
                {permissions.canCreate && (
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                    onClick={() => setRecordModalMode('expense')}
                    className="whitespace-nowrap shrink-0"
                  >
                    Add Expense
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {filteredExpenseRows.length === 0 ? (
            <EmptyState
              icon={<ArrowDownCircle className="w-6 h-6 text-rose-500" />}
              title="No expense vouchers match your filters"
              description="Try clearing filters or submit a new operational expense voucher."
              action={
                permissions.canCreate ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setRecordModalMode('expense')}
                    leftIcon={<Plus className="w-4 h-4" />}
                  >
                    Add Expense
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <TableContainer className="hidden md:block">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Voucher / Summary</th>
                      <th className="py-3 px-4">Vendor / Payee</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {pagedExpenseRows.map((tx) => (
                      <tr
                        key={tx.uid}
                        onClick={() => setSelectedTxUid(tx.uid)}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatFinanceDate(tx.date)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>{tx.docNumber}</span>
                            {tx.attachmentUrl && (
                              <Paperclip className="w-3 h-3 text-violet-500 shrink-0" />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                            {tx.description || tx.paymentMethod}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-800 dark:text-slate-200 font-medium">
                          {tx.partyName}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {tx.category}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                            {formatFinanceStatusLabel(tx.status)}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums whitespace-nowrap">
                          -{formatCurrency(tx.amount)}
                        </td>
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            {permissions.canApproveExpenses &&
                              (tx.status === 'pending' || tx.status === 'overdue') && (
                                <>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
                                    onClick={() =>
                                      requestExpenseStatusChange(
                                        Number(tx.id),
                                        'approved',
                                        tx.partyName
                                      )
                                    }
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    leftIcon={<XCircle className="w-3.5 h-3.5 text-rose-500" />}
                                    onClick={() =>
                                      requestExpenseStatusChange(
                                        Number(tx.id),
                                        'rejected',
                                        tx.partyName
                                      )
                                    }
                                  >
                                    Reject
                                  </Button>
                                </>
                              )}
                            {permissions.canApproveExpenses && tx.status === 'approved' && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  requestExpenseStatusChange(
                                    Number(tx.id),
                                    'paid',
                                    tx.partyName
                                  )
                                }
                              >
                                Mark Paid
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelectedTxUid(tx.uid)}
                              aria-label={`Inspect ${tx.docNumber}`}
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                            >
                              View
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <TablePagination
                  totalItems={filteredExpenseRows.length}
                  currentPage={expensePagination.currentPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setExpensePage}
                />
              </TableContainer>

              <div className="md:hidden space-y-3">
                {pagedExpenseRows.map((tx) => (
                  <Card key={tx.uid} className="p-4 space-y-2.5" onClick={() => setSelectedTxUid(tx.uid)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {tx.partyName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {tx.docNumber} · {formatFinanceDate(tx.date)}
                        </div>
                      </div>
                      <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                        {formatFinanceStatusLabel(tx.status)}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400">{tx.category}</span>
                      <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                        -{formatCurrency(tx.amount)}
                      </span>
                    </div>
                    {permissions.canApproveExpenses &&
                      (tx.status === 'pending' || tx.status === 'overdue') && (
                        <div
                          className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            variant="secondary"
                            size="sm"
                            fullWidth
                            onClick={() =>
                              requestExpenseStatusChange(
                                Number(tx.id),
                                'approved',
                                tx.partyName
                              )
                            }
                          >
                            Approve
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            fullWidth
                            onClick={() =>
                              requestExpenseStatusChange(
                                Number(tx.id),
                                'rejected',
                                tx.partyName
                              )
                            }
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                  </Card>
                ))}
                <TablePagination
                  totalItems={filteredExpenseRows.length}
                  currentPage={expensePagination.currentPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setExpensePage}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: UNIFIED TRANSACTIONS LEDGER                                    */}
      {/* ===================================================================== */}
      {activeTab === 'transactions' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <SearchInput
                  placeholder="Search document #, counterparty, category, ref..."
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  onClear={() => setTxSearch('')}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Direction"
                  value={txDirectionFilter}
                  onChange={(e) => setTxDirectionFilter(e.target.value as any)}
                >
                  <option value="all">All Movements</option>
                  <option value="inflow">Inflows (+)</option>
                  <option value="outflow">Outflows (-)</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Source Ledger"
                  value={txSourceFilter}
                  onChange={(e) => setTxSourceFilter(e.target.value as any)}
                >
                  <option value="all">All Ledgers</option>
                  <option value="direct_income">Direct Income</option>
                  <option value="invoice_payment">Invoice Payments</option>
                  <option value="expense">Expenses</option>
                  {permissions.canViewInventory && (
                    <option value="supplier_payment">Supplier Payments</option>
                  )}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Category"
                  value={txCategoryFilter}
                  onChange={(e) => setTxCategoryFilter(e.target.value)}
                >
                  <option value="all">All Categories</option>
                  {allObservedCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Sort"
                  value={txSortKey}
                  onChange={(e) => setTxSortKey(e.target.value as FinanceSortKey)}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="amount_desc">Highest Amount</option>
                  <option value="amount_asc">Lowest Amount</option>
                  <option value="party">Counterparty (A–Z)</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-3">
                <div className="w-40">
                  <Select
                    aria-label="Filter transaction status"
                    value={txStatusFilter}
                    onChange={(e) => setTxStatusFilter(e.target.value)}
                    className="text-xs"
                  >
                    <option value="all">All Statuses</option>
                    <option value="paid">Paid</option>
                    <option value="settled">Settled</option>
                    <option value="approved">Approved</option>
                    <option value="reimbursed">Reimbursed</option>
                    <option value="pending">Pending</option>
                    <option value="overdue">Overdue</option>
                    <option value="rejected">Rejected</option>
                  </Select>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredTxRows.length} unified ledger entry(ies)
                </span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="w-3.5 h-3.5" />}
                onClick={() =>
                  downloadCsvFile(
                    `nexora_unified_transactions_${Date.now()}.csv`,
                    buildTransactionsCsv(filteredTxRows)
                  )
                }
                className="whitespace-nowrap shrink-0"
              >
                Export CSV
              </Button>
            </div>
          </Card>

          {filteredTxRows.length === 0 ? (
            <EmptyState
              icon={<List className="w-6 h-6" />}
              title="No ledger transactions found"
              description="No income, expense, or payment transactions match your active filters."
            />
          ) : (
            <>
              <TableContainer className="hidden md:block">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Document / Source</th>
                      <th className="py-3 px-4">Counterparty</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Method</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {pagedTxRows.map((tx) => (
                      <tr
                        key={tx.uid}
                        onClick={() => setSelectedTxUid(tx.uid)}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatFinanceDate(tx.date)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {tx.docNumber}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatSourceTypeLabel(tx.sourceType)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-800 dark:text-slate-200 font-medium">
                          {tx.partyName}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {tx.category}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {tx.paymentMethod}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                            {formatFinanceStatusLabel(tx.status)}
                          </StatusBadge>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            tx.direction === 'inflow'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {tx.direction === 'inflow' ? '+' : '-'}
                          {formatCurrency(tx.amount)}
                        </td>
                        <td
                          className="py-3 px-4 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setSelectedTxUid(tx.uid)}
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                          >
                            View
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <TablePagination
                  totalItems={filteredTxRows.length}
                  currentPage={txPagination.currentPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setTxPage}
                />
              </TableContainer>

              <div className="md:hidden space-y-3">
                {pagedTxRows.map((tx) => (
                  <Card key={tx.uid} className="p-4 space-y-2" onClick={() => setSelectedTxUid(tx.uid)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {tx.partyName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {tx.docNumber} · {formatSourceTypeLabel(tx.sourceType)}
                        </div>
                      </div>
                      <StatusBadge tone={getFinanceStatusTone(tx.status)}>
                        {formatFinanceStatusLabel(tx.status)}
                      </StatusBadge>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="text-slate-500 dark:text-slate-400">
                        {formatFinanceDate(tx.date)}
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          tx.direction === 'inflow'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {tx.direction === 'inflow' ? '+' : '-'}
                        {formatCurrency(tx.amount)}
                      </span>
                    </div>
                  </Card>
                ))}
                <TablePagination
                  totalItems={filteredTxRows.length}
                  currentPage={txPagination.currentPage}
                  pageSize={PAGE_SIZE}
                  onPageChange={setTxPage}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: CATEGORIES                                                     */}
      {/* ===================================================================== */}
      {activeTab === 'categories' && (
        <div className="space-y-6">
          <AlertBanner tone="info">
            Categories are aggregated dynamically from real workspace income, payment, and expense records in the active period ({activeWindow.label}). Click any category row to filter its ledger entries.
          </AlertBanner>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Income Categories */}
            <Card>
              <CardHeader
                title="Income Categories"
                subtitle={`${overview.incomeCategories.length} active category group(s)`}
                icon={<ArrowUpCircle className="w-4 h-4 text-emerald-500" />}
              />

              {overview.incomeCategories.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No income category activity in this period.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-2">
                  {overview.incomeCategories.map((cat) => (
                    <button
                      key={`inc-${cat.category}`}
                      type="button"
                      onClick={() => {
                        setIncomeCategoryFilter(cat.category);
                        setActiveTab('income');
                      }}
                      className="w-full py-3.5 px-2 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg transition-colors cursor-pointer space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {cat.category}
                        </span>
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {formatCurrency(cat.recognizedTotal)}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${Math.min(100, Math.max(3, cat.sharePercent))}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {cat.count} record(s)
                          {cat.pendingTotal > 0 ? ` · Pending ${formatCurrency(cat.pendingTotal)}` : ''}
                        </span>
                        <span className="font-mono tabular-nums">
                          {cat.sharePercent.toFixed(1)}% of income
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>

            {/* Expense Categories */}
            <Card>
              <CardHeader
                title="Expense Categories"
                subtitle={`${overview.expenseCategories.length} active category group(s)`}
                icon={<ArrowDownCircle className="w-4 h-4 text-rose-500" />}
              />

              {overview.expenseCategories.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No expense category activity in this period.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-2">
                  {overview.expenseCategories.map((cat) => (
                    <button
                      key={`exp-${cat.category}`}
                      type="button"
                      onClick={() => {
                        setExpenseCategoryFilter(cat.category);
                        setActiveTab('expenses');
                      }}
                      className="w-full py-3.5 px-2 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 rounded-lg transition-colors cursor-pointer space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {cat.category}
                        </span>
                        <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                          {formatCurrency(cat.recognizedTotal)}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500"
                          style={{ width: `${Math.min(100, Math.max(3, cat.sharePercent))}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {cat.count} voucher(s)
                          {cat.pendingTotal > 0 ? ` · Pending ${formatCurrency(cat.pendingTotal)}` : ''}
                          {cat.taxTotal > 0 ? ` · Tax ${formatCurrency(cat.taxTotal)}` : ''}
                        </span>
                        <span className="font-mono tabular-nums">
                          {cat.sharePercent.toFixed(1)}% of expenses
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: CASHFLOW                                                       */}
      {/* ===================================================================== */}
      {activeTab === 'cashflow' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Cash Received"
              value={formatCurrency(overview.cashIn)}
              subtext={`Invoices ${formatCurrency(overview.settledInvoiceRevenue)} · Direct ${formatCurrency(overview.settledDirectIncome)}`}
              icon={<ArrowUpCircle className="w-4 h-4 text-emerald-500" />}
            />
            <KpiCard
              label="Total Cash Paid Out"
              value={formatCurrency(overview.cashOut)}
              subtext={
                permissions.canViewInventory
                  ? `Expenses ${formatCurrency(overview.disbursedExpenseCash)} · Suppliers ${formatCurrency(overview.supplierPaymentsOut)}`
                  : 'Paid & reimbursed expense vouchers'
              }
              icon={<ArrowDownCircle className="w-4 h-4 text-rose-500" />}
            />
            <KpiCard
              label="Net Cashflow"
              value={formatCurrency(overview.netCashflow)}
              subtext="Settled cash inflows minus disbursed outflows"
              icon={
                overview.netCashflow >= 0 ? (
                  <TrendingUp className="w-4 h-4 text-emerald-500" />
                ) : (
                  <TrendingDown className="w-4 h-4 text-rose-500" />
                )
              }
              badge={
                <StatusBadge tone={overview.netCashflow >= 0 ? 'success' : 'error'}>
                  {overview.netCashflow >= 0 ? 'Positive' : 'Negative'}
                </StatusBadge>
              }
            />
            <KpiCard
              label="Unsettled Working Capital"
              value={formatCurrency(overview.pendingReceivables - overview.pendingPayables)}
              subtext={`AR ${formatCurrency(overview.pendingReceivables)} − AP ${formatCurrency(overview.pendingPayables)}`}
              icon={<Wallet className="w-4 h-4 text-violet-500" />}
            />
          </div>

          <Card>
            <CardHeader
              title="Cash Inflow vs Cash Outflow Breakdown"
              subtitle={`Cash-basis movements excluding unpaid invoices and pending/rejected expenses (${activeWindow.label})`}
              icon={<BarChart3 className="w-4 h-4" />}
            />

            {overview.trendSeries.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                No settled cash inflows or disbursements recorded in this period.
              </div>
            ) : (
              <div className="pt-4 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Period</th>
                      <th className="py-2.5 px-4 text-right">Cash Received</th>
                      <th className="py-2.5 px-4 text-right">Cash Paid Out</th>
                      <th className="py-2.5 px-4 text-right">Net Cashflow</th>
                      <th className="py-2.5 px-4 text-right">Cumulative Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {overview.trendSeries.map((pt) => (
                      <tr key={`cf-${pt.periodKey}`}>
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white whitespace-nowrap">
                          {pt.label}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                          +{formatCurrency(pt.cashIn)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-rose-600 dark:text-rose-400 tabular-nums">
                          -{formatCurrency(pt.cashOut)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                            pt.netCashflow >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatCurrency(pt.netCashflow)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                          {formatCurrency(pt.runningCashBalance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Accrual P&L vs Cashflow Reconciliation */}
          <Card>
            <CardHeader
              title="Accrual P&L vs Cashflow Reconciliation"
              subtitle="Transparent breakdown showing why recognized operating P&L differs from settled cash movement"
              icon={<Receipt className="w-4 h-4" />}
            />
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs pt-2">
              <div className="py-3 flex items-center justify-between gap-4">
                <span className="text-slate-600 dark:text-slate-300">
                  Settled Invoice Collections (Payment Ledger)
                </span>
                <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatCurrency(overview.settledInvoiceRevenue)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <span className="text-slate-600 dark:text-slate-300">
                  Settled Direct Income Entries
                </span>
                <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatCurrency(overview.settledDirectIncome)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between gap-4">
                <span className="text-slate-600 dark:text-slate-300">
                  Disbursed Expense Cash (Paid / Reimbursed)
                </span>
                <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                  -{formatCurrency(overview.disbursedExpenseCash)}
                </span>
              </div>
              {permissions.canViewInventory && (
                <div className="py-3 flex items-center justify-between gap-4">
                  <span className="text-slate-600 dark:text-slate-300">
                    Supplier PO Payments Outflow
                  </span>
                  <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                    -{formatCurrency(overview.supplierPaymentsOut)}
                  </span>
                </div>
              )}
              <div className="py-3 flex items-center justify-between gap-4 font-bold text-sm">
                <span className="text-slate-900 dark:text-white">Net Cashflow</span>
                <span
                  className={`font-mono tabular-nums ${
                    overview.netCashflow >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatCurrency(overview.netCashflow)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between gap-4 text-slate-500 dark:text-slate-400">
                <span>Approved Expenses Not Yet Paid (Included in Accrual P&amp;L)</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(overview.approvedUnpaidExpenses)}
                </span>
              </div>
              <div className="py-3 flex items-center justify-between gap-4 font-bold text-sm">
                <span className="text-slate-900 dark:text-white">Accrual Net Operating Profit / Loss</span>
                <span
                  className={`font-mono tabular-nums ${
                    overview.netProfit >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatCurrency(overview.netProfit)}
                </span>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Create Income / Expense Modal */}
      {recordModalMode && (
        <FinanceRecordModal
          isOpen={Boolean(recordModalMode)}
          initialMode={recordModalMode}
          currency={currency}
          timezone={effectiveTimezone}
          bundle={bundle}
          permissions={permissions}
          apiRequest={apiRequest}
          onClose={() => setRecordModalMode(null)}
          onSuccess={(message) => setToast({ tone: 'success', message })}
        />
      )}

      {/* Unified Detail Drawer */}
      <FinanceDetailDrawer
        transaction={selectedTx}
        bundle={bundle}
        permissions={permissions}
        formatCurrency={formatCurrency}
        apiRequest={apiRequest}
        onClose={() => setSelectedTxUid(null)}
        onNavigateModule={handleNavigateModule}
        onRequestIncomeStatusChange={requestIncomeStatusChange}
        onRequestExpenseStatusChange={requestExpenseStatusChange}
      />

      {/* Confirmation Dialog for Financial Status / Approval Actions */}
      <ConfirmDialog
        isOpen={Boolean(pendingConfirm)}
        onClose={() => !actionSubmitting && setPendingConfirm(null)}
        onConfirm={handleConfirmExecute}
        title={pendingConfirm?.title || 'Confirm Action'}
        description={pendingConfirm?.description || ''}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        danger={pendingConfirm?.danger}
        loading={actionSubmitting}
      />

      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
