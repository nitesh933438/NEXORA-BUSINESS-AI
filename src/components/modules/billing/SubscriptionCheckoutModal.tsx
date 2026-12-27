import React from 'react';
import { CreditCard, ShieldCheck } from 'lucide-react';
import { Button } from '../../ui/Button.tsx';
import { StatusBadge } from '../../ui/Card.tsx';
import { AlertBanner, SkeletonLoader } from '../../ui/Feedback.tsx';
import { Modal } from '../../ui/Modal.tsx';
import {
  canSubmitGatewayPayment,
  type CheckoutFlowPhase,
  type CheckoutOrderPayload,
} from '../../../lib/billingModule.ts';
import { formatMoneyAmount } from './BillingHelpers.tsx';
import type { SaaSPlan } from '../../../types/billing.ts';

export interface SubscriptionCheckoutModalProps {
  isOpen: boolean;
  targetPlan: SaaSPlan | null;
  order: CheckoutOrderPayload | null;
  phase: CheckoutFlowPhase;
  errorMessage: string | null;
  onClose: () => void;
  onProceedToRazorpay: () => void;
}

export const SubscriptionCheckoutModal: React.FC<SubscriptionCheckoutModalProps> = ({
  isOpen,
  targetPlan,
  order,
  phase,
  errorMessage,
  onClose,
  onProceedToRazorpay,
}) => {
  const isBusy =
    phase === 'creating_order' || phase === 'gateway_open' || phase === 'verifying_server';
  const submitCheck = canSubmitGatewayPayment(phase, order);

  const subtotalApprox = order ? Math.round((order.amount / 1.18) * 100) / 100 : 0;
  const gstApprox = order ? Math.round((order.amount - subtotalApprox) * 100) / 100 : 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isBusy) onClose();
      }}
      title="Subscription Checkout"
      subtitle={
        targetPlan
          ? `${targetPlan.name} plan — server-verified Razorpay checkout`
          : 'Confirm subscription payment order'
      }
      icon={<CreditCard className="w-4 h-4" />}
      size="md"
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={isBusy} onClick={onClose}>
            {phase === 'verified' ? 'Close' : 'Cancel'}
          </Button>
          {order && phase !== 'verified' && (
            <Button
              variant="primary"
              size="sm"
              loading={isBusy}
              disabled={!submitCheck.allowed}
              onClick={onProceedToRazorpay}
            >
              {phase === 'verifying_server'
                ? 'Verifying Payment...'
                : phase === 'gateway_open'
                ? 'Awaiting Razorpay...'
                : 'Proceed to Razorpay'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {phase === 'creating_order' && (
          <div className="space-y-3">
            <p className="text-slate-600 dark:text-slate-300">
              Initializing server-authoritative order and GST tax invoice...
            </p>
            <SkeletonLoader rows={3} />
          </div>
        )}

        {phase === 'provider_unconfigured' && (
          <AlertBanner tone="warning" title="Payment Gateway Configuration Required">
            {errorMessage ||
              'Razorpay credentials are not configured on the backend server. Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET before initiating checkout.'}
          </AlertBanner>
        )}

        {phase === 'cancelled' && (
          <AlertBanner tone="warning" title="Checkout Cancelled">
            {errorMessage ||
              'The Razorpay payment window was closed before completion. No subscription change was activated.'}
          </AlertBanner>
        )}

        {phase === 'failed' && (
          <AlertBanner tone="error" title="Payment Not Completed">
            {errorMessage ||
              'Payment could not be verified by the server. Your current subscription has not been changed.'}
          </AlertBanner>
        )}

        {phase === 'verifying_server' && (
          <AlertBanner tone="info" title="Verifying Signature With Server">
            Confirming Razorpay HMAC-SHA256 payment signature on the backend before activating your subscription.
          </AlertBanner>
        )}

        {order && (
          <>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {order.planName} Plan ({order.billingCycle === 'annual' ? 'Annual' : 'Monthly'})
                </span>
                <StatusBadge tone={order.isLiveMode ? 'success' : 'warning'}>
                  {order.isLiveMode ? 'Live Gateway' : 'Test Mode'}
                </StatusBadge>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Invoice Number</span>
                <span className="font-mono text-slate-900 dark:text-white">
                  {order.invoiceNumber}
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Razorpay Order ID</span>
                <span className="font-mono text-slate-900 dark:text-white">{order.orderId}</span>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Plan Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatMoneyAmount(subtotalApprox, order.currency)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>GST (18%)</span>
                <span className="font-mono tabular-nums">
                  {formatMoneyAmount(gstApprox, order.currency)}
                </span>
              </div>
              <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-800">
                <span>Total Payable</span>
                <span className="font-mono tabular-nums">
                  {formatMoneyAmount(order.amount, order.currency)}
                </span>
              </div>
            </div>

            {!order.keyId && (
              <AlertBanner tone="warning" title="Missing Public Checkout Key">
                The server created order <span className="font-mono">{order.orderId}</span>, but no Razorpay public key was returned. Checkout submission is disabled until gateway keys are configured.
              </AlertBanner>
            )}

            <div className="flex items-start gap-2.5 text-slate-600 dark:text-slate-400 pt-1">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Payment is processed by Razorpay Checkout. NEXORA never stores raw card details, and your plan activates only after cryptographic signature verification on the backend server.
              </p>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
