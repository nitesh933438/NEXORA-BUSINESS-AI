import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  DollarSign,
  Lightbulb,
  Package,
  TrendingUp,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { ModuleId } from '../types/nexora.ts';
import { BadgeTone } from '../lib/uiComponents.ts';
import {
  Button,
  Card,
  EmptyState,
  SkeletonLoader,
  StatusBadge,
} from './ui/index.ts';

export const InsightsModuleView: React.FC = () => {
  const { bundle, loading, setActiveModule } = useWorkspace();
  const insights = bundle?.businessInsights || [];

  const getIcon = (type: string) => {
    switch (type) {
      case 'financial':
        return DollarSign;
      case 'inventory':
        return Package;
      case 'sales':
        return TrendingUp;
      default:
        return Lightbulb;
    }
  };

  const getSeverityTone = (severity: string): BadgeTone => {
    switch (severity) {
      case 'critical':
        return 'error';
      case 'high':
        return 'warning';
      default:
        return 'info';
    }
  };

  const getTargetModule = (type: string): ModuleId => {
    switch (type) {
      case 'financial':
        return 'quotations-invoices';
      case 'inventory':
        return 'products-inventory';
      case 'sales':
        return 'leads';
      default:
        return 'analytics-reports';
    }
  };

  const parseMetrics = (raw: unknown): Record<string, string | number> | null => {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Business Insights">
        <SkeletonLoader rows={3} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Business Intelligence Insights
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Automated pattern detection and operational recommendations grounded in live workspace records
          </p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 self-start sm:self-auto">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Real-time Monitoring Active</span>
        </div>
      </div>

      {insights.length === 0 ? (
        <EmptyState
          icon={<Lightbulb className="w-5 h-5" />}
          title="No Automated Insights Generated Yet"
          description="As you record invoices, inventory movements, and pipeline leads in PostgreSQL, threshold alerts and operational recommendations will appear here."
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setActiveModule('overview')}
            >
              Return to Executive Overview
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {insights.map((insight: any) => {
            const Icon = getIcon(insight.type);
            const metrics = parseMetrics(insight.metricsJson);
            const targetModule = getTargetModule(insight.type);

            return (
              <Card
                key={insight.id}
                className="flex flex-col justify-between hover:border-violet-500/50 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <div className="p-2.5 rounded-xl bg-violet-600/10 text-violet-600 dark:text-violet-400">
                      <Icon className="w-5 h-5" />
                    </div>
                    <StatusBadge tone={getSeverityTone(insight.severity)}>
                      {insight.severity || 'info'}
                    </StatusBadge>
                  </div>

                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    {insight.title}
                  </h3>
                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {insight.description}
                  </p>

                  {metrics && Object.keys(metrics).length > 0 && (
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex flex-wrap gap-4">
                        {Object.entries(metrics).map(([key, val]) => (
                          <div key={key} className="flex flex-col">
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              {key}
                            </span>
                            <span className="text-xs font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                              {String(val)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-5 mt-4 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setActiveModule(targetModule)}
                    className="inline-flex items-center gap-2 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                  >
                    <span>{insight.suggestedAction || 'Inspect Module'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
