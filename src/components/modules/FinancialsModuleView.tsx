import React, { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  BarChart3,
  Calendar,
  CreditCard,
  Download,
  Filter,
  List,
  MoreVertical,
  Plus,
  Receipt,
  Search,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type SubTab = 'transactions' | 'reports' | 'budgets';

export const FinancialsModuleView: React.FC = () => {
  const { bundle, activeOrg, apiRequest, formatCurrency } = useWorkspace();
  
  const [activeTab, setActiveTab] = useState<SubTab>('transactions');
  const [txType, setTxType] = useState<'all' | 'income' | 'expense'>('all');
  
  const incomes = bundle?.incomes || [];
  const expenses = bundle?.expenses || [];
  const payments = bundle?.payments || [];
  
  const totalRevenue = useMemo(() => incomes.reduce((acc: number, i: any) => acc + Number(i.amount || 0), 0), [incomes]);
  const totalExpense = useMemo(() => expenses.reduce((acc: number, e: any) => acc + Number(e.amount || 0), 0), [expenses]);
  const netProfit = totalRevenue - totalExpense;

  const combinedTransactions = useMemo(() => {
    const list: any[] = [
      ...incomes.map((i: any) => ({ ...i, type: 'income', date: i.incomeDate || i.createdAt })),
      ...expenses.map((e: any) => ({ ...e, type: 'expense', date: e.expenseDate || e.createdAt })),
    ];
    return list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [incomes, expenses]);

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
            Monitor business cash flow, approve expense vouchers, and generate real-time profit & loss statements.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer shadow-lg shadow-violet-600/20">
            <Plus className="w-3.5 h-3.5" />
            <span>Record Transaction</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="nx-surface p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-emerald-500/10 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <ArrowUpCircle className="w-5 h-5" />
             </div>
             <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Total Income</div>
          <div className="text-xl font-display font-bold text-slate-900 dark:text-white mt-1">{formatCurrency(totalRevenue)}</div>
        </div>

        <div className="nx-surface p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400">
                <ArrowDownCircle className="w-5 h-5" />
             </div>
             <div className="text-[10px] font-bold text-rose-500 bg-rose-500/10 px-1.5 py-0.5 rounded">-12%</div>
          </div>
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Total Expenses</div>
          <div className="text-xl font-display font-bold text-slate-900 dark:text-white mt-1">{formatCurrency(totalExpense)}</div>
        </div>

        <div className="p-5 rounded-2xl bg-violet-600 shadow-xl shadow-violet-600/20 text-white">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center">
                <BarChart3 className="w-5 h-5" />
             </div>
          </div>
          <div className="text-[11px] font-bold text-violet-100 uppercase tracking-wider">Net Profit / Burn</div>
          <div className="text-xl font-display font-bold mt-1">{formatCurrency(netProfit)}</div>
        </div>

        <div className="nx-surface p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between mb-3">
             <div className="w-8 h-8 rounded-lg bg-blue-500/10 flex items-center justify-center text-blue-600 dark:text-blue-400">
                <Receipt className="w-5 h-5" />
             </div>
          </div>
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Pending Approvals</div>
          <div className="text-xl font-display font-bold text-slate-900 dark:text-white mt-1">
            {expenses.filter((e: any) => e.status === 'pending').length} Vouchers
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'transactions', label: 'Cash Flow Ledger', icon: List },
          { id: 'reports', label: 'Financial Reports', icon: BarChart3 },
          { id: 'budgets', label: 'Budgeting', icon: CreditCard },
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

      {/* Ledger Table */}
      {activeTab === 'transactions' && (
        <div className="space-y-4">
           <div className="flex flex-wrap items-center gap-3">
              <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-lg border border-slate-200 dark:border-slate-800">
                <button onClick={() => setTxType('all')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${txType === 'all' ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm' : 'text-slate-500'}`}>ALL</button>
                <button onClick={() => setTxType('income')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${txType === 'income' ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-500'}`}>INCOME</button>
                <button onClick={() => setTxType('expense')} className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${txType === 'expense' ? 'bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 shadow-sm' : 'text-slate-500'}`}>EXPENSE</button>
              </div>
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input type="text" aria-label="Search transactions" placeholder="Search by vendor, category..." className="nx-input w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white" />
              </div>
           </div>

           <div className="nx-surface bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
             <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-5">Category / Ref</th>
                    <th className="py-3 px-5">Vendor / Source</th>
                    <th className="py-3 px-5">Status</th>
                    <th className="py-3 px-5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {combinedTransactions.filter(tx => txType === 'all' || tx.type === txType).length === 0 ? (
                    <tr><td colSpan={5} className="py-12 text-center text-slate-500 italic">No financial records found.</td></tr>
                  ) : (
                    combinedTransactions.filter(tx => txType === 'all' || tx.type === txType).map((tx: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-3 px-5 text-slate-500 font-mono">{tx.date}</td>
                        <td className="py-3 px-5">
                          <div className="font-bold text-slate-900 dark:text-white">{tx.category}</div>
                          <div className="text-[10px] text-slate-400 uppercase tracking-tighter">#{tx.id}</div>
                        </td>
                        <td className="py-3 px-5 text-slate-700 dark:text-slate-300">{tx.vendor || tx.sourceName}</td>
                        <td className="py-3 px-5">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            tx.status === 'paid' || tx.status === 'approved' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'
                          }`}>{tx.status}</span>
                        </td>
                        <td className={`py-3 px-5 text-right font-bold font-mono ${tx.type === 'income' ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {tx.type === 'income' ? '+' : '-'}{formatCurrency(tx.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
             </table>
           </div>
        </div>
      )}
    </div>
  );
};
