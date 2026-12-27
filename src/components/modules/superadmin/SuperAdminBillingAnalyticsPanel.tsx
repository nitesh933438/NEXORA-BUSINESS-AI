import React, { useMemo, useState } from 'react';
import { BarChart3, CreditCard, DollarSign, Receipt, TrendingUp } from 'lucide-react';
import type { SuperAdminBillingMetrics } from '../../../types/billing.ts';
import type { PlatformMetrics } from '../../../types/platform.ts';
import {
  computeMonthlyTransactionTrends,
  computePlanDistribution,
  computeSuperAdminRevenueSummary,
  formatAdminCurrency,
  formatAdminDateTime,
  paginateItems,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Card,
  CardHeader,
  EmptyState,
  KpiCard,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
} from '../../ui/index.ts';

export interface SuperAdminBillingAnalyticsPanelProps {
  billingAnalytics: SuperAdminBillingMetrics | null;
  platformMetrics: PlatformMetrics | null;
  loading: boolean;
}

const SUBS_PAGE_SIZE = 10;

export const SuperAdminBillingAnalyticsPanel: React.FC<SuperAdminBillingAnalyticsPanelProps> = ({
  billingAnalytics,
  platformMetrics,
  loading,
}) => {
  const [subSearch, setSubSearch] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState('all');
  const [subPage, setSubPage] = useState(1);

  const summary = useMemo(
    () => computeSuperAdminRevenueSummary(billingAnalytics, platformMetrics),
    [billingAnalytics, platformMetrics]
  );

  const planDistribution = useMemo(
    () => computePlanDistribution(billingAnalytics?.subscriptions),
    [billingAnalytics?.subscriptions]
  );

  const monthlyTrends = useMemo(
    () => computeMonthlyTransactionTrends(billingAnalytics?.recentTransactions),
    [billingAnalytics?.recentTransactions]
  );

  const filteredSubs = useMemo(() => {
    const list = Array.isArray(billingAnalytics?.subscriptions)
      ? billingAnalytics!.subscriptions
      : [];
    const q = subSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (subStatusFilter !== 'all' && s.status !== subStatusFilter) return false;
      if (q) {
        const nameMatch = String(s.organizationName || '').toLowerCase().includes(q);
        const planMatch = String(s.planName || '').toLowerCase().includes(q);
        const idMatch = String(s.organizationId) === q;
        if (!nameMatch && !planMatch && !idMatch) return false;
      }
      return true;
    });
  }, [billingAnalytics?.subscriptions, subSearch, subStatusFilter]);

  const pagedSubs = useMemo(
    () => paginateItems(filteredSubs, subPage, SUBS_PAGE_SIZE),
    [filteredSubs, subPage]
  );

  if (loading && !billingAnalytics) {
    return <SkeletonLoader rows={6} />;
  }

  if (!billingAnalytics) {
    return (
      <EmptyState
        icon={<CreditCard className="w-5 h-5" />}
        title="Billing Analytics Unavailable"
        description="Unable to load /api/super-admin/billing/analytics. Try refreshing telemetry."
      />
    );
  }

  const maxMonthlyRevenue = Math.max(1, ...monthlyTrends.map((p) => p.capturedRevenue));

  return (
    <div className="space-y-6 min-w-0">
      {/* Financial KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Monthly Recurring Revenue (MRR)"
          value={formatAdminCurrency(summary.mrr, summary.currency)}
          subtext={`ARR: ${formatAdminCurrency(summary.arr, summary.currency)}`}
          icon={<DollarSign className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
        />
        <KpiCard
          label="Gross Captured (Recent 20 Tx)"
          value={formatAdminCurrency(summary.recentCapturedRevenue, summary.currency)}
          subtext={
            summary.allTimeCapturedRevenue !== null
              ? `All-time captured: ${formatAdminCurrency(summary.allTimeCapturedRevenue, summary.currency)}`
              : `${summary.recentCapturedCount} captured transactions`
          }
          icon={<Receipt className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />
        <KpiCard
          label="Net Realized (Recent Window)"
          value={formatAdminCurrency(summary.recentNetRealizedRevenue, summary.currency)}
          subtext={`Processed refunds: ${formatAdminCurrency(summary.processedRefundsAmount, summary.currency)}`}
          icon={<TrendingUp className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
        />
        <KpiCard
          label="Payment Success Rate"
          value={`${billingAnalytics.paymentSuccessRatePercent}%`}
          subtext={`Churn: ${billingAnalytics.churnRatePercent}% · Trial Conv: ${billingAnalytics.trialConversionPercent}%`}
          icon={<BarChart3 className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
        />
      </div>

      {/* Explicit Realized vs Non-Realized Accounting Breakdown */}
      <Card>
        <CardHeader
          title="Revenue Integrity Breakdown"
          subtitle="Pending and failed transactions are strictly excluded from realized revenue totals."
          icon={<DollarSign className="w-4 h-4" />}
        />

        <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Gross Captured (Recent)
            </div>
            <div className="font-mono text-base font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
              {formatAdminCurrency(summary.recentCapturedRevenue, summary.currency)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {summary.recentCapturedCount} captured
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Processed Refunds</div>
            <div className="font-mono text-base font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {formatAdminCurrency(summary.processedRefundsAmount, summary.currency)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {summary.processedRefundsCount} processed
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Net Realized (Recent)
            </div>
            <div className="font-mono text-base font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {formatAdminCurrency(summary.recentNetRealizedRevenue, summary.currency)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Captured − Processed refunds
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Pending (Excluded)
            </div>
            <div className="font-mono text-base font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
              {formatAdminCurrency(summary.pendingTransactionsAmount, summary.currency)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {summary.pendingTransactionsCount} pending
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Failed (Excluded)
            </div>
            <div className="font-mono text-base font-bold text-rose-600 dark:text-rose-400 mt-1 tabular-nums">
              {formatAdminCurrency(summary.failedTransactionsAmount, summary.currency)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {summary.failedTransactionsCount} failed
            </div>
          </div>
        </div>
      </Card>

      {/* Monthly Realized Revenue Trend + Subscription Lifecycle Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7">
          <CardHeader
            title="Realized Revenue Trend (Recent Server Transactions)"
            subtitle="Aggregated strictly from captured transactions returned by /api/super-admin/billing/analytics (last 20 transactions)."
            icon={<BarChart3 className="w-4 h-4" />}
          />

          <div className="pt-4">
            {monthlyTrends.length === 0 ? (
              <AlertBanner tone="info">
                No historical payment transactions exist yet. Trend bars appear automatically once
                real transactions are recorded.
              </AlertBanner>
            ) : (
              <div className="space-y-3">
                {monthlyTrends.map((point) => {
                  const pct = Math.round((point.capturedRevenue / maxMonthlyRevenue) * 100);
                  return (
                    <div key={point.monthKey} className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {point.label}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">
                          {formatAdminCurrency(point.capturedRevenue, summary.currency)}{' '}
                          <span className="text-[11px] text-slate-400">
                            ({point.capturedCount} captured · {point.failedCount} failed ·{' '}
                            {point.pendingCount} pending)
                          </span>
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                          style={{ width: `${Math.max(point.capturedRevenue > 0 ? 4 : 0, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader
            title="Subscription Status & Tier Split"
            subtitle="Live counts from subscriptions table."
            icon={<TrendingUp className="w-4 h-4" />}
          />

          <div className="pt-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">Active Subscriptions</span>
              <StatusBadge tone="success">{summary.activeSubscriptionsCount}</StatusBadge>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">Trialing Subscriptions</span>
              <StatusBadge tone="info">{summary.trialingSubscriptionsCount}</StatusBadge>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">Past Due</span>
              <StatusBadge tone="warning">{summary.pastDueSubscriptionsCount}</StatusBadge>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">Cancelled / Expired</span>
              <StatusBadge tone="error">{summary.cancelledSubscriptionsCount}</StatusBadge>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100 dark:border-slate-800/80">
              <span className="text-slate-500 dark:text-slate-400">Paid Plans</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {summary.paidSubscriptionsCount}
              </span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-500 dark:text-slate-400">Free Plans</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {summary.freeSubscriptionsCount}
              </span>
            </div>
          </div>

          {planDistribution.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Top Plans
              </div>
              {planDistribution.slice(0, 4).map((b) => (
                <div
                  key={b.planName}
                  className="flex items-center justify-between text-xs font-mono tabular-nums"
                >
                  <span className="font-sans text-slate-700 dark:text-slate-300 truncate">
                    {b.planName}
                  </span>
                  <span className="text-slate-900 dark:text-white">
                    {b.totalCount} ({b.sharePercent}%)
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Subscriptions Directory */}
      <Card>
        <CardHeader
          title="Tenant Subscriptions Ledger"
          subtitle={`${filteredSubs.length} subscription record${filteredSubs.length === 1 ? '' : 's'} matched.`}
          icon={<CreditCard className="w-4 h-4" />}
        />

        <div className="pt-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-8">
            <SearchInput
              value={subSearch}
              onChange={(e) => {
                setSubSearch(e.target.value);
                setSubPage(1);
              }}
              onClear={() => {
                setSubSearch('');
                setSubPage(1);
              }}
              placeholder="Search subscriptions by organization name, plan, or org ID..."
              aria-label="Search tenant subscriptions"
            />
          </div>
          <div className="sm:col-span-4">
            <Select
              aria-label="Filter subscriptions by status"
              value={subStatusFilter}
              onChange={(e) => {
                setSubStatusFilter(e.target.value);
                setSubPage(1);
              }}
            >
              <option value="all">All Subscription Statuses</option>
              <option value="active">Active</option>
              <option value="trialing">Trialing</option>
              <option value="past_due">Past Due</option>
              <option value="cancelled">Cancelled</option>
              <option value="expired">Expired</option>
            </Select>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          {pagedSubs.items.length === 0 ? (
            <EmptyState
              icon={<CreditCard className="w-5 h-5" />}
              title="No matching subscriptions"
              description="No tenant subscriptions matched your search or status filter."
              className="border-0 rounded-none"
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">Organization</th>
                  <th className="p-3 font-medium">Plan</th>
                  <th className="p-3 font-medium">Cycle</th>
                  <th className="p-3 font-medium">Amount</th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 font-medium">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {pagedSubs.items.map((sub) => {
                  const statusTone =
                    sub.status === 'active'
                      ? 'success'
                      : sub.status === 'trialing'
                        ? 'info'
                        : sub.status === 'past_due'
                          ? 'warning'
                          : 'error';
                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="p-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {sub.organizationName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          #{sub.organizationId} · {sub.organizationSlug}
                        </div>
                      </td>
                      <td className="p-3 font-medium">{sub.planName}</td>
                      <td className="p-3 font-mono uppercase text-[11px]">{sub.billingCycle}</td>
                      <td className="p-3 font-mono tabular-nums">
                        {formatAdminCurrency(sub.amount, sub.currency)}
                      </td>
                      <td className="p-3">
                        <StatusBadge tone={statusTone}>{sub.status.toUpperCase()}</StatusBadge>
                      </td>
                      <td className="p-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatAdminDateTime(sub.updatedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {pagedSubs.totalItems > SUBS_PAGE_SIZE && (
          <div className="pt-4">
            <TablePagination
              totalItems={pagedSubs.totalItems}
              currentPage={pagedSubs.currentPage}
              pageSize={SUBS_PAGE_SIZE}
              onPageChange={setSubPage}
            />
          </div>
        )}
      </Card>
    </div>
  );
};
