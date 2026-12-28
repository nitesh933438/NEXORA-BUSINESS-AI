import React from 'react';
import { Check, Layers, Minus } from 'lucide-react';
import { Button } from '../../ui/Button.tsx';
import { Card, CardHeader, StatusBadge } from '../../ui/Card.tsx';
import { AlertBanner, EmptyState } from '../../ui/Feedback.tsx';
import { TableContainer } from '../../ui/Table.tsx';
import {
  formatFeatureLabel,
  formatStorageQuota,
  type ParsedPlanCard,
} from '../../../lib/billingModule.ts';
import { formatMoneyAmount } from './BillingHelpers.tsx';
import type { BillingCycle, PlanKey, SaaSPlan } from '../../../types/billing.ts';

export interface PlansComparisonViewProps {
  parsedPlans: ParsedPlanCard[];
  billingCycle: BillingCycle;
  onBillingCycleChange: (cycle: BillingCycle) => void;
  canManage: boolean;
  busyAction: boolean;
  onSelectPaidPlan: (plan: SaaSPlan) => void;
  onRequestTrial: (plan: SaaSPlan) => void;
  onRequestFreeDowngrade: (plan: SaaSPlan) => void;
}

export const PlansComparisonView: React.FC<PlansComparisonViewProps> = ({
  parsedPlans,
  billingCycle,
  onBillingCycleChange,
  canManage,
  busyAction,
  onSelectPaidPlan,
  onRequestTrial,
  onRequestFreeDowngrade,
}) => {
  if (parsedPlans.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="w-5 h-5" />}
        title="No configured subscription plans available"
        description="The backend did not return any active public SaaS plans for this workspace. Verify plan configuration in the server database or Super Admin panel."
      />
    );
  }

  const maxAnnualSavings = parsedPlans.reduce(
    (max, item) => Math.max(max, item.annualSavingsPercent),
    0
  );

  // Collect union of configured features across all returned plans for honest comparison
  const allFeatureKeys: string[] = [];
  const seen = new Set<string>();
  for (const item of parsedPlans) {
    for (const f of item.plan.features || []) {
      if (!seen.has(f)) {
        seen.add(f);
        allFeatureKeys.push(f);
      }
    }
  }

  return (
    <div className="space-y-6">
      {/* Billing Cycle Selector Bar */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Workspace Subscription Tiers
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pricing and usage quotas loaded directly from configured platform plans. Paid plans activate only after server-verified payment.
            </p>
          </div>

          <div
            role="group"
            aria-label="Billing cycle"
            className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700 shrink-0 self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => onBillingCycleChange('monthly')}
              aria-pressed={billingCycle === 'monthly'}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                billingCycle === 'monthly'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => onBillingCycleChange('annual')}
              aria-pressed={billingCycle === 'annual'}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1.5 ${
                billingCycle === 'annual'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>Annual</span>
              {maxAnnualSavings > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  Save up to {maxAnnualSavings}%
                </span>
              )}
            </button>
          </div>
        </div>
      </Card>

      {!canManage && (
        <AlertBanner tone="info" title="Read-Only Plan View">
          Only an organization Owner or Admin with billing edit permission can initiate trials, upgrades, or plan changes.
        </AlertBanner>
      )}

      {/* Plan Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {parsedPlans.map((item) => {
          const { plan, isCurrent, isRecommended } = item;
          const isFree = plan.key === ('free' as PlanKey) || !item.requiresPaidCheckout;
          const hasAiEntitlement = (plan.features || []).some(
            (feature) => feature === 'ai_assistant_basic' || feature === 'ai_assistant_full'
          );

          return (
            <Card
              key={plan.id}
              className={`flex flex-col justify-between ${
                isCurrent
                  ? 'border-violet-600 dark:border-violet-500 ring-1 ring-violet-500/30'
                  : isRecommended
                  ? 'border-slate-300 dark:border-slate-700'
                  : ''
              }`}
            >
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                      {plan.name}
                    </h3>
                    {isCurrent ? (
                      <StatusBadge tone="success">Current Plan</StatusBadge>
                    ) : isRecommended ? (
                      <StatusBadge tone="info">Recommended</StatusBadge>
                    ) : null}
                  </div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {item.audienceLabel}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                    {plan.description || 'Configured SaaS workspace subscription tier.'}
                  </p>
                </div>

                {/* Price */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
                      {formatMoneyAmount(item.displayPrice, plan.currency)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      /{billingCycle === 'annual' ? 'year' : 'month'}
                    </span>
                  </div>
                  {billingCycle === 'annual' && item.displayPrice > 0 ? (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {formatMoneyAmount(item.monthlyEquivalent, plan.currency)}/mo equiv.
                      {item.annualSavingsPercent > 0 && (
                        <span className="text-emerald-600 dark:text-emerald-400 ml-1.5">
                          ({item.annualSavingsPercent}% off)
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isFree ? 'No recurring charge' : 'Plus applicable 18% GST at checkout'}
                    </div>
                  )}
                </div>

                {/* Core Configured Quotas */}
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Workspace Seats</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {plan.maxUsers.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">AI Requests / mo</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {hasAiEntitlement ? plan.aiRequestsQuota.toLocaleString() : 'Not included'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Automation Runs / mo</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {plan.automationExecutionsQuota.toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">WhatsApp Messages</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {plan.whatsappMessagesQuota > 0
                        ? plan.whatsappMessagesQuota.toLocaleString()
                        : 'Not included'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Cloud Storage</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatStorageQuota(plan.storageMbQuota)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Campaigns / mo</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                      {plan.campaignsQuota.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Footer */}
              <div className="pt-5 mt-5 border-t border-slate-200 dark:border-slate-800 space-y-2">
                {isCurrent ? (
                  <Button variant="secondary" size="sm" fullWidth disabled>
                    Current Active Plan
                  </Button>
                ) : isFree ? (
                  <Button
                    variant="outline"
                    size="sm"
                    fullWidth
                    disabled={!canManage || busyAction}
                    onClick={() => onRequestFreeDowngrade(plan)}
                  >
                    Switch to Free Plan
                  </Button>
                ) : (
                  <>
                    <Button
                      variant={item.tierDirection === 'upgrade' ? 'primary' : 'secondary'}
                      size="sm"
                      fullWidth
                      disabled={!canManage || busyAction}
                      onClick={() => onSelectPaidPlan(plan)}
                    >
                      {item.tierDirection === 'upgrade'
                        ? `Upgrade to ${plan.name}`
                        : `Switch to ${plan.name}`}
                    </Button>
                    {item.canStartTrial && canManage && (
                      <Button
                        variant="ghost"
                        size="sm"
                        fullWidth
                        disabled={busyAction}
                        onClick={() => onRequestTrial(plan)}
                      >
                        Start {plan.trialDays}-Day Free Trial
                      </Button>
                    )}
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Concrete Side-by-Side Comparison Matrix */}
      <Card>
        <CardHeader
          title="Plan Limits & Feature Comparison"
          subtitle="Side-by-side matrix of configured plan quotas and included module entitlements."
        />
        <TableContainer>
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-3 font-semibold">Capability / Limit</th>
                {parsedPlans.map((item) => (
                  <th key={item.plan.id} className="px-4 py-3 font-semibold text-right whitespace-nowrap">
                    {item.plan.name}
                    {item.isCurrent ? ' (Current)' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  {billingCycle === 'annual' ? 'Annual Price' : 'Monthly Price'}
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white"
                  >
                    {formatMoneyAmount(item.displayPrice, item.plan.currency)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  Trial Duration
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400"
                  >
                    {item.plan.trialDays > 0 ? `${item.plan.trialDays} days` : '—'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  Max Team Seats
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {item.plan.maxUsers.toLocaleString()}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  AI Requests / Month
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {item.plan.aiRequestsQuota.toLocaleString()}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  AI Token Quota / Month
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {item.plan.aiTokensQuota.toLocaleString()}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  Automation Executions / Month
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {item.plan.automationExecutionsQuota.toLocaleString()}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  WhatsApp Messages / Month
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {item.plan.whatsappMessagesQuota > 0
                      ? item.plan.whatsappMessagesQuota.toLocaleString()
                      : '0'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  Marketing Campaigns / Month
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {item.plan.campaignsQuota.toLocaleString()}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-700 dark:text-slate-300">
                  Cloud Storage Quota
                </td>
                {parsedPlans.map((item) => (
                  <td
                    key={item.plan.id}
                    className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                  >
                    {formatStorageQuota(item.plan.storageMbQuota)}
                  </td>
                ))}
              </tr>
              {allFeatureKeys.map((featureKey) => (
                <tr key={featureKey}>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">
                    {formatFeatureLabel(featureKey)}
                  </td>
                  {parsedPlans.map((item) => {
                    const included = item.plan.features.includes(featureKey);
                    return (
                      <td key={item.plan.id} className="px-4 py-2.5 text-right">
                        {included ? (
                          <span className="inline-flex items-center justify-end gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Included</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-end text-slate-400 dark:text-slate-600">
                            <Minus className="w-3.5 h-3.5" aria-label="Not included" />
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </TableContainer>
      </Card>
    </div>
  );
};
