import React from 'react';
import { 
  Lightbulb, AlertCircle, ArrowRight, 
  TrendingUp, TrendingDown, Package, 
  DollarSign, Clock, CheckCircle2 
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';

export const InsightsModuleView: React.FC = () => {
  const { bundle, activeOrg } = useWorkspace();
  const insights = bundle?.businessInsights || [];

  const getIcon = (type: string) => {
    switch (type) {
      case 'financial': return DollarSign;
      case 'inventory': return Package;
      case 'sales': return TrendingUp;
      default: return Lightbulb;
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'text-red-600 bg-red-500/10 border-red-500/20';
      case 'high': return 'text-amber-600 bg-amber-500/10 border-amber-500/20';
      default: return 'text-blue-600 bg-blue-500/10 border-blue-500/20';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">AI Business Insights</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Automated pattern detection and operational recommendations</p>
        </div>
        <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
          <CheckCircle2 className="w-4 h-4" />
          <span>Real-time Monitoring Active</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {insights.length === 0 ? (
          <div className="col-span-full py-20 flex flex-col items-center justify-center text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
            <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-4">
              <Lightbulb className="w-8 h-8 text-slate-400" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Gathering Insights...</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-xs px-6">
              Our AI engine is currently analyzing your workspace records to detect patterns. Check back soon for automated recommendations.
            </p>
          </div>
        ) : (
          insights.map((insight: any) => {
            const Icon = getIcon(insight.type);
            return (
              <div key={insight.id} className="group relative flex flex-col p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl hover:border-violet-500/50 transition-all shadow-sm hover:shadow-md">
                <div className="flex items-center justify-between mb-4">
                  <div className="p-2.5 rounded-xl bg-violet-600/10 text-violet-600">
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${getSeverityColor(insight.severity)}`}>
                    {insight.severity}
                  </span>
                </div>

                <h3 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-violet-600 transition-colors">
                  {insight.title}
                </h3>
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {insight.description}
                </p>

                {insight.metricsJson && (
                  <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap gap-3">
                      {Object.entries(JSON.parse(insight.metricsJson)).map(([key, val]: any) => (
                        <div key={key} className="flex flex-col">
                          <span className="text-[10px] text-slate-500 uppercase">{key}</span>
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{val}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <button className="mt-6 flex items-center gap-2 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:gap-3 transition-all">
                  <span>{insight.suggestedAction || 'View Details'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            );
          })
        )}

        {/* Dynamic Context Insights (Generated if no DB records yet for sample feel) */}
        {insights.length < 3 && (
          <div className="flex flex-col p-6 bg-slate-50 dark:bg-slate-900/30 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-400 mb-3">
              <Clock className="w-4 h-4" />
              <span>Pending Analysis</span>
            </div>
            <div className="h-4 w-3/4 bg-slate-200 dark:bg-slate-800 rounded mb-2"></div>
            <div className="h-3 w-full bg-slate-100 dark:bg-slate-800/50 rounded mb-1"></div>
            <div className="h-3 w-5/6 bg-slate-100 dark:bg-slate-800/50 rounded mb-4"></div>
            <div className="h-8 w-24 bg-slate-200 dark:bg-slate-800 rounded"></div>
          </div>
        )}
      </div>
    </div>
  );
};
