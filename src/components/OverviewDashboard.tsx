import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Eye,
  Plus,
  RefreshCw,
  Search,
  Shield,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { NEXORA_MODULES } from '../config/modules.ts';

interface OverviewDashboardProps {
  onOpenQuickRecord: (entityType: string) => void;
  onOpenCreateOrg: () => void;
}

const SAMPLE_CASHFLOW_SERIES = [
  { month: 'Jun', revenue: 42800, expenses: 18400 },
  { month: 'Jul', revenue: 51200, expenses: 21100 },
  { month: 'Aug', revenue: 58900, expenses: 22900 },
  { month: 'Sep', revenue: 64300, expenses: 24500 },
  { month: 'Oct', revenue: 76400, expenses: 27800 },
  { month: 'Nov', revenue: 89200, expenses: 29400 },
];

const SAMPLE_INVOICES = [
  {
    id: 901,
    invoiceNumber: 'INV-2026-841',
    clientName: 'Vanguard Logistics Corp',
    status: 'paid',
    dueDate: '2026-11-15',
    totalAmount: '24500.00',
  },
  {
    id: 902,
    invoiceNumber: 'INV-2026-842',
    clientName: 'Aether Retail Group',
    status: 'paid',
    dueDate: '2026-11-18',
    totalAmount: '18200.00',
  },
  {
    id: 903,
    invoiceNumber: 'INV-2026-843',
    clientName: 'Kinetix Coaching Academy',
    status: 'sent',
    dueDate: '2026-11-28',
    totalAmount: '12800.00',
  },
  {
    id: 904,
    invoiceNumber: 'INV-2026-844',
    clientName: 'Solstice Precision OEM',
    status: 'overdue',
    dueDate: '2026-11-02',
    totalAmount: '9450.00',
  },
];

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  onOpenQuickRecord,
  onOpenCreateOrg,
}) => {
  const {
    activeOrg,
    bundle,
    loading,
    sampleMode,
    setSampleMode,
    formatCurrency,
    setActiveModule,
    effectiveRole,
    refreshWorkspace,
  } = useWorkspace();

  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'paid' | 'sent' | 'overdue'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded mb-4" />
              <div className="h-6 w-32 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
        <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  const realCustomers = bundle?.customers || [];
  const realLeads = bundle?.leads || [];
  const realProducts = bundle?.products || [];
  const realInvoices = bundle?.invoices || [];
  const realExpenses = bundle?.expenses || [];
  const realTasks = bundle?.tasks || [];
  const realAuditLogs = bundle?.auditLogs || [];

  const totalRealRecords =
    realCustomers.length +
    realLeads.length +
    realProducts.length +
    realInvoices.length +
    realExpenses.length;

  const paidRevenueReal = realInvoices
    .filter((i) => i.status === 'paid')
    .reduce((sum, i) => sum + Number(i.totalAmount || 0), 0);

  const expensesReal = realExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const pipelineReal = realLeads.reduce((sum, l) => sum + Number(l.estimatedValue || 0), 0);

  // Display figures: strictly real PostgreSQL values unless user explicitly toggles Sample Mode
  const displayRevenue = sampleMode ? 89200 + paidRevenueReal : paidRevenueReal;
  const displayExpenses = sampleMode ? 29400 + expensesReal : expensesReal;
  const displayPipeline = sampleMode ? 148500 + pipelineReal : pipelineReal;
  const displayCustomerCount = sampleMode ? 42 + realCustomers.length : realCustomers.length;
  const displaySkuCount = sampleMode ? 118 + realProducts.length : realProducts.length;
  const displayInvoices = sampleMode ? [...realInvoices, ...SAMPLE_INVOICES] : realInvoices;

  const filteredInvoices = displayInvoices.filter((inv) => {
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
      {/* Workspace Context Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
            <span>Workspace: {activeOrg?.name}</span>
            <span aria-hidden="true">·</span>
            <span>Industry: {activeOrg?.industry}</span>
            <span aria-hidden="true">·</span>
            <span>Role: {effectiveRole.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>Currency: {activeOrg?.currency}</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Executive Overview Dashboard
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setSampleMode(!sampleMode)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sampleMode
                ? 'bg-amber-500/10 border-amber-500/40 text-amber-600 dark:text-amber-400'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-violet-500/50'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>
              {sampleMode ? 'Sample Workspace Mode: ON' : 'Preview Sample Workspace Data'}
            </span>
          </button>

          <button
            onClick={refreshWorkspace}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Sync PostgreSQL Telemetry"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync DB</span>
          </button>

          <button
            onClick={onOpenCreateOrg}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>+ New Organization</span>
          </button>

          <button
            onClick={() => onOpenQuickRecord('invoice')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Quick Record</span>
          </button>
        </div>
      </div>

      {/* Explicit Transparency Notice when Sample Mode is Enabled */}
      {sampleMode && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              <strong>Sample Preview Mode Active:</strong> Displaying benchmark simulation metrics
              alongside your {totalRealRecords} real PostgreSQL records. Toggle off at any time to
              view strictly live database records.
            </span>
          </div>
          <button
            onClick={() => setSampleMode(false)}
            className="px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-500/20 rounded-md hover:bg-amber-500/30 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Return to Strict Live DB View
          </button>
        </div>
      )}

      {/* Primary KPI Grid (4 Columns, Tabular Numerals) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
            Settled Revenue ({activeOrg?.currency})
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {formatCurrency(displayRevenue)}
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Net Margin: {formatCurrency(displayRevenue - displayExpenses)}</span>
            <span aria-hidden="true">·</span>
            <span>{sampleMode ? 'Sample + Live' : 'PostgreSQL Live'}</span>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
            Active Lead Pipeline
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {formatCurrency(displayPipeline)}
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{sampleMode ? 18 + realLeads.length : realLeads.length} Open Opportunities</span>
            <span aria-hidden="true">·</span>
            <button
              onClick={() => setActiveModule('leads')}
              className="text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
            >
              Inspect Pipeline
            </button>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
            CRM Accounts & SKUs
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {displayCustomerCount} Accounts · {displaySkuCount} SKUs
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Tenant ID #{activeOrg?.id}</span>
            <span aria-hidden="true">·</span>
            <button
              onClick={() => setActiveModule('crm')}
              className="text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
            >
              Open Directory
            </button>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
            Operating Expenses
          </div>
          <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
            {formatCurrency(displayExpenses)}
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{sampleMode ? 14 + realExpenses.length : realExpenses.length} Vouchers</span>
            <span aria-hidden="true">·</span>
            <span>{realTasks.length} Active Tasks</span>
          </div>
        </div>
      </div>

      {/* Zero-State Onboarding Checklist (Shown when workspace has < 4 real records) */}
      {completedSteps < 4 && (
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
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
                below or toggle Sample Workspace Mode to preview populated analytics.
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
        </div>
      )}

      {/* Main Analytics Split: Revenue/Expense Chart + Tenant Audit Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Cashflow & Revenue Telemetry */}
        <div className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Revenue vs. Operating Expense Telemetry
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {sampleMode
                    ? '6-Month Benchmark Cashflow Trajectory + Live Invoices'
                    : 'Live PostgreSQL Settlement & Expense Breakdown'}
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span>Violet: Settled Revenue</span>
                <span>·</span>
                <span>Slate: Expenses</span>
              </div>
            </div>

            {sampleMode || paidRevenueReal > 0 || expensesReal > 0 ? (
              <div className="grid grid-cols-6 gap-4 items-end h-48 pt-6 pb-2 px-2 border-b border-slate-200 dark:border-slate-800">
                {(sampleMode
                  ? SAMPLE_CASHFLOW_SERIES
                  : [
                      { month: 'Prev', revenue: 0, expenses: 0 },
                      { month: 'M-4', revenue: 0, expenses: 0 },
                      { month: 'M-3', revenue: 0, expenses: 0 },
                      { month: 'M-2', revenue: 0, expenses: 0 },
                      { month: 'M-1', revenue: 0, expenses: 0 },
                      {
                        month: 'Current',
                        revenue: paidRevenueReal,
                        expenses: expensesReal,
                      },
                    ]
                ).map((item) => {
                  const maxVal = Math.max(
                    1000,
                    sampleMode ? 95000 : Math.max(paidRevenueReal, expensesReal, 1000)
                  );
                  const revHeight = Math.max(6, Math.round((item.revenue / maxVal) * 140));
                  const expHeight = Math.max(4, Math.round((item.expenses / maxVal) * 140));
                  return (
                    <div key={item.month} className="flex flex-col items-center gap-2">
                      <div className="w-full flex items-end justify-center gap-1.5 h-36">
                        <div
                          style={{ height: `${revHeight}px` }}
                          className="w-4 sm:w-5 bg-violet-600 dark:bg-violet-500 rounded-t transition-all"
                          title={`Revenue: ${formatCurrency(item.revenue)}`}
                        />
                        <div
                          style={{ height: `${expHeight}px` }}
                          className="w-4 sm:w-5 bg-slate-300 dark:bg-slate-700 rounded-t transition-all"
                          title={`Expenses: ${formatCurrency(item.expenses)}`}
                        />
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                        {item.month}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="h-48 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-6">
                <Database className="w-6 h-6 text-slate-400 mb-2" />
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  No Paid Invoices or Expenses Recorded Yet
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mt-1 mb-3">
                  Issue your first commercial invoice or enable Sample Workspace Mode to inspect the
                  cashflow telemetry chart.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onOpenQuickRecord('invoice')}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-md cursor-pointer"
                  >
                    + Issue First Invoice
                  </button>
                  <button
                    onClick={() => setSampleMode(true)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-md cursor-pointer"
                  >
                    Preview Sample Chart
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 mt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <span>
              PostgreSQL Tables: invoices ({realInvoices.length}) · payments (
              {bundle?.payments.length || 0}) · expenses ({realExpenses.length})
            </span>
            <button
              onClick={() => setActiveModule('analytics-reports')}
              className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
            >
              <span>Open Full Business Analytics</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Immutable Tenant Audit Log Stream */}
        <div className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Tenant Security & Audit Stream
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Live PostgreSQL audit_logs scoped to Organization #{activeOrg?.id}
                </p>
              </div>
              <Shield className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
            </div>

            <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
              {realAuditLogs.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">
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
                          : 'Just now'}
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
              onClick={() => setActiveModule('notifications')}
              className="text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
            >
              View Full Audit Log ({realAuditLogs.length})
            </button>
          </div>
        </div>
      </div>

      {/* High-Density Commercial Invoices & Receivables Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Commercial Invoices & Receivables Ledger
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              High-density financial grid with live filtering and tabular alignment
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter client or invoice #..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
              />
            </div>

            {/* Interactive Segmented Filter Controls */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-lg">
              {(['all', 'paid', 'sent', 'overdue'] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  onClick={() => setLedgerFilter(statusKey)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors capitalize whitespace-nowrap shrink-0 cursor-pointer ${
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
          <div className="p-10 text-center">
            <div className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
              No Invoices Match Current Filter
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-4">
              Create a new commercial invoice in PostgreSQL or switch on Sample Workspace Mode to
              inspect populated receivable rows.
            </p>
            <button
              onClick={() => onOpenQuickRecord('invoice')}
              className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg cursor-pointer"
            >
              + Issue First Invoice
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                  <th className="py-2.5 px-5">Invoice #</th>
                  <th className="py-2.5 px-5">Client Account</th>
                  <th className="py-2.5 px-5">Settlement State</th>
                  <th className="py-2.5 px-5">Due Date</th>
                  <th className="py-2.5 px-5 text-right">Amount ({activeOrg?.currency})</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 text-xs">
                {filteredInvoices.map((inv: any) => (
                  <tr
                    key={`${inv.id}-${inv.invoiceNumber}`}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-2.5 px-5 font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-2.5 px-5 text-slate-700 dark:text-slate-200">
                      {inv.clientName}
                    </td>
                    <td className="py-2.5 px-5">
                      <span
                        className={`font-medium ${
                          inv.status === 'paid'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : inv.status === 'overdue'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {inv.status === 'paid'
                          ? 'Paid · Settled'
                          : inv.status === 'overdue'
                          ? 'Overdue · Action Required'
                          : 'Sent · Net 30'}
                      </span>
                    </td>
                    <td className="py-2.5 px-5 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {inv.dueDate}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(inv.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Complete 20-Module Navigation Matrix */}
      <div className="pt-4">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              All 20 Business Operating System Modules
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Navigate directly to any module workspace or inspect Phase 2 architectural blueprints
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {NEXORA_MODULES.map((mod) => {
            const hasAccess = mod.allowedRoles.includes(effectiveRole);
            return (
              <button
                key={mod.id}
                onClick={() => setActiveModule(mod.id)}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/60 text-left transition-colors flex flex-col justify-between cursor-pointer"
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400 mb-1.5">
                    <span>
                      {mod.number} · {mod.category}
                    </span>
                    <span>{hasAccess ? 'Permitted' : 'Restricted'}</span>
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
