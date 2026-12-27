import React from 'react';
import { Lock, Receipt, RotateCcw, ShieldAlert } from 'lucide-react';
import type { SuperAdminBillingMetrics } from '../../../types/billing.ts';
import type { SystemHealthStatus } from '../../../types/platform.ts';
import {
  computeSuperAdminRevenueSummary,
  evaluateRefundEligibility,
  evaluateRefundExecutionSafety,
  formatAdminCurrency,
  formatAdminDateTime,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Card,
  CardHeader,
  EmptyState,
  KpiCard,
  SkeletonLoader,
  StatusBadge,
} from '../../ui/index.ts';

export interface SuperAdminRefundsPanelProps {
  billingAnalytics: SuperAdminBillingMetrics | null;
  health: SystemHealthStatus | null;
  loading: boolean;
}

export const SuperAdminRefundsPanel: React.FC<SuperAdminRefundsPanelProps> = ({
  billingAnalytics,
  health,
  loading,
}) => {
  if (loading && !billingAnalytics) {
    return <SkeletonLoader rows={5} />;
  }

  const safety = evaluateRefundExecutionSafety(health);
  const revenue = computeSuperAdminRevenueSummary(billingAnalytics);
  const refunds = billingAnalytics?.recentRefunds || [];
  const transactions = billingAnalytics?.recentTransactions || [];

  return (
    <div className="space-y-6 min-w-0">
      {/* Financial Safety Banner */}
      <AlertBanner tone="warning" title={`Financial Safety Guardrail · ${safety.environmentLabel}`}>
        <div className="space-y-1">
          <p>{safety.disclosure}</p>
          <p className="font-mono text-[11px]">
            Gateway Status: {safety.providerStatusLabel} · Direct UI Refund Execution:{' '}
            {safety.executionEnabledInUi ? 'ENABLED' : 'LOCKED (READ-ONLY)'}
          </p>
        </div>
      </AlertBanner>

      {/* Refund Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KpiCard
          label="Processed Refunds (Recent 10)"
          value={formatAdminCurrency(revenue.processedRefundsAmount, revenue.currency)}
          subtext={`${revenue.processedRefundsCount} provider-confirmed refund${revenue.processedRefundsCount === 1 ? '' : 's'}`}
          icon={<RotateCcw className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
        />
        <KpiCard
          label="Unprocessed / Simulated Records"
          value={revenue.unprocessedRefundRecordsCount}
          subtext="Excluded from net revenue deduction"
          icon={<ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
        />
        <KpiCard
          label="Recent Transactions Audited"
          value={transactions.length}
          subtext={`${revenue.recentCapturedCount} captured · ${revenue.pendingTransactionsCount} pending · ${revenue.failedTransactionsCount} failed`}
          icon={<Receipt className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
        />
      </div>

      {/* Refund History Ledger (Read-Only) */}
      <Card>
        <CardHeader
          title="Refund History Ledger"
          subtitle="Read-only records from saas_refund_records via GET /api/super-admin/billing/analytics."
          icon={<RotateCcw className="w-4 h-4" />}
          actions={<StatusBadge tone="neutral">Read-Only</StatusBadge>}
        />

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          {refunds.length === 0 ? (
            <EmptyState
              icon={<RotateCcw className="w-5 h-5" />}
              title="No Refund Records Found"
              description="No historical refunds exist in saas_refund_records."
              className="border-0 rounded-none"
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">Refund ID</th>
                  <th className="p-3 font-medium">Org / Tx</th>
                  <th className="p-3 font-medium">Amount</th>
                  <th className="p-3 font-medium">Reason</th>
                  <th className="p-3 font-medium">Provider Status</th>
                  <th className="p-3 font-medium">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {refunds.map((rf) => {
                  const isProcessed = String(rf.status || '').toLowerCase() === 'processed';
                  return (
                    <tr key={rf.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="p-3 font-mono tabular-nums">
                        #{rf.id}
                        {rf.providerRefundId && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                            {rf.providerRefundId}
                          </div>
                        )}
                      </td>
                      <td className="p-3 font-mono tabular-nums">
                        Org #{rf.organizationId} · Tx #{rf.transactionId}
                      </td>
                      <td className="p-3 font-mono font-semibold tabular-nums">
                        {formatAdminCurrency(rf.amount, rf.currency)}
                      </td>
                      <td className="p-3 max-w-xs truncate">{rf.reason || '—'}</td>
                      <td className="p-3">
                        <StatusBadge tone={isProcessed ? 'success' : 'warning'}>
                          {rf.status}
                        </StatusBadge>
                      </td>
                      <td className="p-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatAdminDateTime(rf.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      {/* Transaction Refund Eligibility Inspector (Safely Locked) */}
      <Card>
        <CardHeader
          title="Recent Transactions & Refund Eligibility"
          subtitle="Evaluates eligibility strictly on captured, non-refunded transactions. Refund execution remains locked in UI."
          icon={<Lock className="w-4 h-4" />}
        />

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          {transactions.length === 0 ? (
            <EmptyState
              icon={<Receipt className="w-5 h-5" />}
              title="No Payment Transactions Recorded"
              description="Recent transactions from saas_payment_transactions will appear here."
              className="border-0 rounded-none"
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">Transaction</th>
                  <th className="p-3 font-medium">Org</th>
                  <th className="p-3 font-medium">Provider</th>
                  <th className="p-3 font-medium">Amount</th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 font-medium">Refund Eligibility</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {transactions.map((tx) => {
                  const eligibility = evaluateRefundEligibility(tx, refunds);
                  const txTone =
                    tx.status === 'captured'
                      ? 'success'
                      : tx.status === 'pending'
                        ? 'warning'
                        : tx.status === 'refunded'
                          ? 'info'
                          : 'error';
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="p-3 font-mono tabular-nums">
                        #{tx.id}
                        <div className="text-[10px] text-slate-400">
                          {formatAdminDateTime(tx.createdAt)}
                        </div>
                      </td>
                      <td className="p-3 font-mono tabular-nums">#{tx.organizationId}</td>
                      <td className="p-3 uppercase font-mono text-[11px]">{tx.provider}</td>
                      <td className="p-3 font-mono font-semibold tabular-nums">
                        {formatAdminCurrency(tx.amount, tx.currency)}
                      </td>
                      <td className="p-3">
                        <StatusBadge tone={txTone}>{tx.status.toUpperCase()}</StatusBadge>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                            {eligibility.eligible ? 'Eligible (Execution Locked)' : 'Ineligible'}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            {eligibility.reason}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
};
