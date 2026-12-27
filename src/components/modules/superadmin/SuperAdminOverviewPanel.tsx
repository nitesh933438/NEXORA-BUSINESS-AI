import React from 'react';
import {
  Activity,
  Building2,
  CreditCard,
  DollarSign,
  ShieldAlert,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { SuperAdminBillingMetrics } from '../../../types/billing.ts';
import type { PlatformMetrics } from '../../../types/platform.ts';
import {
  computePlanDistribution,
  computeSuperAdminRevenueSummary,
  formatAdminCurrency,
  formatAdminDateTime,
  redactSensitiveString,
  SuperAdminSectionId,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  KpiCard,
  SkeletonLoader,
  StatusBadge,
} from '../../ui/index.ts';

export interface SuperAdminOverviewPanelProps {
  metrics: PlatformMetrics | null;
  billingAnalytics: SuperAdminBillingMetrics | null;
  loading: boolean;
  onNavigateSection: (section: SuperAdminSectionId) => void;
}

export const SuperAdminOverviewPanel: React.FC<SuperAdminOverviewPanelProps> = ({
  metrics,
  billingAnalytics,
  loading,
  onNavigateSection,
}) => {
  if (loading && !metrics) {
    return <SkeletonLoader rows={5} />;
  }

  if (!metrics) {
    return (
      <EmptyState
        icon={<Activity className="w-5 h-5" />}
        title="No Platform Metrics Loaded"
        description="Use Refresh to fetch live verified telemetry from the Super Admin API."
      />
    );
  }

  const revenueSummary = computeSuperAdminRevenueSummary(billingAnalytics, metrics);
  const planDistribution = computePlanDistribution(billingAnalytics?.subscriptions);

  return (
    <div className="space-y-6 min-w-0">
      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Total Organizations"
          value={metrics.totalOrganizations}
          subtext={`${metrics.activeOrganizations} active · ${metrics.suspendedOrganizations} suspended`}
          icon={<Building2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
          onClick={() => onNavigateSection('organizations')}
        />
        <KpiCard
          label="Registered Users"
          value={metrics.totalUsers}
          subtext={`${metrics.activeUsers} active · ${metrics.suspendedUsers} suspended`}
          icon={<Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
          onClick={() => onNavigateSection('users')}
        />
        <KpiCard
          label="Active Subscriptions"
          value={metrics.activeSubscriptions}
          subtext={`${metrics.trialSubscriptions} trialing · ${metrics.pastDueSubscriptions} past due`}
          icon={<TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          onClick={() => onNavigateSection('billing-analytics')}
        />
        <KpiCard
          label="Monthly Recurring Revenue"
          value={formatAdminCurrency(metrics.mrr, metrics.currency)}
          subtext={`ARR: ${formatAdminCurrency(metrics.arr, metrics.currency)}`}
          icon={<DollarSign className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
          onClick={() => onNavigateSection('billing-analytics')}
        />
      </div>

      {/* Revenue Integrity & Plan Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-5 space-y-4">
          <CardHeader
            title="Realized Revenue & Payment Health"
            subtitle="Separates captured revenue from pending and failed attempts."
            icon={<CreditCard className="w-4 h-4" />}
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigateSection('billing-analytics')}
              >
                Full Analytics
              </Button>
            }
          />

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">All-Time Captured Revenue</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {formatAdminCurrency(metrics.platformRevenue, metrics.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">
                Processed Refunds (Recent Window)
              </span>
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                {formatAdminCurrency(revenueSummary.processedRefundsAmount, revenueSummary.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">
                Pending Transactions (Excluded)
              </span>
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                {revenueSummary.pendingTransactionsCount} (
                {formatAdminCurrency(
                  revenueSummary.pendingTransactionsAmount,
                  revenueSummary.currency
                )}
                )
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">
                Failed Payment Attempts (All-Time)
              </span>
              <span className="font-mono font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                {metrics.failedPaymentsCount}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-500 dark:text-slate-400">Paid vs Free Subscriptions</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {billingAnalytics
                  ? `${revenueSummary.paidSubscriptionsCount} paid / ${revenueSummary.freeSubscriptionsCount} free`
                  : 'Loading billing breakdown...'}
              </span>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-7 space-y-4">
          <CardHeader
            title="Subscription Plan Distribution"
            subtitle="Calculated from server-verified organization subscriptions."
            icon={<TrendingUp className="w-4 h-4" />}
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigateSection('plans')}>
                Manage Plans
              </Button>
            }
          />

          {planDistribution.length === 0 ? (
            <AlertBanner tone="info">
              No active subscription records were returned for plan distribution yet.
            </AlertBanner>
          ) : (
            <div className="space-y-3">
              {planDistribution.map((bucket) => (
                <div key={bucket.planName} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {bucket.planName}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {bucket.activeCount} active · {bucket.trialingCount} trial
                      </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {formatAdminCurrency(bucket.monthlyMrrContribution, metrics.currency)}/mo
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                        {bucket.totalCount} ({bucket.sharePercent}%)
                      </span>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-violet-600 dark:bg-violet-500"
                      style={{ width: `${Math.min(100, Math.max(2, bucket.sharePercent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Recent Platform Security & Governance Events */}
      <Card>
        <CardHeader
          title="Recent Platform Security & Admin Activity"
          subtitle="Latest audited platform events from platform_security_audit_logs."
          icon={<ShieldAlert className="w-4 h-4" />}
          actions={
            <Button variant="secondary" size="sm" onClick={() => onNavigateSection('audit-logs')}>
              Open Audit Center
            </Button>
          }
        />

        <div className="pt-4">
          {!metrics.recentActivity || metrics.recentActivity.length === 0 ? (
            <AlertBanner tone="info">No recent platform security events recorded yet.</AlertBanner>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {metrics.recentActivity.map((act) => {
                const tone =
                  act.severity === 'critical'
                    ? 'error'
                    : act.severity === 'security' || act.severity === 'warning'
                      ? 'warning'
                      : 'info';
                return (
                  <div
                    key={act.id}
                    className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={tone}>{act.severity.toUpperCase()}</StatusBadge>
                        <span className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate">
                          {act.action}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {act.actorEmail}
                        </span>
                        {act.organizationName && (
                          <span className="text-[11px] text-violet-600 dark:text-violet-400 font-medium truncate">
                            {act.organizationName}
                          </span>
                        )}
                      </div>
                      {act.details && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {redactSensitiveString(act.details)}
                        </p>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {formatAdminDateTime(act.timestamp)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
};
