import React, { useState } from 'react';
import { 
  Mail, Layout, Code, Eye, Save, 
  Trash2, Plus, Copy, FileText, Settings
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

export const EmailTemplatesView: React.FC = () => {
  const { activeOrg } = useWorkspace();
  const [activeTab, setActiveTab] = useState<'visual' | 'code'>('visual');

  const TEMPLATES = [
    { id: 1, name: 'Welcome Onboarding', category: 'transactional', lastModified: '2026-11-10' },
    { id: 2, name: 'Invoice Due Reminder', category: 'financial', lastModified: '2026-11-08' },
    { id: 3, name: 'Holiday Special Offer', category: 'marketing', lastModified: '2026-11-05' },
    { id: 4, name: 'Account Password Reset', category: 'security', lastModified: '2026-10-25' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Email Templates</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Manage branded transactional and campaign communications</p>
        </div>
        <button disabled title="Template persistence is not connected yet" className="flex items-center gap-2 px-4 py-2 bg-slate-400 text-white text-xs font-semibold rounded-lg cursor-not-allowed opacity-70">
          <Plus className="w-4 h-4" />
          <span>New Template</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar: Template List */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 flex items-center justify-between">
              <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Workspace Templates</h3>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-violet-100 dark:bg-violet-900/30 text-violet-600 dark:text-violet-400">{TEMPLATES.length}</span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {TEMPLATES.map(t => (
                <button key={t.id} disabled title="Template records are illustrative placeholders, not saved workspace data" className="w-full p-4 flex items-start gap-3 text-left group cursor-not-allowed opacity-70">
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800 text-slate-400 group-hover:bg-violet-600/10 group-hover:text-violet-600 transition-colors">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">{t.name}</h4>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] text-slate-400 uppercase font-mono">{t.category}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-[10px] text-slate-400">{t.lastModified}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 bg-violet-600 rounded-xl text-white shadow-lg shadow-violet-600/20">
            <div className="flex items-center gap-3 mb-3">
              <Settings className="w-5 h-5 opacity-80" />
              <h3 className="text-sm font-bold">Global Branding</h3>
            </div>
            <p className="text-xs text-violet-100 leading-relaxed mb-4">Set your workspace logo, primary colors, and footer links once to apply across all templates.</p>
            <button disabled title="Branding settings are not connected yet" className="w-full py-2 bg-white/10 text-white/70 text-[11px] font-bold rounded-lg border border-white/20 cursor-not-allowed">
              Configure Branding
            </button>
          </div>
        </div>

        {/* Editor Placeholder */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm flex flex-col min-h-[500px]">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              <button disabled
                onClick={() => setActiveTab('visual')}
                className={`flex items-center gap-2 px-3 py-1.5 text-[10px] font-bold rounded-md transition-all ${activeTab === 'visual' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <Layout className="w-3.5 h-3.5" />
                Visual Designer
              </button>
              <button disabled
                onClick={() => setActiveTab('code')}
                className={`flex items-center gap-2 px-3 py-1.5 text-[10px] font-bold rounded-md transition-all ${activeTab === 'code' ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <Code className="w-3.5 h-3.5" />
                HTML Editor
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button disabled title="Preview is unavailable until the editor is implemented" className="p-2 text-slate-300 cursor-not-allowed"><Eye className="w-4 h-4" /></button>
              <button disabled title="Copy is unavailable until the editor is implemented" className="p-2 text-slate-300 cursor-not-allowed"><Copy className="w-4 h-4" /></button>
              <button disabled title="Saving is unavailable until template persistence is implemented" className="flex items-center gap-2 px-3 py-1.5 bg-slate-400 text-white text-[11px] font-bold rounded-lg cursor-not-allowed">
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
            <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">Template editor and email delivery are not connected in this release. No template changes can be saved.</div>
            <div className="w-20 h-20 rounded-full bg-slate-50 dark:bg-slate-800 flex items-center justify-center mb-4 border border-slate-100 dark:border-slate-700">
              <Mail className="w-10 h-10 text-slate-300" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Editor Not Available</h3>
            <p className="text-xs text-slate-500 mt-2 max-w-sm leading-relaxed">
              The template editor, asset storage, and email delivery workflow have not been implemented yet.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
