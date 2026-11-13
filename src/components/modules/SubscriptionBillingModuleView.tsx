import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileText,
  HelpCircle,
  Info,
  Layers,
  Lock,
  Percent,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  BillingCycle,
  OrganizationBillingProfile,
  PlanKey,
  SaaSPlan,
  SubscriptionBundle,
  SuperAdminBillingMetrics,
} from '../../types/billing.ts';

type ActiveTab =
  | 'current_plan'
  | 'available_plans'
  | 'usage_limits'
  | 'payment_methods'
  | 'billing_history'
  | 'invoices_receipts'
  | 'subscription_settings'
  | 'super_admin_metrics';

export const SubscriptionBillingModuleView: React.FC = () => {
  const { activeOrg, apiRequest, effectiveRole, userProfile, formatCurrency } = useWorkspace();
  const orgId = activeOrg?.id;

  const [activeTab, setActiveTab] = useState<ActiveTab>('current_plan');
  const [loading, setLoading] = useState(false);
  const [bundle, setBundle] = useState<SubscriptionBundle | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Modals
  const [checkoutModalPlan, setCheckoutModalPlan] = useState<SaaSPlan | null>(null);
  const [checkoutData, setCheckoutData] = useState<any | null>(null);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [viewInvoiceModal, setViewInvoiceModal] = useState<any | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('Cost optimization');

  // Super Admin state
  const [superAdminMetrics, setSuperAdminMetrics] = useState<SuperAdminBillingMetrics | null>(null);
  const [editPlanModal, setEditPlanModal] = useState<SaaSPlan | null>(null);
  const [refundModalTx, setRefundModalTx] = useState<any | null>(null);
  const [refundReason, setRefundReason] = useState('Customer dissatisfaction');

  // Billing Profile Form
  const [legalName, setLegalName] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [billingPhone, setBillingPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('India');
  const [savingProfile, setSavingProfile] = useState(false);

  const canManage = effectiveRole === 'owner' || effectiveRole === 'admin';
  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);

  // Load subscription bundle
  const loadBundle = async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const data = await apiRequest(`/api/organizations/${orgId}/billing/bundle`);
      setBundle(data);
      if (data.billingProfile) {
        setLegalName(data.billingProfile.legalBusinessName || '');
        setBillingEmail(data.billingProfile.billingEmail || '');
        setBillingPhone(data.billingProfile.billingPhone || '');
        setGstin(data.billingProfile.gstin || '');
        setPan(data.billingProfile.pan || '');
        setAddressLine(data.billingProfile.addressLine1 || '');
        setCity(data.billingProfile.city || '');
        setStateName(data.billingProfile.state || '');
        setPostalCode(data.billingProfile.postalCode || '');
        setCountry(data.billingProfile.country || 'India');
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to load subscription details.' });
    } finally {
      setLoading(false);
    }
  };

  // Load super admin metrics
  const loadSuperAdminMetrics = async () => {
    if (!isSuperAdmin) return;
    try {
      const data = await apiRequest('/api/super-admin/billing/analytics');
      setSuperAdminMetrics(data);
    } catch (err: any) {
      console.error('Failed to load super admin metrics:', err);
    }
  };

  useEffect(() => {
    loadBundle();
    if (isSuperAdmin) {
      loadSuperAdminMetrics();
    }
  }, [orgId, isSuperAdmin]);

  // Start Free Trial
  const handleStartTrial = async (planKey: PlanKey) => {
    if (!orgId) return;
    setLoading(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/trial`, {
        method: 'POST',
        body: { planKey },
      });
      setFeedback({ type: 'success', message: `14-day free trial on ${planKey.toUpperCase()} started successfully!` });
      await loadBundle();
      setActiveTab('current_plan');
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to start free trial.' });
    } finally {
      setLoading(false);
    }
  };

  // Start Checkout
  const handleOpenCheckout = async (targetPlan: SaaSPlan) => {
    if (!orgId) return;
    setCheckoutModalPlan(targetPlan);
    setCheckoutData(null);
    setFeedback(null);
    setLoading(true);
    try {
      const order = await apiRequest(`/api/organizations/${orgId}/billing/checkout`, {
        method: 'POST',
        body: {
          planKey: targetPlan.key,
          billingCycle,
          provider: 'razorpay',
        },
      });
      setCheckoutData(order);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to initialize checkout.' });
      setCheckoutModalPlan(null);
    } finally {
      setLoading(false);
    }
  };

  // Open Razorpay Checkout and verify the provider-signed callback on the server.
  const handleConfirmPayment = async () => {
    if (!orgId || !checkoutData) return;
    setProcessingPayment(true);
    setFeedback(null);
    try {
      if (!checkoutData.keyId || !checkoutData.orderId || !checkoutData.amountInPaise) {
        throw new Error('Razorpay checkout is not configured. Add valid Razorpay test credentials first.');
      }

      const loadRazorpay = async () => {
        if ((window as any).Razorpay) return;
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://checkout.razorpay.com/v1/checkout.js';
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Unable to load Razorpay Checkout. Please try again.'));
          document.body.appendChild(script);
        });
      };
      await loadRazorpay();

      const RazorpayCheckout = (window as any).Razorpay;
      const paymentResult = await new Promise<any>((resolve, reject) => {
        const checkout = new RazorpayCheckout({
          key: checkoutData.keyId,
          amount: checkoutData.amountInPaise,
          currency: checkoutData.currency,
          name: 'NEXORA BUSINESS AI',
          description: `${checkoutData.planName} subscription`,
          order_id: checkoutData.orderId,
          handler: (response: any) => resolve(response),
          modal: { ondismiss: () => reject(new Error('Payment window was closed before completion.')) },
          theme: { color: '#7C3AED' },
        });
        checkout.on('payment.failed', (response: any) => {
          reject(new Error(response?.error?.description || 'Razorpay payment failed.'));
        });
        checkout.open();
      });

      await apiRequest(`/api/organizations/${orgId}/billing/verify-payment`, {
        method: 'POST',
        body: {
          transactionId: checkoutData.transactionId,
          providerOrderId: paymentResult.razorpay_order_id,
          providerPaymentId: paymentResult.razorpay_payment_id,
          providerSignature: paymentResult.razorpay_signature,
        },
      });

      setFeedback({ type: 'success', message: `Payment verified. Your ${checkoutData.planName} plan is now active.` });
      setCheckoutModalPlan(null);
      setCheckoutData(null);
      await loadBundle();
      setActiveTab('current_plan');
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Payment could not be completed.' });
    } finally {
      setProcessingPayment(false);
    }
  };

  // Cancel subscription
  const handleCancelSubscription = async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/cancel`, {
        method: 'POST',
        body: { atPeriodEnd: true, reason: cancelReason },
      });
      setFeedback({
        type: 'success',
        message: 'Subscription scheduled for cancellation at the end of the current billing cycle. Data will not be deleted.',
      });
      setCancelConfirmOpen(false);
      await loadBundle();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to schedule cancellation.' });
    } finally {
      setLoading(false);
    }
  };

  // Reactivate subscription
  const handleReactivateSubscription = async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/reactivate`, {
        method: 'POST',
      });
      setFeedback({ type: 'success', message: 'Subscription auto-renewal reactivated successfully!' });
      await loadBundle();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to reactivate subscription.' });
    } finally {
      setLoading(false);
    }
  };

  // Save Billing Profile
  const handleSaveBillingProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setSavingProfile(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/organizations/${orgId}/billing/profile`, {
        method: 'POST',
        body: {
          legalBusinessName: legalName,
          billingEmail,
          billingPhone,
          gstin,
          pan,
          addressLine1: addressLine,
          city,
          state: stateName,
          postalCode,
          country,
        },
      });
      setFeedback({ type: 'success', message: 'Legal business details and GST profile updated.' });
      await loadBundle();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to save billing profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  // Super Admin: Save Plan edits
  const handleSavePlanEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPlanModal) return;
    setLoading(true);
    try {
      await apiRequest('/api/super-admin/plans', {
        method: 'POST',
        body: editPlanModal as any,
      });
      setFeedback({ type: 'success', message: `Plan '${editPlanModal.name}' updated successfully.` });
      setEditPlanModal(null);
      await loadBundle();
      await loadSuperAdminMetrics();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to update plan.' });
    } finally {
      setLoading(false);
    }
  };

  // Super Admin: Issue Refund
  const handleProcessRefund = async () => {
    if (!refundModalTx) return;
    setLoading(true);
    try {
      await apiRequest('/api/super-admin/refunds', {
        method: 'POST',
        body: {
          transactionId: refundModalTx.id,
          reason: refundReason,
        },
      });
      setFeedback({ type: 'success', message: 'Refund processed successfully and recorded in audit log.' });
      setRefundModalTx(null);
      await loadSuperAdminMetrics();
      await loadBundle();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Refund processing failed.' });
    } finally {
      setLoading(false);
    }
  };

  const sub = bundle?.subscription;
  const currentPlan = bundle?.plan;

  return (
    <div className="space-y-6">
      {/* Top Banner / Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-6 text-white shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <CreditCard className="w-6 h-6 text-violet-400" />
            <h1 className="text-xl font-bold tracking-tight">SaaS Subscription & Billing</h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-violet-500/20 text-violet-300 border border-violet-500/30">
              Phase 8 Live
            </span>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Manage organization plan tiers, automated renewals, GST-compliant tax invoices, and server-metered quotas for AI, WhatsApp, and automation executions.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => loadBundle()}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {isSuperAdmin && (
            <button
              onClick={() => setActiveTab('super_admin_metrics')}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                activeTab === 'super_admin_metrics'
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Super Admin SaaS Engine
            </button>
          )}
        </div>
      </div>

      {/* Feedback Messages */}
      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 p-4 rounded-xl text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
              : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-white cursor-pointer">
            &times;
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800 pb-1 scrollbar-none">
        {[
          { id: 'current_plan', label: 'Current Plan', icon: Shield },
          { id: 'available_plans', label: 'Available Plans', icon: Layers },
          { id: 'usage_limits', label: 'Usage & Limits', icon: Percent },
          { id: 'payment_methods', label: 'Payment Methods', icon: CreditCard },
          { id: 'billing_history', label: 'Billing History', icon: Clock },
          { id: 'invoices_receipts', label: 'Invoices & Receipts', icon: Receipt },
          { id: 'subscription_settings', label: 'Subscription Settings', icon: FileText },
          ...(isSuperAdmin ? [{ id: 'super_admin_metrics', label: 'Super Admin Analytics', icon: TrendingUp }] : []),
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as ActiveTab)}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                isActive
                  ? 'bg-violet-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CURRENT PLAN */}
      {activeTab === 'current_plan' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Active Subscription Summary Card */}
            <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      {currentPlan?.name || sub?.planName || 'Free'} Plan
                    </h2>
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        sub?.status === 'active'
                          ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                          : sub?.status === 'trialing'
                          ? 'bg-blue-500/20 text-blue-600 dark:text-blue-400 border border-blue-500/30'
                          : sub?.status === 'past_due'
                          ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                          : 'bg-slate-500/20 text-slate-600 dark:text-slate-400 border border-slate-500/30'
                      }`}
                    >
                      {sub?.status ? sub.status.toUpperCase() : 'ACTIVE'}
                    </span>
                    {sub?.cancelAtPeriodEnd && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-500/20 text-rose-500 border border-rose-500/30">
                        CANCELS AT PERIOD END
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {currentPlan?.description || 'Workspace plan subscription with access to core features.'}
                  </p>
                </div>

                <div className="text-right">
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">
                    {sub?.currency || 'INR'} {sub?.amount || '0.00'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                    per {sub?.billingCycle || 'month'}
                  </div>
                </div>
              </div>

              {/* Status Specific Alerts */}
              {sub?.status === 'trialing' && sub.trialEnd && (
                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-xs text-blue-600 dark:text-blue-400">
                  <Info className="w-4 h-4 shrink-0" />
                  <span>
                    Your 14-day free trial expires on <strong>{new Date(sub.trialEnd).toLocaleDateString()}</strong>. Upgrade to keep uninterrupted access to full capabilities.
                  </span>
                </div>
              )}

              {sub?.status === 'past_due' && (
                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Your recent payment was past due. You are within a 7-day grace period ending on{' '}
                    <strong>{sub.gracePeriodEnd ? new Date(sub.gracePeriodEnd).toLocaleDateString() : 'soon'}</strong>.
                  </span>
                </div>
              )}

              {sub?.cancelAtPeriodEnd && (
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 dark:text-rose-400">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>
                      Subscription will end on{' '}
                      <strong>{sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : 'billing period end'}</strong>.
                    </span>
                  </div>
                  {canManage && (
                    <button
                      onClick={handleReactivateSubscription}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold cursor-pointer"
                    >
                      Resume Auto-Renewal
                    </button>
                  )}
                </div>
              )}

              {/* Plan Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
                  <span className="text-xs text-slate-500 dark:text-slate-400 block">Billing Cycle</span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 capitalize">
                    {sub?.billingCycle || 'Monthly'}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
                  <span className="text-xs text-slate-500 dark:text-slate-400 block">Renews At</span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    {sub?.renewsAt ? new Date(sub.renewsAt).toLocaleDateString() : 'N/A'}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
                  <span className="text-xs text-slate-500 dark:text-slate-400 block">Team Seats</span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    {bundle?.teamMemberCount || 1} / {bundle?.maxUsersAllowed || 2}
                  </span>
                </div>
                <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl">
                  <span className="text-xs text-slate-500 dark:text-slate-400 block">Payment Method</span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 uppercase">
                    {sub?.paymentProvider || 'Razorpay UPI/Card'}
                  </span>
                </div>
              </div>

              {/* Quick Actions */}
              {canManage && (
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    onClick={() => setActiveTab('available_plans')}
                    className="flex items-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-xl shadow-md transition cursor-pointer"
                  >
                    <span>Change or Upgrade Plan</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  {!sub?.cancelAtPeriodEnd && sub?.status === 'active' && sub.amount !== '0.00' && (
                    <button
                      onClick={() => setCancelConfirmOpen(true)}
                      className="px-3.5 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-xl transition cursor-pointer"
                    >
                      Cancel Subscription
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Quick Usage Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Current Quotas ({bundle?.usage.period})
                </h3>
                <button
                  onClick={() => setActiveTab('usage_limits')}
                  className="text-xs text-violet-600 dark:text-violet-400 font-semibold hover:underline cursor-pointer"
                >
                  View Details
                </button>
              </div>

              <div className="space-y-3.5">
                {bundle?.usage.quotas.slice(0, 4).map((q) => (
                  <div key={q.metric} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400 truncate max-w-[140px]">{q.label}</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {q.used} / {q.limit} {q.unit}
                      </span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          q.isExceeded
                            ? 'bg-rose-500'
                            : q.isNearLimit
                            ? 'bg-amber-500'
                            : 'bg-violet-600'
                        }`}
                        style={{ width: `${Math.min(100, q.percentage)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 bg-violet-50 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/40 rounded-xl text-xs text-violet-700 dark:text-violet-300">
                <Sparkles className="w-4 h-4 mb-1 text-violet-500 inline mr-1.5" />
                <span>AI requests and automation runs reset automatically on the 1st of each month.</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AVAILABLE PLANS (PLAN COMPARISON MATRIX) */}
      {activeTab === 'available_plans' && (
        <div className="space-y-6">
          {/* Billing Cycle Switch */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Choose Your Workspace Tier</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upgrade or scale down anytime. Annual billing includes 2 months free (17% savings).
              </p>
            </div>

            <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
              <button
                onClick={() => setBillingCycle('monthly')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  billingCycle === 'monthly'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Monthly
              </button>
              <button
                onClick={() => setBillingCycle('annual')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  billingCycle === 'annual'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>Annual</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500 text-white">
                  Save 17%
                </span>
              </button>
            </div>
          </div>

          {/* Pricing Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
            {(bundle?.availablePlans || []).map((plan) => {
              const isCurrent = sub?.planId === plan.id || sub?.planName === plan.name;
              const isEnterprise = plan.key === 'enterprise';
              const price = billingCycle === 'annual' ? plan.annualPrice : plan.monthlyPrice;
              const monthlyEquivalent =
                billingCycle === 'annual'
                  ? Math.round(parseFloat(String(plan.annualPrice)) / 12)
                  : parseFloat(String(plan.monthlyPrice));

              return (
                <div
                  key={plan.id}
                  className={`flex flex-col justify-between bg-white dark:bg-slate-900 border rounded-2xl p-6 transition shadow-sm ${
                    isCurrent
                      ? 'border-violet-600 dark:border-violet-500 ring-2 ring-violet-500/20'
                      : plan.key === 'professional'
                      ? 'border-violet-300 dark:border-violet-700/60 shadow-md'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">{plan.name}</h3>
                      {plan.key === 'professional' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-600 text-white">
                          MOST POPULAR
                        </span>
                      )}
                      {isCurrent && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                          CURRENT
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500 dark:text-slate-400 min-h-[32px]">{plan.description}</p>

                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-baseline gap-1">
                        <span className="text-2xl font-black text-slate-900 dark:text-white">
                          {plan.currency} {price}
                        </span>
                        <span className="text-xs text-slate-500">/{billingCycle === 'annual' ? 'yr' : 'mo'}</span>
                      </div>
                      {billingCycle === 'annual' && parseFloat(String(price)) > 0 && (
                        <span className="text-[11px] text-emerald-600 dark:text-emerald-400 block mt-0.5">
                          Approx. {plan.currency} {monthlyEquivalent} / month billed annually
                        </span>
                      )}
                    </div>

                    {/* Features list */}
                    <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>Up to {plan.maxUsers} workspace seats</span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{plan.aiRequestsQuota.toLocaleString()} AI requests / mo</span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{plan.automationExecutionsQuota.toLocaleString()} automation runs</span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>
                          {plan.whatsappMessagesQuota > 0
                            ? `${plan.whatsappMessagesQuota.toLocaleString()} WhatsApp messages`
                            : 'WhatsApp integration optional'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{plan.storageMbQuota >= 1000 ? `${plan.storageMbQuota / 1000} GB` : `${plan.storageMbQuota} MB`} cloud storage</span>
                      </div>
                      {plan.features.slice(0, 4).map((f) => (
                        <div key={f} className="flex items-center gap-2 text-slate-600 dark:text-slate-400 text-[11px]">
                          <Check className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="capitalize">{f.replace(/_/g, ' ')}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Plan CTA */}
                  <div className="pt-6">
                    {isCurrent ? (
                      <button
                        disabled
                        className="w-full py-2.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed text-center"
                      >
                        Active Plan
                      </button>
                    ) : plan.key === 'free' ? (
                      <button
                        onClick={() => handleStartTrial('free')}
                        disabled={!canManage || loading}
                        className="w-full py-2.5 rounded-xl text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-300 transition cursor-pointer"
                      >
                        Downgrade to Free
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <button
                          onClick={() => handleOpenCheckout(plan)}
                          disabled={!canManage || loading}
                          className="w-full py-2.5 rounded-xl text-xs font-bold bg-violet-600 hover:bg-violet-500 text-white shadow-md transition cursor-pointer"
                        >
                          Upgrade to {plan.name}
                        </button>
                        {(!sub?.trialEnd || sub.status === 'active') && plan.trialDays > 0 && (
                          <button
                            onClick={() => handleStartTrial(plan.key)}
                            disabled={!canManage || loading}
                            className="w-full py-1.5 rounded-lg text-[11px] font-semibold text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40 transition cursor-pointer"
                          >
                            Start 14-Day Free Trial
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: USAGE & LIMITS */}
      {activeTab === 'usage_limits' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Server-Authoritative Usage Metering
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Current period: <strong>{bundle?.usage.period}</strong>. Quotas enforce fair compute and storage allocation per organization.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="w-2.5 h-2.5 rounded-full bg-violet-600" /> &lt;80% Normal
                </span>
                <span className="flex items-center gap-1.5 text-xs text-amber-500">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> &gt;=80% Warning
                </span>
                <span className="flex items-center gap-1.5 text-xs text-rose-500">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> 100% Reached
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {(bundle?.usage.quotas || []).map((q) => (
                <div
                  key={q.metric}
                  className="p-4 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">{q.label}</h4>
                      <span className="text-[11px] text-slate-400">
                        {q.used.toLocaleString()} of {q.limit.toLocaleString()} {q.unit} consumed
                      </span>
                    </div>
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-md ${
                        q.isExceeded
                          ? 'bg-rose-500/20 text-rose-500'
                          : q.isNearLimit
                          ? 'bg-amber-500/20 text-amber-500'
                          : 'bg-violet-500/10 text-violet-600 dark:text-violet-400'
                      }`}
                    >
                      {q.percentage}%
                    </span>
                  </div>

                  <div className="h-2.5 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        q.isExceeded
                          ? 'bg-rose-500'
                          : q.isNearLimit
                          ? 'bg-amber-500'
                          : 'bg-violet-600'
                      }`}
                      style={{ width: `${Math.min(100, q.percentage)}%` }}
                    />
                  </div>

                  {q.isExceeded ? (
                    <div className="flex items-center justify-between text-xs text-rose-500">
                      <span>Limit reached. Actions are restricted.</span>
                      <button
                        onClick={() => setActiveTab('available_plans')}
                        className="font-bold underline cursor-pointer"
                      >
                        Upgrade Now
                      </button>
                    </div>
                  ) : q.isNearLimit ? (
                    <div className="flex items-center justify-between text-xs text-amber-500">
                      <span>Nearing quota limit ({q.percentage}%).</span>
                      <button
                        onClick={() => setActiveTab('available_plans')}
                        className="font-semibold underline cursor-pointer"
                      >
                        View Higher Plans
                      </button>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-400">
                      {(q.limit - q.used).toLocaleString()} {q.unit} remaining this billing cycle
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: PAYMENT METHODS & PROVIDER ABSTRACTION */}
      {activeTab === 'payment_methods' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Payment Gateway Abstraction</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                NEXORA incorporates secure server-side payment tokenization and HMAC SHA-256 signature verification.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Razorpay Card */}
              <div className="p-5 rounded-2xl border-2 border-violet-500/30 bg-violet-500/5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <CreditCard className="w-6 h-6 text-violet-600 dark:text-violet-400" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Razorpay Payments</h3>
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                        PRIMARY INDIA-FIRST GATEWAY
                      </span>
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    Active
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Accepts UPI (Google Pay, PhonePe, Paytm), Net Banking (SBI, HDFC, ICICI, Axis), Indian & International Credit/Debit Cards.
                </p>

                <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="flex justify-between text-slate-500">
                    <span>Key ID:</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">rzp_test_nexora_sandbox</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Mode:</span>
                    <span className="font-semibold text-amber-500">Test Sandbox Mode</span>
                  </div>
                </div>
              </div>

              {/* Stripe Card */}
              <div className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <Shield className="w-6 h-6 text-slate-500" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Stripe International</h3>
                      <span className="text-[10px] text-slate-400 font-semibold">GLOBAL PAYMENTS</span>
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                    Ready
                  </span>
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Supports multi-currency billing for international entities in USD, EUR, GBP, and cross-border bank debit.
                </p>

                <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="flex justify-between text-slate-500">
                    <span>Integration:</span>
                    <span className="text-slate-700 dark:text-slate-300">Webhook verified</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Currencies:</span>
                    <span className="text-slate-700 dark:text-slate-300">INR, USD, EUR, GBP</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Security Guarantee Notice */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
              <div>
                <strong className="text-slate-900 dark:text-white block font-bold">PCI DSS Compliance & Zero Card Storage</strong>
                Credit card numbers, CVVs, and netbanking credentials are never transmitted through or stored on NEXORA servers. All payments utilize tokenized checkout and server-verified HMAC webhooks.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: BILLING HISTORY (TRANSACTIONS) */}
      {activeTab === 'billing_history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Payment Transactions</h2>
            <span className="text-xs text-slate-500">{bundle?.transactions.length || 0} records</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Transaction ID</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Provider</th>
                  <th className="p-3">Order ID</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(bundle?.transactions || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-500">
                      No payment transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  bundle?.transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-3 text-slate-600 dark:text-slate-400">
                        {new Date(tx.createdAt).toLocaleString()}
                      </td>
                      <td className="p-3 font-mono text-slate-800 dark:text-slate-200">TX-{tx.id}</td>
                      <td className="p-3 font-bold text-slate-900 dark:text-white">
                        {tx.currency} {tx.amount}
                      </td>
                      <td className="p-3 uppercase text-slate-600 dark:text-slate-400">{tx.provider}</td>
                      <td className="p-3 font-mono text-[11px] text-slate-500 truncate max-w-[120px]">
                        {tx.providerOrderId || '—'}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            tx.status === 'captured'
                              ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                              : tx.status === 'refunded'
                              ? 'bg-blue-500/20 text-blue-600 dark:text-blue-400'
                              : tx.status === 'failed'
                              ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400'
                              : 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {tx.status.toUpperCase()}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 6: INVOICES & TAX RECEIPTS */}
      {activeTab === 'invoices_receipts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Platform Tax Invoices</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Official GST-compliant tax invoices for your NEXORA SaaS subscription payments. Separate from customer CRM invoices.
              </p>
            </div>
            <span className="text-xs text-slate-500">{bundle?.invoices.length || 0} invoices</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3">Invoice Number</th>
                  <th className="p-3">Issued Date</th>
                  <th className="p-3">Billing Cycle</th>
                  <th className="p-3">Subtotal</th>
                  <th className="p-3">GST (18%)</th>
                  <th className="p-3">Total Amount</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(bundle?.invoices || []).length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-slate-500">
                      No subscription tax invoices found.
                    </td>
                  </tr>
                ) : (
                  bundle?.invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-mono font-bold text-violet-600 dark:text-violet-400">
                        {inv.invoiceNumber}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-400">
                        {new Date(inv.issuedAt).toLocaleDateString()}
                      </td>
                      <td className="p-3 capitalize text-slate-600 dark:text-slate-400">{inv.billingCycle}</td>
                      <td className="p-3 text-slate-800 dark:text-slate-200">
                        {inv.currency} {inv.subtotal}
                      </td>
                      <td className="p-3 text-slate-800 dark:text-slate-200">
                        {inv.currency} {inv.taxAmount}
                      </td>
                      <td className="p-3 font-bold text-slate-900 dark:text-white">
                        {inv.currency} {inv.totalAmount}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            inv.status === 'paid'
                              ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                              : inv.status === 'refunded'
                              ? 'bg-blue-500/20 text-blue-600 dark:text-blue-400'
                              : 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {inv.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => setViewInvoiceModal(inv)}
                          className="flex items-center gap-1.5 px-3 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-200 transition ml-auto cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5 text-violet-500" />
                          <span>View Invoice</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 7: SUBSCRIPTION SETTINGS & BILLING PROFILE */}
      {activeTab === 'subscription_settings' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveBillingProfile}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6"
          >
            <div className="space-y-1 pb-4 border-b border-slate-100 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Legal Business & Tax Profile</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Required for generating legal GST tax invoices with input tax credit (ITC) eligibility.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Legal Business Name *</label>
                <input
                  type="text"
                  required
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="e.g. Acme Technologies Pvt Ltd"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Billing Email *</label>
                <input
                  type="email"
                  required
                  value={billingEmail}
                  onChange={(e) => setBillingEmail(e.target.value)}
                  placeholder="finance@acme.com"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">GSTIN (Optional, for ITC)</label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="29AAAAA0000A1Z5"
                  maxLength={15}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono uppercase"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">PAN Number (Optional)</label>
                <input
                  type="text"
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                  placeholder="AAAAA0000A"
                  maxLength={10}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono uppercase"
                />
              </div>

              <div className="md:col-span-2 space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Registered Address</label>
                <input
                  type="text"
                  value={addressLine}
                  onChange={(e) => setAddressLine(e.target.value)}
                  placeholder="Plot 42, Tech Park, Koramangala"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">City</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Bengaluru"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">State</label>
                <input
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  placeholder="Karnataka"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">PIN / Postal Code</label>
                <input
                  type="text"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  placeholder="560095"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Country</label>
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="India"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {canManage && (
              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-5 py-2.5 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-bold shadow-md transition cursor-pointer"
                >
                  {savingProfile ? 'Saving Details...' : 'Save Legal Profile'}
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* TAB 8: SUPER ADMIN REVENUE & SUBSCRIBERS DASHBOARD */}
      {activeTab === 'super_admin_metrics' && isSuperAdmin && (
        <div className="space-y-6">
          {/* Top Metric Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm">
              <span className="text-xs text-slate-500">Monthly Recurring Revenue (MRR)</span>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                ₹{superAdminMetrics?.mrr.toLocaleString()}
              </div>
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-1 block">
                ARR: ₹{superAdminMetrics?.arr.toLocaleString()}
              </span>
            </div>

            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm">
              <span className="text-xs text-slate-500">Active Paid Subscriptions</span>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                {superAdminMetrics?.totalActiveSubscriptions}
              </div>
              <span className="text-[11px] text-blue-500 font-semibold mt-1 block">
                {superAdminMetrics?.totalTrialingSubscriptions} organizations trialing
              </span>
            </div>

            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm">
              <span className="text-xs text-slate-500">Trial Conversion Rate</span>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                {superAdminMetrics?.trialConversionPercent}%
              </div>
              <span className="text-[11px] text-slate-400 mt-1 block">Trial to paid migration</span>
            </div>

            <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm">
              <span className="text-xs text-slate-500">Payment Gateway Success Rate</span>
              <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                {superAdminMetrics?.paymentSuccessRatePercent}%
              </div>
              <span className="text-[11px] text-slate-400 mt-1 block">Churn: {superAdminMetrics?.churnRatePercent}%</span>
            </div>
          </div>

          {/* Super Admin Plans Control Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Configurable SaaS Plans Matrix</h3>
                <p className="text-xs text-slate-500">Super Admins can configure pricing, trial durations, and resource quotas.</p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="p-3">Plan</th>
                    <th className="p-3">Monthly Price</th>
                    <th className="p-3">Annual Price</th>
                    <th className="p-3">Trial Days</th>
                    <th className="p-3">Max Seats</th>
                    <th className="p-3">AI Quota</th>
                    <th className="p-3">Automation Quota</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(superAdminMetrics?.plans || []).map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-bold text-slate-900 dark:text-white">{p.name}</td>
                      <td className="p-3">₹{p.monthlyPrice}</td>
                      <td className="p-3">₹{p.annualPrice}</td>
                      <td className="p-3">{p.trialDays} days</td>
                      <td className="p-3">{p.maxUsers} seats</td>
                      <td className="p-3">{p.aiRequestsQuota.toLocaleString()}</td>
                      <td className="p-3">{p.automationExecutionsQuota.toLocaleString()}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.isActive ? 'bg-emerald-500/20 text-emerald-500' : 'bg-slate-500/20 text-slate-400'}`}>
                          {p.isActive ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => setEditPlanModal({ ...p })}
                          className="px-2.5 py-1 bg-violet-600 hover:bg-violet-500 text-white rounded-lg text-xs font-semibold cursor-pointer"
                        >
                          Configure
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* All Organizations Subscriptions Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Tenant Workspaces & Subscriptions</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="p-3">Organization</th>
                    <th className="p-3">Plan</th>
                    <th className="p-3">Cycle</th>
                    <th className="p-3">Amount</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Renews At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(superAdminMetrics?.subscriptions || []).map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-semibold text-slate-900 dark:text-white">{s.organizationName}</td>
                      <td className="p-3">{s.planName}</td>
                      <td className="p-3 capitalize">{s.billingCycle}</td>
                      <td className="p-3 font-bold">₹{s.amount}</td>
                      <td className="p-3">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${s.status === 'active' ? 'bg-emerald-500/20 text-emerald-500' : s.status === 'trialing' ? 'bg-blue-500/20 text-blue-500' : 'bg-rose-500/20 text-rose-500'}`}>
                          {s.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="p-3 text-slate-500">{new Date(s.renewsAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CHECKOUT MODAL */}
      {checkoutModalPlan && checkoutData && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-6 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <CreditCard className="w-5 h-5 text-violet-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Confirm Subscription Order
                </h3>
              </div>
              <button
                onClick={() => {
                  setCheckoutModalPlan(null);
                  setCheckoutData(null);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                &times;
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div className="p-4 bg-violet-50 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/40 rounded-2xl space-y-2">
                <div className="flex justify-between font-bold text-slate-900 dark:text-white">
                  <span>{checkoutData.planName} Plan ({checkoutData.billingCycle.toUpperCase()})</span>
                  <span>{checkoutData.currency} {checkoutData.amount}</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>Invoice Number:</span>
                  <span className="font-mono">{checkoutData.invoiceNumber}</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>Order ID:</span>
                  <span className="font-mono">{checkoutData.orderId}</span>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl space-y-1.5 text-slate-600 dark:text-slate-300">
                <div className="flex justify-between">
                  <span>Subtotal:</span>
                  <span>{checkoutData.currency} {(checkoutData.amount / 1.18).toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span>GST (18%):</span>
                  <span>{checkoutData.currency} {(checkoutData.amount - (checkoutData.amount / 1.18)).toFixed(2)}</span>
                </div>
                <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-1 border-t border-slate-200 dark:border-slate-700">
                  <span>Total Payable:</span>
                  <span>{checkoutData.currency} {checkoutData.amount}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400">
                <ShieldCheck className="w-4 h-4 inline mr-1.5 text-amber-500" />
                <span>
                  You will be redirected to Razorpay's secure checkout. Your plan activates only after the server verifies Razorpay's signed payment response.
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => {
                  setCheckoutModalPlan(null);
                  setCheckoutData(null);
                }}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmPayment}
                disabled={processingPayment}
                className="px-5 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-bold shadow-lg transition cursor-pointer flex items-center gap-2"
              >
                {processingPayment ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Opening secure checkout...</span>
                  </>
                ) : (
                  <span>Pay securely with Razorpay</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW TAX INVOICE MODAL (PRINT READY) */}
      {viewInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full p-8 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto">
            {/* Invoice Header */}
            <div className="flex items-start justify-between pb-6 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-xl font-black text-slate-900 dark:text-white tracking-tight">NEXORA BUSINESS AI</h2>
                <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                  TAX INVOICE / PAYMENT RECEIPT
                </span>
                <p className="text-[11px] text-slate-500 mt-1">
                  Nexora Cloud Systems Pvt. Ltd.<br />
                  GSTIN: 29AABCN8890C1Z4 | CIN: U72200KA2026PTC109923<br />
                  Bangalore, Karnataka, India
                </p>
              </div>

              <div className="text-right">
                <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 block">
                  {viewInvoiceModal.invoiceNumber}
                </span>
                <span className="text-xs text-slate-500 block">
                  Date: {new Date(viewInvoiceModal.issuedAt).toLocaleDateString()}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-500 mt-1 inline-block">
                  {viewInvoiceModal.status.toUpperCase()}
                </span>
              </div>
            </div>

            {/* Bill To Details */}
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <span className="font-semibold text-slate-400 block mb-1">BILLED TO:</span>
                <strong className="text-slate-900 dark:text-white block">
                  {viewInvoiceModal.customerBillingName || activeOrg?.name || 'Customer Organization'}
                </strong>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">
                  {viewInvoiceModal.customerAddress || 'Registered Business Address'}<br />
                  {viewInvoiceModal.customerState || 'State'}, {viewInvoiceModal.customerCountry || 'India'}
                </p>
                {viewInvoiceModal.customerGstin && (
                  <span className="font-mono text-slate-700 dark:text-slate-300 block mt-1">
                    GSTIN: {viewInvoiceModal.customerGstin}
                  </span>
                )}
              </div>

              <div className="text-right">
                <span className="font-semibold text-slate-400 block mb-1">PAYMENT DETAILS:</span>
                <span className="text-slate-700 dark:text-slate-300 block">
                  Receipt: {viewInvoiceModal.receiptNumber || 'REC-' + viewInvoiceModal.invoiceNumber}
                </span>
                <span className="text-slate-700 dark:text-slate-300 block">
                  Billing Cycle: {viewInvoiceModal.billingCycle.toUpperCase()}
                </span>
                <span className="text-slate-700 dark:text-slate-300 block">
                  Period: {viewInvoiceModal.periodStart ? new Date(viewInvoiceModal.periodStart).toLocaleDateString() : 'N/A'} to {viewInvoiceModal.periodEnd ? new Date(viewInvoiceModal.periodEnd).toLocaleDateString() : 'N/A'}
                </span>
              </div>
            </div>

            {/* Line Items Table */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden text-xs">
              <table className="w-full text-left">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                  <tr>
                    <th className="p-3">Description</th>
                    <th className="p-3 text-center">HSN/SAC</th>
                    <th className="p-3 text-right">Rate</th>
                    <th className="p-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  <tr>
                    <td className="p-3 text-slate-800 dark:text-slate-200">
                      NEXORA Cloud SaaS Subscription ({viewInvoiceModal.billingCycle.toUpperCase()})
                    </td>
                    <td className="p-3 text-center text-slate-500">998313</td>
                    <td className="p-3 text-right">{viewInvoiceModal.currency} {viewInvoiceModal.subtotal}</td>
                    <td className="p-3 text-right font-semibold text-slate-900 dark:text-white">
                      {viewInvoiceModal.currency} {viewInvoiceModal.subtotal}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Tax Breakdown */}
            <div className="flex justify-end text-xs">
              <div className="w-64 space-y-2">
                <div className="flex justify-between text-slate-500">
                  <span>Subtotal:</span>
                  <span>{viewInvoiceModal.currency} {viewInvoiceModal.subtotal}</span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>GST ({viewInvoiceModal.taxRate}%):</span>
                  <span>{viewInvoiceModal.currency} {viewInvoiceModal.taxAmount}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span>Total Paid:</span>
                  <span>{viewInvoiceModal.currency} {viewInvoiceModal.totalAmount}</span>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800">
              <span className="text-[11px] text-slate-400">Computer generated invoice. No signature required.</span>
              <div className="flex items-center gap-3">
                <button
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / PDF
                </button>
                <button
                  onClick={() => setViewInvoiceModal(null)}
                  className="px-4 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CANCEL CONFIRMATION DIALOG */}
      {cancelConfirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-500">
              <ShieldAlert className="w-6 h-6" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Cancel Subscription?</h3>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              Your subscription will remain active until the end of your paid billing period ({sub?.currentPeriodEnd ? new Date(sub.currentPeriodEnd).toLocaleDateString() : 'period end'}). After that, you will transition to the Free plan. <strong>None of your business records, customers, or workflows will be deleted.</strong>
            </p>

            <div className="space-y-1 text-xs">
              <label className="font-semibold text-slate-700 dark:text-slate-300">Reason for cancellation:</label>
              <select
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
              >
                <option value="Cost optimization">Cost optimization</option>
                <option value="Switching to another provider">Switching to another provider</option>
                <option value="Temporary pause in operations">Temporary pause in operations</option>
                <option value="Missing features">Missing features</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3">
              <button
                onClick={() => setCancelConfirmOpen(false)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Keep Subscription
              </button>
              <button
                onClick={handleCancelSubscription}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUPER ADMIN: EDIT PLAN MODAL */}
      {editPlanModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePlanEdits}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Configure SaaS Plan: {editPlanModal.name}
              </h3>
              <button onClick={() => setEditPlanModal(null)} className="text-slate-400 hover:text-white cursor-pointer">
                &times;
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Plan Name</label>
                <input
                  type="text"
                  value={editPlanModal.name}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, name: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Monthly Price (INR)</label>
                <input
                  type="number"
                  value={editPlanModal.monthlyPrice}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, monthlyPrice: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Annual Price (INR)</label>
                <input
                  type="number"
                  value={editPlanModal.annualPrice}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, annualPrice: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Trial Days</label>
                <input
                  type="number"
                  value={editPlanModal.trialDays}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, trialDays: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Max Seats</label>
                <input
                  type="number"
                  value={editPlanModal.maxUsers}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, maxUsers: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">AI Request Quota</label>
                <input
                  type="number"
                  value={editPlanModal.aiRequestsQuota}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, aiRequestsQuota: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">Automation Runs Quota</label>
                <input
                  type="number"
                  value={editPlanModal.automationExecutionsQuota}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, automationExecutionsQuota: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700 dark:text-slate-300">WhatsApp Messages Quota</label>
                <input
                  type="number"
                  value={editPlanModal.whatsappMessagesQuota}
                  onChange={(e) => setEditPlanModal({ ...editPlanModal, whatsappMessagesQuota: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditPlanModal(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-xs font-bold shadow-md cursor-pointer"
              >
                Save Plan Configuration
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
