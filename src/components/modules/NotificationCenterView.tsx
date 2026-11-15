import React, { useState, useEffect } from 'react';
import { 
  Bell, CheckCircle2, AlertCircle, Clock, 
  Trash2, Settings, Mail, MessageSquare, 
  ChevronRight, Filter, Info, CreditCard, 
  Package, Calendar, UserPlus, Zap
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type TabId = 'all' | 'unread' | 'preferences';

export const NotificationCenterView: React.FC = () => {
  const { activeOrg, bundle, apiRequest } = useWorkspace();
  const [activeTab, setActiveTab] = useState<TabId>('all');
  const [notifications, setNotifications] = useState<any[]>(bundle?.notifications || []);
  const [loading, setLoading] = useState(false);

  const getIcon = (title: string) => {
    const t = title.toLowerCase();
    if (t.includes('invoice') || t.includes('payment')) return CreditCard;
    if (t.includes('inventory') || t.includes('stock')) return Package;
    if (t.includes('project') || t.includes('task')) return Zap;
    if (t.includes('team') || t.includes('invite')) return UserPlus;
    if (t.includes('whatsapp') || t.includes('message')) return MessageSquare;
    return Info;
  };

  const markAllRead = async () => {
    try {
      // await apiRequest(`/organizations/${activeOrg?.id}/notifications/read-all`, { method: 'POST' });
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    } catch (err) { console.error(err); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Notification Center</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Unified workspace alerts and system signals</p>
        </div>
        <div className="flex items-center gap-2">
          <button 
            onClick={markAllRead}
            className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:text-violet-500 px-3 py-1.5 rounded-lg hover:bg-violet-600/5 transition-colors"
          >
            Mark all as read
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div role="tablist" aria-label="Notification Center sections" className="flex border-b border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full">
        {[
          { id: 'all', label: 'All Notifications', icon: Bell },
          { id: 'unread', label: 'Unread Only', icon: Clock },
          { id: 'preferences', label: 'Preferences', icon: Settings },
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
        {activeTab !== 'preferences' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm">
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.filter(n => activeTab === 'all' || !n.isRead).length === 0 ? (
                <div className="py-20 flex flex-col items-center justify-center text-center">
                  <div className="w-16 h-16 rounded-full bg-slate-50 dark:bg-slate-800 flex items-center justify-center mb-4 text-slate-300">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">All caught up</h3>
                  <p className="text-xs text-slate-500 mt-1">No new notifications for your attention.</p>
                </div>
              ) : (
                notifications
                  .filter(n => activeTab === 'all' || !n.isRead)
                  .map(n => {
                    const Icon = getIcon(n.title);
                    return (
                      <div key={n.id} className={`p-4 flex items-start gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors group ${!n.isRead ? 'bg-violet-500/[0.02]' : ''}`}>
                        <div className={`p-2.5 rounded-lg shrink-0 ${!n.isRead ? 'bg-violet-600/10 text-violet-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'}`}>
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <h4 className={`text-xs font-bold ${!n.isRead ? 'text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-400'}`}>
                              {n.title}
                            </h4>
                            <span className="text-[10px] text-slate-400 whitespace-nowrap">{new Date(n.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">{n.message}</p>
                        </div>
                        <div className="opacity-0 group-hover:opacity-100 transition-opacity">
                          <button className="p-2 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        )}

        {activeTab === 'preferences' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-6 flex items-center gap-2">
                <Settings className="w-4 h-4 text-violet-600" />
                Notification Channels & Routing
              </h3>
              
              <div className="space-y-6">
                {[
                  { id: 'comm', label: 'Customer Communications', desc: 'WhatsApp messages, Email replies' },
                  { id: 'fin', label: 'Financial Alerts', desc: 'Overdue invoices, Payments received' },
                  { id: 'inv', label: 'Inventory Health', desc: 'Low stock alerts, Restock reminders' },
                  { id: 'ops', label: 'Operational Activity', desc: 'New leads, Project deadlines, Task assignments' },
                ].map(group => (
                  <div key={group.id} className="flex flex-col gap-4">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white">{group.label}</h4>
                      <p className="text-[11px] text-slate-500">{group.desc}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <div className="flex items-center gap-2">
                          <Zap className="w-3.5 h-3.5 text-violet-600" />
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">In-App Signal</span>
                        </div>
                        <div className="w-8 h-4 bg-violet-600 rounded-full relative cursor-pointer">
                          <div className="absolute right-0.5 top-0.5 w-3 h-3 bg-white rounded-full"></div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <div className="flex items-center gap-2">
                          <Mail className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">Email Dispatch</span>
                        </div>
                        <div className="w-8 h-4 bg-slate-200 dark:bg-slate-700 rounded-full relative cursor-pointer">
                          <div className="absolute left-0.5 top-0.5 w-3 h-3 bg-white rounded-full shadow-sm"></div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800">
                <button className="w-full py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-lg transition-colors">
                  Save Preferences
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
