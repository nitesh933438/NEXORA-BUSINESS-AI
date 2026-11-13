// Client-safe types and schemas for SaaS Subscription, Billing, Payments & Monetization

export type PlanKey = 'free' | 'starter' | 'professional' | 'enterprise';

export type BillingCycle = 'monthly' | 'annual';

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'paused'
  | 'cancelled'
  | 'expired'
  | 'incomplete';

export type PaymentProvider = 'razorpay' | 'stripe' | 'manual';

export type PaymentTransactionStatus = 'pending' | 'captured' | 'failed' | 'refunded';

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'void' | 'refunded' | 'uncollectible';

export type UsageMetricKey =
  | 'ai_requests'
  | 'ai_tokens'
  | 'whatsapp_messages'
  | 'automation_executions'
  | 'marketing_campaigns'
  | 'storage_bytes';

export interface SaaSPlan {
  id: number;
  key: PlanKey;
  name: string;
  description: string;
  monthlyPrice: string | number;
  annualPrice: string | number;
  currency: string;
  trialDays: number;
  maxUsers: number;
  aiRequestsQuota: number;
  aiTokensQuota: number;
  whatsappMessagesQuota: number;
  automationExecutionsQuota: number;
  campaignsQuota: number;
  storageMbQuota: number;
  features: string[];
  isActive: boolean;
  isPublic: boolean;
  version: number;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface OrganizationSubscription {
  id: number;
  organizationId: number;
  planId: number | null;
  planName: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  amount: string;
  currency: string;
  renewsAt: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialStart: string | null;
  trialEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  endedAt: string | null;
  pausedAt: string | null;
  gracePeriodEnd: string | null;
  paymentProvider: PaymentProvider | null;
  providerSubscriptionId: string | null;
  providerCustomerId: string | null;
  updatedAt: string;
  plan?: SaaSPlan;
}

export interface OrganizationBillingProfile {
  id?: number;
  organizationId: number;
  legalBusinessName: string;
  billingEmail: string;
  billingPhone?: string | null;
  gstin?: string | null;
  pan?: string | null;
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isGstRegistered: boolean;
}

export interface SaaSBillingInvoiceItem {
  id?: number;
  invoiceId?: number;
  description: string;
  quantity: number;
  unitPrice: string | number;
  amount: string | number;
}

export interface SaaSBillingInvoice {
  id: number;
  organizationId: number;
  subscriptionId: number | null;
  invoiceNumber: string;
  status: InvoiceStatus;
  billingCycle: BillingCycle;
  currency: string;
  subtotal: string;
  taxRate: string;
  taxAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  totalAmount: string;
  periodStart: string | null;
  periodEnd: string | null;
  customerBillingName: string | null;
  customerGstin: string | null;
  customerAddress: string | null;
  customerState: string | null;
  customerCountry: string;
  issuedAt: string;
  paidAt: string | null;
  receiptNumber: string | null;
  notes: string | null;
  items?: SaaSBillingInvoiceItem[];
}

export interface SaaSPaymentTransaction {
  id: number;
  organizationId: number;
  subscriptionId: number | null;
  invoiceId: number | null;
  provider: PaymentProvider;
  providerPaymentId: string | null;
  providerOrderId: string | null;
  amount: string;
  currency: string;
  status: PaymentTransactionStatus;
  errorCode?: string | null;
  errorDescription?: string | null;
  paymentMethod?: string | null;
  createdAt: string;
}

export interface SaaSRefundRecord {
  id: number;
  organizationId: number;
  transactionId: number;
  invoiceId: number | null;
  providerRefundId: string | null;
  amount: string;
  currency: string;
  reason: string;
  status: string;
  createdAt: string;
}

export interface UsageQuotaComparison {
  metric: string;
  label: string;
  used: number;
  limit: number;
  percentage: number;
  isNearLimit: boolean; // >= 80%
  isExceeded: boolean; // >= 100%
  unit: string;
}

export interface OrganizationUsageSummary {
  period: string;
  aiRequests: number;
  aiTokens: number;
  whatsappMessages: number;
  automationExecutions: number;
  campaignsCount: number;
  storageMb: number;
  quotas: UsageQuotaComparison[];
}

export interface SubscriptionBundle {
  subscription: OrganizationSubscription;
  plan: SaaSPlan | null;
  availablePlans: SaaSPlan[];
  billingProfile: OrganizationBillingProfile | null;
  usage: OrganizationUsageSummary;
  invoices: SaaSBillingInvoice[];
  transactions: SaaSPaymentTransaction[];
  teamMemberCount: number;
  maxUsersAllowed: number;
}

export interface SuperAdminBillingMetrics {
  mrr: number;
  arr: number;
  totalActiveSubscriptions: number;
  totalTrialingSubscriptions: number;
  totalPastDueSubscriptions: number;
  totalCancelledSubscriptions: number;
  churnRatePercent: number;
  trialConversionPercent: number;
  paymentSuccessRatePercent: number;
  currency: string;
  plans: SaaSPlan[];
  subscriptions: Array<OrganizationSubscription & { organizationName: string; organizationSlug: string }>;
  recentTransactions: SaaSPaymentTransaction[];
  recentRefunds: SaaSRefundRecord[];
}
