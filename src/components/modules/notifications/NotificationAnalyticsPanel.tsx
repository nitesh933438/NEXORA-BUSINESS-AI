import React from 'react';
import { BarChart3, Clock, Layers } from 'lucide-react';
import { Card, CardHeader, StatusBadge } from '../../ui/Card.tsx';
import { EmptyState } from '../../ui/Feedback.tsx';
import {
  formatNotificationRelativeTime,
  NotificationReadStatusBadge,
} from './NotificationHelpers.tsx';
import type {
  NotificationAnalyticsSummary,
  ParsedNotification,
} from '../../../lib/notificationsModule.ts';

interface NotificationAnalyticsPanelProps {
  analytics: NotificationAnalyticsSummary;
  recentNotifications: ParsedNotification[];
  onSelectNotification: (notification: ParsedNotification) => void;
}

export const NotificationAnalyticsPanel: React.FC<NotificationAnalyticsPanelProps> = ({
  analytics,
  recentNotifications,
  onSelectNotification,
}) => {
  if (analytics.total === 0) {
    return (
      <Card>
        <EmptyState
          icon={<BarChart3 className="w-6 h-6" />}
          title="No notification analytics yet"
          description="Category distribution and activity metrics will appear once workspace notifications are recorded for your account."
        />
      </Card>
    );
  }

  const maxDailyTotal = Math.max(1, ...analytics.dailyTrend.map((d) => d.total));

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Category Breakdown */}
        <Card className="lg:col-span-7 space-y-4">
          <CardHeader
            title="Category Breakdown"
            subtitle="Distribution of persisted notifications scoped to your workspace and account."
            icon={<Layers className="w-4 h-4" />}
          />

          <div className="space-y-3.5">
            {analytics.categoryBreakdown.map((row) => (
              <div key={row.category} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {row.label}
                  </span>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
                    <span>{row.total} total</span>
                    <span aria-hidden="true">·</span>
                    <span className={row.unread > 0 ? 'text-violet-600 dark:text-violet-400 font-semibold' : ''}>
                      {row.unread} unread
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{row.percentage}%</span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-violet-600 dark:bg-violet-500 transition-all"
                    style={{ width: `${Math.max(4, row.percentage)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Daily Volume Trend (only when sufficient real timestamps exist) */}
        <Card className="lg:col-span-5 space-y-4">
          <CardHeader
            title="Notification Trend"
            subtitle="Daily notification volume derived strictly from persisted timestamps."
            icon={<BarChart3 className="w-4 h-4" />}
          />

          {!analytics.hasSufficientTrendData ? (
            <div className="py-8 text-center space-y-1.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Insufficient multi-day history for trend chart
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                A daily trend requires notifications across at least two distinct dates. Currently
                all recorded notifications fall within a single date or lack timestamps.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-2">
                {analytics.dailyTrend.map((point) => {
                  const pct = Math.round((point.total / maxDailyTotal) * 100);
                  return (
                    <div key={point.dateKey} className="grid grid-cols-[64px_1fr_56px] items-center gap-3 text-xs">
                      <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                        {point.label}
                      </span>
                      <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-violet-600 dark:bg-violet-500"
                          style={{ width: `${Math.max(6, pct)}%` }}
                        />
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-right text-slate-700 dark:text-slate-300">
                        {point.total} ({point.unread}u)
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Showing up to the latest 14 active UTC dates (u = unread).
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* Recent Notification Activity */}
      <Card className="space-y-4">
        <CardHeader
          title="Recent Notification Activity"
          subtitle="Latest persisted alerts recorded for your account in this workspace."
          icon={<Clock className="w-4 h-4" />}
          actions={
            <StatusBadge tone="neutral">
              {analytics.recent24hCount} in 24h · {analytics.recent7dCount} in 7d
            </StatusBadge>
          }
        />

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {recentNotifications.slice(0, 6).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectNotification(item)}
              className="w-full py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 -mx-2 rounded-lg transition-colors cursor-pointer"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {item.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                  <span>{item.categoryLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatNotificationRelativeTime(item.createdAt)}
                  </span>
                </div>
              </div>
              <div className="shrink-0">
                <NotificationReadStatusBadge isRead={item.isRead} />
              </div>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
};
