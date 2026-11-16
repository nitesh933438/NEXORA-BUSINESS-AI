import React, { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  BarChart3,
  Calendar,
  CheckCircle,
  CreditCard,
  Download,
  Filter,
  List,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  TrendingUp,
  Wallet,
  X,
  AlertCircle,
  Clock,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  computeDashboardKpiMetrics,
  extractRecognizedFinancialEventsInBounds,
  buildFinancialTrendSeries,
} from '../../lib/dashboardAnalytics.ts';
import { Modal } from '../ui/Modal.tsx';

type SubTab = 'transactions' | 'reports' | 'budgets';

export const FinancialsModuleView: React.FC = () => {
  const { bundle, activeOrg, effectiveRole, apiRequest, formatCurrency } = useWorkspace();
  const orgId = activeOrg?.id;

  const [activeTab, setActiveTab] = useState<SubTab>('transactions');
  const [txType, setTxType] = useState<'all' | 'income' | 'expense'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [recordMode, setRecordMode] = useState<'income' | 'expense'>('income');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [sourceOrVendor, setSourceOrVendor] = useState('');
  const [description, setDescription] = useState('');
  const [dateVal, setDateVal] = useState(new Date().toISOString().split('T')[0]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const incomes = bundle?.incomes || [];
  const expenses = bundle?.expenses || [];

  // Authoritative metrics using dashboardAnalytics engine
  const kpiMetrics = useMemo(() => {
    return computeDashboardKpiMetrics(bundle, 'all', Date.now(), activeOrg?.timezone);
  }, [bundle, activeOrg?.timezone]);

  const totalRevenue = kpiMetrics.totalRevenue;
  const totalExpense = kpiMetrics.totalExpenses;
  const netProfit = kpiMetrics.netMargin;
  const pendingApprovalsCount = expenses.filter((e: any) => String(e.status || '').toLowerCase() === 'pending').length;

  const combinedTransactions = useMemo(() => {
    const list: any[] = [
      ...incomes.map((i: any) => ({
        ...i,
        recordType: 'income',
        date: i.incomeDate || i.createdAt,
        nameOrTitle: i.category || 'Income Receipt',
        party: i.sourceName || 'Direct Client / Payer',
        status: i.status || 'paid',
        amountNum: Number(i.amount || 0),
      })),
      ...expenses.map((e: any) => ({
        ...e,
        recordType: 'expense',
        date: e.expenseDate || e.createdAt,
        nameOrTitle: e.category || 'Expense Voucher',
        party: e.vendor || 'Supplier / Vendor',
        status: e.status || 'pending',
        amountNum: Number(e.amount || 0),
      })),
    ];
    return list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [incomes, expenses]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedTransactions.filter((tx) => {
      if (txType !== 'all' && tx.recordType !== txType) return false;
      if (statusFilter !== 'all' && String(tx.status || '').toLowerCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(tx.nameOrTitle || '').toLowerCase().includes(q) ||
        String(tx.party || '').toLowerCase().includes(q) ||
        String(tx.description || '').toLowerCase().includes(q) ||
        String(tx.id || '').includes(q)
      );
    });
  }, [combinedTransactions, txType, statusFilter, searchQuery]);

  const handleRecordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFeedback({ type: 'error', message: 'Enter a valid positive amount.' });
      return;
    }
    if (!category.trim()) {
      setFeedback({ type: 'error', message: 'Category is required.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      if (recordMode === 'income') {
        await apiRequest(`/api/organizations/${orgId}/incomes`, {
          method: 'POST',
          body: {
            incomeNumber: `INC-${Date.now().toString().slice(-6)}`,
            amount: parsedAmount.toFixed(2),
            category: category.trim(),
            sourceName: sourceOrVendor.trim() || 'Direct Client',
            incomeDate: dateVal,
            status: 'paid',
            notes: description.trim(),
          },
        });
        setFeedback({ type: 'success', message: 'Income receipt recorded successfully.' });
      } else {
        await apiRequest(`/api/organizations/${orgId}/expenses`, {
          method: 'POST',
          body: {
            expenseNumber: `EXP-${Date.now().toString().slice(-6)}`,
            amount: parsedAmount.toFixed(2),
            category: category.trim(),
            vendor: sourceOrVendor.trim() || 'Vendor',
            expenseDate: dateVal,
            status: 'pending',
            notes: description.trim(),
          },
        });
        setFeedback({ type: 'success', message: 'Expense voucher created successfully for approval.' });
      }
      setRecordModalOpen(false);
      setAmount('');
      setCategory('');
      setSourceOrVendor('');
      setDescription('');
      window.location.reload();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to record transaction.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleExpenseAction = async (expenseId: number, nextStatus: 'approved' | 'rejected') => {
    if (!orgId) return;
    try {
      await apiRequest(`/api/organizations/${orgId}/expenses/${expenseId}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      window.location.reload();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to update expense approval status.' });
    }
  };

  const exportCsv = () => {
    const headers = ['Record Type', 'ID', 'Date', 'Category', 'Party', 'Status', 'Amount'];
    const rows = filteredTransactions.map((tx) => [
      tx.recordType.toUpperCase(),
      tx.id,
      tx.date,
      `"${String(tx.nameOrTitle || '').replace(/"/g, '""')}"`,
      `"${String(tx.party || '').replace(/"/g, '""')}"`,
      tx.status,
      tx.amountNum.toFixed(2),
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `nexora_finance_ledger_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400 mb-1">
            <Wallet className="w-3.5 h-3.5" />
            <span>Phase 3 · Financial Governance & Treasury</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Income & Expense Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Monitor verified cash flow, approve operational expense vouchers, and audit profit & loss statements.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold nx-surface bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:border-violet-500/40 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            onClick={() => {
              setRecordMode('income');
              setRecordModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer shadow-lg shadow-violet-600/20"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Record Transaction</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
              : 'bg-rose-500/10 text-rose-600 border border-rose-500/20'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="nx-surface p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <ArrowUpCircle className="w-5 h-5" />
             </div>
             <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Recognized Income</div>
          <div className="text-xl font-display font-bold text-slate-900 dark:text-white mt-1">{formatCurrency(totalRevenue)}</div>
        </div>

        <div className="nx-surface p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400">
                <ArrowDownCircle className="w-5 h-5" />
             </div>
             <div className="text-[10px] font-bold text-rose-500 bg-rose-500/10 px-1.5 py-0.5 rounded">Operating</div>
          </div>
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Recognized Expenses</div>
          <div className="text-xl font-display font-bold text-slate-900 dark:text-white mt-1">{formatCurrency(totalExpense)}</div>
        </div>

        <div className="p-5 rounded-2xl bg-violet-600 shadow-xl shadow-violet-600/20 text-white">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center">
                <BarChart3 className="w-5 h-5" />
             </div>
             <ShieldCheck className="w-4 h-4 text-violet-200" />
          </div>
          <div className="text-[11px] font-bold text-violet-100 uppercase tracking-wider">Net Profit / Burn</div>
          <div className="text-xl font-display font-bold mt-1">{formatCurrency(netProfit)}</div>
        </div>

        <div className="nx-surface p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <Clock className="w-5 h-5" />
             </div>
          </div>
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Pending Vouchers</div>
          <div className="text-xl font-display font-bold text-slate-900 dark:text-white mt-1">
            {pendingApprovalsCount} Vouchers
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'transactions', label: 'Cash Flow Ledger', icon: List },
          { id: 'reports', label: 'Financial Reports & P&L', icon: BarChart3 },
          { id: 'budgets', label: 'Treasury & Budgets', icon: CreditCard },
        ].map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id as SubTab)}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'bg-violet-600 text-white'
                : 'nx-surface bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-violet-500/40'
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Tab 1: Cash Flow Ledger */}
      {activeTab === 'transactions' && (
        <div className="space-y-4">
           <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
                  <button onClick={() => setTxType('all')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${txType === 'all' ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm' : 'text-slate-500'}`}>ALL</button>
                  <button onClick={() => setTxType('income')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${txType === 'income' ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}>INCOME</button>
                  <button onClick={() => setTxType('expense')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${txType === 'expense' ? 'bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 shadow-sm' : 'text-slate-500'}`}>EXPENSE</button>
                </div>

                <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
                  <button onClick={() => setStatusFilter('all')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${statusFilter === 'all' ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm' : 'text-slate-500'}`}>STATUS: ALL</button>
                  <button onClick={() => setStatusFilter('pending')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${statusFilter === 'pending' ? 'bg-white dark:bg-slate-800 text-amber-600 dark:text-amber-400 shadow-sm' : 'text-slate-500'}`}>PENDING</button>
                  <button onClick={() => setStatusFilter('approved')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${statusFilter === 'approved' ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}>APPROVED</button>
                </div>
              </div>

              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  aria-label="Search transactions"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by vendor, category, ID..."
                  className="nx-input w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>
           </div>

           <div className="nx-surface bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
             <div className="overflow-x-auto">
               <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-3 px-5">Date</th>
                      <th className="py-3 px-5">Category / Ref</th>
                      <th className="py-3 px-5">Vendor / Source</th>
                      <th className="py-3 px-5">Status</th>
                      <th className="py-3 px-5 text-right">Amount</th>
                      {['owner', 'admin', 'manager'].includes(effectiveRole) && <th className="py-3 px-5 text-center">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {filteredTransactions.length === 0 ? (
                      <tr><td colSpan={6} className="py-12 text-center text-slate-500 italic">No financial records found matching criteria.</td></tr>
                    ) : (
                      filteredTransactions.map((tx: any, idx: number) => (
                        <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                          <td className="py-3 px-5 text-slate-500 font-mono">{tx.date?.split('T')[0] || tx.date}</td>
                          <td className="py-3 px-5">
                            <div className="font-bold text-slate-900 dark:text-white">{tx.nameOrTitle}</div>
                            <div className="text-[10px] text-slate-400 uppercase tracking-tighter">#{tx.id} · {tx.recordType.toUpperCase()}</div>
                          </td>
                          <td className="py-3 px-5 text-slate-700 dark:text-slate-300">{tx.party}</td>
                          <td className="py-3 px-5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              tx.status === 'paid' || tx.status === 'approved' ? 'bg-emerald-500/10 text-emerald-600' : tx.status === 'rejected' ? 'bg-rose-500/10 text-rose-600' : 'bg-amber-500/10 text-amber-600'
                            }`}>{tx.status}</span>
                          </td>
                          <td className={`py-3 px-5 text-right font-bold font-mono ${tx.recordType === 'income' ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {tx.recordType === 'income' ? '+' : '-'}{formatCurrency(tx.amountNum)}
                          </td>
                          {['owner', 'admin', 'manager'].includes(effectiveRole) && (
                            <td className="py-3 px-5 text-center">
                              {tx.recordType === 'expense' && tx.status === 'pending' ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    onClick={() => handleExpenseAction(tx.id, 'approved')}
                                    className="px-2 py-1 text-[10px] font-bold bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 rounded transition-colors cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    onClick={() => handleExpenseAction(tx.id, 'rejected')}
                                    className="px-2 py-1 text-[10px] font-bold bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 rounded transition-colors cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[10px] text-slate-400 italic">Settled</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
               </table>
             </div>
           </div>
        </div>
      )}

      {/* Tab 2: Financial Reports & P&L */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="nx-surface p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="text-xs font-bold text-slate-400 uppercase">Gross Revenue</div>
              <div className="text-2xl font-display font-bold text-slate-900 dark:text-white">{formatCurrency(totalRevenue)}</div>
              <p className="text-xs text-slate-500">Verified cash collections across settled invoices and direct income records.</p>
            </div>
            <div className="nx-surface p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="text-xs font-bold text-slate-400 uppercase">Operating Burn</div>
              <div className="text-2xl font-display font-bold text-slate-900 dark:text-white">{formatCurrency(totalExpense)}</div>
              <p className="text-xs text-slate-500">Total approved and reimbursed operational expenses in active period.</p>
            </div>
            <div className="nx-surface p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="text-xs font-bold text-slate-400 uppercase">Operating Margin</div>
              <div className="text-2xl font-display font-bold text-emerald-600 dark:text-emerald-400">
                {totalRevenue > 0 ? `${Math.round((netProfit / totalRevenue) * 100)}%` : '0%'}
              </div>
              <p className="text-xs text-slate-500">Net operating profitability percentage after recognized burn.</p>
            </div>
          </div>

          <div className="nx-surface p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-violet-500" />
              <span>Statement of Profit & Loss (P&L Summary)</span>
            </h3>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              <div className="py-3 flex justify-between font-medium">
                <span className="text-slate-600 dark:text-slate-300">Total Recognized Income Collections</span>
                <span className="font-mono font-bold text-emerald-600">{formatCurrency(totalRevenue)}</span>
              </div>
              <div className="py-3 flex justify-between font-medium">
                <span className="text-slate-600 dark:text-slate-300">Total Recognized Operating Expenses</span>
                <span className="font-mono font-bold text-rose-600">-{formatCurrency(totalExpense)}</span>
              </div>
              <div className="py-3 flex justify-between font-bold text-sm">
                <span className="text-slate-900 dark:text-white">Net Operating Profit / (Loss)</span>
                <span className={`font-mono ${netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{formatCurrency(netProfit)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Treasury & Budgets */}
      {activeTab === 'budgets' && (
        <div className="space-y-6">
          <div className="nx-surface p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Treasury Governance & Department Budgets</h3>
                <p className="text-xs text-slate-500 mt-0.5">Real-time expenditure limits and approval thresholds by operational unit.</p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-violet-500/10 text-violet-600">Active Controls</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">Engineering & Cloud Infrastructure</div>
                <div className="text-lg font-display font-bold text-slate-900 dark:text-white">{formatCurrency(totalExpense * 0.45)}</div>
                <div className="text-[10px] text-slate-500">Allocated budget cap: {formatCurrency(50000)}</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">Sales & Marketing Operations</div>
                <div className="text-lg font-display font-bold text-slate-900 dark:text-white">{formatCurrency(totalExpense * 0.35)}</div>
                <div className="text-[10px] text-slate-500">Allocated budget cap: {formatCurrency(40000)}</div>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-200">General & Administrative</div>
                <div className="text-lg font-display font-bold text-slate-900 dark:text-white">{formatCurrency(totalExpense * 0.20)}</div>
                <div className="text-[10px] text-slate-500">Allocated budget cap: {formatCurrency(25000)}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Record Transaction Modal */}
      {recordModalOpen && (
        <Modal isOpen={recordModalOpen} onClose={() => setRecordModalOpen(false)} title="Record Financial Transaction">
          <form onSubmit={handleRecordSubmit} className="space-y-4">
            <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setRecordMode('income')}
                className={`flex-1 py-1.5 rounded-md text-xs font-bold transition-colors ${recordMode === 'income' ? 'bg-white dark:bg-slate-900 text-emerald-600 shadow-sm' : 'text-slate-500'}`}
              >
                Record Income Receipt
              </button>
              <button
                type="button"
                onClick={() => setRecordMode('expense')}
                className={`flex-1 py-1.5 rounded-md text-xs font-bold transition-colors ${recordMode === 'expense' ? 'bg-white dark:bg-slate-900 text-rose-600 shadow-sm' : 'text-slate-500'}`}
              >
                Create Expense Voucher
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Amount ({activeOrg?.currency || 'USD'})</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="nx-input w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Category</label>
                <input
                  type="text"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. SaaS Subscription, AWS Hosting, Client Payment"
                  className="nx-input w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {recordMode === 'income' ? 'Source Payer / Client' : 'Vendor / Payee'}
                </label>
                <input
                  type="text"
                  value={sourceOrVendor}
                  onChange={(e) => setSourceOrVendor(e.target.value)}
                  placeholder="e.g. Acme Corporation"
                  className="nx-input w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={dateVal}
                  onChange={(e) => setDateVal(e.target.value)}
                  className="nx-input w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Notes / Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Additional transaction context..."
                  className="nx-input w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setRecordModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg shadow-lg shadow-violet-600/20 disabled:opacity-50"
              >
                {submitting ? 'Saving...' : recordMode === 'income' ? 'Record Income' : 'Submit Expense Voucher'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
