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

export type DiagnosticComponentStatus =
  | 'healthy'
  | 'degraded'
  | 'unhealthy'
  | 'unknown'
  | 'not_configured';

export type DiagnosticOverallStatus =
  | 'healthy'
  | 'degraded'
  | 'unhealthy'
  | 'unknown';

export interface DiagnosticComponentResult {
  id: string;
  name: string;
  category: 'core' | 'execution' | 'integration';
  status: DiagnosticComponentStatus;
  required: boolean;
  lastCheckedAt: string | null;
  responseTimeMs: number | null;
  errorSummary?: string | null;
  details?: string;
  source: 'live_check' | 'recorded_heartbeat' | 'configuration_only' | 'unverified';
  metrics?: Array<{ label: string; value: string }>;
}

export interface SystemLivenessStatus {
  status: 'alive';
  pid: number;
  uptimeSeconds: number;
  startedAt: string;
  checkedAt: string;
}

export interface SystemReadinessStatus {
  ready: boolean;
  status: 'ready' | 'not_ready';
  reason: string;
  checkedAt: string;
  requiredChecksPassed: boolean;
}

export interface SystemOverallSummary {
  status: DiagnosticOverallStatus;
  reason: string;
  requiredHealthyCount: number;
  requiredTotalCount: number;
  degradedCount: number;
  unhealthyCount: number;
  unknownCount: number;
  notConfiguredCount: number;
}

export interface SystemDiagnosticCacheMeta {
  cached: boolean;
  stale: boolean;
  throttled?: boolean;
  checkedAt: string;
  ageMs: number;
  ttlMs: number;
  staleAfterMs: number;
  refreshCooldownRemainingMs: number;
  refreshError?: string | null;
}

export interface SystemDeploymentInfo {
  version: string;
  environment: string;
  nodeVersion: string;
  service: string | null;
  revision: string | null;
  region: string | null;
  commitSha: string | null;
}

export interface OperationalAlertSummary {
  id: string;
  category:
    | 'repeated_auth_failures'
    | 'worker_failure'
    | 'database_failure'
    | 'rate_limit_backend_failure';
  severity: 'warning' | 'critical';
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  summary: string;
  remediation: string;
  context?: Record<string, string | number | boolean>;
}

export interface SystemHealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown' | 'critical';
  timestamp: string;
  uptimeSeconds: number;
  environment: string;
  version: string;
  liveness?: SystemLivenessStatus;
  readiness?: SystemReadinessStatus;
  overallSummary?: SystemOverallSummary;
  cache?: SystemDiagnosticCacheMeta;
  deployment?: SystemDeploymentInfo;
  components?: DiagnosticComponentResult[];
  operationalAlerts?: OperationalAlertSummary[];
  checks: {
    database: {
      status: 'healthy' | 'degraded' | 'unhealthy';
      responseTimeMs: number | null;
      readinessStatus?: DiagnosticComponentStatus;
      errorSummary?: string | null;
      pool: {
        totalCount: number;
        idleCount: number;
        waitingCount: number;
      };
      version?: string;
    };
    server: {
      status: 'healthy' | 'degraded' | 'unhealthy';
      memoryUsageMb: number;
      activeConnections: number;
      eventLoopLagMs?: number | null;
    };
    authentication?: {
      status: DiagnosticComponentStatus;
      provider: string;
      mode: 'firebase_admin' | 'test_verifier' | 'unconfigured';
      responseTimeMs: number | null;
      lastCheckedAt: string | null;
      errorSummary?: string | null;
    };
    aiProvider: {
      status: 'configured' | 'pending' | 'unreachable' | 'configured_not_verified' | 'not_configured' | 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
      provider: string;
      model: string;
      lastVerifiedAt?: string | null;
      latencyMs?: number | null;
    };
    storageService?: {
      status: 'configured' | 'unconfigured' | 'configured_not_verified' | 'not_configured' | 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
      provider: string;
      verified: boolean;
    };
    whatsappGateway: {
      status: 'configured' | 'unconfigured' | 'sandbox' | 'configured_not_verified' | 'not_configured' | 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
      provider: string;
      webhookConfigured: boolean;
    };
    paymentGateway: {
      razorpay: {
        configured: boolean;
        isLiveMode: boolean;
        webhookConfigured: boolean;
        status?: string;
      };
      stripe: {
        configured: boolean;
        isLiveMode: boolean;
        status?: string;
      };
    };
    backgroundWorkers: {
      automationWorker: 'active' | 'idle' | 'stopped' | 'stale' | 'not_configured';
      pendingJobs: number;
      deadLetterJobs: number;
      lastHeartbeatAt?: string | null;
      error?: string;
    };
    scheduledJobs?: {
      status: DiagnosticComponentStatus;
      activeSchedules: number;
      overdueSchedules: number;
      lastTickCompletedAt: string | null;
      errorSummary?: string | null;
    };
    scheduledReports?: {
      status: DiagnosticComponentStatus;
      activeSchedules: number;
      overdueSchedules: number;
      failingSchedules: number;
      staleRunningExecutions: number;
      lastSuccessfulExecutionAt: string | null;
      lastFailedExecutionAt: string | null;
      lastTickCompletedAt: string | null;
      errorSummary?: string | null;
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
