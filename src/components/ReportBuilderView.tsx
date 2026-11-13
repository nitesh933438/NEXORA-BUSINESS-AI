import React, { useState } from 'react';
import { 
  FileSpreadsheet, Download, Save, Plus, 
  Search, Filter, Table, PieChart, BarChart3, 
  Trash2, Copy, ExternalLink 
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { auth } from '../lib/firebase.ts';

const REPORT_CATEGORIES = [
  { id: 'financial', label: 'Financial & P&L', icon: BarChart3 },
  { id: 'sales', label: 'Sales & Revenue', icon: PieChart },
  { id: 'inventory', label: 'Inventory & Stock', icon: Table },
  { id: 'hr', label: 'Human Resources', icon: FileSpreadsheet },
];

export const ReportBuilderView: React.FC = () => {
  const { activeOrg, bundle } = useWorkspace();
  const [activeTab, setActiveTab] = useState('financial');
  const [isSaving, setIsSaving] = useState(false);
  const [reportName, setReportName] = useState('New Custom Report');
  const [savedReports, setSavedReports] = useState<any[]>(bundle?.savedReports || []);

  const handleSaveReport = async () => {
    if (!activeOrg || isSaving) return;
    setIsSaving(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const config = {
        category: activeTab,
        columns: ['date', 'amount', 'status'],
        filters: {}
      };
      const res = await fetch(`/api/organizations/${activeOrg.id}/reports/saved`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: reportName,
          category: activeTab,
          config
        })
      });
      const data = await res.json();
      if (res.ok) {
        setSavedReports(prev => [data.report, ...prev]);
        setReportName('New Custom Report');
      }
    } catch (err) {
      console.error('Failed to save report', err);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Report Builder</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Design and export custom business intelligence reports</p>
        </div>
        <div className="flex items-center gap-3">
          <input 
            type="text"
            value={reportName}
            onChange={e => setReportName(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
          />
          <button 
            onClick={handleSaveReport}
            disabled={isSaving}
            className="flex items-center gap-2 px-4 py-1.5 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Saving...' : 'Save Report'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Config Sidebar */}
        <div className="lg:col-span-3 space-y-6">
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-4">Report Categories</h3>
            <div className="space-y-1">
              {REPORT_CATEGORIES.map(cat => (
                <button
                  key={cat.id}
                  onClick={() => setActiveTab(cat.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                    activeTab === cat.id
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <cat.icon className="w-4 h-4" />
                  <span>{cat.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-4">Saved Reports</h3>
            <div className="space-y-2">
              {savedReports.length === 0 ? (
                <p className="text-[11px] text-slate-500 italic">No saved reports yet</p>
              ) : (
                savedReports.map(report => (
                  <div key={report.id} className="flex items-center justify-between group">
                    <button className="text-[11px] text-slate-600 dark:text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 truncate">
                      {report.name}
                    </button>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button className="p-1 hover:text-red-500"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Report Preview */}
        <div className="lg:col-span-9 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50">
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-slate-400" />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">Date Range: Last 30 Days</span>
              </div>
              <div className="h-4 w-px bg-slate-200 dark:border-slate-800"></div>
              <div className="flex items-center gap-2">
                <Search className="w-4 h-4 text-slate-400" />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">Export as: PDF / CSV</span>
              </div>
            </div>
            <button className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors">
              <Download className="w-4 h-4" />
              <span>Download</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
                  <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Date</th>
                  <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Reference</th>
                  <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Category</th>
                  <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {activeTab === 'financial' && (bundle?.invoices || []).slice(0, 10).map((inv: any) => (
                  <tr key={inv.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="px-6 py-3.5 text-xs text-slate-600 dark:text-slate-400 font-mono">
                      {new Date(inv.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-6 py-3.5 text-xs font-medium text-slate-900 dark:text-white">
                      {inv.invoiceNumber}
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-500">Sales Invoice</td>
                    <td className="px-6 py-3.5">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium uppercase ${
                        inv.status === 'paid' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'
                      }`}>
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-xs font-semibold text-slate-900 dark:text-white text-right">
                      {inv.totalAmount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-6 py-8 flex flex-col items-center justify-center text-center">
            <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-4 text-slate-400">
              <BarChart3 className="w-8 h-8" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Custom Reporting Data</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              Use the sidebar to change categories. This preview shows a live sampling of your isolated PostgreSQL workspace data.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
