import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Building2,
  CreditCard,
  FileText,
  Layers,
  Lock,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { Button } from '../ui/Button.tsx';
import { Card, CardHeader, KpiCard, StatusBadge } from '../ui/Card.tsx';
import {
  AlertBanner,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  SkeletonLoader,
  ToastNotification,
} from '../ui/Feedback.tsx';
import { Input, Select } from '../ui/FormControls.tsx';
import { Modal } from '../ui/Modal.tsx';
import { TableContainer } from '../ui/Table.tsx';
import { Tabs, type TabItem } from '../ui/Tabs.tsx';
import {
  canInitiateCheckoutAction,
  canSubmitGatewayPayment,
  classifyPaymentError,
  computeSubscriptionOverview,
  computeUsageLimitItems,
  formatStorageQuota,
  maskPaymentReference,
  parseAndSortPlans,
  resolveBillingPermissions,
  scopeBillingBundleByOrg,
  validateBillingProfileDraft,
  type BillingProfileDraft,
  type CheckoutFlowPhase,
  type CheckoutOrderPayload,
} from '../../lib/billingModule.ts';
import {
  formatBillingDate,
  formatBillingDateTime,
  formatMoneyAmount,
  InvoiceStatusBadge,
  SubscriptionStatusBadge,
  TransactionStatusBadge,
  UsageLimitBadge,
} from './billing/BillingHelpers.tsx';
import { PlansComparisonView } from './billing/PlansComparisonView.tsx';
import { BillingHistoryPanel } from './billing/BillingHistoryPanel.tsx';
import { SubscriptionCheckoutModal } from './billing/SubscriptionCheckoutModal.tsx';
import type {
  BillingCycle,
  PlanKey,
  SaaSPaymentTransaction,
  SaaSPlan,
  SubscriptionBundle,
  SuperAdminBillingMetrics,
} from '../../types/billing.ts';

type BillingTabId =
  | 'overview'
  | 'plans'
  | 'usage'
  | 'history'
  | 'payment_details'
  | 'settings'
  | 'super_admin';

const INITIAL_PROFILE_DRAFT: BillingProfileDraft = {
  legalBusinessName: '',
  billingEmail: '',
  billingPhone: '',
  gstin: '',
  pan: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'India',
};

