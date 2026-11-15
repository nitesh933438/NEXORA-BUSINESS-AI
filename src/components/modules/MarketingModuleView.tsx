import React, { useState, useEffect } from 'react';
import { 
  Megaphone, Users, Calendar, BarChart3, Plus, 
  Search, Filter, MoreVertical, Play, Pause, 
  Copy, Trash2, Mail, MessageSquare, Send 
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type TabId = 'campaigns' | 'segments' | 'calendar' | 'analytics';

export const MarketingModuleView: React.FC<{ onOpenQuickRecord: (type: string) => void }> = ({ onOpenQuickRecord }) => {
  const { activeOrg, apiRequest, formatCurrency } = useWorkspace();
  const [activeTab, setActiveTab] = useState<TabId>('campaigns');
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [segments, setSegments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (activeOrg) {
      fetchData();
    }
  }, [activeOrg]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [campRes, segRes] = await Promise.all([
        apiRequest(`/organizations/${activeOrg?.id}/campaigns`),
        apiRequest(`/organizations/${activeOrg?.id}/segments`)
      ]);
      setCampaigns(campRes.campaigns || []);
      setSegments(segRes.segments || []);
    } catch (err) {
      console.error('Failed to fetch marketing data', err);
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'running': return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20';
      case 'scheduled': return 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20';
      case 'paused': return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20';
      case 'completed': return 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20';
      default: return 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Marketing & Campaigns</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Multi-channel engagement and audience segmentation</p>
        </div>
        <div className="flex items-center gap-2">
          <button 
            type="button"
            onClick={() => onOpenQuickRecord('campaign')}
            className="min-h-[44px] sm:min-h-[38px] flex items-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create Campaign</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div role="tablist" aria-label="Marketing sections" className="flex border-b border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full">
        {[
          { id: 'campaigns', label: 'Campaign Manager', icon: Megaphone },
          { id: 'segments', label: 'Audience Segments', icon: Users },
          { id: 'calendar', label: 'Campaign Calendar', icon: Calendar },
          { id: 'analytics', label: 'Marketing Analytics', icon: BarChart3 },
        ].map(tab => (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            key={tab.id}
            onClick={() => setActiveTab(tab.id as TabId)}
            className={`min-h-[44px] flex items-center gap-2 px-3.5 sm:px-6 py-2.5 text-xs font-bold transition-all border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'border-violet-600 text-violet-600 dark:text-violet-400'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            <tab.icon className="w-4 h-4 shrink-0" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="mt-6">
        {activeTab === 'campaigns' && (
          <div className="grid grid-cols-1 gap-4">
            {loading ? (
              <div className="py-12 flex justify-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-violet-600"></div>
              </div>
            ) : campaigns.length === 0 ? (
              <div className="py-20 flex flex-col items-center justify-center text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
                <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-4">
                  <Megaphone className="w-8 h-8 text-slate-400" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">No campaigns found</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  Create your first multi-channel campaign to reach your customers.
                </p>
              </div>
            ) : (
              campaigns.map(camp => (
                <div key={camp.id} className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl hover:border-violet-500/30 transition-all flex items-center justify-between group shadow-sm">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-400 group-hover:bg-violet-600/10 group-hover:text-violet-600 transition-colors">
                      {camp.channel === 'email' ? <Mail className="w-5 h-5" /> : <MessageSquare className="w-5 h-5" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">{camp.name}</h3>
                        <span className={`px-2 py-0.5 rounded-[4px] text-[10px] font-bold uppercase border ${getStatusColor(camp.status)}`}>
                          {camp.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500">
                        <span className="capitalize">{camp.channel} · {camp.objective || 'N/A'}</span>
                        <span aria-hidden="true">•</span>
                        <span>Budget: {formatCurrency(camp.budget)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-6 text-right">
                    <div className="hidden md:flex flex-col">
                      <span className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">Conversions</span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">{camp.conversions || 0}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button className="p-2 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg text-slate-400 hover:text-slate-900 transition-colors">
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'segments' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Audience Segments</h2>
              <button 
                onClick={() => onOpenQuickRecord('segment')}
                className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-[11px] font-bold rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Segment</span>
              </button>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {segments.map(seg => (
                <div key={seg.id} className="p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">{seg.name}</h3>
                    <Users className="w-4 h-4 text-slate-400" />
                  </div>
                  <p className="text-[11px] text-slate-500 mb-4 line-clamp-2">{seg.description || 'No description provided'}</p>
                  <div className="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-col">
                      <span className="text-[10px] text-slate-400 uppercase">Estimated Size</span>
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{seg.estimatedSize} contacts</span>
                    </div>
                    <button className="text-[11px] font-bold text-violet-600 hover:text-violet-500">Edit Filters</button>
                  </div>
                </div>
              ))}
              
              {segments.length === 0 && !loading && (
                <div className="col-span-full py-12 flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-slate-400">
                  <Users className="w-8 h-8 mb-2 opacity-50" />
                  <span className="text-xs font-medium">No segments saved yet</span>
                </div>
              )}
            </div>
          </div>
        )}

        {(activeTab === 'calendar' || activeTab === 'analytics') && (
          <div className="py-20 flex flex-col items-center justify-center text-center bg-slate-50/50 dark:bg-slate-900/30 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl">
            <div className="p-4 rounded-full bg-violet-600/10 text-violet-600 mb-4">
              <Calendar className="w-8 h-8" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Scheduled for Phase 6 Extension</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-sm px-6 leading-relaxed">
              The {activeTab} view is being initialized with live PostgreSQL data connectors.
              Full interactive rendering will be active once initial campaign execution logs are populated.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
