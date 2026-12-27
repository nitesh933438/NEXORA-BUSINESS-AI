import React, { useState } from 'react';
import { BarChart3, Lightbulb, FileSpreadsheet, Landmark, TrendingUp, Cpu } from 'lucide-react';
import { AnalyticsDashboardView } from '../AnalyticsDashboardView.tsx';
import { ReportBuilderView } from '../ReportBuilderView.tsx';
import { InsightsModuleView } from '../InsightsModuleView.tsx';
import { FinancialReportsView } from './FinancialReportsView.tsx';
import { BiAnalyticsDashboardView } from './BiAnalyticsDashboardView.tsx';
import { AdvancedBiDashboardView } from './AdvancedBiDashboardView.tsx';
import { Tabs } from '../ui/index.ts';

type TabId = 'bi-dashboard' | 'advanced-bi' | 'dashboard' | 'financial-reports' | 'reports' | 'insights';

export const AnalyticsModuleView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('bi-dashboard');

  return (
    <div className="space-y-6 min-w-0">
      <Tabs<TabId>
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Analytics and Reports sections"
        tabs={[
          {
            id: 'bi-dashboard',
            label: 'Business Intelligence',
            icon: <TrendingUp className="w-4 h-4" />,
          },
          {
            id: 'advanced-bi',
            label: 'Advanced Intelligence',
            icon: <Cpu className="w-4 h-4" />,
          },
          { id: 'dashboard', label: 'Operational Overview', icon: <BarChart3 className="w-4 h-4" /> },
          {
            id: 'financial-reports',
            label: 'Financial Reports',
            icon: <Landmark className="w-4 h-4" />,
          },
          {
            id: 'reports',
            label: 'Report Builder',
            icon: <FileSpreadsheet className="w-4 h-4" />,
          },
          { id: 'insights', label: 'AI Insights', icon: <Lightbulb className="w-4 h-4" /> },
        ]}
      />

      <div className="mt-6 min-w-0">
        {activeTab === 'bi-dashboard' && <BiAnalyticsDashboardView />}
        {activeTab === 'advanced-bi' && <AdvancedBiDashboardView />}
        {activeTab === 'dashboard' && <AnalyticsDashboardView />}
        {activeTab === 'financial-reports' && <FinancialReportsView />}
        {activeTab === 'reports' && <ReportBuilderView />}
        {activeTab === 'insights' && <InsightsModuleView />}
      </div>
    </div>
  );
};