export const SubscriptionBillingModuleView: React.FC = () => {
  const { activeOrg, bundle: workspaceBundle, apiRequest, effectiveRole, userProfile } =
    useWorkspace();
  const orgId = activeOrg?.id;

  const perms = useMemo(
    () =>
      resolveBillingPermissions(
        workspaceBundle?.permissions,
        effectiveRole,
        Boolean(userProfile?.isSuperAdmin)
      ),
    [workspaceBundle?.permissions, effectiveRole, userProfile?.isSuperAdmin]
  );

  const [activeTab, setActiveTab] = useState<BillingTabId>('overview');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rawBundle, setRawBundle] = useState<SubscriptionBundle | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    message: string;
  } | null>(null);

  // Payment checkout state & duplicate submission guard
  const checkoutInFlightRef = useRef(false);
  const [checkoutTargetPlan, setCheckoutTargetPlan] = useState<SaaSPlan | null>(null);
  const [checkoutOrder, setCheckoutOrder] = useState<CheckoutOrderPayload | null>(null);
  const [checkoutPhase, setCheckoutPhase] = useState<CheckoutFlowPhase>('idle');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [lastKnownGatewayMode, setLastKnownGatewayMode] = useState<'live' | 'test' | null>(null);

  // Confirmation dialogs for sensitive subscription mutations
  const [trialConfirmPlan, setTrialConfirmPlan] = useState<SaaSPlan | null>(null);
  const [downgradeConfirmPlan, setDowngradeConfirmPlan] = useState<SaaSPlan | null>(null);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('Cost optimization');
  const [reactivateConfirmOpen, setReactivateConfirmOpen] = useState(false);
  const [mutatingSubscription, setMutatingSubscription] = useState(false);

  // Billing Profile Form
  const [profileDraft, setProfileDraft] = useState<BillingProfileDraft>(INITIAL_PROFILE_DRAFT);
  const [profileErrors, setProfileErrors] = useState<string[]>([]);
  const [savingProfile, setSavingProfile] = useState(false);

  // Super Admin State
  const [superAdminMetrics, setSuperAdminMetrics] = useState<SuperAdminBillingMetrics | null>(null);
  const [loadingSuperAdmin, setLoadingSuperAdmin] = useState(false);
  const [editPlanModal, setEditPlanModal] = useState<SaaSPlan | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);
  const [refundTargetTx, setRefundTargetTx] = useState<SaaSPaymentTransaction | null>(null);
  const [refundReason, setRefundReason] = useState('Customer requested refund');
  const [processingRefund, setProcessingRefund] = useState(false);

  // Strict tenant isolation on loaded bundle
  const scopedBundle = useMemo(
    () => scopeBillingBundleByOrg(rawBundle, orgId),
    [rawBundle, orgId]
  );

  const overview = useMemo(() => computeSubscriptionOverview(scopedBundle), [scopedBundle]);
  const usageSummary = useMemo(() => computeUsageLimitItems(scopedBundle), [scopedBundle]);
  const parsedPlans = useMemo(
    () =>
      parseAndSortPlans(
        scopedBundle?.availablePlans,
        scopedBundle?.subscription,
        scopedBundle?.plan,
        billingCycle
      ),
    [scopedBundle, billingCycle]
  );

  const loadBillingBundle = useCallback(async () => {
    if (!orgId || !perms.canView) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await apiRequest<SubscriptionBundle>(
        `/api/organizations/${orgId}/billing/bundle`
      );
      setRawBundle(data);
      if (data?.billingProfile && data.billingProfile.organizationId === orgId) {
        setProfileDraft({
          legalBusinessName: data.billingProfile.legalBusinessName || '',
          billingEmail: data.billingProfile.billingEmail || '',
          billingPhone: data.billingProfile.billingPhone || '',
          gstin: data.billingProfile.gstin || '',
          pan: data.billingProfile.pan || '',
          addressLine1: data.billingProfile.addressLine1 || '',
          addressLine2: data.billingProfile.addressLine2 || '',
          city: data.billingProfile.city || '',
          state: data.billingProfile.state || '',
          postalCode: data.billingProfile.postalCode || '',
          country: data.billingProfile.country || 'India',
        });
      } else {
        setProfileDraft({
          ...INITIAL_PROFILE_DRAFT,
          legalBusinessName: activeOrg?.name || '',
        });
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to load subscription and billing records.';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [orgId, perms.canView, apiRequest, activeOrg?.name]);

  const loadSuperAdminMetrics = useCallback(async () => {
    if (!perms.canAccessSuperAdmin) return;
    setLoadingSuperAdmin(true);
    try {
      const data = await apiRequest<SuperAdminBillingMetrics>('/api/super-admin/billing/analytics');
      setSuperAdminMetrics(data);
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Unable to load Super Admin billing analytics.',
      });
    } finally {
      setLoadingSuperAdmin(false);
    }
  }, [perms.canAccessSuperAdmin, apiRequest]);

  useEffect(() => {
    setRawBundle(null);
    setLoadError(null);
    if (orgId && perms.canView) {
      void loadBillingBundle();
    }
  }, [orgId, perms.canView, loadBillingBundle]);

  useEffect(() => {
    if (perms.canAccessSuperAdmin && activeTab === 'super_admin' && !superAdminMetrics) {
      void loadSuperAdminMetrics();
    }
  }, [perms.canAccessSuperAdmin, activeTab, superAdminMetrics, loadSuperAdminMetrics]);

  // --------------------------------------------------------------------------
  // MUTATION HANDLERS (ALL SERVER-VERIFIED & RBAC-GATED)
  // --------------------------------------------------------------------------

  const handleConfirmTrialStart = async () => {
    if (!orgId || !perms.canManageSubscription || !trialConfirmPlan) return;
    setMutatingSubscription(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/trial`, {
        method: 'POST',
        body: { planKey: trialConfirmPlan.key },
      });
      setToast({
        tone: 'success',
        message: `${trialConfirmPlan.trialDays}-day free trial on ${trialConfirmPlan.name} started.`,
      });
      setTrialConfirmPlan(null);
      await loadBillingBundle();
      setActiveTab('overview');
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to start free trial.' });
    } finally {
      setMutatingSubscription(false);
    }
  };

  const handleConfirmFreeDowngrade = async () => {
    if (!orgId || !perms.canManageSubscription || !downgradeConfirmPlan) return;
    setMutatingSubscription(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/trial`, {
        method: 'POST',
        body: { planKey: 'free' as PlanKey },
      });
      setToast({
        tone: 'success',
        message: 'Workspace plan updated to Free tier. Existing business records were preserved.',
      });
      setDowngradeConfirmPlan(null);
      await loadBillingBundle();
      setActiveTab('overview');
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to switch to Free plan.' });
    } finally {
      setMutatingSubscription(false);
    }
  };

  const handleOpenCheckout = async (targetPlan: SaaSPlan) => {
    if (!orgId || !perms.canManageSubscription) return;
    if (checkoutInFlightRef.current || !canInitiateCheckoutAction(checkoutPhase)) {
      return;
    }

    checkoutInFlightRef.current = true;
    setCheckoutTargetPlan(targetPlan);
    setCheckoutOrder(null);
    setCheckoutError(null);
    setCheckoutPhase('creating_order');

    try {
      const order = await apiRequest<CheckoutOrderPayload>(
        `/api/organizations/${orgId}/billing/checkout`,
        {
          method: 'POST',
          body: {
            planKey: targetPlan.key,
            billingCycle,
            provider: 'razorpay',
          },
        }
      );
      setCheckoutOrder(order);
      setLastKnownGatewayMode(order.isLiveMode ? 'live' : 'test');
      setCheckoutPhase(order.keyId ? 'ready_for_gateway' : 'provider_unconfigured');
      if (!order.keyId) {
        setCheckoutError(
          'Server created a pending order, but RAZORPAY_KEY_ID is not configured for browser checkout.'
        );
      }
      // Refresh bundle so newly created issued invoice & pending tx appear accurately
      void loadBillingBundle();
    } catch (err: any) {
      const msg = err?.message || 'Unable to initialize subscription checkout order.';
      setCheckoutError(msg);
      setCheckoutPhase(classifyPaymentError(msg));
    } finally {
      checkoutInFlightRef.current = false;
    }
  };

  const handleProceedToRazorpay = async () => {
    if (!orgId || !perms.canManageSubscription || !checkoutOrder) return;
    if (checkoutInFlightRef.current) return;

    const guard = canSubmitGatewayPayment(checkoutPhase, checkoutOrder);
    if (!guard.allowed) {
      setCheckoutError(guard.reason || 'Checkout cannot be submitted right now.');
      return;
    }

    checkoutInFlightRef.current = true;
    setCheckoutError(null);
    setCheckoutPhase('gateway_open');

    try {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        throw new Error('Browser environment is required to launch Razorpay Checkout.');
      }

      if (!(window as any).Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const existingScript = document.querySelector<HTMLScriptElement>(
            'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
          );
          if (existingScript) {
            existingScript.addEventListener('load', () => resolve(), { once: true });
            existingScript.addEventListener(
              'error',
              () => reject(new Error('Unable to load Razorpay Checkout script.')),
              { once: true }
            );
            return;
          }
          const script = document.createElement('script');
          script.src = 'https://checkout.razorpay.com/v1/checkout.js';
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Unable to load Razorpay Checkout script.'));
          document.body.appendChild(script);
        });
      }

      const RazorpayCheckout = (window as any).Razorpay;
      if (typeof RazorpayCheckout !== 'function') {
        throw new Error('Razorpay Checkout SDK failed to initialize.');
      }

      const paymentResult = await new Promise<{
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }>((resolve, reject) => {
        const instance = new RazorpayCheckout({
          key: checkoutOrder.keyId,
          amount: checkoutOrder.amountInPaise,
          currency: checkoutOrder.currency,
          name: 'NEXORA BUSINESS AI',
          description: `${checkoutOrder.planName} (${checkoutOrder.billingCycle})`,
          order_id: checkoutOrder.orderId,
          handler: (response: any) => resolve(response),
          modal: {
            ondismiss: () =>
              reject(new Error('Payment window was closed before completion.')),
          },
          theme: { color: '#7C3AED' },
        });
        instance.on('payment.failed', (response: any) => {
          reject(new Error(response?.error?.description || 'Razorpay payment failed.'));
        });
        instance.open();
      });

      // Never trust client-side payment success alone — always verify cryptographically on server
      setCheckoutPhase('verifying_server');
      const verification = await apiRequest<{ success?: boolean }>(
        `/api/organizations/${orgId}/billing/verify-payment`,
        {
          method: 'POST',
          body: {
            transactionId: checkoutOrder.transactionId,
            providerOrderId: paymentResult.razorpay_order_id,
            providerPaymentId: paymentResult.razorpay_payment_id,
            providerSignature: paymentResult.razorpay_signature,
          },
        }
      );

      if (!verification?.success) {
        throw new Error('Backend server did not confirm payment verification.');
      }

      setCheckoutPhase('verified');
      setToast({
        tone: 'success',
        message: `Payment verified by server. ${checkoutOrder.planName} subscription is now active.`,
      });
      setCheckoutTargetPlan(null);
      setCheckoutOrder(null);
      setCheckoutPhase('idle');
      await loadBillingBundle();
      setActiveTab('overview');
    } catch (err: any) {
      const msg = err?.message || 'Payment verification failed.';
      setCheckoutError(msg);
      setCheckoutPhase(classifyPaymentError(msg));
      await loadBillingBundle();
    } finally {
      checkoutInFlightRef.current = false;
    }
  };

  const handleConfirmCancelSubscription = async () => {
    if (!orgId || !perms.canManageSubscription) return;
    setMutatingSubscription(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/cancel`, {
        method: 'POST',
        body: { atPeriodEnd: true, reason: cancelReason },
      });
      setToast({
        tone: 'success',
        message:
          'Subscription scheduled to cancel at period end. Workspace data will remain intact.',
      });
      setCancelModalOpen(false);
      await loadBillingBundle();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to schedule cancellation.' });
    } finally {
      setMutatingSubscription(false);
    }
  };

  const handleConfirmReactivateSubscription = async () => {
    if (!orgId || !perms.canManageSubscription) return;
    setMutatingSubscription(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/reactivate`, {
        method: 'POST',
      });
      setToast({ tone: 'success', message: 'Subscription auto-renewal resumed.' });
      setReactivateConfirmOpen(false);
      await loadBillingBundle();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to reactivate subscription.' });
    } finally {
      setMutatingSubscription(false);
    }
  };

  const handleSaveBillingProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !perms.canManageBillingProfile) return;

    const errors = validateBillingProfileDraft(profileDraft);
    setProfileErrors(errors);
    if (errors.length > 0) return;

    setSavingProfile(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/profile`, {
        method: 'POST',
        body: {
          legalBusinessName: profileDraft.legalBusinessName.trim(),
          billingEmail: profileDraft.billingEmail.trim(),
          billingPhone: profileDraft.billingPhone.trim() || null,
          gstin: profileDraft.gstin.trim().toUpperCase() || null,
          pan: profileDraft.pan.trim().toUpperCase() || null,
          addressLine1: profileDraft.addressLine1.trim(),
          addressLine2: profileDraft.addressLine2.trim() || null,
          city: profileDraft.city.trim(),
          state: profileDraft.state.trim(),
          postalCode: profileDraft.postalCode.trim(),
          country: profileDraft.country.trim() || 'India',
        },
      });
      setToast({ tone: 'success', message: 'Billing and GST profile saved.' });
      await loadBillingBundle();
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to save billing profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveSuperAdminPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!perms.canAccessSuperAdmin || !editPlanModal) return;
    setSavingPlan(true);
    try {
      await apiRequest('/api/super-admin/plans', {
        method: 'POST',
        body: editPlanModal as unknown as Record<string, unknown>,
      });
      setToast({ tone: 'success', message: `Plan "${editPlanModal.name}" updated.` });
      setEditPlanModal(null);
      await Promise.all([loadBillingBundle(), loadSuperAdminMetrics()]);
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Failed to update SaaS plan.' });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleConfirmSuperAdminRefund = async () => {
    if (!perms.canAccessSuperAdmin || !refundTargetTx) return;
    setProcessingRefund(true);
    try {
      const res = await apiRequest<{ refund?: { status?: string } }>('/api/super-admin/refunds', {
        method: 'POST',
        body: {
          transactionId: refundTargetTx.id,
          reason: refundReason.trim() || 'Super Admin approved refund',
        },
      });
      const status = res?.refund?.status || 'pending';
      if (status === 'processed') {
        setToast({ tone: 'success', message: 'Refund processed by payment provider and logged.' });
      } else {
        setToast({
          tone: 'warning',
          message: `Refund recorded with status "${status}". No live gateway payout occurred because live provider credentials are inactive.`,
        });
      }
      setRefundTargetTx(null);
      await Promise.all([loadSuperAdminMetrics(), loadBillingBundle()]);
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Refund request failed.' });
    } finally {
      setProcessingRefund(false);
    }
  };

  // --------------------------------------------------------------------------
  // FAIL-CLOSED ACCESS GUARD
  // --------------------------------------------------------------------------

  if (!perms.canView) {
    return (
      <div className="py-8">
        <EmptyState
          icon={<Lock className="w-5 h-5 text-slate-400" />}
          title="Access Restricted"
          description="You do not have permission to view Subscription & Billing records for this workspace. Contact your organization Owner or Admin to request access."
        />
      </div>
    );
  }

  const tabs: TabItem<BillingTabId>[] = [
    { id: 'overview', label: 'Overview & Current Plan', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    {
      id: 'plans',
      label: 'Plans & Comparison',
      icon: <Layers className="w-3.5 h-3.5" />,
      badge: parsedPlans.length > 0 ? parsedPlans.length : undefined,
    },
    {
      id: 'usage',
      label: 'Usage & Limits',
      icon: <BarChart3 className="w-3.5 h-3.5" />,
      badge:
        overview && overview.quotasExceededCount > 0 ? overview.quotasExceededCount : undefined,
    },
    {
      id: 'history',
      label: 'Billing History & Invoices',
      icon: <Receipt className="w-3.5 h-3.5" />,
      badge: overview ? overview.totalInvoicesCount : undefined,
    },
    { id: 'payment_details', label: 'Payment Details', icon: <CreditCard className="w-3.5 h-3.5" /> },
    { id: 'settings', label: 'Billing Settings', icon: <FileText className="w-3.5 h-3.5" /> },
    ...(perms.canAccessSuperAdmin
      ? [
          {
            id: 'super_admin' as const,
            label: 'Platform Revenue (Super Admin)',
            icon: <TrendingUp className="w-3.5 h-3.5" />,
          },
        ]
      : []),
  ];

  const sub = scopedBundle?.subscription || null;
  const currentPlan = scopedBundle?.plan || null;
  const canScheduleCancel = Boolean(
    perms.canManageSubscription &&
      sub &&
      !sub.cancelAtPeriodEnd &&
      sub.status === 'active' &&
      overview &&
      !overview.isFreeTier
  );

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Subscription & Billing
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage workspace plan tier, server-metered usage limits, GST tax invoices, and billing profile for{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {activeOrg?.name || 'Active Organization'}
            </span>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => {
              void loadBillingBundle();
              if (perms.canAccessSuperAdmin && activeTab === 'super_admin') {
                void loadSuperAdminMetrics();
              }
            }}
          >
            Refresh
          </Button>
          {perms.canManageSubscription && (
            <Button
              variant="primary"
              size="sm"
              rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
              onClick={() => setActiveTab('plans')}
            >
              Manage Plan
            </Button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <Tabs<BillingTabId>
        tabs={tabs}
        activeTab={activeTab}
        onChange={setActiveTab}
        ariaLabel="Subscription and billing sections"
      />

      {loadError && !loading && (
        <ErrorState
          title="Unable to load Subscription & Billing"
          message={loadError}
          onRetry={() => void loadBillingBundle()}
        />
      )}

      {loading && !scopedBundle && <SkeletonLoader rows={5} />}

      {/* ==================================================================== */}
      {/* TAB 1: OVERVIEW & CURRENT PLAN                                       */}
      {/* ==================================================================== */}
      {activeTab === 'overview' && !loadError && (
        <div className="space-y-6">
          {!overview || !sub ? (
            !loading && (
              <EmptyState
                icon={<CreditCard className="w-5 h-5" />}
                title="Subscription record unavailable"
                description="No subscription record was returned for the active organization. Refresh to retry or verify backend database availability."
                action={
                  <Button variant="secondary" size="sm" onClick={() => void loadBillingBundle()}>
                    Retry Loading
                  </Button>
                }
              />
            )
          ) : (
            <>
              {/* Lifecycle Status Alerts */}
              {sub.status === 'trialing' && sub.trialEnd && (
                <AlertBanner
                  tone="info"
                  title={`Free Trial Active — ${
                    overview.trialDaysRemaining !== null
                      ? `${overview.trialDaysRemaining} day${overview.trialDaysRemaining === 1 ? '' : 's'} remaining`
                      : 'Active'
                  }`}
                  action={
                    perms.canManageSubscription ? (
                      <Button variant="primary" size="sm" onClick={() => setActiveTab('plans')}>
                        Upgrade Plan
                      </Button>
                    ) : undefined
                  }
                >
                  Your trial on the <span className="font-semibold">{overview.planName}</span> tier ends on{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {formatBillingDate(sub.trialEnd)}
                  </span>
                  . Paid plans activate only after completing server-verified checkout.
                </AlertBanner>
              )}

              {sub.status === 'past_due' && (
                <AlertBanner
                  tone="warning"
                  title="Payment Past Due — Grace Period Active"
                  action={
                    perms.canManageSubscription ? (
                      <Button variant="primary" size="sm" onClick={() => setActiveTab('plans')}>
                        Renew Subscription
                      </Button>
                    ) : undefined
                  }
                >
                  A recent subscription payment failed.
                  {sub.gracePeriodEnd ? (
                    <>
                      {' '}
                      Your grace period ends on{' '}
                      <span className="font-mono tabular-nums font-semibold">
                        {formatBillingDate(sub.gracePeriodEnd)}
                      </span>
                      {overview.graceDaysRemaining !== null
                        ? ` (${overview.graceDaysRemaining} day${overview.graceDaysRemaining === 1 ? '' : 's'} left)`
                        : ''}
                      .
                    </>
                  ) : null}
                </AlertBanner>
              )}

              {sub.cancelAtPeriodEnd && (
                <AlertBanner
                  tone="warning"
                  title="Cancellation Scheduled at Period End"
                  action={
                    perms.canManageSubscription ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={() => setReactivateConfirmOpen(true)}
                      >
                        Resume Auto-Renewal
                      </Button>
                    ) : undefined
                  }
                >
                  Your <span className="font-semibold">{overview.planName}</span> plan will remain active until{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {formatBillingDate(overview.renewalOrExpiryDate)}
                  </span>
                  , then transition to Free without deleting workspace records.
                </AlertBanner>
              )}

              {/* KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                  label="Current Plan"
                  value={overview.planName}
                  subtext={
                    overview.isFreeTier
                      ? 'Free tier · No recurring charge'
                      : `${formatMoneyAmount(overview.recurringAmount, overview.currency)} / ${overview.billingCycle}`
                  }
                  icon={<ShieldCheck className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
                  onClick={() => setActiveTab('plans')}
                />
                <KpiCard
                  label={overview.renewalLabel}
                  value={
                    overview.renewalOrExpiryDate
                      ? formatBillingDate(overview.renewalOrExpiryDate)
                      : 'Not Scheduled'
                  }
                  subtext={`Status: ${overview.statusMeta.label}${
                    overview.trialDaysRemaining !== null
                      ? ` · ${overview.trialDaysRemaining}d trial left`
                      : ''
                  }`}
                  icon={<FileText className="w-4 h-4 text-slate-500" />}
                />
                <KpiCard
                  label="Workspace Seats"
                  value={`${overview.teamMembersUsed} / ${overview.teamMembersLimit}`}
                  subtext={`Storage: ${formatStorageQuota(overview.storageUsedMb)} / ${formatStorageQuota(overview.storageLimitMb)}`}
                  icon={<Users className="w-4 h-4 text-slate-500" />}
                  onClick={() => setActiveTab('usage')}
                />
                <KpiCard
                  label="Verified Billing Paid"
                  value={formatMoneyAmount(overview.totalPaidAmount, overview.currency)}
                  subtext={`${overview.paidInvoicesCount} paid · ${overview.unpaidInvoicesCount} unpaid invoice${overview.unpaidInvoicesCount === 1 ? '' : 's'}`}
                  icon={<Receipt className="w-4 h-4 text-slate-500" />}
                  onClick={() => setActiveTab('history')}
                />
              </div>

              {/* Current Plan Summary + Top Usage Quotas */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <Card className="lg:col-span-2 flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                            {overview.planName} Plan
                          </h2>
                          <SubscriptionStatusBadge status={sub.status} />
                          {sub.cancelAtPeriodEnd && (
                            <StatusBadge tone="warning">Cancels at Period End</StatusBadge>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {currentPlan?.description ||
                            'Active workspace subscription configured in NEXORA.'}
                        </p>
                      </div>

                      <div className="sm:text-right shrink-0">
                        <div className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
                          {formatMoneyAmount(overview.recurringAmount, overview.currency)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                          {overview.isFreeTier
                            ? 'Free Tier'
                            : `Billed ${overview.billingCycle}`}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                      <div className="space-y-0.5">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Period Start
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatBillingDate(overview.startDate)}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {overview.renewalLabel}
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatBillingDate(overview.renewalOrExpiryDate)}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Billing Cycle
                        </div>
                        <div className="font-semibold capitalize text-slate-900 dark:text-white">
                          {overview.billingCycle}
                        </div>
                      </div>
                      <div className="space-y-0.5">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Payment Provider
                        </div>
                        <div className="font-semibold uppercase text-slate-900 dark:text-white">
                          {overview.paymentProvider || 'Not Linked'}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {overview.lastCapturedPaymentAt
                        ? `Last verified payment: ${formatMoneyAmount(overview.lastCapturedPaymentAmount, overview.currency)} on ${formatBillingDate(overview.lastCapturedPaymentAt)}`
                        : 'No captured subscription payments recorded yet.'}
                    </div>
                    {perms.canManageSubscription && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => setActiveTab('plans')}
                        >
                          Compare & Change Plan
                        </Button>
                        {canScheduleCancel && (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => setCancelModalOpen(true)}
                          >
                            Cancel Subscription
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </Card>

                {/* Top Usage Snapshot */}
                <Card className="space-y-4">
                  <CardHeader
                    title={`Metered Quotas (${usageSummary.period})`}
                    actions={
                      <Button variant="ghost" size="sm" onClick={() => setActiveTab('usage')}>
                        All Quotas
                      </Button>
                    }
                  />
                  <div className="space-y-3.5">
                    {usageSummary.tracked.slice(0, 4).map((item) => (
                      <div key={item.metric} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-700 dark:text-slate-300 truncate">
                            {item.label}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {item.used.toLocaleString()} /{' '}
                            {item.limit !== null ? item.limit.toLocaleString() : '—'} {item.unit}
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              item.state === 'limit_reached'
                                ? 'bg-red-500'
                                : item.state === 'near_limit'
                                ? 'bg-amber-500'
                                : 'bg-violet-600'
                            }`}
                            style={{ width: `${Math.min(100, item.percentage ?? 0)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              {/* Recent Billing Activity */}
              <Card>
                <CardHeader
                  title="Recent Billing Activity"
                  subtitle="Latest platform subscription invoices and payment transactions."
                  actions={
                    <Button variant="outline" size="sm" onClick={() => setActiveTab('history')}>
                      Open Full History
                    </Button>
                  }
                />
                {(scopedBundle?.invoices.length || 0) === 0 &&
                (scopedBundle?.transactions.length || 0) === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No subscription invoices or payment transactions have been recorded for this organization yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Latest Invoices
                      </h3>
                      {(scopedBundle?.invoices || []).slice(0, 4).map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-b-0 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                              {inv.invoiceNumber}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {formatBillingDate(inv.issuedAt)} · {inv.billingCycle}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {formatMoneyAmount(inv.totalAmount, inv.currency)}
                            </span>
                            <InvoiceStatusBadge status={inv.status} />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Latest Transactions
                      </h3>
                      {(scopedBundle?.transactions || []).slice(0, 4).map((tx) => (
                        <div
                          key={tx.id}
                          className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800 last:border-b-0 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                              TX-{tx.id} · {tx.provider.toUpperCase()}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {formatBillingDateTime(tx.createdAt)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {formatMoneyAmount(tx.amount, tx.currency)}
                            </span>
                            <TransactionStatusBadge status={tx.status} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: PLANS & COMPARISON                                            */}
      {/* ==================================================================== */}
      {activeTab === 'plans' && !loadError && (
        <PlansComparisonView
          parsedPlans={parsedPlans}
          billingCycle={billingCycle}
          onBillingCycleChange={setBillingCycle}
          canManage={perms.canManageSubscription}
          busyAction={mutatingSubscription || checkoutPhase === 'creating_order'}
          onSelectPaidPlan={(plan) => void handleOpenCheckout(plan)}
          onRequestTrial={(plan) => setTrialConfirmPlan(plan)}
          onRequestFreeDowngrade={(plan) => setDowngradeConfirmPlan(plan)}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 3: USAGE & LIMITS                                                */}
      {/* ==================================================================== */}
      {activeTab === 'usage' && !loadError && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Server-Metered Usage & Configured Limits"
              subtitle={`Billing metering period: ${usageSummary.period}. Figures are read from organization_usage_aggregates and active membership counts.`}
            />
            {usageSummary.tracked.length === 0 ? (
              <EmptyState
                title="No usage quotas available"
                description="Usage metrics will display once the organization subscription bundle is loaded."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {usageSummary.tracked.map((item) => (
                  <div
                    key={item.metric}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                          {item.label}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          Used: {item.used.toLocaleString()} {item.unit} · Limit:{' '}
                          {item.state === 'unlimited'
                            ? 'Unlimited'
                            : item.limit !== null
                            ? `${item.limit.toLocaleString()} ${item.unit}`
                            : 'Not Tracked'}
                        </p>
                      </div>
                      <UsageLimitBadge state={item.state} label={item.stateLabel} />
                    </div>

                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          item.state === 'limit_reached'
                            ? 'bg-red-500'
                            : item.state === 'near_limit'
                            ? 'bg-amber-500'
                            : 'bg-violet-600'
                        }`}
                        style={{ width: `${Math.min(100, item.percentage ?? 0)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        {item.state === 'not_included'
                          ? '0 available on current tier'
                          : item.remaining !== null
                          ? `${item.remaining.toLocaleString()} ${item.unit} available`
                          : item.stateLabel}
                      </span>
                      {item.percentage !== null && (
                        <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                          {item.percentage}%
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.enforcementNote}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Honest Untracked Categories Disclosure */}
          <Card>
            <CardHeader
              title="Untracked / Uncapped Workspace Record Categories"
              subtitle="Categories below do not have numerical plan limits configured in the current billing schema."
            />
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {usageSummary.untracked.map((cat) => (
                <div
                  key={cat.category}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      {cat.category}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {cat.note}
                    </div>
                  </div>
                  <StatusBadge tone="neutral">Not Tracked</StatusBadge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: BILLING HISTORY & INVOICES                                    */}
      {/* ==================================================================== */}
      {activeTab === 'history' && !loadError && (
        <BillingHistoryPanel
          invoices={scopedBundle?.invoices || []}
          transactions={scopedBundle?.transactions || []}
          organizationName={activeOrg?.name || 'Organization'}
          canViewSensitive={perms.canViewSensitivePaymentDetails}
          canExport={perms.canExport}
          onNotify={(tone, message) => setToast({ tone, message })}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 5: PAYMENT DETAILS & GATEWAY STATUS                              */}
      {/* ==================================================================== */}
      {activeTab === 'payment_details' && !loadError && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Razorpay Checkout
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Primary supported payment provider for subscription orders.
                  </p>
                </div>
                <StatusBadge tone="success">Supported</StatusBadge>
              </div>

              <div className="space-y-2 text-xs border-t border-slate-200 dark:border-slate-800 pt-3">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Order & Verification</span>
                  <span className="font-mono text-slate-900 dark:text-white">
                    HMAC-SHA256 Verified
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Webhook Endpoint</span>
                  <span className="font-mono text-slate-900 dark:text-white">
                    /api/billing/webhooks/razorpay
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Runtime Credential Mode</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {lastKnownGatewayMode === 'live'
                      ? 'Live Mode (Verified)'
                      : lastKnownGatewayMode === 'test'
                      ? 'Test Sandbox (Verified)'
                      : 'Verified on Checkout Init'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">
                    Linked Customer Reference
                  </span>
                  <span className="font-mono text-slate-900 dark:text-white">
                    {maskPaymentReference(
                      sub?.providerCustomerId,
                      perms.canViewSensitivePaymentDetails
                    )}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">
                    Linked Subscription Ref
                  </span>
                  <span className="font-mono text-slate-900 dark:text-white">
                    {maskPaymentReference(
                      sub?.providerSubscriptionId,
                      perms.canViewSensitivePaymentDetails
                    )}
                  </span>
                </div>
              </div>
            </Card>

            <Card className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Stripe Payments
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    International card and multi-currency gateway adapter.
                  </p>
                </div>
                <StatusBadge tone="neutral">Unavailable</StatusBadge>
              </div>

              <div className="space-y-2 text-xs border-t border-slate-200 dark:border-slate-800 pt-3 text-slate-600 dark:text-slate-400">
                <p className="leading-relaxed">
                  Stripe checkout, payment signature verification, and Stripe webhooks are explicitly disabled in the current backend release. All subscription checkouts route through Razorpay.
                </p>
                <div className="flex justify-between gap-2 pt-1">
                  <span>Saved Card Vault / Auto-Pay UI</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Not Supported by Backend
                  </span>
                </div>
              </div>
            </Card>
          </div>

          <AlertBanner tone="info" title="Security & Credential Boundaries">
            Payment provider API secrets and webhook signing keys remain strictly on the backend server. Raw card numbers and CVVs are never collected, logged, or stored by NEXORA.
          </AlertBanner>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 6: BILLING SETTINGS & PROFILE                                    */}
      {/* ==================================================================== */}
      {activeTab === 'settings' && !loadError && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Legal Business & GST Billing Profile"
              subtitle="Persisted via POST /api/organizations/:orgId/billing/profile and applied to future platform GST tax invoices."
              icon={<Building2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
            />

            {!perms.canManageBillingProfile && (
              <div className="mb-4">
                <AlertBanner tone="info" title="Read-Only Billing Profile">
                  Only an organization Owner or Admin with billing edit permissions can update legal business and tax details.
                </AlertBanner>
              </div>
            )}

            {profileErrors.length > 0 && (
              <div className="mb-4">
                <AlertBanner tone="error" title="Please fix the following fields">
                  <ul className="list-disc pl-4 space-y-0.5">
                    {profileErrors.map((err) => (
                      <li key={err}>{err}</li>
                    ))}
                  </ul>
                </AlertBanner>
              </div>
            )}

            <form onSubmit={handleSaveBillingProfile} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input
                  label="Legal Business Name *"
                  value={profileDraft.legalBusinessName}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, legalBusinessName: e.target.value }))
                  }
                  placeholder="Acme Technologies Pvt Ltd"
                />
                <Input
                  label="Billing Email *"
                  type="email"
                  value={profileDraft.billingEmail}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, billingEmail: e.target.value }))
                  }
                  placeholder="finance@company.com"
                />
                <Input
                  label="Billing Phone"
                  value={profileDraft.billingPhone}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, billingPhone: e.target.value }))
                  }
                  placeholder="+91 98765 43210"
                />
                <Input
                  label="GSTIN (Optional, 15 characters)"
                  value={
                    perms.canViewSensitivePaymentDetails
                      ? profileDraft.gstin
                      : maskPaymentReference(profileDraft.gstin, false)
                  }
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  maxLength={15}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))
                  }
                  placeholder="29AAAAA0000A1Z5"
                />
                <Input
                  label="PAN (Optional, 10 characters)"
                  value={
                    perms.canViewSensitivePaymentDetails
                      ? profileDraft.pan
                      : maskPaymentReference(profileDraft.pan, false)
                  }
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  maxLength={10}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, pan: e.target.value.toUpperCase() }))
                  }
                  placeholder="AAAAA0000A"
                />
                <Input
                  label="Country"
                  value={profileDraft.country}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) => setProfileDraft((p) => ({ ...p, country: e.target.value }))}
                  placeholder="India"
                />
                <Input
                  label="Address Line 1"
                  value={profileDraft.addressLine1}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, addressLine1: e.target.value }))
                  }
                  placeholder="Street / Building / Tech Park"
                />
                <Input
                  label="Address Line 2"
                  value={profileDraft.addressLine2}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) =>
                    setProfileDraft((p) => ({ ...p, addressLine2: e.target.value }))
                  }
                  placeholder="Suite / Floor / Landmark"
                />
                <Input
                  label="City"
                  value={profileDraft.city}
                  disabled={!perms.canManageBillingProfile || savingProfile}
                  onChange={(e) => setProfileDraft((p) => ({ ...p, city: e.target.value }))}
                  placeholder="Bengaluru"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Input
                    label="State"
                    value={profileDraft.state}
                    disabled={!perms.canManageBillingProfile || savingProfile}
                    onChange={(e) => setProfileDraft((p) => ({ ...p, state: e.target.value }))}
                    placeholder="Karnataka"
                  />
                  <Input
                    label="Postal / PIN Code"
                    value={profileDraft.postalCode}
                    disabled={!perms.canManageBillingProfile || savingProfile}
                    onChange={(e) =>
                      setProfileDraft((p) => ({ ...p, postalCode: e.target.value }))
                    }
                    placeholder="560095"
                  />
                </div>
              </div>

              {perms.canManageBillingProfile && (
                <div className="pt-2 flex justify-end">
                  <Button type="submit" variant="primary" size="sm" loading={savingProfile}>
                    Save Billing Profile
                  </Button>
                </div>
              )}
            </form>
          </Card>

          {/* Subscription Lifecycle Governance */}
          {sub && (
            <Card>
              <CardHeader
                title="Subscription Renewal & Cancellation"
                subtitle="Manage scheduled period-end cancellation or resume auto-renewal."
              />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {sub.cancelAtPeriodEnd
                      ? 'Scheduled for Cancellation'
                      : overview?.isFreeTier
                      ? 'Active on Free Tier'
                      : 'Active Recurring Subscription'}
                  </div>
                  <p className="text-slate-500 dark:text-slate-400">
                    {sub.cancelAtPeriodEnd
                      ? `Plan will transition to Free after ${formatBillingDate(overview?.renewalOrExpiryDate)}. No workspace data will be deleted.`
                      : overview?.isFreeTier
                      ? 'Free tier workspaces do not incur recurring billing charges.'
                      : 'Cancelling schedules transition to the Free plan at the end of the current paid period.'}
                  </p>
                </div>

                {perms.canManageSubscription && (
                  <div className="shrink-0">
                    {sub.cancelAtPeriodEnd ? (
                      <Button
                        variant="primary"
                        size="sm"
                        leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={() => setReactivateConfirmOpen(true)}
                      >
                        Resume Auto-Renewal
                      </Button>
                    ) : canScheduleCancel ? (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setCancelModalOpen(true)}
                      >
                        Schedule Cancellation
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 7: SUPER ADMIN PLATFORM REVENUE & PLANS                          */}
      {/* ==================================================================== */}
      {activeTab === 'super_admin' && perms.canAccessSuperAdmin && (
        <div className="space-y-6">
          {loadingSuperAdmin && !superAdminMetrics ? (
            <SkeletonLoader rows={5} />
          ) : !superAdminMetrics ? (
            <EmptyState
              title="Platform billing analytics unavailable"
              description="Refresh to fetch Super Admin MRR, plan configuration, and tenant subscription metrics."
              action={
                <Button variant="secondary" size="sm" onClick={() => void loadSuperAdminMetrics()}>
                  Load Platform Metrics
                </Button>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                  label="Platform MRR"
                  value={formatMoneyAmount(superAdminMetrics.mrr, superAdminMetrics.currency)}
                  subtext={`ARR: ${formatMoneyAmount(superAdminMetrics.arr, superAdminMetrics.currency)}`}
                  icon={<TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                />
                <KpiCard
                  label="Active Subscriptions"
                  value={superAdminMetrics.totalActiveSubscriptions}
                  subtext={`${superAdminMetrics.totalTrialingSubscriptions} trialing · ${superAdminMetrics.totalPastDueSubscriptions} past due`}
                />
                <KpiCard
                  label="Trial Conversion"
                  value={`${superAdminMetrics.trialConversionPercent}%`}
                  subtext={`Churn: ${superAdminMetrics.churnRatePercent}%`}
                />
                <KpiCard
                  label="Payment Success Rate"
                  value={`${superAdminMetrics.paymentSuccessRatePercent}%`}
                  subtext={`${superAdminMetrics.recentTransactions.length} recent transactions`}
                />
              </div>

              <Card>
                <CardHeader
                  title="Configured SaaS Plans"
                  subtitle="Super Admin plan pricing and monthly quota controls."
                />
                <TableContainer>
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Plan</th>
                        <th className="px-4 py-3 font-semibold text-right">Monthly</th>
                        <th className="px-4 py-3 font-semibold text-right">Annual</th>
                        <th className="px-4 py-3 font-semibold text-right">Trial</th>
                        <th className="px-4 py-3 font-semibold text-right">Seats</th>
                        <th className="px-4 py-3 font-semibold text-right">AI Quota</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {superAdminMetrics.plans.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                            {p.name}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {formatMoneyAmount(p.monthlyPrice, p.currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {formatMoneyAmount(p.annualPrice, p.currency)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {p.trialDays}d
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {p.maxUsers}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {p.aiRequestsQuota.toLocaleString()}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge tone={p.isActive ? 'success' : 'neutral'}>
                              {p.isActive ? 'Active' : 'Inactive'}
                            </StatusBadge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setEditPlanModal({ ...p })}
                            >
                              Configure
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableContainer>
              </Card>

              <Card>
                <CardHeader
                  title="Recent Platform Transactions & Refunds"
                  subtitle="Issue server-verified refunds for captured payments (live credentials required for real payouts)."
                />
                <TableContainer>
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-3 font-semibold">TX</th>
                        <th className="px-4 py-3 font-semibold">Org ID</th>
                        <th className="px-4 py-3 font-semibold">Date</th>
                        <th className="px-4 py-3 font-semibold text-right">Amount</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {superAdminMetrics.recentTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                            No platform transactions recorded yet.
                          </td>
                        </tr>
                      ) : (
                        superAdminMetrics.recentTransactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-white">
                              TX-{tx.id}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              #{tx.organizationId}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {formatBillingDateTime(tx.createdAt)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                              {formatMoneyAmount(tx.amount, tx.currency)}
                            </td>
                            <td className="px-4 py-3">
                              <TransactionStatusBadge status={tx.status} />
                            </td>
                            <td className="px-4 py-3 text-right">
                              {tx.status === 'captured' ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setRefundTargetTx(tx)}
                                >
                                  Refund
                                </Button>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </TableContainer>
              </Card>
            </>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODALS & CONFIRMATION DIALOGS                                        */}
      {/* ==================================================================== */}

      <SubscriptionCheckoutModal
        isOpen={Boolean(checkoutTargetPlan)}
        targetPlan={checkoutTargetPlan}
        order={checkoutOrder}
        phase={checkoutPhase}
        errorMessage={checkoutError}
        onClose={() => {
          setCheckoutTargetPlan(null);
          setCheckoutOrder(null);
          setCheckoutPhase('idle');
          setCheckoutError(null);
        }}
        onProceedToRazorpay={() => void handleProceedToRazorpay()}
      />

      <ConfirmDialog
        isOpen={Boolean(trialConfirmPlan)}
        onClose={() => setTrialConfirmPlan(null)}
        onConfirm={() => void handleConfirmTrialStart()}
        loading={mutatingSubscription}
        title={
          trialConfirmPlan
            ? `Start ${trialConfirmPlan.trialDays}-Day Free Trial on ${trialConfirmPlan.name}?`
            : 'Start Free Trial'
        }
        description="Your workspace will be placed on a time-limited trial without initiating any charge. Each organization can use one free trial."
        confirmLabel="Start Free Trial"
      />

      <ConfirmDialog
        isOpen={Boolean(downgradeConfirmPlan)}
        onClose={() => setDowngradeConfirmPlan(null)}
        onConfirm={() => void handleConfirmFreeDowngrade()}
        loading={mutatingSubscription}
        danger
        title="Switch Workspace to Free Plan?"
        description="Your organization will transition to Free tier quotas immediately. Existing customers, invoices, and business records are not deleted, but features above Free tier quotas will be restricted."
        confirmLabel="Switch to Free Plan"
      />

      <ConfirmDialog
        isOpen={reactivateConfirmOpen}
        onClose={() => setReactivateConfirmOpen(false)}
        onConfirm={() => void handleConfirmReactivateSubscription()}
        loading={mutatingSubscription}
        title="Resume Subscription Auto-Renewal?"
        description="This clears the scheduled period-end cancellation and keeps your current subscription tier active."
        confirmLabel="Resume Auto-Renewal"
      />

      {/* Cancel Subscription Modal with Reason */}
      <Modal
        isOpen={cancelModalOpen}
        onClose={() => {
          if (!mutatingSubscription) setCancelModalOpen(false);
        }}
        title="Schedule Subscription Cancellation"
        subtitle="Your paid access continues through the end of the current billing period."
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={mutatingSubscription}
              onClick={() => setCancelModalOpen(false)}
            >
              Keep Subscription
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={mutatingSubscription}
              onClick={() => void handleConfirmCancelSubscription()}
            >
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            Your workspace will stay on the <span className="font-semibold">{overview?.planName}</span> tier until{' '}
            <span className="font-mono tabular-nums font-semibold">
              {formatBillingDate(overview?.renewalOrExpiryDate)}
            </span>
            , then transition to Free. None of your CRM, financial, or operational records will be deleted.
          </p>
          <Select
            label="Reason for cancellation"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          >
            <option value="Cost optimization">Cost optimization</option>
            <option value="Switching to another provider">Switching to another provider</option>
            <option value="Temporary pause in operations">Temporary pause in operations</option>
            <option value="Missing features">Missing features</option>
          </Select>
        </div>
      </Modal>

      {/* Super Admin Plan Editor Modal */}
      <Modal
        isOpen={Boolean(editPlanModal)}
        onClose={() => {
          if (!savingPlan) setEditPlanModal(null);
        }}
        title={editPlanModal ? `Configure Plan: ${editPlanModal.name}` : 'Configure Plan'}
        size="lg"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={savingPlan}
              onClick={() => setEditPlanModal(null)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="super-admin-plan-form"
              variant="primary"
              size="sm"
              loading={savingPlan}
            >
              Save Plan Changes
            </Button>
          </>
        }
      >
        {editPlanModal && (
          <form
            id="super-admin-plan-form"
            onSubmit={handleSaveSuperAdminPlan}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <Input
              label="Plan Name"
              value={editPlanModal.name}
              onChange={(e) => setEditPlanModal({ ...editPlanModal, name: e.target.value })}
            />
            <Input
              label="Trial Days"
              type="number"
              min={0}
              value={String(editPlanModal.trialDays)}
              onChange={(e) =>
                setEditPlanModal({ ...editPlanModal, trialDays: Number(e.target.value) || 0 })
              }
            />
            <Input
              label="Monthly Price"
              type="number"
              min={0}
              step="0.01"
              value={String(editPlanModal.monthlyPrice)}
              onChange={(e) =>
                setEditPlanModal({ ...editPlanModal, monthlyPrice: e.target.value })
              }
            />
            <Input
              label="Annual Price"
              type="number"
              min={0}
              step="0.01"
              value={String(editPlanModal.annualPrice)}
              onChange={(e) => setEditPlanModal({ ...editPlanModal, annualPrice: e.target.value })}
            />
            <Input
              label="Max Workspace Seats"
              type="number"
              min={1}
              value={String(editPlanModal.maxUsers)}
              onChange={(e) =>
                setEditPlanModal({ ...editPlanModal, maxUsers: Number(e.target.value) || 1 })
              }
            />
            <Input
              label="AI Requests / Month"
              type="number"
              min={0}
              value={String(editPlanModal.aiRequestsQuota)}
              onChange={(e) =>
                setEditPlanModal({
                  ...editPlanModal,
                  aiRequestsQuota: Number(e.target.value) || 0,
                })
              }
            />
            <Input
              label="Automation Runs / Month"
              type="number"
              min={0}
              value={String(editPlanModal.automationExecutionsQuota)}
              onChange={(e) =>
                setEditPlanModal({
                  ...editPlanModal,
                  automationExecutionsQuota: Number(e.target.value) || 0,
                })
              }
            />
            <Input
              label="WhatsApp Messages / Month"
              type="number"
              min={0}
              value={String(editPlanModal.whatsappMessagesQuota)}
              onChange={(e) =>
                setEditPlanModal({
                  ...editPlanModal,
                  whatsappMessagesQuota: Number(e.target.value) || 0,
                })
              }
            />
          </form>
        )}
      </Modal>

      {/* Super Admin Refund Confirmation Modal */}
      <Modal
        isOpen={Boolean(refundTargetTx)}
        onClose={() => {
          if (!processingRefund) setRefundTargetTx(null);
        }}
        title={refundTargetTx ? `Issue Refund for TX-${refundTargetTx.id}` : 'Issue Refund'}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={processingRefund}
              onClick={() => setRefundTargetTx(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={processingRefund}
              onClick={() => void handleConfirmSuperAdminRefund()}
            >
              Submit Refund
            </Button>
          </>
        }
      >
        {refundTargetTx && (
          <div className="space-y-4 text-xs">
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
              Submitting refund for{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                {formatMoneyAmount(refundTargetTx.amount, refundTargetTx.currency)}
              </span>{' '}
              on Organization <span className="font-mono">#{refundTargetTx.organizationId}</span>. Financial records are marked refunded only if the live payment provider confirms processing.
            </p>
            <Input
              label="Refund Reason"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
            />
          </div>
        )}
      </Modal>

      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
