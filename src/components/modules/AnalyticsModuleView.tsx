import React, { useState } from 'react';
import { BarChart3, PieChart, Lightbulb, FileSpreadsheet } from 'lucide-react';
import { AnalyticsDashboardView } from '../AnalyticsDashboardView.tsx';
import { ReportBuilderView } from '../ReportBuilderView.tsx';
import { InsightsModuleView } from '../InsightsModuleView.tsx';

type TabId = 'dashboard' | 'reports' | 'insights';

export const AnalyticsModuleView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');

  const TABS = [
    { id: 'dashboard', label: 'Overview', icon: BarChart3 },
    { id: 'reports', label: 'Report Builder', icon: FileSpreadsheet },
    { id: 'insights', label: 'AI Insights', icon: Lightbulb },
  ];

  return (
    <div className="space-y-6">
      <div className="flex border-b border-slate-200 dark:border-slate-800">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as TabId)}
            className={`flex items-center gap-2 px-6 py-3 text-xs font-bold transition-all border-b-2 ${
              activeTab === tab.id
                ? 'border-violet-600 text-violet-600'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <tab.icon className="w-4 h-4" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="mt-6">
        {activeTab === 'dashboard' && <AnalyticsDashboardView />}
        {activeTab === 'reports' && <ReportBuilderView />}
        {activeTab === 'insights' && <InsightsModuleView />}
      </div>
    </div>
  );
};
