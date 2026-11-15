import React, { useState } from 'react';
import { BarChart3, Lightbulb, FileSpreadsheet } from 'lucide-react';
import { AnalyticsDashboardView } from '../AnalyticsDashboardView.tsx';
import { ReportBuilderView } from '../ReportBuilderView.tsx';
import { InsightsModuleView } from '../InsightsModuleView.tsx';
import { Tabs } from '../ui/index.ts';

type TabId = 'dashboard' | 'reports' | 'insights';

export const AnalyticsModuleView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');

  return (
    <div className="space-y-6 min-w-0">
      <Tabs<TabId>
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Analytics and Reports sections"
        tabs={[
          { id: 'dashboard', label: 'Overview', icon: <BarChart3 className="w-4 h-4" /> },
          {
            id: 'reports',
            label: 'Report Builder',
            icon: <FileSpreadsheet className="w-4 h-4" />,
          },
          { id: 'insights', label: 'AI Insights', icon: <Lightbulb className="w-4 h-4" /> },
        ]}
      />

      <div className="mt-6 min-w-0">
        {activeTab === 'dashboard' && <AnalyticsDashboardView />}
        {activeTab === 'reports' && <ReportBuilderView />}
        {activeTab === 'insights' && <InsightsModuleView />}
      </div>
    </div>
  );
};
