// Client-safe types and schemas for Phase 9 Super Admin Control Center, Platform Health & Readiness

export interface PlatformMetrics {
  totalOrganizations: number;
  activeOrganizations: number;
  suspendedOrganizations: number;
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  activeSubscriptions: number;
  trialSubscriptions: number;
  expiredSubscriptions: number;
  pastDueSubscriptions: number;
  failedPaymentsCount: number;
  platformRevenue: number;
  mrr: number;
  arr: number;
  currency: string;
  recentActivity: PlatformRecentActivityItem[];
}

export interface PlatformRecentActivityItem {
  id: number;
  timestamp: string;
  action: string;
  severity: 'info' | 'warning' | 'security' | 'critical';
  actorEmail: string;
  organizationName?: string;
  details: string;
}

export interface PlatformOrganizationSummary {
  id: number;
  name: string;
  slug: string;
  industry: string;
  currency: string;
  tier: string;
  isSuspended: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  createdAt: string;
  memberCount: number;
  subscriptionPlan: string;
  subscriptionStatus: string;
  aiRequestsUsed: number;
  aiRequestsQuota: number;
  monthlySpend: number;
}

export interface PlatformUserSummary {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  isSuperAdmin: boolean;
  isSuspended: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  memberships: Array<{
    organizationId: number;
    organizationName: string;
    organizationSlug: string;
    role: string;
    status: string;
  }>;
}

export interface PlatformSettingsPayload {
  general: {
    platformName: string;
    brandTagline: string;
    supportEmail: string;
    maintenanceMode: boolean;
    registrationAllowed: boolean;
    defaultTrialDays: number;
    defaultCurrency: string;
    supportedCurrencies: string[];
  };
  subscriptions: {
    gracePeriodDays: number;
    autoCancelExpiredTrials: boolean;
    requireGstForIndianInvoices: boolean;
    defaultGstRate: number;
    allowOverages: boolean;
  };
  quotas: {
    freeTrialAiRequests: number;
    freeTrialAutomations: number;
    freeTrialStorageMb: number;
  };
  security: {
    enforceMfaForAdmins: boolean;
    sessionTimeoutMinutes: number;
    maxLoginAttemptsBeforeLockout: number;
    allowedCorsOrigins: string[];
  };
  featureFlags: {
    enableAiAssistant: boolean;
    enableVisualAutomations: boolean;
    enableWhatsAppMarketing: boolean;
    enablePublicRegistration: boolean;
    enableSelfServeUpgrade: boolean;
  };
}

export interface SystemHealthStatus {
  status: 'healthy' | 'degraded' | 'critical';
  timestamp: string;
  uptimeSeconds: number;
  environment: string;
  version: string;
  checks: {
    database: {
      status: 'healthy' | 'unhealthy';
      responseTimeMs: number;
      pool: {
        totalCount: number;
        idleCount: number;
        waitingCount: number;
      };
      version?: string;
    };
    server: {
      status: 'healthy';
      memoryUsageMb: number;
      activeConnections: number;
    };
    aiProvider: {
      status: 'configured' | 'pending' | 'unreachable';
      provider: string;
      model: string;
      lastVerifiedAt?: string;
      latencyMs?: number;
    };
    whatsappGateway: {
      status: 'configured' | 'unconfigured' | 'sandbox';
      provider: string;
      webhookConfigured: boolean;
    };
    paymentGateway: {
      razorpay: {
        configured: boolean;
        isLiveMode: boolean;
        webhookConfigured: boolean;
      };
      stripe: {
        configured: boolean;
        isLiveMode: boolean;
      };
    };
    backgroundWorkers: {
      automationWorker: 'active' | 'idle' | 'stopped';
      pendingJobs: number;
      deadLetterJobs: number;
    };
  };
}

export interface PlatformSecurityAuditLogItem {
  id: number;
  timestamp: string;
  action: string;
  severity: 'info' | 'warning' | 'security' | 'critical';
  actorEmail: string;
  actorUserId?: number | null;
  organizationId?: number | null;
  organizationName?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details: Record<string, unknown>;
}

export interface LaunchChecklistCategory {
  category: string;
  items: LaunchChecklistItem[];
}

export interface LaunchChecklistItem {
  id: string;
  title: string;
  description: string;
  status: 'passed' | 'failed' | 'pending' | 'not_configured';
  details?: string;
  actionRequired?: string;
}
