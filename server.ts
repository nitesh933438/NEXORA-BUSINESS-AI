import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, AuthRequest, isDevRoleSimulationEnabled } from './src/middleware/auth.ts';
import {
  cleanupExpiredRateLimitBuckets,
  createRateLimiter,
} from './src/middleware/rateLimit.ts';
import {
  ALLOWED_INVITATION_ROLES,
  ALLOWED_TASK_PRIORITIES,
  AppSecurityError,
  isValidEmail,
  normalizeEmail,
  validateTaskStatusInput,
} from './src/lib/validation.ts';
import { logSecurityEvent, recordOperationalAlert } from './src/lib/securityLogger.ts';
import { formatSafeErrorForLog } from './src/lib/safeError.ts';
import {
  filterBundleByRolePermissions,
  getUtf8ByteLength,
  MAX_CSV_BYTES,
  parseCustomersCsvText,
} from './src/lib/crmModule.ts';
import { parseProductsCsvText } from './src/lib/inventoryModule.ts';
import {
  createOrganizationForUser,
  createWorkspaceRecord,
  getAccountDeletionRequestsForUser,
  getOrCreateUser,
  getUserOrganizations,
  getWorkspaceBundle,
  requestAccountDeletionWorkflow,
  resetRoleModulePermissionsToDefault,
  resolveUserPermissionsMap,
  updateOrganizationSettings,
  updateRoleModulePermissions,
  verifyTenantAccess,
} from './src/db/repository.ts';
import {
  executeAccountDeletionWorkflow,
  listAllAccountDeletionRequestsWorkflow,
  reviewAccountDeletionRequestWorkflow,
} from './src/db/accountDeletionWorkflows.ts';
import {
  cleanupExpiredIdempotencyKeys,
  executeIdempotentOperation,
} from './src/lib/idempotency.ts';
import {
  activeFirebaseCredentialSource,
  adminAuth,
} from './src/lib/firebase-admin.ts';
import {
  getLaunchLegalConfig,
  isFirebaseRevocationCheckEnabled,
} from './src/config/launchConfig.ts';
import {
  convertLeadToCustomerWorkflow,
  convertQuotationWorkflow,
  createInvoiceWorkflow,
  createQuotationWorkflow,
  createSalesOrderWorkflow,
  getCustomerProfile360,
  importCustomersBatchWorkflow,
  recordInvoicePaymentWorkflow,
  updateInvoiceStatusWorkflow,
  updateQuotationStatusWorkflow,
  updateSalesOrderStatusWorkflow,
  upsertCustomerWorkflow,
  upsertLeadWorkflow,
} from './src/db/workflows.ts';
import {
  adjustProductStockWorkflow,
  cancelStockTransferWorkflow,
  createExpenseWorkflow,
  createIncomeWorkflow,
  createPurchaseOrderWorkflow,
  createPurchaseReturnWorkflow,
  createStockTransferWorkflow,
  dispatchStockTransferWorkflow,
  getFinancialReportsWorkflow,
  getStockTransferDetailWorkflow,
  getSupplierProfileWorkflow,
  importProductsCsvWorkflow,
  listStockTransfersWorkflow,
  receivePurchaseOrderGoodsWorkflow,
  receiveStockTransferWorkflow,
  recordSupplierPaymentWorkflow,
  transferWarehouseStockWorkflow,
  updateExpenseApprovalWorkflow,
  updateIncomeStatusWorkflow,
  updatePurchaseOrderStatusWorkflow,
  upsertProductWorkflow,
  upsertSupplierWorkflow,
  upsertWarehouseWorkflow,
} from './src/db/phase3Workflows.ts';
import {
  acceptOrgInvitation,
  assertNoForbiddenTeamPayloadFields,
  assignEmployeeShiftWorkflow,
  assignTeamMemberDepartmentWorkflow,
  attendanceCheckIn,
  attendanceCheckOut,
  cancelLeaveApplicationWorkflow,
  createTeamInvitationWorkflow,
  decideLeaveApplicationWorkflow,
  getTeamMemberDetailWorkflow,
  listTeamInvitationsWorkflow,
  listTeamMembersWorkflow,
  removeTeamMemberWorkflow,
  revokeTeamInvitationWorkflow,
  submitLeaveApplicationWorkflow,
  updateKanbanTask,
  updateTeamMemberRoleWorkflow,
  updateTeamMemberStatusWorkflow,
} from './src/db/phase4Workflows.ts';
import { processAiChat } from './src/db/aiWorkflow.ts';
import { getOrganizationAnalyticsSummaryBundle } from './src/db/aiTools.ts';
import {
  getBiAnalyticsDashboardWorkflow,
  getBiInventoryInsightsWorkflow,
  getBiKpisWorkflow,
  getBiTrendsWorkflow,
} from './src/db/biAnalyticsWorkflow.ts';
import { getAdvancedBiDashboardWorkflow } from './src/db/advancedBiWorkflow.ts';
import { createPool, db, hasExternalPostgresConfig } from './src/db/index.ts';
import {
  aiConversations,
  aiMessages,
  businessInsights,
  savedReports,
  projects,
  tasks,
  storageFiles,
  employees,
} from './src/db/schema.ts';
import {
  ALLOWED_STORAGE_MODULES,
  classifyStorageFile,
  isAllowedStorageModule,
  loadOrganizationStorageReferences,
  uploadOrganizationFile,
  getOrganizationFileSignedUrl,
  deleteOrganizationFile,
  StorageError,
} from './src/services/storage.ts';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import crypto from 'crypto';
import {
  handleWhatsAppWebhookWorkflow,
  upsertCampaignWorkflow,
  createMarketingSegmentWorkflow,
  sendSystemNotificationWorkflow,
  updateWhatsAppConfigWorkflow,
  sendWhatsAppMessageWorkflow,
} from './src/db/phase6Workflows.ts';
import {
  campaigns as campaignsTable,
  marketingSegments,
  whatsappAccounts,
  conversations,
  conversationMessages,
} from './src/db/schema.ts';
import {
  beginWorkerShutdown,
  cancelWorkflowExecution,
  createOrUpdateWorkflow,
  createWorkflowFromTemplate,
  decideWorkflowApproval,
  DEFAULT_STALE_LOCK_THRESHOLD_SECONDS,
  DEFAULT_WORKER_TICK_BUDGET_MS,
  DEFAULT_WORKER_TICK_MAX_JOBS,
  duplicateWorkflow,
  generateWorkflowWithAi,
  getAutomationDashboardBundle,
  isWorkerShuttingDown,
  publishBusinessEvent,
  releaseWorkerLocksForShutdown,
  retryFailedExecution,
  runBoundedWorkerTick,
  setWorkflowLifecycleStatus,
  waitForActiveWorkerJobs,
} from './src/db/phase7AutomationEngine.ts';
import {
  cancelSubscriptionWorkflow,
  checkFeatureEntitlementAndQuota,
  createSubscriptionCheckoutOrderWorkflow,
  getOrgSubscriptionBundleWorkflow,
  getPublicPlansWorkflow,
  getSuperAdminBillingAnalyticsWorkflow,
  getSuperAdminPlansWorkflow,
  handlePaymentWebhookWorkflow,
  processSuperAdminRefundWorkflow,
  reactivateSubscriptionWorkflow,
  recordUsageMetricWorkflow,
  startFreeTrialWorkflow,
  superAdminManageOrgSubscriptionWorkflow,
  upsertOrgBillingProfileWorkflow,
  upsertPlanWorkflow,
  verifyAndActivateSubscriptionPaymentWorkflow,
} from './src/db/phase8BillingWorkflows.ts';
import {
  buildLivenessSnapshot,
  buildPublicReadinessPayload,
  getPlatformMetricsWorkflow,
  getPlatformOrganizationsWorkflow,
  getPlatformSecurityAuditLogsWorkflow,
  getPlatformSettingsWorkflow,
  getPlatformUsersWorkflow,
  getProductionLaunchChecklistWorkflow,
  getSuperAdminSystemHealthWorkflow,
  getSystemHealthWorkflow,
  toggleOrganizationSuspensionWorkflow,
  toggleUserSuspensionWorkflow,
  updatePlatformSettingsWorkflow,
  verifySuperAdminUser,
} from './src/db/phase9PlatformWorkflows.ts';
import type {
  SuperAdminDiagnosticsExecutionOptions,
  SystemHealthCheckOptions,
} from './src/db/healthDiagnostics.ts';
import {
  assertNoForbiddenNotificationPayloadFields,
  bulkDismissNotificationsWorkflow,
  dismissNotificationWorkflow,
  getNotificationDetailWorkflow,
  getNotificationPreferencesWorkflow,
  listNotificationsWorkflow,
  markAllNotificationsReadWorkflow,
  markNotificationReadStateWorkflow,
  parseStrictPositiveIntegerId,
  updateNotificationPreferencesWorkflow,
} from './src/db/notificationsWorkflows.ts';
import { interpolateSafeEmailTemplate } from './src/lib/emailTemplates.ts';
import { sendEmailWithResend } from './src/lib/emailDelivery.ts';
import {
  createEmailTemplateWorkflow,
  deleteEmailTemplateWorkflow,
  getEmailTemplateDetailWorkflow,
  listEmailTemplatesWorkflow,
  parseStrictPositiveEmailTemplateInt,
  previewEmailTemplateWorkflow,
  updateEmailTemplateWorkflow,
} from './src/db/emailTemplatesWorkflows.ts';
import {
  exportAuditLogsCsvWorkflow,
  getAuditLogDetailWorkflow,
  getAuditLogFiltersWorkflow,
  listAuditLogsWorkflow,
  recordAuditEvent,
} from './src/db/auditService.ts';
import {
  createReportScheduleWorkflow,
  createSavedReportWorkflow,
  deleteReportScheduleWorkflow,
  deleteSavedReportWorkflow,
  duplicateSavedReportWorkflow,
  executeReportQueryWorkflow,
  exportReportWorkflow,
  formatReportExportArtifact,
  getReportExecutionDetailWorkflow,
  getSavedReportDetailWorkflow,
  listReportExecutionsWorkflow,
  listReportSchedulesWorkflow,
  listSavedReportsWorkflow,
  REPORT_CATEGORIES,
  REPORT_EXPORT_FORMATS,
  REPORT_TYPE_METADATA,
  REPORT_TYPES,
  runReportScheduleNowWorkflow,
  SCHEDULE_FREQUENCIES,
  setReportScheduleStatusWorkflow,
  toggleFavoriteSavedReportWorkflow,
  updateReportScheduleWorkflow,
  updateSavedReportWorkflow,
  verifyExecutionArtifactDownloadAccess,
  type ReportingActorContext,
} from './src/db/reportingWorkflows.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MODULE_KEYS = new Set([
  'overview',
  'ai-assistant',
  'crm',
  'leads',
  'sales-orders',
  'products-inventory',
  'quotations-invoices',
  'income-expenses',
  'employees-hr',
  'attendance',
  'projects-tasks',
  'marketing-campaigns',
  'whatsapp',
  'automation',
  'analytics-reports',
  'team',
  'subscription-billing',
  'notifications',
  'profile-settings',
  'super-admin',
]);

// Server-authoritative entityType -> required RBAC module mapping (never trust client moduleKey)
export const ENTITY_REQUIRED_MODULE: Readonly<Record<string, string>> = Object.freeze({
  customer: 'crm',
  lead: 'leads',
  product: 'products-inventory',
  order: 'sales-orders',
  invoice: 'quotations-invoices',
  payment: 'quotations-invoices',
  expense: 'income-expenses',
  employee: 'employees-hr',
  department: 'employees-hr',
  shift: 'attendance',
  attendance: 'attendance',
  holiday: 'attendance',
  leave_type: 'attendance',
  leave_application: 'attendance',
  project: 'projects-tasks',
  task: 'projects-tasks',
  invitation: 'team',
});

const INVITATION_ACCEPT_FORBIDDEN_FIELDS = [
  'role',
  'organizationId',
  'organization_id',
  'moduleKey',
  'module_key',
  'permissions',
  'isSuperAdmin',
  'is_super_admin',
  'status',
  'email',
] as const;

function handleControllerError(
  res: Response,
  error: unknown,
  fallbackMessage: string,
  context?: Record<string, unknown>
) {
  if (error instanceof AppSecurityError) {
    return res.status(error.statusCode).json({
      error: error.message,
      code: error.code,
    });
  }
  const pgCode = (error as any)?.code || (error as any)?.cause?.code;
  if (pgCode === '23505') {
    return res.status(409).json({
      error: 'A record with the same unique identifier already exists.',
      code: 'DUPLICATE_CONFLICT',
    });
  }
  const rawErrCode = String(pgCode || '');
  if (
    rawErrCode.startsWith('08') ||
    rawErrCode.startsWith('53') ||
    rawErrCode.startsWith('57') ||
    rawErrCode === 'ECONNREFUSED' ||
    rawErrCode === 'ETIMEDOUT' ||
    rawErrCode === 'ENOTFOUND'
  ) {
    recordOperationalAlert({
      id: `db-controller-failure:${context?.route || 'api'}`,
      category: 'database_failure',
      severity: 'critical',
      summary: `Database failure (${rawErrCode}) encountered on ${context?.route || 'API request'}.`,
      remediation:
        'Check Neon PostgreSQL health, connection pool limits, and Render network connectivity.',
      context: {
        errorCode: rawErrCode,
        ...(context?.route ? { route: String(context.route) } : {}),
      },
    });
  }
  console.error(
    '[API_CONTROLLER_ERROR]',
    JSON.stringify({
      fallbackMessage,
      ...formatSafeErrorForLog(error, context),
    })
  );
  return res.status(500).json({
    error: fallbackMessage,
    code: 'INTERNAL_SERVER_ERROR',
  });
}

export interface WorkerCronAuthResult {
  ok: boolean;
  reason: 'ok' | 'not_configured' | 'missing' | 'malformed' | 'invalid';
}

export function verifyWorkerCronSecret(
  authorizationHeader: string | undefined,
  configuredSecret: string | undefined
): WorkerCronAuthResult {
  const expected = typeof configuredSecret === 'string' ? configuredSecret.trim() : '';
  if (!expected) {
    return { ok: false, reason: 'not_configured' };
  }
  if (typeof authorizationHeader !== 'string' || authorizationHeader.length === 0) {
    return { ok: false, reason: 'missing' };
  }
  const match = /^Bearer (\S+)$/.exec(authorizationHeader);
  if (!match) {
    return { ok: false, reason: 'malformed' };
  }
  const suppliedBuf = Buffer.from(match[1], 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (suppliedBuf.length !== expectedBuf.length) {
    return { ok: false, reason: 'invalid' };
  }
  if (!crypto.timingSafeEqual(suppliedBuf, expectedBuf)) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, reason: 'ok' };
}

const FORBIDDEN_WORKER_TICK_TENANT_KEYS = new Set([
  'organizationid',
  'orgid',
  'organization_id',
  'org_id',
  'tenantid',
  'tenant_id',
]);

function hasForbiddenTenantSelectionParam(
  query: Record<string, unknown> | undefined,
  body: unknown
): boolean {
  if (query && typeof query === 'object') {
    for (const key of Object.keys(query)) {
      if (FORBIDDEN_WORKER_TICK_TENANT_KEYS.has(key.toLowerCase())) {
        return true;
      }
    }
  }
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    for (const key of Object.keys(body as Record<string, unknown>)) {
      if (FORBIDDEN_WORKER_TICK_TENANT_KEYS.has(key.toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}

export interface CreateAppOptions {
  workerTickExecutor?: typeof runBoundedWorkerTick;
  healthDiagnosticsRunner?: SuperAdminDiagnosticsExecutionOptions['runner'];
  readinessHealthRunner?: (
    options?: SystemHealthCheckOptions
  ) => Promise<import('./src/types/platform.ts').SystemHealthStatus>;
  revokeUserRefreshTokens?: (uid: string) => Promise<void>;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const workerTickExecutor = options.workerTickExecutor ?? runBoundedWorkerTick;
  const readinessHealthRunner = options.readinessHealthRunner ?? getSystemHealthWorkflow;
  const revokeUserRefreshTokens =
    options.revokeUserRefreshTokens ?? ((uid: string) => adminAuth.revokeRefreshTokens(uid));
  let workerTickInProgress = false;

  app.disable('x-powered-by');
  // Cloud Run terminates TLS at its trusted proxy and forwards the original client IP.
  app.set('trust proxy', 1);

  // Request correlation IDs & Security headers (Phase 9 Production Hardening)
  app.use((req: Request, res: Response, next) => {
    const rawReqId = req.headers['x-request-id'];
    const requestId = typeof rawReqId === 'string' && rawReqId.trim() ? rawReqId.trim() : crypto.randomUUID();
    (req as any).id = requestId;
    res.setHeader('x-request-id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  // Configurable Cross-Origin Resource Sharing (CORS) via CORS_ALLOWED_ORIGINS
  app.use((req: Request, res: Response, next) => {
    const rawAllowed = (process.env.CORS_ALLOWED_ORIGINS || '').trim();
    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';

    if (rawAllowed) {
      const allowedList = rawAllowed
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

      const allowWildcard = allowedList.includes('*');
      const hasAuthHeader = Boolean(req.headers.authorization);
      const isAuthenticatedApi = req.path.startsWith('/api') && hasAuthHeader;
      // Never emit wildcard CORS header on authenticated API requests
      const effectiveWildcard = allowWildcard && !isAuthenticatedApi;
      const isOriginAllowed =
        effectiveWildcard || (requestOrigin && allowedList.includes(requestOrigin));

      if (isOriginAllowed) {
        res.setHeader(
          'Access-Control-Allow-Origin',
          effectiveWildcard ? '*' : requestOrigin
        );
        if (!effectiveWildcard) {
          res.setHeader('Vary', 'Origin');
        }
        res.setHeader(
          'Access-Control-Allow-Methods',
          'GET, POST, PUT, PATCH, DELETE, OPTIONS'
        );
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization, Content-Type, Accept, Idempotency-Key, X-Request-Id, X-Nexora-Dev-Role-Simulation, X-Razorpay-Signature'
        );
        res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, X-Idempotency-Replayed');
        res.setHeader('Access-Control-Max-Age', '86400');
      }
    }

    if (req.method === 'OPTIONS' && req.path.startsWith('/api')) {
      return res.status(204).end();
    }

    next();
  });

  const standardJsonParser = express.json({
    limit: '256kb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  });

  const csvImportJsonParser = express.json({ limit: '1536kb' });
  const csvImportTextParser = express.text({
    type: ['text/csv', 'text/plain'],
    limit: '600kb',
  });
  const storageUploadJsonParser = express.json({ limit: '8mb' });

  const runScopedBodyParser = (
    parser: express.RequestHandler,
    req: Request,
    res: Response
  ): Promise<void> =>
    new Promise((resolve, reject) => {
      parser(req, res, (err?: any) => {
        if (err) reject(err);
        else resolve();
      });
    });

  app.use((req: Request, res: Response, next) => {
    if (
      req.method === 'POST' &&
      /^\/api\/organizations\/[^/]+\/((customers|products)\/import-csv|storage\/upload)\/?$/.test(
        req.path
      )
    ) {
      return next();
    }
    return standardJsonParser(req, res, next);
  });

  // PostgreSQL-backed Distributed Rate Limiters (atomic across Render instances; zero Redis required)
  const generalApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    scope: 'api-general',
    failMode: 'degraded_strict',
  });

  const mutationApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    scope: 'api-mutation',
    failMode: 'degraded_strict',
  });

  const aiApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    scope: 'api-gemini',
    failMode: 'closed',
  });

  const webhookRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 100,
    scope: 'webhook-ingress',
    failMode: 'closed',
  });

  const workerTickLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 12,
    scope: 'internal-worker-tick',
    failMode: 'closed',
  });

  const diagnosticRefreshLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    scope: 'super-admin-health-refresh',
    failMode: 'closed',
  });

  const orgCreateLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxRequests: 15,
    scope: 'api-org-create',
    failMode: 'closed',
  });

  const exportApiLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxRequests: 25,
    scope: 'api-export',
    failMode: 'closed',
  });

  const accountActionLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxRequests: 10,
    scope: 'api-account-action',
    failMode: 'closed',
  });

  const authSensitiveLimiter = createRateLimiter({
    windowMs: 10 * 60_000,
    maxRequests: 30,
    scope: 'api-auth-sensitive',
    failMode: 'closed',
  });

  // Health check probes (Liveness & Readiness for Cloud Run / k8s / Render)
  app.get('/healthz', (_req: Request, res: Response) => {
    const liveness = buildLivenessSnapshot();
    res.status(200).json({
      status: 'ok',
      probe: 'liveness',
      timestamp: liveness.checkedAt,
      uptime: liveness.uptimeSeconds,
      liveness,
    });
  });

  app.get('/readyz', async (_req: Request, res: Response) => {
    try {
      const health = await readinessHealthRunner();
      const isReady = Boolean(health.readiness?.ready) && !isWorkerShuttingDown();
      const launchCfg = getLaunchLegalConfig();
      res.status(isReady ? 200 : 503).json({
        ...buildPublicReadinessPayload(health),
        launchReadiness: {
          stage: launchCfg.launchStage,
          defaultTrialDays: launchCfg.defaultTrialDays,
          paidCheckoutEnabled: launchCfg.paidCheckoutEnabled,
          firebaseRevocationCheckEnabled: isFirebaseRevocationCheckEnabled(),
        },
      });
    } catch (error) {
      console.error('[READYZ_ERROR]', JSON.stringify(formatSafeErrorForLog(error, { route: '/readyz' })));
      res.status(503).json({
        status: 'unhealthy',
        readiness: {
          ready: false,
          status: 'not_ready',
          reason: 'Readiness evaluation failed.',
          checkedAt: new Date().toISOString(),
          requiredChecksPassed: false,
        },
        error: 'Service readiness probe failed.',
      });
    }
  });

  // Internal Worker Tick Endpoint (Protected by WORKER_CRON_SECRET, bounded, no arbitrary tenant selection)
  app.post('/api/internal/worker/tick', workerTickLimiter, async (req: Request, res: Response) => {
    const authResult = verifyWorkerCronSecret(
      req.header('authorization'),
      process.env.WORKER_CRON_SECRET
    );

    if (!authResult.ok) {
      if (authResult.reason === 'not_configured') {
        return res.status(503).json({
          error: 'Internal worker tick endpoint is not configured.',
          code: 'WORKER_TICK_NOT_CONFIGURED',
        });
      }
      logSecurityEvent({
        event: authResult.reason === 'missing' ? 'AUTH_MISSING_TOKEN' : 'AUTH_INVALID_TOKEN',
        path: '/api/internal/worker/tick',
        ip: req.ip,
        details: `Internal worker tick auth rejected (${authResult.reason}).`,
      });
      return res.status(401).json({
        error: 'Unauthorized worker tick request.',
        code: 'WORKER_TICK_UNAUTHORIZED',
      });
    }

    if (hasForbiddenTenantSelectionParam(req.query as Record<string, unknown>, req.body)) {
      return res.status(400).json({
        error: 'Arbitrary tenant selection is not permitted on the internal worker tick endpoint.',
        code: 'TENANT_SELECTION_FORBIDDEN',
      });
    }

    if (isWorkerShuttingDown()) {
      return res.status(503).json({
        error: 'Server is shutting down; new worker ticks are not accepted.',
        code: 'SERVER_SHUTTING_DOWN',
      });
    }

    if (workerTickInProgress) {
      return res.status(409).json({
        error: 'A worker tick is already in progress.',
        code: 'WORKER_TICK_IN_PROGRESS',
      });
    }

    workerTickInProgress = true;
    try {
      const tickResult = await workerTickExecutor({
        maxJobs: DEFAULT_WORKER_TICK_MAX_JOBS,
        maxDurationMs: DEFAULT_WORKER_TICK_BUDGET_MS,
        staleThresholdSeconds: DEFAULT_STALE_LOCK_THRESHOLD_SECONDS,
        workerId: `http-tick-${process.pid}`,
      });

      const [expiredRateLimitsCleaned, expiredIdempotencyKeysCleaned] = await Promise.all([
        cleanupExpiredRateLimitBuckets(),
        cleanupExpiredIdempotencyKeys(),
      ]);

      if (
        tickResult.queue.failedCount > 0 ||
        tickResult.queue.deadLetteredCount > 0 ||
        (tickResult.reportScheduling?.executedFailureCount ?? 0) > 0
      ) {
        recordOperationalAlert({
          id: 'worker-tick-job-failures',
          category: 'worker_failure',
          severity: tickResult.queue.deadLetteredCount > 0 ? 'critical' : 'warning',
          summary: `Worker tick recorded failures (failedJobs=${tickResult.queue.failedCount}, deadLettered=${tickResult.queue.deadLetteredCount}, failedReports=${tickResult.reportScheduling?.executedFailureCount ?? 0}).`,
          remediation:
            'Inspect Super Admin Health Diagnostics, automation dead-letter queue, and scheduled report error summaries.',
          context: {
            failedJobs: tickResult.queue.failedCount,
            deadLetteredJobs: tickResult.queue.deadLetteredCount,
            failedReports: tickResult.reportScheduling?.executedFailureCount ?? 0,
          },
        });
      }

      return res.status(200).json({
        status: tickResult.status,
        startedAt: tickResult.startedAt,
        finishedAt: tickResult.finishedAt,
        durationMs: tickResult.durationMs,
        maintenance: {
          expiredRateLimitsCleaned,
          expiredIdempotencyKeysCleaned,
        },
        staleRecovery: {
          recoveredCount: tickResult.staleRecovery.recoveredCount,
          deadLetteredCount: tickResult.staleRecovery.deadLetteredCount,
        },
        scheduleEvaluation: {
          evaluatedCount: tickResult.scheduleEvaluation.evaluatedCount,
          enqueuedCount: tickResult.scheduleEvaluation.enqueuedCount,
          duplicateSkippedCount: tickResult.scheduleEvaluation.duplicateSkippedCount,
          invalidCount: tickResult.scheduleEvaluation.invalidCount,
          inactiveSkippedCount: tickResult.scheduleEvaluation.inactiveSkippedCount,
          quotaSkippedCount: tickResult.scheduleEvaluation.quotaSkippedCount,
          lockedSkippedCount: tickResult.scheduleEvaluation.lockedSkippedCount,
          budgetExhausted: tickResult.scheduleEvaluation.budgetExhausted,
          reportSchedules: {
            evaluatedCount: tickResult.reportScheduling?.evaluatedCount ?? 0,
            executedSuccessCount: tickResult.reportScheduling?.executedSuccessCount ?? 0,
            executedFailureCount: tickResult.reportScheduling?.executedFailureCount ?? 0,
            duplicateSkippedCount: tickResult.reportScheduling?.duplicateSkippedCount ?? 0,
            lockedSkippedCount: tickResult.reportScheduling?.lockedSkippedCount ?? 0,
            recoveredStaleCount: tickResult.reportScheduling?.recoveredStaleCount ?? 0,
            purgedExpiredArtifactsCount: tickResult.reportScheduling?.purgedExpiredArtifactsCount ?? 0,
            durationMs: tickResult.reportScheduling?.durationMs ?? 0,
          },
        },
        queue: {
          claimedCount: tickResult.queue.claimedCount,
          completedCount: tickResult.queue.completedCount,
          retriedCount: tickResult.queue.retriedCount,
          deadLetteredCount: tickResult.queue.deadLetteredCount,
          delayedCount: tickResult.queue.delayedCount,
          waitingApprovalCount: tickResult.queue.waitingApprovalCount,
          cancelledCount: tickResult.queue.cancelledCount,
          failedCount: tickResult.queue.failedCount,
          budgetExhausted: tickResult.queue.budgetExhausted,
          maxJobs: tickResult.queue.maxJobs,
          maxDurationMs: tickResult.queue.maxDurationMs,
        },
      });
    } catch (error) {
      recordOperationalAlert({
        id: 'worker-tick-exception',
        category: 'worker_failure',
        severity: 'critical',
        summary: 'Scheduled worker tick threw an unhandled error.',
        remediation:
          'Check Render backend logs for /api/internal/worker/tick and verify Neon PostgreSQL connectivity.',
      });
      handleControllerError(res, error, 'Worker tick execution failed.', {
        route: '/api/internal/worker/tick',
      });
    } finally {
      workerTickInProgress = false;
    }
  });

  // 1. Authenticated Session Bootstrap & Active User Workspaces
  app.get('/api/me', generalApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email || 'user@nexora-os.io';
      const name = (req.user as any)?.name || email.split('@')[0];

      const user = await getOrCreateUser(uid, email, name);
      if (user.isSuspended) {
        return res.status(403).json({
          error: `Account suspended: ${user.suspendedReason || 'Your user account has been suspended by platform administration.'}`,
          code: 'USER_SUSPENDED',
        });
      }
      const memberships = await getUserOrganizations(user.id);

      res.json({
        user: {
          id: user.id,
          uid: user.uid,
          email: user.email,
          fullName: user.fullName,
          isSuperAdmin: user.isSuperAdmin,
        },
        devRoleSimulationEnabled: isDevRoleSimulationEnabled(),
        workspaces: memberships.map((m) => ({
          membershipId: m.membershipId,
          role: m.role,
          status: m.status,
          joinedAt: m.joinedAt,
          organization: m.organization,
        })),
      });
    } catch (error) {
      handleControllerError(res, error, 'Failed to load authenticated user session.');
    }
  });

  // 2. Create New Isolated Multi-Tenant Organization Workspace (Suspended-User Safe + Idempotent)
  app.post(
    '/api/organizations',
    orgCreateLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        if (user.isSuspended) {
          logSecurityEvent({
            event: 'SUSPENDED_USER_ACCESS_BLOCKED',
            actorUid: uid,
            actorEmail: user.email,
            ip: req.socket.remoteAddress,
            path: req.originalUrl,
            details: 'Blocked suspended user from provisioning a new organization workspace.',
          });
          return res.status(403).json({
            error: `Account suspended: ${user.suspendedReason || 'Your user account has been suspended by platform administration.'}`,
            code: 'USER_SUSPENDED',
          });
        }

        const idempotencyKey =
          typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key']
            : null;

        const result = await executeIdempotentOperation({
          namespace: 'create_organization',
          actorScope: String(user.id),
          idempotencyKey,
          requestPayload: req.body || {},
          httpStatus: 201,
          operation: () => createOrganizationForUser(user.id, user.email, req.body || {}),
        });

        if (result.replayed) {
          res.setHeader('X-Idempotency-Replayed', 'true');
        }
        res.status(result.replayed ? 200 : 201).json({
          organization: result.value,
          idempotentReplay: result.replayed,
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create organization workspace.');
      }
    }
  );

  // 2b. Account & Data Deletion Requests (Authenticated, Rate-Limited, Idempotent, Audited)
  app.get(
    '/api/account/deletion-request',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const requests = await getAccountDeletionRequestsForUser(user.id);
        res.json({ requests });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load account deletion requests.');
      }
    }
  );

  app.post(
    '/api/account/deletion-request',
    accountActionLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const idempotencyKey =
          typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key']
            : null;

        const body = req.body || {};
        const parsedOrgId =
          body.organizationId !== undefined && body.organizationId !== null
            ? Number(body.organizationId)
            : null;

        const result = await executeIdempotentOperation({
          namespace: 'account_deletion_request',
          actorScope: String(user.id),
          organizationId: parsedOrgId && Number.isSafeInteger(parsedOrgId) ? parsedOrgId : null,
          idempotencyKey,
          requestPayload: {
            reason: typeof body.reason === 'string' ? body.reason : '',
            scope:
              body.scope === 'organization_and_account'
                ? 'organization_and_account'
                : 'account_and_personal_data',
            organizationId:
              parsedOrgId && Number.isSafeInteger(parsedOrgId) ? parsedOrgId : null,
          },
          httpStatus: 201,
          operation: () =>
            requestAccountDeletionWorkflow(user.id, user.email, {
              reason: typeof body.reason === 'string' ? body.reason : undefined,
              scope:
                body.scope === 'organization_and_account'
                  ? 'organization_and_account'
                  : 'account_and_personal_data',
              organizationId:
                parsedOrgId && Number.isSafeInteger(parsedOrgId) ? parsedOrgId : null,
            }),
        });

        if (result.replayed) {
          res.setHeader('X-Idempotency-Replayed', 'true');
        }
        res.status(result.replayed ? 200 : 201).json({
          request: result.value,
          idempotentReplay: result.replayed,
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to record account deletion request.');
      }
    }
  );

  // 2c. Verified Session Visibility & All-Device Refresh-Token Revocation
  app.get(
    '/api/account/session-info',
    authSensitiveLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const decoded = req.user!;
        const nowSec = Math.floor(Date.now() / 1000);
        const authTimeSec = typeof decoded.auth_time === 'number' ? decoded.auth_time : null;
        const iatSec = typeof decoded.iat === 'number' ? decoded.iat : null;
        const expSec = typeof decoded.exp === 'number' ? decoded.exp : null;
        const revocationEnabled = isFirebaseRevocationCheckEnabled();
        const hasAdminCredentials =
          activeFirebaseCredentialSource === 'service_account_json' ||
          activeFirebaseCredentialSource === 'service_account_env';

        res.json({
          session: {
            uid: decoded.uid,
            email: decoded.email || null,
            emailVerified: Boolean(decoded.email_verified),
            signInProvider: decoded.firebase?.sign_in_provider || 'unknown',
            secondFactor: (decoded.firebase as any)?.sign_in_second_factor || null,
            authenticatedAt: authTimeSec ? new Date(authTimeSec * 1000).toISOString() : null,
            tokenIssuedAt: iatSec ? new Date(iatSec * 1000).toISOString() : null,
            tokenExpiresAt: expSec ? new Date(expSec * 1000).toISOString() : null,
            secondsUntilExpiry: expSec ? Math.max(0, expSec - nowSec) : null,
            revocationCheckEnabled: revocationEnabled,
            adminCredentialsConfigured: hasAdminCredentials,
            mfaImplemented: false,
            mfaStatusNote:
              'In-app Firebase MFA enrollment is not enabled in this release. Google OAuth users should enable Google 2-Step Verification; see docs/FIREBASE_MFA_IMPLEMENTATION_PATH.md.',
          },
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load verified session details.');
      }
    }
  );

  app.post(
    '/api/account/revoke-sessions',
    accountActionLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const revocationEnabled = isFirebaseRevocationCheckEnabled();

        try {
          await revokeUserRefreshTokens(uid);
        } catch (revokeErr: any) {
          const code = typeof revokeErr?.code === 'string' ? revokeErr.code : 'UNKNOWN';
          logSecurityEvent({
            event: 'AUTH_SESSIONS_REVOKED',
            actorUid: uid,
            actorEmail: email,
            ip: req.ip,
            path: req.originalUrl,
            details: `Firebase refresh-token revocation failed (${code}). Ensure Firebase Admin credentials have roles/firebaseauth.admin.`,
          });
          return res.status(502).json({
            error:
              'Unable to revoke Firebase refresh tokens on the server right now. Verify Firebase Admin service account permissions (roles/firebaseauth.admin) and sign out locally.',
            code: 'SESSION_REVOCATION_UNAVAILABLE',
          });
        }

        logSecurityEvent({
          event: 'AUTH_SESSIONS_REVOKED',
          actorUid: uid,
          actorEmail: email,
          ip: req.ip,
          path: req.originalUrl,
          details: `Authenticated user revoked all Firebase refresh tokens (revocationCheckEnabled=${revocationEnabled}).`,
        });

        res.json({
          revoked: true,
          revokedAt: new Date().toISOString(),
          revocationCheckEnabled: revocationEnabled,
          note: revocationEnabled
            ? 'All Firebase refresh tokens were revoked and active ID tokens will be rejected immediately.'
            : 'All Firebase refresh tokens were revoked so no new sessions can be minted. Enable FIREBASE_CHECK_REVOKED=true on the backend for immediate rejection of unexpired ID tokens.',
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to revoke user sessions.');
      }
    }
  );

  // 3. Get Tenant-Isolated Workspace Data Bundle
  app.get(
    '/api/organizations/:orgId/bundle',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isSafeInteger(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }

        // Reject client-supplied tenant, identity, or privilege override query parameters
        const forbiddenQueryParams = [
          'organizationId',
          'organization_id',
          'orgId',
          'org_id',
          'userId',
          'user_id',
          'role',
          'isSuperAdmin',
          'is_super_admin',
          'permissions',
        ] as const;
        for (const param of forbiddenQueryParams) {
          if (req.query[param] !== undefined) {
            logSecurityEvent({
              event: 'CROSS_TENANT_ACCESS_DENIED',
              actorUid: req.user?.uid,
              actorEmail: req.user?.email,
              organizationId: orgId,
              ip: req.ip,
              path: req.path,
              details: `Blocked client override query parameter '${param}' on /api/organizations/${orgId}/bundle.`,
            });
            return res.status(400).json({
              error: `Client query parameter '${param}' is not allowed on workspace bundle requests.`,
              code: 'BUNDLE_OVERRIDE_FORBIDDEN',
            });
          }
        }

        let requestedModule = 'overview';
        if (req.query.module !== undefined && req.query.module !== '') {
          if (typeof req.query.module !== 'string' || !ALLOWED_MODULE_KEYS.has(req.query.module)) {
            return res.status(400).json({
              error: 'Invalid module key.',
              code: 'INVALID_MODULE_KEY',
            });
          }
          requestedModule = req.query.module;
        }

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const access = await verifyTenantAccess(
          user.id,
          orgId,
          requestedModule,
          'view',
          req.devRequestedRoleSimulation
        );

        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        const rawBundle = await getWorkspaceBundle(orgId, { actorUserId: user.id });
        if (!rawBundle.organization || Number(rawBundle.organization.id) !== orgId) {
          return res.status(404).json({
            error: 'Organization workspace not found.',
            code: 'ORGANIZATION_NOT_FOUND',
          });
        }

        const bundle = filterBundleByRolePermissions(
          rawBundle,
          access.role || 'employee',
          Boolean(user.isSuperAdmin),
          {
            userId: user.id,
            userEmail: user.email,
            organizationId: orgId,
          }
        );
        res.json({
          ...bundle,
          effectiveRole: access.role,
          actualRole: access.actualRole,
          isSuperAdmin: user.isSuperAdmin,
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load workspace bundle.');
      }
    }
  );

  // --- Phase 3A: Production-Grade Persistent Object Storage (Cloudflare R2) ---

  // 3a.1 Upload file
  app.post(
    '/api/organizations/:orgId/storage/upload',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const uploadModule = String(req.query?.module || '').trim();
        if (!uploadModule || !isAllowedStorageModule(uploadModule)) {
          // Verify membership & overview edit first so unauthorized employees receive 403,
          // and never permit unclassified or 'overview' uploads even for privileged roles.
          const baseAccess = await verifyTenantAccess(
            user.id,
            orgId,
            'overview',
            'edit',
            req.devRequestedRoleSimulation
          );
          if (!baseAccess.allowed) {
            return res.status(baseAccess.statusCode).json({ error: baseAccess.reason });
          }
          return res.status(400).json({
            error: `A valid module scope (?module=...) is required for storage uploads. Allowed modules: ${ALLOWED_STORAGE_MODULES.join(', ')}.`,
            code: 'INVALID_STORAGE_MODULE',
          });
        }

        let access = await verifyTenantAccess(
          user.id,
          orgId,
          uploadModule,
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed && uploadModule !== 'profile-settings') {
          access = await verifyTenantAccess(
            user.id,
            orgId,
            uploadModule,
            'create',
            req.devRequestedRoleSimulation
          );
        }
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        try {
          await runScopedBodyParser(storageUploadJsonParser, req, res);
        } catch (parseErr: any) {
          if (
            parseErr?.type === 'entity.too.large' ||
            parseErr?.status === 413 ||
            parseErr?.statusCode === 413
          ) {
            return res.status(413).json({
              error: 'Uploaded file payload exceeds the maximum allowed request size.',
              code: 'PAYLOAD_TOO_LARGE',
            });
          }
          if (parseErr?.type === 'entity.parse.failed' || parseErr instanceof SyntaxError) {
            return res.status(400).json({
              error: 'Malformed JSON request body.',
              code: 'INVALID_JSON',
            });
          }
          throw parseErr;
        }

        const { filename, mimeType, base64Data } = req.body || {};
        if (!filename || !mimeType || !base64Data) {
          return res.status(400).json({ error: 'Missing filename, mimeType, or base64Data.' });
        }

        const buffer = Buffer.from(base64Data, 'base64');
        const record = await uploadOrganizationFile({
          organizationId: orgId,
          userId: user.id,
          buffer,
          originalFilename: filename,
          mimeType,
          moduleKey: uploadModule,
        });

        await recordAuditEvent({
          organizationId: orgId,
          actorUserId: user.id,
          actorEmail: user.email,
          actorName: user.fullName || null,
          action: 'STORAGE_FILE_UPLOADED',
          actionCategory: 'operations',
          entityType: 'storage_file',
          entityId: String(record.id),
          description: `Uploaded file "${record.originalFilename}" (${record.fileSize} bytes) in module ${uploadModule}.`,
          newValues: {
            originalFilename: record.originalFilename,
            mimeType: record.mimeType,
            fileSize: record.fileSize,
            moduleKey: uploadModule,
          },
        });

        const downloadUrl = `/api/organizations/${orgId}/storage/download/${record.id}`;
        let signedUrl: string | null = null;
        let signedUrlWarning: string | undefined;
        try {
          signedUrl = await getOrganizationFileSignedUrl(orgId, record.id);
        } catch (presignErr) {
          console.warn(
            '[STORAGE_PRESIGN_WARNING]',
            JSON.stringify(formatSafeErrorForLog(presignErr, { orgId, fileId: record.id }))
          );
          signedUrlWarning = 'File stored successfully, but generating a signed download URL failed.';
        }

        res.status(201).json({
          file: {
            ...record,
            moduleKey: uploadModule,
            downloadUrl,
          },
          downloadUrl,
          signedUrl,
          ...(signedUrlWarning ? { signedUrlWarning } : {}),
        });
      } catch (error: any) {
        if (error instanceof StorageError) {
          return res.status(error.statusCode).json({ error: error.message, code: error.code });
        }
        handleControllerError(res, error, 'Failed to upload file.');
      }
    }
  );

  // 3a.2 List organization files (module-scoped, fail-closed on unclassified files)
  app.get(
    '/api/organizations/:orgId/storage/files',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const requestedModuleRaw = req.query?.module;
        const requestedModule =
          typeof requestedModuleRaw === 'string' && requestedModuleRaw.trim() !== ''
            ? requestedModuleRaw.trim()
            : null;

        if (requestedModule !== null && !isAllowedStorageModule(requestedModule)) {
          return res.status(400).json({
            error: `Invalid storage module filter '${requestedModule}'.`,
            code: 'INVALID_STORAGE_MODULE',
          });
        }

        const permResult = await resolveUserPermissionsMap(
          user.id,
          orgId,
          ALLOWED_STORAGE_MODULES,
          req.devRequestedRoleSimulation
        );
        if (!permResult.allowed) {
          return res.status(permResult.statusCode).json({ error: permResult.reason });
        }

        if (requestedModule !== null && !permResult.moduleViewMap[requestedModule]) {
          return res.status(403).json({
            error: `Insufficient permissions: Role '${String(permResult.role || '').toUpperCase()}' cannot view files for module '${requestedModule}'.`,
          });
        }

        const hasAnyStorageView = ALLOWED_STORAGE_MODULES.some(
          (mod) => permResult.moduleViewMap[mod] === true
        );
        if (!hasAnyStorageView) {
          return res.status(403).json({
            error: 'Insufficient permissions: No storage module view access configured for your role.',
          });
        }

        const [rawFiles, entityRefs] = await Promise.all([
          db
            .select()
            .from(storageFiles)
            .where(and(eq(storageFiles.organizationId, orgId), isNull(storageFiles.deletedAt)))
            .orderBy(desc(storageFiles.createdAt)),
          loadOrganizationStorageReferences(orgId),
        ]);

        const authorizedFiles = [];
        for (const file of rawFiles) {
          const classifiedModule = classifyStorageFile(file, entityRefs);
          if (!classifiedModule) continue;
          if (!permResult.moduleViewMap[classifiedModule]) continue;
          if (requestedModule && classifiedModule !== requestedModule) continue;
          authorizedFiles.push({
            id: file.id,
            organizationId: file.organizationId,
            uploadedByUserId: file.uploadedByUserId,
            originalFilename: file.originalFilename,
            mimeType: file.mimeType,
            fileSize: file.fileSize,
            checksum: file.checksum,
            moduleKey: classifiedModule,
            downloadUrl: `/api/organizations/${orgId}/storage/download/${file.id}`,
            createdAt: file.createdAt,
            updatedAt: file.updatedAt,
          });
        }

        res.json({ files: authorizedFiles });
      } catch (error) {
        handleControllerError(res, error, 'Failed to list organization files.');
      }
    }
  );

  // 3a.3 Get signed download URL (strictly module-aware & fail-closed before presign)
  app.get(
    '/api/organizations/:orgId/storage/download/:fileId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const fileId = Number(req.params.fileId);
        if (!orgId || !fileId || orgId <= 0 || fileId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID or file ID.' });
        }

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const permResult = await resolveUserPermissionsMap(
          user.id,
          orgId,
          ALLOWED_STORAGE_MODULES,
          req.devRequestedRoleSimulation
        );
        if (!permResult.allowed) {
          return res.status(permResult.statusCode).json({ error: permResult.reason });
        }

        const [fileRecord] = await db
          .select()
          .from(storageFiles)
          .where(
            and(
              eq(storageFiles.id, fileId),
              eq(storageFiles.organizationId, orgId),
              isNull(storageFiles.deletedAt)
            )
          );

        if (!fileRecord) {
          const hasAnyStorageView = ALLOWED_STORAGE_MODULES.some(
            (mod) => permResult.moduleViewMap[mod] === true
          );
          if (!hasAnyStorageView) {
            return res.status(403).json({
              error: 'Insufficient permissions: No storage module view access configured for your role.',
            });
          }
          return res.status(404).json({
            error: 'File not found, deleted, or access denied.',
            code: 'FILE_NOT_FOUND',
          });
        }

        const entityRefs = await loadOrganizationStorageReferences(orgId);
        const classifiedModule = classifyStorageFile(fileRecord, entityRefs);
        if (!classifiedModule) {
          return res.status(403).json({
            error: 'Storage file classification is missing or invalid; access denied.',
            code: 'STORAGE_FILE_UNCLASSIFIED',
          });
        }

        const access = await verifyTenantAccess(
          user.id,
          orgId,
          classifiedModule,
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        const signedUrl = await getOrganizationFileSignedUrl(orgId, fileId);
        res.json({ signedUrl });
      } catch (error: any) {
        if (error instanceof StorageError) {
          return res.status(error.statusCode).json({ error: error.message, code: error.code });
        }
        handleControllerError(res, error, 'Failed to generate download URL.');
      }
    }
  );

  // 3a.4 Delete file (strictly module-aware & fail-closed before deletion)
  app.delete(
    '/api/organizations/:orgId/storage/files/:fileId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const fileId = Number(req.params.fileId);
        if (!orgId || !fileId || orgId <= 0 || fileId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID or file ID.' });
        }

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const permResult = await resolveUserPermissionsMap(
          user.id,
          orgId,
          ALLOWED_STORAGE_MODULES,
          req.devRequestedRoleSimulation
        );
        if (!permResult.allowed) {
          return res.status(permResult.statusCode).json({ error: permResult.reason });
        }

        const [fileRecord] = await db
          .select()
          .from(storageFiles)
          .where(
            and(
              eq(storageFiles.id, fileId),
              eq(storageFiles.organizationId, orgId),
              isNull(storageFiles.deletedAt)
            )
          );

        if (!fileRecord) {
          return res.status(404).json({
            error: 'File not found or access denied.',
            code: 'FILE_NOT_FOUND',
          });
        }

        const entityRefs = await loadOrganizationStorageReferences(orgId);
        const classifiedModule = classifyStorageFile(fileRecord, entityRefs);
        if (!classifiedModule) {
          return res.status(403).json({
            error: 'Storage file classification is missing or invalid; access denied.',
            code: 'STORAGE_FILE_UNCLASSIFIED',
          });
        }

        let access = await verifyTenantAccess(
          user.id,
          orgId,
          classifiedModule,
          'delete',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          access = await verifyTenantAccess(
            user.id,
            orgId,
            classifiedModule,
            'edit',
            req.devRequestedRoleSimulation
          );
        }
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        await deleteOrganizationFile(orgId, fileId);
        await recordAuditEvent({
          organizationId: orgId,
          actorUserId: user.id,
          actorEmail: user.email,
          actorName: user.fullName || null,
          action: 'STORAGE_FILE_DELETED',
          actionCategory: 'operations',
          entityType: 'storage_file',
          entityId: String(fileId),
          description: `Deleted file "${fileRecord.originalFilename}" from module ${classifiedModule}.`,
          oldValues: {
            originalFilename: fileRecord.originalFilename,
            mimeType: fileRecord.mimeType,
            fileSize: fileRecord.fileSize,
            moduleKey: classifiedModule,
          },
        });
        res.json({ success: true });
      } catch (error: any) {
        if (error instanceof StorageError) {
          return res.status(error.statusCode).json({ error: error.message, code: error.code });
        }
        handleControllerError(res, error, 'Failed to delete file.');
      }
    }
  );

  // 4. Create Tenant-Scoped Record with Server-Side RBAC & Cross-Tenant Foreign Key Verification
  app.post(
    '/api/organizations/:orgId/records',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }

        const { entityType, moduleKey, payload } = req.body || {};
        if (!entityType || typeof entityType !== 'string' || !payload) {
          return res.status(400).json({ error: 'entityType and payload are required.' });
        }

        const authoritativeModuleKey = ENTITY_REQUIRED_MODULE[entityType];
        if (!authoritativeModuleKey) {
          logSecurityEvent({
            event: 'VALIDATION_FAILURE',
            actorUid: req.user?.uid,
            actorEmail: req.user?.email,
            organizationId: orgId,
            ip: req.ip,
            path: req.path,
            details: `Rejected unsupported entityType '${entityType}' on /api/organizations/${orgId}/records.`,
          });
          return res.status(400).json({
            error: `Unsupported entity type '${entityType}'.`,
            code: 'UNSUPPORTED_ENTITY',
          });
        }

        const uid = req.user!.uid;
        const normalizedReqEmail = normalizeEmail(req.user?.email);
        if (entityType === 'invitation' && (!normalizedReqEmail || !isValidEmail(normalizedReqEmail))) {
          logSecurityEvent({
            event: 'INVITATION_IDENTITY_REJECTED',
            actorUid: uid,
            organizationId: orgId,
            ip: req.ip,
            path: req.path,
            details: 'Rejected invitation creation: inviter token has no valid email address.',
          });
          return res.status(403).json({
            error: 'A valid authenticated email address is required to create invitations.',
            code: 'INVITATION_EMAIL_REQUIRED',
          });
        }

        const email = normalizedReqEmail || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const access = await verifyTenantAccess(
          user.id,
          orgId,
          authoritativeModuleKey,
          'create',
          req.devRequestedRoleSimulation
        );

        if (!access.allowed) {
          if (entityType === 'invitation') {
            logSecurityEvent({
              event: 'INVITATION_PRIVILEGE_BLOCKED',
              actorUid: uid,
              actorEmail: user.email,
              organizationId: orgId,
              ip: req.ip,
              path: req.path,
              details: `Blocked unauthorized invitation creation attempt (client moduleKey='${String(
                moduleKey ?? ''
              )}', authoritative='team').`,
            });
          }
          return res.status(access.statusCode).json({ error: access.reason });
        }

        // F-002 Security Enforcement: Workspace invitations may ONLY be created by active Owners or Admins,
        // and only for authorized invitation roles (admin, manager, employee).
        if (entityType === 'invitation') {
          const isAuthorizedInviter =
            (access.role === 'owner' || access.role === 'admin') &&
            (access.actualRole === 'owner' || access.actualRole === 'admin');

          if (!isAuthorizedInviter) {
            logSecurityEvent({
              event: 'INVITATION_PRIVILEGE_BLOCKED',
              actorUid: uid,
              actorEmail: user.email,
              organizationId: orgId,
              ip: req.ip,
              path: req.path,
              details: `Blocked invitation creation by non-admin role (effective='${access.role}', actual='${access.actualRole}').`,
            });
            return res.status(403).json({
              error: 'Only Workspace Owners and Admins can create workspace invitations.',
              code: 'INVITATION_CREATE_FORBIDDEN',
            });
          }

          if (
            payload &&
            typeof payload === 'object' &&
            payload.role !== undefined &&
            payload.role !== null &&
            payload.role !== ''
          ) {
            const requestedRole =
              typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : '';
            if (!ALLOWED_INVITATION_ROLES.includes(requestedRole as any)) {
              logSecurityEvent({
                event: 'INVITATION_PRIVILEGE_BLOCKED',
                actorUid: uid,
                actorEmail: user.email,
                organizationId: orgId,
                ip: req.ip,
                path: req.path,
                details: `Blocked invitation creation with unauthorized role '${String(payload.role)}'.`,
              });
              return res.status(400).json({
                error: 'Invitation role must be admin, manager, or employee.',
                code: 'INVALID_INVITATION_ROLE',
              });
            }
          }
        }

        // F-021 Security Enforcement: Creating an invoice already marked as 'paid' via /records
        // requires explicit 'edit' permission on quotations-invoices in addition to 'create'.
        if (
          entityType === 'invoice' &&
          payload &&
          typeof payload === 'object' &&
          String(payload.status || '').trim().toLowerCase() === 'paid'
        ) {
          const editAccess = await verifyTenantAccess(
            user.id,
            orgId,
            'quotations-invoices',
            'edit',
            req.devRequestedRoleSimulation
          );
          if (!editAccess.allowed) {
            return res.status(editAccess.statusCode).json({
              error: editAccess.reason,
              code: 'INVOICE_PAYMENT_PERMISSION_DENIED',
            });
          }
        }

        const created = await createWorkspaceRecord(
          orgId,
          user.id,
          user.email,
          entityType,
          payload
        );

        res.status(201).json({ record: created });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create workspace record.');
      }
    }
  );

  // 5. Update Organization Settings (Owner / Admin Only)
  app.patch(
    '/api/organizations/:orgId/settings',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'profile-settings',
          'edit',
          req.devRequestedRoleSimulation
        );

        if (!access.allowed || (access.role !== 'owner' && access.role !== 'admin')) {
          return res.status(403).json({
            error: 'Only active Workspace Owners and Admins can modify organization settings.',
          });
        }

        const updated = await updateOrganizationSettings(
          orgId,
          user.id,
          user.email,
          req.body || {}
        );
        res.json({ organization: updated });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update organization settings.');
      }
    }
  );

  // ============================================================================
  // PHASE 2: CORE BUSINESS WORKFLOW ENDPOINTS
  // ============================================================================

  // --- MODULE 1: CRM & CUSTOMER MANAGEMENT ---
  app.post(
    '/api/organizations/:orgId/customers',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'crm',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const customer = await upsertCustomerWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ customer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create customer.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/customers/:customerId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const customerId = Number(req.params.customerId);
        if (!orgId || Number.isNaN(orgId) || !customerId || Number.isNaN(customerId)) {
          return res.status(400).json({ error: 'Invalid organization or customer ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'crm',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const customer = await upsertCustomerWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {},
          customerId
        );
        res.json({ customer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update customer.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/customers/:customerId/profile',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const customerId = Number(req.params.customerId);
        if (!orgId || Number.isNaN(orgId) || !customerId || Number.isNaN(customerId)) {
          return res.status(400).json({ error: 'Invalid organization or customer ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'crm',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const leadsAccess = await verifyTenantAccess(
          user.id,
          orgId,
          'leads',
          'view',
          req.devRequestedRoleSimulation
        );
        const profile = await getCustomerProfile360(orgId, customerId, {
          includeConvertedLeads: Boolean(leadsAccess.allowed),
        });
        res.json(profile);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load customer 360 profile.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/customers/import-csv',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'crm',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        try {
          const isTextCsv = Boolean(req.is(['text/csv', 'text/plain']));
          await runScopedBodyParser(
            isTextCsv ? csvImportTextParser : csvImportJsonParser,
            req,
            res
          );
        } catch (parseErr: any) {
          if (
            parseErr?.type === 'entity.too.large' ||
            parseErr?.status === 413 ||
            parseErr?.statusCode === 413
          ) {
            return res.status(413).json({
              error: 'CSV import payload exceeds maximum allowed request size.',
              code: 'PAYLOAD_TOO_LARGE',
            });
          }
          if (parseErr?.type === 'entity.parse.failed' || parseErr instanceof SyntaxError) {
            return res.status(400).json({
              error: 'Malformed JSON request body.',
              code: 'INVALID_JSON',
            });
          }
          throw parseErr;
        }

        let rowsToImport: Array<Record<string, any>> | null = null;
        const rawCsvSource =
          typeof req.body === 'string'
            ? req.body
            : typeof req.body?.csvText === 'string'
              ? req.body.csvText
              : null;

        if (rawCsvSource !== null) {
          if (getUtf8ByteLength(rawCsvSource) > MAX_CSV_BYTES) {
            return res.status(413).json({
              error: 'CSV payload exceeds the 512 KB maximum size limit.',
              code: 'CSV_PAYLOAD_TOO_LARGE',
            });
          }
          const parsedCsv = parseCustomersCsvText(rawCsvSource);
          if (parsedCsv.error) {
            return res.status(400).json({
              error: parsedCsv.error,
              code: 'INVALID_CSV',
            });
          }
          rowsToImport = parsedCsv.rows;
        } else if (Array.isArray(req.body?.rows)) {
          rowsToImport = req.body.rows;
        }

        if (!rowsToImport) {
          return res.status(400).json({
            error: 'Provide csvText or rows array for customer CSV import.',
            code: 'INVALID_IMPORT_PAYLOAD',
          });
        }

        const result = await importCustomersBatchWorkflow(
          orgId,
          user.id,
          user.email,
          rowsToImport
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to import customer CSV batch.');
      }
    }
  );

  // --- MODULE 2: LEAD MANAGEMENT ---
  app.post(
    '/api/organizations/:orgId/leads',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'leads',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const lead = await upsertLeadWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ lead });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create lead.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/leads/:leadId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const leadId = Number(req.params.leadId);
        if (!orgId || Number.isNaN(orgId) || !leadId || Number.isNaN(leadId)) {
          return res.status(400).json({ error: 'Invalid organization or lead ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'leads',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const lead = await upsertLeadWorkflow(orgId, user.id, user.email, req.body || {}, leadId);
        res.json({ lead });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update lead.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/leads/:leadId/convert',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const leadId = Number(req.params.leadId);
        if (!orgId || Number.isNaN(orgId) || !leadId || Number.isNaN(leadId)) {
          return res.status(400).json({ error: 'Invalid organization or lead ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const leadAccess = await verifyTenantAccess(
          user.id,
          orgId,
          'leads',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!leadAccess.allowed) {
          return res.status(leadAccess.statusCode).json({ error: leadAccess.reason });
        }
        const crmCreateAccess = await verifyTenantAccess(
          user.id,
          orgId,
          'crm',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!crmCreateAccess.allowed) {
          return res.status(crmCreateAccess.statusCode).json({
            error:
              crmCreateAccess.reason ||
              'Lead conversion requires permission to create CRM customer accounts.',
          });
        }
        const result = await convertLeadToCustomerWorkflow(orgId, user.id, user.email, leadId);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to convert lead to customer.');
      }
    }
  );

  // --- MODULE 3: SALES & ORDERS ---
  app.post(
    '/api/organizations/:orgId/orders',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'sales-orders',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const order = await createSalesOrderWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ order });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create sales order.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/orders/:orderId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const orderId = Number(req.params.orderId);
        if (!orgId || Number.isNaN(orgId) || !orderId || Number.isNaN(orderId)) {
          return res.status(400).json({ error: 'Invalid organization or order ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'sales-orders',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const order = await updateSalesOrderStatusWorkflow(
          orgId,
          user.id,
          user.email,
          orderId,
          req.body?.status,
          req.body?.note,
          req.body?.warehouseId
        );
        res.json({ order });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update order status.');
      }
    }
  );

  // --- MODULE 4: QUOTATIONS & INVOICES ---
  app.post(
    '/api/organizations/:orgId/quotations',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Quotation payload must be a JSON object.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const requestedStatus =
          typeof req.body.status === 'string' ? req.body.status.trim().toLowerCase() : '';
        if (requestedStatus === 'accepted' || requestedStatus === 'rejected') {
          const editAccess = await verifyTenantAccess(
            user.id,
            orgId,
            'quotations-invoices',
            'edit',
            req.devRequestedRoleSimulation
          );
          if (!editAccess.allowed) {
            return res.status(editAccess.statusCode).json({
              error: editAccess.reason,
              code: 'QUOTATION_APPROVAL_PERMISSION_DENIED',
            });
          }
        }
        const quotation = await createQuotationWorkflow(
          orgId,
          user.id,
          user.email,
          req.body
        );
        res.status(201).json({ quotation });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create quotation.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/quotations/:quotationId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const quotationId = Number(req.params.quotationId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(quotationId) || quotationId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or quotation ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Status update payload must be a JSON object.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          return res.status(400).json({
            error: 'Client payload must not override organizationId.',
            code: 'TENANT_OVERRIDE_FORBIDDEN',
          });
        }
        if (
          req.body.role !== undefined ||
          req.body.permissions !== undefined ||
          req.body.isSuperAdmin !== undefined ||
          req.body.is_super_admin !== undefined ||
          req.body.customerId !== undefined ||
          req.body.clientName !== undefined ||
          req.body.totalAmount !== undefined ||
          req.body.subtotalAmount !== undefined ||
          req.body.taxAmount !== undefined ||
          req.body.discountAmount !== undefined ||
          req.body.taxRate !== undefined ||
          req.body.items !== undefined ||
          req.body.ownerId !== undefined ||
          req.body.createdBy !== undefined ||
          req.body.convertedOrderId !== undefined ||
          req.body.convertedInvoiceId !== undefined
        ) {
          return res.status(400).json({
            error: 'Quotation status endpoint only permits updating quotation status.',
            code: 'QUOTATION_FIELD_MUTATION_FORBIDDEN',
          });
        }
        const quotation = await updateQuotationStatusWorkflow(
          orgId,
          user.id,
          user.email,
          quotationId,
          req.body?.status
        );
        res.json({ quotation });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update quotation status.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/quotations/:quotationId/convert',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const quotationId = Number(req.params.quotationId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(quotationId) || quotationId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or quotation ID.' });
        }
        if (req.body !== undefined && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
          return res.status(400).json({ error: 'Conversion payload must be a JSON object.' });
        }
        const body = req.body || {};
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const createAccess = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!createAccess.allowed) {
          return res.status(createAccess.statusCode).json({ error: createAccess.reason });
        }
        const editAccess = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!editAccess.allowed) {
          return res.status(editAccess.statusCode).json({ error: editAccess.reason });
        }
        if (
          body.organizationId !== undefined ||
          body.organization_id !== undefined ||
          body.orgId !== undefined
        ) {
          return res.status(400).json({
            error: 'Client payload must not override organizationId.',
            code: 'TENANT_OVERRIDE_FORBIDDEN',
          });
        }
        if (
          body.role !== undefined ||
          body.permissions !== undefined ||
          body.isSuperAdmin !== undefined ||
          body.is_super_admin !== undefined ||
          body.customerId !== undefined ||
          body.totalAmount !== undefined ||
          body.subtotalAmount !== undefined ||
          body.taxAmount !== undefined ||
          body.discountAmount !== undefined ||
          body.status !== undefined ||
          body.amountPaid !== undefined ||
          body.balanceDue !== undefined ||
          body.ownerId !== undefined ||
          body.createdBy !== undefined
        ) {
          return res.status(400).json({
            error: 'Client payload must not override financial or authorization fields during conversion.',
            code: 'PRIVILEGE_ESCALATION_FORBIDDEN',
          });
        }
        const rawTargetType = body.targetType;
        if (rawTargetType !== undefined && rawTargetType !== 'order' && rawTargetType !== 'invoice') {
          return res.status(400).json({
            error: 'Conversion targetType must be order or invoice.',
            code: 'INVALID_CONVERSION_TARGET',
          });
        }
        const targetType: 'order' | 'invoice' = rawTargetType === 'order' ? 'order' : 'invoice';
        if (targetType === 'order') {
          const orderAccess = await verifyTenantAccess(
            user.id,
            orgId,
            'sales-orders',
            'create',
            req.devRequestedRoleSimulation
          );
          if (!orderAccess.allowed) {
            return res.status(orderAccess.statusCode).json({
              error: orderAccess.reason,
              code: 'SALES_ORDER_CREATE_PERMISSION_DENIED',
            });
          }
        }
        const result = await convertQuotationWorkflow(
          orgId,
          user.id,
          user.email,
          quotationId,
          targetType
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to convert quotation.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/invoices',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Invoice payload must be a JSON object.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const requestedStatus =
          typeof req.body.status === 'string' ? req.body.status.trim().toLowerCase() : '';
        if (requestedStatus === 'paid') {
          const editAccess = await verifyTenantAccess(
            user.id,
            orgId,
            'quotations-invoices',
            'edit',
            req.devRequestedRoleSimulation
          );
          if (!editAccess.allowed) {
            return res.status(editAccess.statusCode).json({
              error: editAccess.reason,
              code: 'INVOICE_PAYMENT_PERMISSION_DENIED',
            });
          }
        }
        const invoice = await createInvoiceWorkflow(orgId, user.id, user.email, req.body);
        res.status(201).json({ invoice });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create invoice.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/invoices/:invoiceId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const invoiceId = Number(req.params.invoiceId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(invoiceId) || invoiceId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or invoice ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Status update payload must be a JSON object.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          return res.status(400).json({
            error: 'Client payload must not override organizationId.',
            code: 'TENANT_OVERRIDE_FORBIDDEN',
          });
        }
        if (
          req.body.role !== undefined ||
          req.body.permissions !== undefined ||
          req.body.isSuperAdmin !== undefined ||
          req.body.is_super_admin !== undefined ||
          req.body.customerId !== undefined ||
          req.body.orderId !== undefined ||
          req.body.quotationId !== undefined ||
          req.body.clientName !== undefined ||
          req.body.totalAmount !== undefined ||
          req.body.subtotalAmount !== undefined ||
          req.body.taxAmount !== undefined ||
          req.body.discountAmount !== undefined ||
          req.body.taxRate !== undefined ||
          req.body.amountPaid !== undefined ||
          req.body.balanceDue !== undefined ||
          req.body.items !== undefined ||
          req.body.ownerId !== undefined ||
          req.body.createdBy !== undefined
        ) {
          return res.status(400).json({
            error: 'Invoice status endpoint only permits updating invoice status.',
            code: 'INVOICE_FIELD_MUTATION_FORBIDDEN',
          });
        }
        const invoice = await updateInvoiceStatusWorkflow(
          orgId,
          user.id,
          user.email,
          invoiceId,
          req.body?.status
        );
        res.json({ invoice });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update invoice status.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/invoices/:invoiceId/payments',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const invoiceId = Number(req.params.invoiceId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(invoiceId) || invoiceId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or invoice ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Payment payload must be a JSON object.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'quotations-invoices',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await recordInvoicePaymentWorkflow(
          orgId,
          user.id,
          user.email,
          invoiceId,
          req.body
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to record invoice payment.');
      }
    }
  );

  // ============================================================================
  // PHASE 3: INVENTORY, PURCHASE & FINANCIAL MANAGEMENT ENDPOINTS
  // ============================================================================

  // --- MODULE 1: ADVANCED INVENTORY & MULTI-WAREHOUSE MANAGEMENT ---
  app.post(
    '/api/organizations/:orgId/products',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const product = await upsertProductWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ product });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create product.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/products/:productId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const productId = Number(req.params.productId);
        if (!orgId || Number.isNaN(orgId) || !productId || Number.isNaN(productId)) {
          return res.status(400).json({ error: 'Invalid organization or product ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const product = await upsertProductWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {},
          productId
        );
        res.json({ product });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update product.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/products/:productId/stock-adjustments',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const productId = Number(req.params.productId);
        if (!orgId || Number.isNaN(orgId) || !productId || Number.isNaN(productId)) {
          return res.status(400).json({ error: 'Invalid organization or product ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await adjustProductStockWorkflow(
          orgId,
          user.id,
          user.email,
          productId,
          req.body || {}
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to adjust product stock.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/products/import-csv',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        const isTextCsv =
          contentType.includes('text/csv') || contentType.includes('text/plain');

        try {
          await runScopedBodyParser(
            isTextCsv ? csvImportTextParser : csvImportJsonParser,
            req,
            res
          );
        } catch (parseErr: any) {
          if (
            parseErr?.type === 'entity.too.large' ||
            parseErr?.status === 413 ||
            parseErr?.statusCode === 413
          ) {
            return res.status(413).json({
              error: 'Products CSV import payload exceeds maximum allowed request size.',
              code: 'PAYLOAD_TOO_LARGE',
            });
          }
          if (parseErr?.type === 'entity.parse.failed' || parseErr instanceof SyntaxError) {
            return res.status(400).json({
              error: 'Malformed JSON request body.',
              code: 'INVALID_JSON',
            });
          }
          throw parseErr;
        }

        let rowsToImport: Array<Record<string, any>> | null = null;
        const rawCsvSource =
          typeof req.body === 'string'
            ? req.body
            : typeof req.body?.csvText === 'string'
              ? req.body.csvText
              : null;

        if (rawCsvSource !== null) {
          if (getUtf8ByteLength(rawCsvSource) > MAX_CSV_BYTES) {
            return res.status(413).json({
              error: 'CSV payload exceeds the 512 KB maximum size limit.',
              code: 'CSV_PAYLOAD_TOO_LARGE',
            });
          }
          const parsedCsv = parseProductsCsvText(rawCsvSource);
          if (parsedCsv.errors && parsedCsv.errors.length > 0) {
            return res.status(400).json({
              error: parsedCsv.errors[0],
              code: 'INVALID_CSV',
              details: parsedCsv.errors,
            });
          }
          rowsToImport = parsedCsv.rows;
        } else if (Array.isArray(req.body?.rows)) {
          if (getUtf8ByteLength(JSON.stringify(req.body.rows)) > MAX_CSV_BYTES) {
            return res.status(413).json({
              error: 'CSV import JSON rows payload exceeds the 512 KB maximum size limit.',
              code: 'CSV_PAYLOAD_TOO_LARGE',
            });
          }
          if (req.body.rows.length > 500) {
            return res.status(400).json({
              error: 'Maximum 500 products per CSV import.',
              code: 'CSV_ROW_LIMIT_EXCEEDED',
            });
          }
          const sanitizedRows: Array<Record<string, any>> = [];
          for (let idx = 0; idx < req.body.rows.length; idx++) {
            const row = req.body.rows[idx];
            if (!row || typeof row !== 'object' || Array.isArray(row)) {
              return res.status(400).json({
                error: `Row ${idx + 1} must be a valid product object.`,
                code: 'INVALID_IMPORT_ROW',
              });
            }
            const { organizationId: _ignoredOrgId, ...safeRow } = row;
            sanitizedRows.push(safeRow);
          }
          rowsToImport = sanitizedRows;
        }

        if (!rowsToImport || rowsToImport.length === 0) {
          return res.status(400).json({
            error: 'Provide csvText or rows array for product CSV import.',
            code: 'INVALID_IMPORT_PAYLOAD',
          });
        }

        const result = await importProductsCsvWorkflow(
          orgId,
          user.id,
          user.email,
          rowsToImport
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to import products CSV.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/warehouses',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const warehouse = await upsertWarehouseWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ warehouse });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create warehouse.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/warehouses/:warehouseId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const warehouseId = Number(req.params.warehouseId);
        if (!orgId || Number.isNaN(orgId) || !warehouseId || Number.isNaN(warehouseId)) {
          return res.status(400).json({ error: 'Invalid organization or warehouse ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const warehouse = await upsertWarehouseWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {},
          warehouseId
        );
        res.json({ warehouse });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update warehouse.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/warehouses/transfers',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await transferWarehouseStockWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {}
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to transfer warehouse stock.');
      }
    }
  );

  // --- TWO-STAGE INTER-WAREHOUSE STOCK TRANSFERS (PHASE 3B) ---
  app.get(
    '/api/organizations/:orgId/stock-transfers',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const status = typeof req.query.status === 'string' ? req.query.status : undefined;
        const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : undefined;
        const search = typeof req.query.search === 'string' ? req.query.search : undefined;
        const transfers = await listStockTransfersWorkflow(orgId, {
          status,
          warehouseId: warehouseId && !Number.isNaN(warehouseId) ? warehouseId : undefined,
          search,
        });
        res.json({ transfers });
      } catch (error) {
        handleControllerError(res, error, 'Failed to list stock transfers.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/stock-transfers/:transferId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const transferId = Number(req.params.transferId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0 || !transferId || Number.isNaN(transferId) || transferId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or transfer ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const transfer = await getStockTransferDetailWorkflow(orgId, transferId);
        res.json({ transfer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch stock transfer detail.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/stock-transfers',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const transfer = await createStockTransferWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {}
        );
        res.status(201).json({ transfer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create stock transfer.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/stock-transfers/:transferId/dispatch',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const transferId = Number(req.params.transferId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0 || !transferId || Number.isNaN(transferId) || transferId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or transfer ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const transfer = await dispatchStockTransferWorkflow(
          orgId,
          user.id,
          user.email,
          transferId,
          req.body || {}
        );
        res.json({ transfer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to dispatch stock transfer.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/stock-transfers/:transferId/receive',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const transferId = Number(req.params.transferId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0 || !transferId || Number.isNaN(transferId) || transferId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or transfer ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const transfer = await receiveStockTransferWorkflow(
          orgId,
          user.id,
          user.email,
          transferId,
          req.body || {}
        );
        res.json({ transfer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to receive stock transfer.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/stock-transfers/:transferId/cancel',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const transferId = Number(req.params.transferId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0 || !transferId || Number.isNaN(transferId) || transferId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or transfer ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const transfer = await cancelStockTransferWorkflow(
          orgId,
          user.id,
          user.email,
          transferId,
          req.body || {}
        );
        res.json({ transfer });
      } catch (error) {
        handleControllerError(res, error, 'Failed to cancel stock transfer.');
      }
    }
  );

  // --- MODULE 2: SUPPLIERS & PURCHASE MANAGEMENT ---
  app.post(
    '/api/organizations/:orgId/suppliers',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const supplier = await upsertSupplierWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ supplier });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create supplier.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/suppliers/:supplierId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const supplierId = Number(req.params.supplierId);
        if (!orgId || Number.isNaN(orgId) || !supplierId || Number.isNaN(supplierId)) {
          return res.status(400).json({ error: 'Invalid organization or supplier ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const supplier = await upsertSupplierWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {},
          supplierId
        );
        res.json({ supplier });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update supplier.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/suppliers/:supplierId/profile',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const supplierId = Number(req.params.supplierId);
        if (!orgId || Number.isNaN(orgId) || !supplierId || Number.isNaN(supplierId)) {
          return res.status(400).json({ error: 'Invalid organization or supplier ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const profile = await getSupplierProfileWorkflow(orgId, supplierId);
        res.json(profile);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load supplier profile.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/purchase-orders',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await createPurchaseOrderWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {}
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to create purchase order.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/purchase-orders/:poId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const poId = Number(req.params.poId);
        if (!orgId || Number.isNaN(orgId) || !poId || Number.isNaN(poId)) {
          return res.status(400).json({ error: 'Invalid organization or purchase order ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const purchaseOrder = await updatePurchaseOrderStatusWorkflow(
          orgId,
          user.id,
          user.email,
          poId,
          req.body?.status,
          req.body?.note
        );
        res.json({ purchaseOrder });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update purchase order status.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/purchase-orders/:poId/receive',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const poId = Number(req.params.poId);
        if (!orgId || Number.isNaN(orgId) || !poId || Number.isNaN(poId)) {
          return res.status(400).json({ error: 'Invalid organization or purchase order ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await receivePurchaseOrderGoodsWorkflow(
          orgId,
          user.id,
          user.email,
          poId,
          req.body || {}
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to record goods receipt (GRN).');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/purchase-orders/:poId/returns',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const poId = Number(req.params.poId);
        if (!orgId || Number.isNaN(orgId) || !poId || Number.isNaN(poId)) {
          return res.status(400).json({ error: 'Invalid organization or purchase order ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await createPurchaseReturnWorkflow(
          orgId,
          user.id,
          user.email,
          poId,
          req.body || {}
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to record purchase return.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/supplier-payments',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'products-inventory',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const result = await recordSupplierPaymentWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {}
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to record supplier payment.');
      }
    }
  );

  // --- MODULE 3: INCOME & EXPENSE MANAGEMENT ---
  app.post(
    '/api/organizations/:orgId/incomes',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'income-expenses',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const income = await createIncomeWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ income });
      } catch (error) {
        handleControllerError(res, error, 'Failed to record income.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/incomes/:incomeId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const incomeId = Number(req.params.incomeId);
        if (!orgId || Number.isNaN(orgId) || !incomeId || Number.isNaN(incomeId)) {
          return res.status(400).json({ error: 'Invalid organization or income ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'income-expenses',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const income = await updateIncomeStatusWorkflow(
          orgId,
          user.id,
          user.email,
          incomeId,
          req.body || {}
        );
        res.json({ income });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update income status.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/expenses',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'income-expenses',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const expense = await createExpenseWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json({ expense });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create expense.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/expenses/:expenseId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const expenseId = Number(req.params.expenseId);
        if (!orgId || Number.isNaN(orgId) || !expenseId || Number.isNaN(expenseId)) {
          return res.status(400).json({ error: 'Invalid organization or expense ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'income-expenses',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const expense = await updateExpenseApprovalWorkflow(
          orgId,
          user.id,
          user.email,
          access.role || 'employee',
          expenseId,
          req.body || {}
        );
        res.json({ expense });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update expense status.');
      }
    }
  );

  // --- MODULE 4: FINANCIAL REPORTING ENGINE ---
  app.get(
    '/api/organizations/:orgId/financial-reports',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }
        const startDate =
          typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
        const endDate =
          typeof req.query.endDate === 'string' ? req.query.endDate : undefined;

        const reports = await getFinancialReportsWorkflow(orgId, { startDate, endDate });
        res.json(reports);
      } catch (error) {
        handleControllerError(res, error, 'Failed to generate financial reports.');
      }
    }
  );
  // ============================================================================
  // PHASE 4: HR, ATTENDANCE, PROJECTS & TEAM MANAGEMENT ENDPOINTS
  // ============================================================================

  // --- ATTENDANCE ---
  app.post(
    '/api/organizations/:orgId/attendance/check-in',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Attendance check-in payload must be a JSON object.' });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }
        const { employeeId, location } = req.body;
        const parsedEmployeeId = Number(employeeId);
        if (!Number.isInteger(parsedEmployeeId) || parsedEmployeeId <= 0) {
          return res.status(400).json({ error: 'Valid Employee ID is required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'attendance', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const record = await attendanceCheckIn(orgId, parsedEmployeeId, user.email, location);
        res.status(201).json({ attendance: record });
      } catch (error) {
        handleControllerError(res, error, 'Failed to record check-in.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/attendance/check-out',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Attendance check-out payload must be a JSON object.' });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }
        const { employeeId, location } = req.body;
        const parsedEmployeeId = Number(employeeId);
        if (!Number.isInteger(parsedEmployeeId) || parsedEmployeeId <= 0) {
          return res.status(400).json({ error: 'Valid Employee ID is required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'attendance', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const record = await attendanceCheckOut(orgId, parsedEmployeeId, user.email, location);
        res.json({ attendance: record });
      } catch (error) {
        handleControllerError(res, error, 'Failed to record check-out.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/leave-applications',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Leave application payload must be a JSON object.' });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }
        const { employeeId, leaveTypeId, startDate, endDate, totalDays, reason } = req.body;
        const parsedEmployeeId = Number(employeeId);
        if (!Number.isInteger(parsedEmployeeId) || parsedEmployeeId <= 0 || !startDate) {
          return res.status(400).json({ error: 'Valid Organization ID, Employee ID, and Start Date are required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'attendance', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        if (access.role === 'employee') {
          const [targetEmp] = await db
            .select({ userId: employees.userId, email: employees.email })
            .from(employees)
            .where(and(eq(employees.id, parsedEmployeeId), eq(employees.organizationId, orgId)));
          if (!targetEmp) {
            return res.status(403).json({ error: 'Employee does not belong to this organization.' });
          }
          const matchesSelf =
            (targetEmp.userId !== null && Number(targetEmp.userId) === user.id) ||
            Boolean(targetEmp.email && user.email && targetEmp.email.trim().toLowerCase() === user.email.trim().toLowerCase());
          if (!matchesSelf) {
            return res.status(403).json({ error: 'Employees can only submit leave applications for themselves.' });
          }
        }

        const leaveApplication = await submitLeaveApplicationWorkflow(orgId, user.id, user.email, {
          employeeId: parsedEmployeeId,
          leaveTypeId: leaveTypeId ? Number(leaveTypeId) : undefined,
          startDate,
          endDate: endDate || startDate,
          totalDays: totalDays ? Number(totalDays) : undefined,
          reason: reason || 'Personal leave',
        });

        await publishBusinessEvent({
          organizationId: orgId,
          eventType: 'leave.submitted',
          sourceId: String(leaveApplication.id),
          payload: {
            leaveApplicationId: leaveApplication.id,
            employeeId: leaveApplication.employeeId,
            startDate: leaveApplication.startDate,
            endDate: leaveApplication.endDate,
            totalDays: leaveApplication.totalDays,
            actorEmail: user.email,
          },
          executeImmediately: true,
        }).catch((err) =>
          console.error(
            '[AUTOMATION_DISPATCH_ERROR]',
            JSON.stringify(formatSafeErrorForLog(err, { orgId, eventType: 'leave.submitted' }))
          )
        );

        res.status(201).json({ leaveApplication });
      } catch (error) {
        handleControllerError(res, error, 'Failed to submit leave application.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/leave-applications/:leaveId/decision',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const leaveId = Number(req.params.leaveId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(leaveId) || leaveId <= 0) {
          return res.status(400).json({ error: 'Valid organization and leave ID are required.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Leave decision payload must be a JSON object.' });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }
        const decision = req.body.decision || req.body.status;
        const rejectionReason = req.body.rejectionReason;
        if (!['approved', 'rejected'].includes(decision)) {
          return res.status(400).json({ error: 'Decision must be approved or rejected.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'employees-hr', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await decideLeaveApplicationWorkflow(
          orgId,
          user.id,
          user.email,
          leaveId,
          decision,
          rejectionReason
        );

        if (!result.idempotent) {
          await publishBusinessEvent({
            organizationId: orgId,
            eventType: 'leave.decided',
            sourceId: String(leaveId),
            payload: {
              leaveApplicationId: leaveId,
              decision,
              approvedByEmail: user.email,
            },
            executeImmediately: true,
          }).catch((err) =>
            console.error(
              '[AUTOMATION_DISPATCH_ERROR]',
              JSON.stringify(formatSafeErrorForLog(err, { orgId, eventType: 'leave.decided' }))
            )
          );
        }

        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to decide leave application.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/leave-applications/:leaveId/cancel',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const leaveId = Number(req.params.leaveId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(leaveId) || leaveId <= 0) {
          return res.status(400).json({ error: 'Valid organization and leave ID are required.' });
        }
        const body = req.body ?? {};
        if (typeof body !== 'object' || Array.isArray(body)) {
          return res.status(400).json({ error: 'Cancellation payload must be a JSON object.' });
        }
        if (
          body.organizationId !== undefined ||
          body.organization_id !== undefined ||
          body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const hrEditAccess = await verifyTenantAccess(
          user.id,
          orgId,
          'employees-hr',
          'edit',
          req.devRequestedRoleSimulation
        );

        let enforceSelfOnly = false;
        if (!hrEditAccess.allowed) {
          const attCreateAccess = await verifyTenantAccess(
            user.id,
            orgId,
            'attendance',
            'create',
            req.devRequestedRoleSimulation
          );
          if (!attCreateAccess.allowed) {
            return res.status(hrEditAccess.statusCode).json({ error: hrEditAccess.reason });
          }
          enforceSelfOnly = true;
        }

        const cancelReason = typeof body.reason === 'string' ? body.reason : body.cancelReason;
        const result = await cancelLeaveApplicationWorkflow(
          orgId,
          user.id,
          user.email,
          leaveId,
          cancelReason,
          { enforceSelfOnly }
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to cancel leave application.');
      }
    }
  );

  // --- EMPLOYEES: SHIFT ASSIGNMENT ---
  app.patch(
    '/api/organizations/:orgId/employees/:employeeId/shift',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const employeeId = Number(req.params.employeeId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(employeeId) || employeeId <= 0) {
          return res.status(400).json({ error: 'Valid organization ID and employee ID are required.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Shift assignment payload must be a JSON object.' });
        }
        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }

        const rawShiftId = req.body.shiftId;
        const parsedShiftId =
          rawShiftId === undefined || rawShiftId === null || rawShiftId === ''
            ? null
            : Number(rawShiftId);
        if (parsedShiftId !== null && (!Number.isInteger(parsedShiftId) || parsedShiftId <= 0)) {
          return res.status(400).json({ error: 'Shift ID must be a positive integer or null.' });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'employees-hr',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await assignEmployeeShiftWorkflow(
          orgId,
          user.id,
          user.email,
          employeeId,
          parsedShiftId
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to assign employee shift.');
      }
    }
  );

  // --- PROJECTS, TASKS & EMAIL TEMPLATE CRUD ---
  app.get('/api/organizations/:orgId/projects', generalApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'projects-tasks', 'view', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const rows = await db.select().from(projects).where(eq(projects.organizationId, orgId)).orderBy(desc(projects.updatedAt));
      res.json({ projects: rows });
    } catch (error) { handleControllerError(res, error, 'Failed to load projects.'); }
  });

  app.post('/api/organizations/:orgId/projects', mutationApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'projects-tasks', 'create', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const { name, description, clientName, status, priority, budget, startDate, dueDate } = req.body || {};
      if (typeof name !== 'string' || !name.trim() || name.length > 160) return res.status(400).json({ error: 'Project name is required (max 160 characters).' });
      const project = await db.transaction(async (tx) => {
        const [insertedProject] = await tx.insert(projects).values({ organizationId: orgId, name: name.trim(), description: typeof description === 'string' ? description.slice(0, 5000) : null, clientName: typeof clientName === 'string' ? clientName.slice(0, 160) : null, status: ['planning','active','completed','on_hold','archived'].includes(status) ? status : 'planning', priority: ['low','medium','high','urgent'].includes(priority) ? priority : 'medium', budget: String(Math.max(0, Number(budget) || 0)), startDate: typeof startDate === 'string' ? startDate : null, dueDate: typeof dueDate === 'string' ? dueDate : null }).returning();
        await recordAuditEvent(
          {
            organizationId: orgId,
            actorUserId: user.id,
            actorEmail: user.email,
            actorName: user.fullName || null,
            action: 'PROJECT_CREATED',
            actionCategory: 'operations',
            entityType: 'project',
            entityId: String(insertedProject.id),
            description: `Created project "${insertedProject.name}" (${insertedProject.status}).`,
            newValues: {
              name: insertedProject.name,
              status: insertedProject.status,
              priority: insertedProject.priority,
              budget: insertedProject.budget,
            },
          },
          { tx }
        );
        return insertedProject;
      });
      res.status(201).json({ project });
    } catch (error) { handleControllerError(res, error, 'Failed to create project.'); }
  });

  app.post('/api/organizations/:orgId/tasks', mutationApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      if (!Number.isInteger(orgId) || orgId <= 0) {
        return res.status(400).json({ error: 'Invalid organization ID.' });
      }
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        return res.status(400).json({ error: 'Task payload must be a JSON object.' });
      }
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'projects-tasks', 'create', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      if (
        req.body.organizationId !== undefined ||
        req.body.organization_id !== undefined ||
        req.body.orgId !== undefined
      ) {
        throw new AppSecurityError(
          400,
          'TENANT_OVERRIDE_FORBIDDEN',
          'Client payload must not include organizationId.'
        );
      }
      if (
        req.body.role !== undefined ||
        req.body.permissions !== undefined ||
        req.body.isSuperAdmin !== undefined ||
        req.body.is_super_admin !== undefined ||
        req.body.ownerId !== undefined ||
        req.body.createdBy !== undefined
      ) {
        throw new AppSecurityError(
          400,
          'PRIVILEGE_ESCALATION_FORBIDDEN',
          'Client payload must not include authorization or ownership override fields.'
        );
      }

      const { title, description, projectId, assigneeId, assigneeName, status, priority, sequence, dueDate } = req.body;
      if (typeof title !== 'string' || !title.trim() || title.length > 200) {
        return res.status(400).json({ error: 'Task title is required (max 200 characters).' });
      }

      const validatedStatus =
        status !== undefined && status !== null && status !== ''
          ? validateTaskStatusInput(status)
          : 'todo';

      let validatedPriority = 'medium';
      if (priority !== undefined && priority !== null && priority !== '') {
        const normalizedPriority = typeof priority === 'string' ? priority.trim().toLowerCase() : '';
        if (!ALLOWED_TASK_PRIORITIES.includes(normalizedPriority as any)) {
          throw new AppSecurityError(
            400,
            'INVALID_TASK_PRIORITY',
            `Task priority must be one of: ${ALLOWED_TASK_PRIORITIES.join(', ')}.`
          );
        }
        validatedPriority = normalizedPriority;
      }

      let parsedProjectId: number | null = null;
      if (projectId !== undefined && projectId !== null && projectId !== '') {
        parsedProjectId = Number(projectId);
        if (!Number.isInteger(parsedProjectId) || parsedProjectId <= 0) {
          throw new AppSecurityError(400, 'INVALID_PROJECT_ID', 'Invalid project ID.');
        }
      }

      let parsedAssigneeId: number | null = null;
      if (assigneeId !== undefined && assigneeId !== null && assigneeId !== '') {
        parsedAssigneeId = Number(assigneeId);
        if (!Number.isInteger(parsedAssigneeId) || parsedAssigneeId <= 0) {
          throw new AppSecurityError(400, 'INVALID_ASSIGNEE_ID', 'Invalid assignee ID.');
        }
      }

      let validatedSequence = 0;
      if (sequence !== undefined && sequence !== null && sequence !== '') {
        if (
          typeof sequence === 'boolean' ||
          typeof sequence === 'object' ||
          !Number.isInteger(Number(sequence)) ||
          Number(sequence) < 0 ||
          Number(sequence) > 1_000_000
        ) {
          throw new AppSecurityError(
            400,
            'INVALID_TASK_SEQUENCE',
            'Task sequence must be a non-negative integer.'
          );
        }
        validatedSequence = Number(sequence);
      }

      const task = await db.transaction(async (tx) => {
        let projectName: string | null = null;
        if (parsedProjectId !== null) {
          const [project] = await tx
            .select({ id: projects.id, name: projects.name })
            .from(projects)
            .where(and(eq(projects.id, parsedProjectId), eq(projects.organizationId, orgId)));
          if (!project) {
            throw new AppSecurityError(
              403,
              'CROSS_TENANT_REFERENCE',
              'Project does not belong to this organization.'
            );
          }
          projectName = project.name;
        }

        let assigneeFullName: string | null = null;
        if (parsedAssigneeId !== null) {
          const [emp] = await tx
            .select({ id: employees.id, fullName: employees.fullName })
            .from(employees)
            .where(and(eq(employees.id, parsedAssigneeId), eq(employees.organizationId, orgId)));
          if (!emp) {
            throw new AppSecurityError(
              403,
              'CROSS_TENANT_REFERENCE',
              'Assignee employee does not belong to this organization.'
            );
          }
          assigneeFullName = emp.fullName;
        }

        const [insertedTask] = await tx
          .insert(tasks)
          .values({
            organizationId: orgId,
            projectId: parsedProjectId,
            title: title.trim(),
            description: typeof description === 'string' ? description.slice(0, 5000) : null,
            assigneeId: parsedAssigneeId,
            assigneeName: typeof assigneeName === 'string' ? assigneeName.slice(0, 160) : null,
            status: validatedStatus,
            priority: validatedPriority,
            sequence: validatedSequence,
            dueDate: typeof dueDate === 'string' ? dueDate : null,
          })
          .returning();

        await recordAuditEvent(
          {
            organizationId: orgId,
            actorUserId: user.id,
            actorEmail: user.email,
            actorName: user.fullName || null,
            action: 'TASK_CREATED',
            actionCategory: 'operations',
            entityType: 'task',
            entityId: String(insertedTask.id),
            description: `Created task "${insertedTask.title}"${insertedTask.assigneeName || assigneeFullName ? ` assigned to ${insertedTask.assigneeName || assigneeFullName}` : ''}.`,
            newValues: {
              title: insertedTask.title,
              status: insertedTask.status,
              priority: insertedTask.priority,
              projectId: insertedTask.projectId,
              assigneeId: insertedTask.assigneeId,
              assigneeName: insertedTask.assigneeName ?? assigneeFullName ?? null,
              dueDate: insertedTask.dueDate,
            },
          },
          { tx }
        );

        await publishBusinessEvent({
          organizationId: orgId,
          eventType: 'task.created',
          sourceId: String(insertedTask.id),
          idempotencySalt: 'created',
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'task',
            id: insertedTask.id,
            taskId: insertedTask.id,
            title: insertedTask.title,
            projectId: insertedTask.projectId ?? null,
            projectName,
            status: insertedTask.status,
            priority: insertedTask.priority,
            assigneeId: insertedTask.assigneeId ?? null,
            assigneeName: insertedTask.assigneeName ?? assigneeFullName ?? null,
            dueDate: insertedTask.dueDate ?? null,
          },
        });

        return insertedTask;
      });
      res.status(201).json({ task });
    } catch (error) {
      handleControllerError(res, error, 'Failed to create task.');
    }
  });

  app.get(
    '/api/organizations/:orgId/email-templates',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await listEmailTemplatesWorkflow(orgId, req.query as Record<string, any>);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load email templates.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/email-templates/preview',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await previewEmailTemplateWorkflow(orgId, req.body);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to preview email template.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/email-templates/:templateId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const templateId = parseStrictPositiveEmailTemplateInt(req.params.templateId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await getEmailTemplateDetailWorkflow(orgId, templateId);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load email template.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/email-templates/:templateId/preview',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const templateId = parseStrictPositiveEmailTemplateInt(req.params.templateId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await previewEmailTemplateWorkflow(orgId, req.body, templateId);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to preview email template.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/email-templates/:templateId/send-test',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const templateId = parseStrictPositiveEmailTemplateInt(req.params.templateId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({ error: 'Test email payload must be a JSON object.' });
        }
        const recipient = normalizeEmail(
          typeof req.body.to === 'string' ? req.body.to : ''
        );
        if (!isValidEmail(recipient) || recipient.length > 254) {
          return res.status(400).json({ error: 'A valid test recipient email address is required.' });
        }

        const { template } = await getEmailTemplateDetailWorkflow(orgId, templateId);
        const rendered = interpolateSafeEmailTemplate({
          subject: template.subject,
          bodyHtml: template.bodyHtml,
          variables: {
            recipientEmail: recipient,
            userEmail: req.user!.email || user.email,
            name: user.fullName || 'Test Recipient',
          },
          fallbackToSamples: true,
        });
        if (!rendered.subject || !rendered.html) {
          return res.status(400).json({ error: 'The selected email template has no sendable subject or body.' });
        }

        const delivery = await sendEmailWithResend({
          to: recipient,
          subject: rendered.subject,
          html: rendered.html,
          idempotencyKey: `nexora-test-email-${orgId}-${templateId}-${crypto.randomUUID()}`,
        });
        res.json({
          success: true,
          provider: delivery.provider,
          messageId: delivery.messageId,
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to send test email.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/email-templates',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await createEmailTemplateWorkflow(
          orgId,
          {
            userId: user.id,
            actorUid: req.user!.uid,
            actorEmail: req.user!.email || user.email,
            ip: req.ip,
            path: req.originalUrl,
          },
          req.body
        );
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to create email template.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/email-templates/:templateId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const templateId = parseStrictPositiveEmailTemplateInt(req.params.templateId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await updateEmailTemplateWorkflow(
          orgId,
          templateId,
          {
            userId: user.id,
            actorUid: req.user!.uid,
            actorEmail: req.user!.email || user.email,
            ip: req.ip,
            path: req.originalUrl,
          },
          req.body
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to update email template.');
      }
    }
  );

  app.delete(
    '/api/organizations/:orgId/email-templates/:templateId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveEmailTemplateInt(
          req.params.orgId,
          'organization ID',
          'INVALID_ORG_ID'
        );
        const templateId = parseStrictPositiveEmailTemplateInt(req.params.templateId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'marketing-campaigns',
          'delete',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await deleteEmailTemplateWorkflow(orgId, templateId, {
          userId: user.id,
          actorUid: req.user!.uid,
          actorEmail: req.user!.email || user.email,
          ip: req.ip,
          path: req.originalUrl,
        });
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to delete email template.');
      }
    }
  );

  // --- PROJECTS & KANBAN ---
  app.post(
    '/api/organizations/:orgId/tasks/:taskId/kanban',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const taskId = Number(req.params.taskId);
        if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(taskId) || taskId <= 0) {
          return res.status(400).json({ error: 'Invalid organization or task ID.' });
        }
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          return res.status(400).json({
            error: 'Kanban update payload must be a JSON object.',
            code: 'INVALID_PAYLOAD',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'projects-tasks',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
        }

        if (
          req.body.organizationId !== undefined ||
          req.body.organization_id !== undefined ||
          req.body.orgId !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TENANT_OVERRIDE_FORBIDDEN',
            'Client payload must not override organizationId.'
          );
        }
        if (
          req.body.role !== undefined ||
          req.body.permissions !== undefined ||
          req.body.isSuperAdmin !== undefined ||
          req.body.is_super_admin !== undefined ||
          req.body.projectId !== undefined ||
          req.body.project_id !== undefined ||
          req.body.assigneeId !== undefined ||
          req.body.assignee_id !== undefined ||
          req.body.ownerId !== undefined ||
          req.body.createdBy !== undefined ||
          req.body.title !== undefined ||
          req.body.description !== undefined ||
          req.body.priority !== undefined ||
          req.body.dueDate !== undefined
        ) {
          throw new AppSecurityError(
            400,
            'TASK_FIELD_MUTATION_FORBIDDEN',
            'Kanban update endpoint only permits updating task status and sequence.'
          );
        }

        const validatedStatus = validateTaskStatusInput(req.body.status);

        let parsedSequence = 0;
        if (req.body.sequence !== undefined && req.body.sequence !== null) {
          if (
            typeof req.body.sequence === 'boolean' ||
            typeof req.body.sequence === 'object' ||
            (typeof req.body.sequence === 'string' && !req.body.sequence.trim()) ||
            !Number.isInteger(Number(req.body.sequence)) ||
            Number(req.body.sequence) < 0 ||
            Number(req.body.sequence) > 1_000_000
          ) {
            throw new AppSecurityError(
              400,
              'INVALID_TASK_SEQUENCE',
              'Task sequence must be a non-negative integer.'
            );
          }
          parsedSequence = Number(req.body.sequence);
        }

        const task = await updateKanbanTask(
          orgId,
          taskId,
          validatedStatus,
          parsedSequence,
          user.email
        );
        res.json({ task });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update Kanban task.');
      }
    }
  );

  // --- TEAM & INVITATIONS ---
  app.post(
    '/api/invitations/accept',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = req.body;
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          return res.status(400).json({
            error: 'Request body must be a valid JSON object.',
            code: 'INVALID_PAYLOAD',
          });
        }

        for (const forbiddenField of INVITATION_ACCEPT_FORBIDDEN_FIELDS) {
          if (body[forbiddenField] !== undefined) {
            logSecurityEvent({
              event: 'INVITATION_PRIVILEGE_BLOCKED',
              actorUid: req.user?.uid,
              actorEmail: req.user?.email,
              ip: req.ip,
              path: req.path,
              details: `Blocked client override field '${forbiddenField}' on /api/invitations/accept.`,
            });
            return res.status(400).json({
              error: `Client payload must not specify '${forbiddenField}' when accepting an invitation.`,
              code: 'INVITATION_OVERRIDE_FORBIDDEN',
            });
          }
        }

        const { token } = body;
        if (typeof token !== 'string' || token.trim().length === 0) {
          return res.status(400).json({
            error: 'Invitation token is required.',
            code: 'INVALID_INVITATION_TOKEN',
          });
        }

        const normalizedAuthEmail = normalizeEmail(req.user?.email);
        if (!normalizedAuthEmail || !isValidEmail(normalizedAuthEmail)) {
          logSecurityEvent({
            event: 'INVITATION_IDENTITY_REJECTED',
            actorUid: req.user?.uid,
            ip: req.ip,
            path: req.path,
            details: 'Rejected invitation acceptance: Firebase token missing a valid email.',
          });
          return res.status(403).json({
            error: 'A valid authenticated email address is required to accept an invitation.',
            code: 'INVITATION_EMAIL_REQUIRED',
          });
        }

        if (req.user?.email_verified !== true) {
          logSecurityEvent({
            event: 'INVITATION_IDENTITY_REJECTED',
            actorUid: req.user?.uid,
            actorEmail: normalizedAuthEmail,
            ip: req.ip,
            path: req.path,
            details: 'Rejected invitation acceptance: Firebase email_verified claim is not true.',
          });
          return res.status(403).json({
            error: 'Your email address must be verified before accepting a workspace invitation.',
            code: 'INVITATION_EMAIL_UNVERIFIED',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, normalizedAuthEmail);
        const result = await acceptOrgInvitation(
          token,
          user.id,
          normalizedAuthEmail,
          req.user.email_verified === true,
          req.user!.uid
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to accept invitation.');
      }
    }
  );

  // ============================================================================
  // PHASE 4D-1 (F-012): TEAM MODULE & API COMPLETION ENDPOINTS
  // ============================================================================

  // 1. List Team Members (with safe pagination and filtering)
  app.get(
    '/api/organizations/:orgId/team/members',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'view');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await listTeamMembersWorkflow(orgId, {
          page: req.query.page,
          limit: req.query.limit,
          role: req.query.role,
          status: req.query.status,
          departmentId: req.query.departmentId,
          search: req.query.search,
        });
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to list team members.');
      }
    }
  );

  // 2. Get Team Member Detail (tenant-scoped)
  app.get(
    '/api/organizations/:orgId/team/members/:memberId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const memberId = Number(req.params.memberId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }
        if (!Number.isInteger(memberId) || memberId <= 0) {
          return res.status(400).json({
            error: 'Valid team member ID is required.',
            code: 'INVALID_MEMBER_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'view');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await getTeamMemberDetailWorkflow(orgId, memberId);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to retrieve team member details.');
      }
    }
  );

  // 3. List Team Invitations (tenant-scoped, omits secret tokens)
  app.get(
    '/api/organizations/:orgId/team/invitations',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'view');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await listTeamInvitationsWorkflow(orgId, {
          page: req.query.page,
          limit: req.query.limit,
          status: req.query.status,
          role: req.query.role,
          search: req.query.search,
        });
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to list team invitations.');
      }
    }
  );

  // 4. Create Team Invitation (strict Owner/Admin RBAC + duplicate & quota validation)
  app.post(
    '/api/organizations/:orgId/team/invitations',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }

        assertNoForbiddenTeamPayloadFields(req.body, ['status']);

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'create');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        if (!['owner', 'admin'].includes(access.role || '')) {
          logSecurityEvent({
            event: 'INVITATION_PRIVILEGE_BLOCKED',
            actorUid: req.user?.uid,
            actorEmail: user.email,
            organizationId: orgId,
            ip: req.ip,
            path: req.path,
            details: `Blocked team invitation creation by role '${access.role}'.`,
          });
          return res.status(403).json({
            error: 'Only workspace owners and administrators can invite team members.',
            code: 'TEAM_ADMIN_REQUIRED',
          });
        }

        const invitation = await createTeamInvitationWorkflow(
          orgId,
          user.id,
          user.email,
          access.role!,
          req.body
        );
        res.status(201).json({ invitation });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create team invitation.');
      }
    }
  );

  // 5. Revoke / Cancel Team Invitation (POST /revoke and DELETE)
  const handleRevokeTeamInvitation = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const invitationId = Number(req.params.invitationId);
      if (!Number.isInteger(orgId) || orgId <= 0) {
        return res.status(400).json({
          error: 'Valid organization ID is required.',
          code: 'INVALID_ORGANIZATION_ID',
        });
      }
      if (!Number.isInteger(invitationId) || invitationId <= 0) {
        return res.status(400).json({
          error: 'Valid invitation ID is required.',
          code: 'INVALID_INVITATION_ID',
        });
      }

      if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
        assertNoForbiddenTeamPayloadFields(req.body, ['role', 'status', 'email']);
      }

      const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
      const access = await verifyTenantAccess(user.id, orgId, 'team', 'edit');
      if (!access.allowed) {
        return res.status(access.statusCode).json({
          error: access.reason || 'Access denied.',
          code: 'ACCESS_DENIED',
        });
      }

      if (!['owner', 'admin'].includes(access.role || '')) {
        return res.status(403).json({
          error: 'Only workspace owners and administrators can revoke team invitations.',
          code: 'TEAM_ADMIN_REQUIRED',
        });
      }

      const invitation = await revokeTeamInvitationWorkflow(
        orgId,
        invitationId,
        user.id,
        user.email,
        access.role!
      );
      res.json({ invitation });
    } catch (error) {
      handleControllerError(res, error, 'Failed to revoke team invitation.');
    }
  };

  app.post(
    '/api/organizations/:orgId/team/invitations/:invitationId/revoke',
    mutationApiLimiter,
    requireAuth,
    handleRevokeTeamInvitation
  );

  app.delete(
    '/api/organizations/:orgId/team/invitations/:invitationId',
    mutationApiLimiter,
    requireAuth,
    handleRevokeTeamInvitation
  );

  // 6. Update Team Member Role
  app.patch(
    '/api/organizations/:orgId/team/members/:memberId/role',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const memberId = Number(req.params.memberId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }
        if (!Number.isInteger(memberId) || memberId <= 0) {
          return res.status(400).json({
            error: 'Valid team member ID is required.',
            code: 'INVALID_MEMBER_ID',
          });
        }

        assertNoForbiddenTeamPayloadFields(req.body, ['status']);

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'edit');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        if (!['owner', 'admin'].includes(access.role || '')) {
          return res.status(403).json({
            error: 'Only workspace owners and administrators can update team member roles.',
            code: 'TEAM_ADMIN_REQUIRED',
          });
        }

        const member = await updateTeamMemberRoleWorkflow(
          orgId,
          memberId,
          req.body?.role,
          user.id,
          user.email,
          access.role!
        );
        res.json({ member });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update team member role.');
      }
    }
  );

  // 7. Update Team Member Status (active | inactive | suspended)
  app.patch(
    '/api/organizations/:orgId/team/members/:memberId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const memberId = Number(req.params.memberId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }
        if (!Number.isInteger(memberId) || memberId <= 0) {
          return res.status(400).json({
            error: 'Valid team member ID is required.',
            code: 'INVALID_MEMBER_ID',
          });
        }

        assertNoForbiddenTeamPayloadFields(req.body, ['role']);

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'edit');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        if (!['owner', 'admin'].includes(access.role || '')) {
          return res.status(403).json({
            error: 'Only workspace owners and administrators can update team member status.',
            code: 'TEAM_ADMIN_REQUIRED',
          });
        }

        const member = await updateTeamMemberStatusWorkflow(
          orgId,
          memberId,
          req.body?.status,
          user.id,
          user.email,
          access.role!
        );
        res.json({ member });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update team member status.');
      }
    }
  );

  // 8. Assign Team Member Department (for members with linked HR employee profiles)
  app.patch(
    '/api/organizations/:orgId/team/members/:memberId/department',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const memberId = Number(req.params.memberId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }
        if (!Number.isInteger(memberId) || memberId <= 0) {
          return res.status(400).json({
            error: 'Valid team member ID is required.',
            code: 'INVALID_MEMBER_ID',
          });
        }

        assertNoForbiddenTeamPayloadFields(req.body, ['role', 'status']);

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'edit');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        if (!['owner', 'admin'].includes(access.role || '')) {
          return res.status(403).json({
            error: 'Only workspace owners and administrators can assign member departments.',
            code: 'TEAM_ADMIN_REQUIRED',
          });
        }

        const result = await assignTeamMemberDepartmentWorkflow(
          orgId,
          memberId,
          req.body?.departmentId,
          user.id,
          user.email,
          access.role!
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to update team member department.');
      }
    }
  );

  // 9. Remove Team Member
  app.delete(
    '/api/organizations/:orgId/team/members/:memberId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const memberId = Number(req.params.memberId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }
        if (!Number.isInteger(memberId) || memberId <= 0) {
          return res.status(400).json({
            error: 'Valid team member ID is required.',
            code: 'INVALID_MEMBER_ID',
          });
        }

        if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          assertNoForbiddenTeamPayloadFields(req.body, ['role', 'status']);
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'delete');
        if (!access.allowed) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        if (!['owner', 'admin'].includes(access.role || '')) {
          return res.status(403).json({
            error: 'Only workspace owners and administrators can remove team members.',
            code: 'TEAM_ADMIN_REQUIRED',
          });
        }

        const result = await removeTeamMemberWorkflow(
          orgId,
          memberId,
          user.id,
          user.email,
          access.role!
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to remove team member.');
      }
    }
  );

  // 10. Update Role Module Permissions (Owner / Super Admin authority)
  app.patch(
    '/api/organizations/:orgId/team/role-permissions',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'edit');
        if (!access.allowed && !user.isSuperAdmin) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const isOwnerOrSuperAdmin =
          Boolean(user.isSuperAdmin) ||
          (access.role === 'owner' && access.actualRole === 'owner');
        if (!isOwnerOrSuperAdmin) {
          return res.status(403).json({
            error:
              'Only the Workspace Owner or Platform Super Admin can modify role permission matrices.',
            code: 'OWNER_OR_SUPER_ADMIN_REQUIRED',
          });
        }

        const result = await updateRoleModulePermissions(
          orgId,
          user.id,
          user.email,
          {
            role: req.body?.role,
            moduleKey: req.body?.moduleKey,
            canView: req.body?.canView,
            canCreate: req.body?.canCreate,
            canEdit: req.body?.canEdit,
            canDelete: req.body?.canDelete,
          }
        );

        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to update role module permissions.');
      }
    }
  );

  // 11. Reset Role Module Permissions to Default (Owner / Super Admin authority)
  app.post(
    '/api/organizations/:orgId/team/role-permissions/reset',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!Number.isInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Valid organization ID is required.',
            code: 'INVALID_ORGANIZATION_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const access = await verifyTenantAccess(user.id, orgId, 'team', 'edit');
        if (!access.allowed && !user.isSuperAdmin) {
          return res.status(access.statusCode).json({
            error: access.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const isOwnerOrSuperAdmin =
          Boolean(user.isSuperAdmin) ||
          (access.role === 'owner' && access.actualRole === 'owner');
        if (!isOwnerOrSuperAdmin) {
          return res.status(403).json({
            error:
              'Only the Workspace Owner or Platform Super Admin can reset role permission matrices.',
            code: 'OWNER_OR_SUPER_ADMIN_REQUIRED',
          });
        }

        const result = await resetRoleModulePermissionsToDefault(
          orgId,
          user.id,
          user.email,
          req.body?.role
        );

        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to reset role module permissions.');
      }
    }
  );

  // ============================================================================
  // PHASE 4D-2 (F-013): NOTIFICATIONS API COMPLETION & SECURITY ENDPOINTS
  // ============================================================================

  const moduleKeysList = Array.from(ALLOWED_MODULE_KEYS);

  // 1. List Notifications (paginated, filtered, tenant + user + broadcast RBAC scoped)
  app.get(
    '/api/organizations/:orgId/notifications',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await listNotificationsWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap,
          req.query
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to list workspace notifications.');
      }
    }
  );

  // 2. Get Current User's Notification Preferences (registered BEFORE /:notificationId)
  app.get(
    '/api/organizations/:orgId/notifications/preferences',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          ['notifications', 'profile-settings'],
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (
          permRes.moduleViewMap['notifications'] !== true &&
          permRes.moduleViewMap['profile-settings'] !== true
        ) {
          return res.status(403).json({
            error: 'Insufficient permissions to view notification preferences.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await getNotificationPreferencesWorkflow(orgId, user.id);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load notification preferences.');
      }
    }
  );

  // 3. Update Current User's Notification Preferences (strict allowlist + user ownership)
  app.put(
    '/api/organizations/:orgId/notifications/preferences',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          ['notifications', 'profile-settings'],
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (
          permRes.moduleViewMap['notifications'] !== true &&
          permRes.moduleViewMap['profile-settings'] !== true
        ) {
          return res.status(403).json({
            error: 'Insufficient permissions to update notification preferences.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await updateNotificationPreferencesWorkflow(orgId, user.id, req.body);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to update notification preferences.');
      }
    }
  );

  // 4. Mark All Personal Unread Notifications Read (registered BEFORE /:notificationId)
  app.post(
    '/api/organizations/:orgId/notifications/mark-all-read',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        assertNoForbiddenNotificationPayloadFields(req.body, { allowUndefined: true });

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await markAllNotificationsReadWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to mark notifications as read.');
      }
    }
  );

  // 5. Bulk Dismiss Personal Notifications (atomic all-or-nothing ownership verification)
  app.post(
    '/api/organizations/:orgId/notifications/bulk-dismiss',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await bulkDismissNotificationsWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap,
          req.body,
          {
            actorUid: req.user?.uid,
            actorEmail: user.email,
            ip: req.ip,
            path: req.path,
          }
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to bulk dismiss notifications.');
      }
    }
  );

  // 6. Get Notification Detail (tenant + user ownership + broadcast module RBAC scoped)
  app.get(
    '/api/organizations/:orgId/notifications/:notificationId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const notificationId = parseStrictPositiveIntegerId(req.params.notificationId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await getNotificationDetailWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap,
          notificationId,
          {
            actorUid: req.user?.uid,
            actorEmail: user.email,
            ip: req.ip,
            path: req.path,
          }
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to retrieve notification detail.');
      }
    }
  );

  // 7. Mark Personal Notification as Read (idempotent, personal ownership required)
  app.patch(
    '/api/organizations/:orgId/notifications/:notificationId/read',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const notificationId = parseStrictPositiveIntegerId(req.params.notificationId);
        assertNoForbiddenNotificationPayloadFields(req.body, { allowUndefined: true });

        let targetIsRead = true;
        if (req.body && typeof req.body === 'object') {
          const keys = Object.keys(req.body);
          for (const k of keys) {
            if (k !== 'isRead') {
              throw new AppSecurityError(
                400,
                'INVALID_PAYLOAD',
                `Unsupported field '${k}' in notification read status update.`
              );
            }
          }
          if (req.body.isRead !== undefined) {
            if (typeof req.body.isRead !== 'boolean') {
              throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Field "isRead" must be a boolean.');
            }
            targetIsRead = req.body.isRead;
          }
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await markNotificationReadStateWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap,
          notificationId,
          targetIsRead,
          {
            actorUid: req.user?.uid,
            actorEmail: user.email,
            ip: req.ip,
            path: req.path,
          }
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to update notification read status.');
      }
    }
  );

  // 8. Mark Personal Notification as Unread (idempotent, personal ownership required)
  app.patch(
    '/api/organizations/:orgId/notifications/:notificationId/unread',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const notificationId = parseStrictPositiveIntegerId(req.params.notificationId);
        assertNoForbiddenNotificationPayloadFields(req.body, { allowUndefined: true });

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await markNotificationReadStateWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap,
          notificationId,
          false,
          {
            actorUid: req.user?.uid,
            actorEmail: user.email,
            ip: req.ip,
            path: req.path,
          }
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to mark notification as unread.');
      }
    }
  );

  // 9. Dismiss / Delete Personal Notification (personal ownership required; rejects broadcasts)
  app.delete(
    '/api/organizations/:orgId/notifications/:notificationId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const notificationId = parseStrictPositiveIntegerId(req.params.notificationId);
        assertNoForbiddenNotificationPayloadFields(req.body, { allowUndefined: true });

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }
        if (permRes.moduleViewMap['notifications'] !== true) {
          return res.status(403).json({
            error: "Insufficient permissions: Role does not have view access to 'notifications'.",
            code: 'ACCESS_DENIED',
          });
        }

        const result = await dismissNotificationWorkflow(
          orgId,
          user.id,
          permRes.moduleViewMap,
          notificationId,
          {
            actorUid: req.user?.uid,
            actorEmail: user.email,
            ip: req.ip,
            path: req.path,
          }
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to dismiss notification.');
      }
    }
  );

  // ============================================================================
  // PHASE 4D-3: AUDIT LOGS & ACTIVITY TIMELINE ENDPOINTS (F-014)
  // ============================================================================

  // 1. List Organization Audit Logs (paginated, filtered, search, date range, tenant + role scoped)
  app.get(
    '/api/organizations/:orgId/audit-logs',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await listAuditLogsWorkflow(
          orgId,
          user.id,
          permRes.role || 'employee',
          req.query
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to list audit logs.');
      }
    }
  );

  // 2. Get Audit Log Filters (registered BEFORE /:auditLogId)
  app.get(
    '/api/organizations/:orgId/audit-logs/filters',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await getAuditLogFiltersWorkflow(
          orgId,
          user.id,
          permRes.role || 'employee'
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to retrieve audit log filters.');
      }
    }
  );

  // 3. Export Audit Logs as CSV (registered BEFORE /:auditLogId)
  app.get(
    '/api/organizations/:orgId/audit-logs/export',
    exportApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const csvContent = await exportAuditLogsCsvWorkflow(
          orgId,
          user.id,
          permRes.role || 'employee',
          req.query
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="audit-logs-org-${orgId}-${new Date().toISOString().slice(0, 10)}.csv"`
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store, private');
        res.send(csvContent);
      } catch (error) {
        handleControllerError(res, error, 'Failed to export audit logs.');
      }
    }
  );

  // 4. Get Audit Log Detail (tenant-isolated, sanitized, RBAC protected)
  app.get(
    '/api/organizations/:orgId/audit-logs/:auditLogId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = parseStrictPositiveIntegerId(
          req.params.orgId,
          'organization ID',
          'INVALID_ORGANIZATION_ID'
        );
        const auditLogId = parseStrictPositiveIntegerId(
          req.params.auditLogId,
          'audit log ID',
          'INVALID_AUDIT_LOG_ID'
        );
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || '');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          moduleKeysList,
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({
            error: permRes.reason || 'Access denied.',
            code: 'ACCESS_DENIED',
          });
        }

        const result = await getAuditLogDetailWorkflow(
          orgId,
          auditLogId,
          user.id,
          permRes.role || 'employee'
        );
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to retrieve audit log detail.');
      }
    }
  );

  // 5. Immutability Protection: normal APIs cannot edit, update, or delete audit logs
  app.all(
    ['/api/organizations/:orgId/audit-logs', '/api/organizations/:orgId/audit-logs/*'],
    (req: Request, res: Response, next) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        return res.status(405).json({
          error: 'Audit logs are strictly immutable and cannot be modified or deleted via API.',
          code: 'AUDIT_LOGS_IMMUTABLE',
        });
      }
      next();
    }
  );

  // ============================================================================
  // PHASE 5: AI INTELLIGENCE & ADVANCED BUSINESS ANALYTICS ENDPOINTS
  // ============================================================================

  // --- AI ASSISTANT ---
  app.post(
    '/api/organizations/:orgId/ai/chat',
    aiApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const { message, conversationId } = req.body || {};
        if (!orgId || !message) {
          return res.status(400).json({ error: 'Organization ID and Message are required.' });
        }

        let parsedConversationId: number | undefined;
        if (conversationId !== undefined && conversationId !== null && conversationId !== '') {
          const numConvId = Number(conversationId);
          if (!Number.isSafeInteger(numConvId) || numConvId <= 0) {
            return res.status(400).json({
              error: 'Invalid conversation ID.',
              code: 'INVALID_CONVERSATION_ID',
            });
          }
          parsedConversationId = numConvId;
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'ai-assistant', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        if (parsedConversationId !== undefined) {
          const [existingConv] = await db
            .select({ id: aiConversations.id })
            .from(aiConversations)
            .where(
              and(
                eq(aiConversations.id, parsedConversationId),
                eq(aiConversations.organizationId, orgId)
              )
            )
            .limit(1);

          if (!existingConv) {
            return res.status(404).json({
              error: 'AI conversation not found in this organization.',
              code: 'CONVERSATION_NOT_FOUND',
            });
          }
        }

        // Phase 8: Enforce Plan Quota on AI Requests
        const quotaCheck = await checkFeatureEntitlementAndQuota(orgId, 'ai_assistant_basic', 'ai_requests');
        if (!quotaCheck.allowed) {
          return res.status(403).json({
            error: quotaCheck.message,
            code: quotaCheck.code,
            feature: quotaCheck.feature,
            requiredPlan: quotaCheck.requiredPlan,
            quota: quotaCheck.quota,
            currentUsage: quotaCheck.currentUsage,
          });
        }

        const result = await processAiChat(
          orgId,
          user.id,
          process.env.GEMINI_API_KEY || '',
          message,
          parsedConversationId,
          { devRequestedRoleSimulation: req.devRequestedRoleSimulation }
        );

        // Meter usage
        recordUsageMetricWorkflow(orgId, {
          metric: 'ai_requests',
          quantity: 1,
          metadata: { userId: user.id },
        }).catch((err) =>
          console.error(
            '[AI_METERING_ERROR]',
            JSON.stringify(formatSafeErrorForLog(err, { orgId, userId: user.id }))
          )
        );

        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'AI Assistant failed to process request.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/ai/conversations',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'ai-assistant', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const convs = await db
          .select()
          .from(aiConversations)
          .where(and(eq(aiConversations.organizationId, orgId), eq(aiConversations.userId, user.id)))
          .orderBy(desc(aiConversations.updatedAt));

        res.json({ conversations: convs });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch conversations.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/ai/conversations/:convId/messages',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const convId = Number(req.params.convId);
        if (!Number.isSafeInteger(orgId) || orgId <= 0) {
          return res.status(400).json({
            error: 'Invalid organization ID.',
            code: 'INVALID_ORG_ID',
          });
        }
        if (!Number.isSafeInteger(convId) || convId <= 0) {
          return res.status(400).json({
            error: 'Invalid conversation ID.',
            code: 'INVALID_CONVERSATION_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'ai-assistant', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const [conversation] = await db
          .select({ id: aiConversations.id })
          .from(aiConversations)
          .where(
            and(
              eq(aiConversations.id, convId),
              eq(aiConversations.organizationId, orgId),
              eq(aiConversations.userId, user.id)
            )
          )
          .limit(1);

        if (!conversation) {
          return res.status(404).json({
            error: 'AI conversation not found for this user in this organization.',
            code: 'CONVERSATION_NOT_FOUND',
          });
        }

        const msgs = await db
          .select()
          .from(aiMessages)
          .where(eq(aiMessages.conversationId, conversation.id))
          .orderBy(asc(aiMessages.createdAt));

        res.json({ messages: msgs });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch messages.');
      }
    }
  );

  // --- ANALYTICS & REPORTS ---
  app.get(
    '/api/organizations/:orgId/analytics/summary',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          [
            'analytics-reports',
            'quotations-invoices',
            'income-expenses',
            'leads',
            'projects-tasks',
            'products-inventory',
          ],
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({ error: permRes.reason });
        }
        if (permRes.moduleViewMap['analytics-reports'] !== true) {
          return res.status(403).json({
            error: `Insufficient permissions: Role '${(permRes.role || 'employee').toUpperCase()}' cannot perform 'view' on 'analytics-reports'.`,
          });
        }

        const hasFullAnalyticsSubModules =
          permRes.moduleViewMap['quotations-invoices'] === true &&
          permRes.moduleViewMap['income-expenses'] === true &&
          permRes.moduleViewMap['leads'] === true &&
          permRes.moduleViewMap['projects-tasks'] === true &&
          permRes.moduleViewMap['products-inventory'] === true;

        const analyticsBundle = hasFullAnalyticsSubModules
          ? await getOrganizationAnalyticsSummaryBundle(orgId)
          : await getOrganizationAnalyticsSummaryBundle(orgId, {
              allowedModules: permRes.moduleViewMap,
            });

        res.json(analyticsBundle);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load analytics summary.');
      }
    }
  );

  // --- PHASE 4A: BUSINESS INTELLIGENCE & ANALYTICS DASHBOARD ENDPOINTS ---
  const resolveBiRequestContext = async (req: AuthRequest, res: Response) => {
    const orgId = Number(req.params.orgId);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: 'Invalid organization ID.' });
      return null;
    }
    const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
    const permRes = await resolveUserPermissionsMap(
      user.id,
      orgId,
      [
        'analytics-reports',
        'quotations-invoices',
        'sales-orders',
        'products-inventory',
        'income-expenses',
      ],
      req.devRequestedRoleSimulation
    );
    if (!permRes.allowed) {
      res.status(permRes.statusCode).json({ error: permRes.reason });
      return null;
    }
    if (permRes.moduleViewMap['analytics-reports'] !== true) {
      res.status(403).json({
        error: `Insufficient permissions: Role '${(permRes.role || 'employee').toUpperCase()}' cannot perform 'view' on 'analytics-reports'.`,
      });
      return null;
    }

    const preset = typeof req.query.preset === 'string' ? req.query.preset : undefined;
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
    const topProductsLimit =
      typeof req.query.topProductsLimit === 'string' && req.query.topProductsLimit.trim() !== ''
        ? Number(req.query.topProductsLimit)
        : undefined;
    const lowStockLimit =
      typeof req.query.lowStockLimit === 'string' && req.query.lowStockLimit.trim() !== ''
        ? Number(req.query.lowStockLimit)
        : undefined;

    return {
      orgId,
      options: {
        preset,
        startDate,
        endDate,
        topProductsLimit,
        lowStockLimit,
        allowedModules: permRes.moduleViewMap,
      },
    };
  };

  app.get(
    '/api/organizations/:orgId/analytics/bi-dashboard',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const ctx = await resolveBiRequestContext(req, res);
        if (!ctx) return;
        const payload = await getBiAnalyticsDashboardWorkflow(ctx.orgId, ctx.options);
        res.json(payload);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load Business Intelligence dashboard.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/analytics/bi-kpis',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const ctx = await resolveBiRequestContext(req, res);
        if (!ctx) return;
        const payload = await getBiKpisWorkflow(ctx.orgId, ctx.options);
        res.json(payload);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load Business Intelligence KPIs.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/analytics/bi-trends',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const ctx = await resolveBiRequestContext(req, res);
        if (!ctx) return;
        const payload = await getBiTrendsWorkflow(ctx.orgId, ctx.options);
        res.json(payload);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load Business Intelligence trends.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/analytics/bi-inventory',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const ctx = await resolveBiRequestContext(req, res);
        if (!ctx) return;
        const payload = await getBiInventoryInsightsWorkflow(ctx.orgId, ctx.options);
        res.json(payload);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load inventory and product insights.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/analytics/advanced-bi',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const ctx = await resolveBiRequestContext(req, res);
        if (!ctx) return;
        const payload = await getAdvancedBiDashboardWorkflow(ctx.orgId, ctx.options);
        res.json(payload);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load Advanced Business Intelligence intelligence.');
      }
    }
  );

  // ============================================================================
  // PHASE 4D-4: ADVANCED REPORTING & SCHEDULED BUSINESS REPORTS (F-015)
  // ============================================================================

  const buildReportingActorContext = (
    req: AuthRequest,
    user: { id: number; email: string; fullName?: string | null; isSuperAdmin?: boolean | null },
    effectiveRole?: string
  ): ReportingActorContext => ({
    userId: user.id,
    userEmail: user.email,
    userName: user.fullName || null,
    effectiveRole: effectiveRole || 'employee',
    isSuperAdmin: Boolean(user.isSuperAdmin),
    ipAddress: req.ip || null,
    userAgent: req.header('user-agent') || null,
    requestId: req.header('x-request-id') || null,
  });

  app.get(
    '/api/organizations/:orgId/reports/catalog',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        res.json({
          reportTypes: REPORT_TYPES.map((type) => ({
            type,
            ...REPORT_TYPE_METADATA[type],
          })),
          categories: REPORT_CATEGORIES,
          exportFormats: REPORT_EXPORT_FORMATS,
          scheduleFrequencies: SCHEDULE_FREQUENCIES,
        });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load reporting catalog.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/reports/run',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await executeReportQueryWorkflow(orgId, req.query as Record<string, any>);
        res.json({ result });
      } catch (error) {
        handleControllerError(res, error, 'Failed to execute report query.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/reports/preview',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await executeReportQueryWorkflow(orgId, req.body || {});
        res.json({ result });
      } catch (error) {
        handleControllerError(res, error, 'Failed to preview report.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/reports/export',
    exportApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const exported = await exportReportWorkflow(
          orgId,
          actor,
          req.query as Record<string, any>
        );

        const safeFilename = String(exported.filename || 'nexora-report.csv').replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        );
        res.setHeader('Content-Type', exported.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store, private');
        if (String(exported.mimeType).includes('text/html')) {
          res.setHeader(
            'Content-Security-Policy',
            "sandbox; default-src 'none'; style-src 'unsafe-inline'"
          );
        }
        res.setHeader('X-Report-Row-Count', String(exported.rowCount));
        res.send(exported.content);
      } catch (error) {
        handleControllerError(res, error, 'Failed to export report.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/reports/export',
    exportApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const exported = await exportReportWorkflow(orgId, actor, req.body || {});

        const safeFilename = String(exported.filename || 'nexora-report.csv').replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        );
        res.setHeader('Content-Type', exported.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store, private');
        if (String(exported.mimeType).includes('text/html')) {
          res.setHeader(
            'Content-Security-Policy',
            "sandbox; default-src 'none'; style-src 'unsafe-inline'"
          );
        }
        res.setHeader('X-Report-Row-Count', String(exported.rowCount));
        res.send(exported.content);
      } catch (error) {
        handleControllerError(res, error, 'Failed to export report.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/reports/saved',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const report = await createSavedReportWorkflow(orgId, actor, req.body || {});
        res.status(201).json({ report });
      } catch (error) {
        handleControllerError(res, error, 'Failed to save report.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/reports/saved',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const reports = await listSavedReportsWorkflow(orgId, req.query as Record<string, any>);
        res.json({ reports });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load saved reports.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/reports/saved/:reportId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const reportId = Number(req.params.reportId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const report = await getSavedReportDetailWorkflow(orgId, reportId);
        res.json({ report });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load saved report details.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/reports/saved/:reportId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const reportId = Number(req.params.reportId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const report = await updateSavedReportWorkflow(orgId, reportId, actor, req.body || {});
        res.json({ report });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update saved report.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/reports/saved/:reportId/favorite',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const reportId = Number(req.params.reportId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const report = await toggleFavoriteSavedReportWorkflow(
          orgId,
          reportId,
          actor,
          req.body?.isFavorite
        );
        res.json({ report });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update favorite status.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/reports/saved/:reportId/duplicate',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const reportId = Number(req.params.reportId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const report = await duplicateSavedReportWorkflow(
          orgId,
          reportId,
          actor,
          req.body?.name
        );
        res.status(201).json({ report });
      } catch (error) {
        handleControllerError(res, error, 'Failed to duplicate saved report.');
      }
    }
  );

  app.delete(
    '/api/organizations/:orgId/reports/saved/:reportId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const reportId = Number(req.params.reportId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'delete',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const deleted = await deleteSavedReportWorkflow(orgId, reportId, actor);
        res.json({ ok: true, ...deleted });
      } catch (error) {
        handleControllerError(res, error, 'Failed to delete saved report.');
      }
    }
  );

  // --- SCHEDULED BUSINESS REPORTS ---
  app.get(
    '/api/organizations/:orgId/reports/schedules',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const schedules = await listReportSchedulesWorkflow(orgId);
        res.json({ schedules });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load scheduled reports.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/reports/schedules',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'create',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const schedule = await createReportScheduleWorkflow(orgId, actor, req.body || {});
        res.status(201).json({ schedule });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create scheduled report.');
      }
    }
  );

  app.put(
    '/api/organizations/:orgId/reports/schedules/:scheduleId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const scheduleId = Number(req.params.scheduleId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const schedule = await updateReportScheduleWorkflow(
          orgId,
          scheduleId,
          actor,
          req.body || {}
        );
        res.json({ schedule });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update scheduled report.');
      }
    }
  );

  app.patch(
    '/api/organizations/:orgId/reports/schedules/:scheduleId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const scheduleId = Number(req.params.scheduleId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const schedule = await setReportScheduleStatusWorkflow(
          orgId,
          scheduleId,
          actor,
          req.body?.status
        );
        res.json({ schedule });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update schedule status.');
      }
    }
  );

  app.delete(
    '/api/organizations/:orgId/reports/schedules/:scheduleId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const scheduleId = Number(req.params.scheduleId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'delete',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const deleted = await deleteReportScheduleWorkflow(orgId, scheduleId, actor);
        res.json({ ok: true, ...deleted });
      } catch (error) {
        handleControllerError(res, error, 'Failed to delete scheduled report.');
      }
    }
  );

  app.post(
    '/api/organizations/:orgId/reports/schedules/:scheduleId/run-now',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const scheduleId = Number(req.params.scheduleId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'edit',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const runResult = await runReportScheduleNowWorkflow(orgId, scheduleId, actor, {
          customIdempotencyKey:
            typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.trim()
              ? req.body.idempotencyKey.trim()
              : undefined,
        });
        res.status(runResult.status === 'failure' ? 500 : 200).json(runResult);
      } catch (error) {
        handleControllerError(res, error, 'Failed to execute scheduled report.');
      }
    }
  );

  // --- REPORT EXECUTION HISTORY & AUTHENTICATED DOWNLOADS ---
  app.get(
    '/api/organizations/:orgId/reports/executions',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const executions = await listReportExecutionsWorkflow(
          orgId,
          req.query as Record<string, any>
        );
        res.json({ executions });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load report execution history.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/reports/executions/:executionId',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const executionId = Number(req.params.executionId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const execution = await getReportExecutionDetailWorkflow(orgId, executionId, false);
        res.json({ execution });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load report execution details.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/reports/executions/:executionId/download',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const executionId = Number(req.params.executionId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(
          user.id,
          orgId,
          'analytics-reports',
          'view',
          req.devRequestedRoleSimulation
        );
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const actor = buildReportingActorContext(req, user, access.role);
        const execution = await verifyExecutionArtifactDownloadAccess(orgId, executionId, actor);

        const ext = execution.exportFormat === 'pdf_html' ? 'html' : 'csv';
        const mime =
          execution.exportFormat === 'pdf_html'
            ? 'text/html; charset=utf-8'
            : 'text/csv; charset=utf-8';
        const safeFilename = `nexora-scheduled-${execution.reportType}-${execution.id}.${ext}`.replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        );

        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store, private');
        if (execution.exportFormat === 'pdf_html') {
          res.setHeader(
            'Content-Security-Policy',
            "sandbox; default-src 'none'; style-src 'unsafe-inline'"
          );
        }
        res.send(execution.artifactContent);
      } catch (error) {
        handleControllerError(res, error, 'Failed to download report execution artifact.');
      }
    }
  );

  // ============================================================================
  // PHASE 6: MARKETING, WHATSAPP & COMMUNICATION ECOSYSTEM ENDPOINTS
  // ============================================================================

  // --- MARKETING CAMPAIGNS ---
  app.post(
    '/api/organizations/:orgId/campaigns',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const campaign = await upsertCampaignWorkflow(orgId, user.id, user.email, req.body);
        res.status(201).json({ campaign });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create campaign.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/campaigns',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const campaigns = await db
          .select()
          .from(campaignsTable)
          .where(eq(campaignsTable.organizationId, orgId))
          .orderBy(desc(campaignsTable.createdAt));

        res.json({ campaigns });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch campaigns.');
      }
    }
  );

  // --- AUDIENCE SEGMENTS ---
  app.post(
    '/api/organizations/:orgId/segments',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const segment = await createMarketingSegmentWorkflow(orgId, req.body);
        res.status(201).json({ segment });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create audience segment.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/segments',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const segments = await db
          .select()
          .from(marketingSegments)
          .where(eq(marketingSegments.organizationId, orgId))
          .orderBy(desc(marketingSegments.createdAt));

        res.json({ segments });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch segments.');
      }
    }
  );

  // --- WHATSAPP CONFIG & INTEGRATION ---
  app.post(
    '/api/organizations/:orgId/whatsapp/config',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'whatsapp', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        if (!req.body?.phoneNumberId || !req.body?.wabaId || !req.body?.accessToken || !req.body?.webhookVerificationToken) {
          return res.status(400).json({ error: 'Phone Number ID, Business Account ID, access token and webhook verification token are required.' });
        }
        const config = await updateWhatsAppConfigWorkflow(orgId, req.body);
        const { accessTokenEncrypted: _accessToken, webhookVerificationToken: _verifyToken, ...safeConfig } = config;
        res.status(200).json({ config: safeConfig });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update WhatsApp configuration.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/whatsapp/config',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'whatsapp', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const [config] = await db
          .select({
            id: whatsappAccounts.id,
            organizationId: whatsappAccounts.organizationId,
            phoneNumberId: whatsappAccounts.phoneNumberId,
            wabaId: whatsappAccounts.wabaId,
            status: whatsappAccounts.status,
            healthStatus: whatsappAccounts.healthStatus,
            createdAt: whatsappAccounts.createdAt,
            updatedAt: whatsappAccounts.updatedAt,
          })
          .from(whatsappAccounts)
          .where(eq(whatsappAccounts.organizationId, orgId));

        res.json({ config: config || null });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch WhatsApp configuration.');
      }
    }
  );

  // --- UNIFIED INBOX & CONVERSATIONS ---
  app.get(
    '/api/organizations/:orgId/conversations',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const permRes = await resolveUserPermissionsMap(
          user.id,
          orgId,
          ['whatsapp', 'crm', 'leads'],
          req.devRequestedRoleSimulation
        );
        if (!permRes.allowed) {
          return res.status(permRes.statusCode).json({ error: permRes.reason });
        }
        if (permRes.moduleViewMap['whatsapp'] !== true) {
          return res.status(403).json({
            error: `Insufficient permissions: Role '${(permRes.role || 'employee').toUpperCase()}' cannot perform 'view' on 'whatsapp'.`,
          });
        }

        const allowCrm = permRes.moduleViewMap['crm'] === true;
        const allowLeads = permRes.moduleViewMap['leads'] === true;

        const convs = await db
          .select()
          .from(conversations)
          .where(eq(conversations.organizationId, orgId))
          .orderBy(desc(conversations.lastMessageAt));

        const sanitizedConvs =
          allowCrm && allowLeads
            ? convs
            : convs.map((conv) => ({
                ...conv,
                customerId: allowCrm ? conv.customerId : null,
                leadId: allowLeads ? conv.leadId : null,
              }));

        res.json({ conversations: sanitizedConvs });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch conversations.');
      }
    }
  );

  app.get(
    '/api/organizations/:orgId/conversations/:convId/messages',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const convId = Number(req.params.convId);
        if (!Number.isSafeInteger(convId) || convId <= 0) {
          return res.status(400).json({
            error: 'Invalid conversation ID.',
            code: 'INVALID_CONVERSATION_ID',
          });
        }

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'whatsapp', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const [conversation] = await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, convId),
              eq(conversations.organizationId, orgId)
            )
          )
          .limit(1);

        if (!conversation) {
          return res.status(404).json({
            error: 'Conversation not found in this organization.',
            code: 'CONVERSATION_NOT_FOUND',
          });
        }

        const msgs = await db
          .select()
          .from(conversationMessages)
          .where(eq(conversationMessages.conversationId, conversation.id))
          .orderBy(asc(conversationMessages.createdAt));

        res.json({ messages: msgs });
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch messages.');
      }
    }
  );
 
  app.post(
    '/api/organizations/:orgId/conversations/:convId/messages',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const convId = Number(req.params.convId);
        const { content } = req.body || {};
        if (!orgId || !convId || !content) {
          return res.status(400).json({ error: 'Missing required fields.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'whatsapp', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const message = await sendWhatsAppMessageWorkflow(orgId, convId, content);
        res.status(201).json({ message });
      } catch (error) {
        handleControllerError(res, error, 'Failed to send WhatsApp message.');
      }
    }
  );

  // --- WHATSAPP WEBHOOK ---
  // Meta verification is organization-scoped. Never echo the challenge until the
  // configured verification token has been checked against the stored account.
  app.get('/api/webhooks/whatsapp/:orgId', webhookRateLimiter, async (req, res) => {
    try {
      const orgId = Number(req.params.orgId);
      const mode = req.query['hub.mode'];
      const token = req.query['hub.verify_token'];
      const challenge = req.query['hub.challenge'];
      if (!Number.isSafeInteger(orgId) || orgId <= 0 || mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string') {
        return res.sendStatus(400);
      }

      const [account] = await db
        .select({ verificationToken: whatsappAccounts.webhookVerificationToken })
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.organizationId, orgId))
        .limit(1);

      const expected = account?.verificationToken || '';
      const suppliedBuffer = Buffer.from(token, 'utf8');
      const expectedBuffer = Buffer.from(expected, 'utf8');
      const matches = Boolean(expected) && suppliedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
      if (!matches) return res.sendStatus(403);
      return res.status(200).type('text/plain').send(challenge);
    } catch (error) {
      console.error('WhatsApp webhook verification failed:', error);
      return res.sendStatus(500);
    }
  });

  app.post('/api/webhooks/whatsapp/:orgId', webhookRateLimiter, async (req: Request, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const appSecret = process.env.META_APP_SECRET;
      const signatureHeader = req.header('x-hub-signature-256') || '';
      const rawBody = (req as any).rawBody as string | undefined;
      if (!Number.isSafeInteger(orgId) || orgId <= 0 || !appSecret || !rawBody || !signatureHeader.startsWith('sha256=')) {
        return res.sendStatus(401);
      }

      const supplied = signatureHeader.slice('sha256='.length);
      const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
      const suppliedBuffer = Buffer.from(supplied, 'hex');
      const expectedBuffer = Buffer.from(expected, 'hex');
      if (suppliedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) {
        return res.sendStatus(401);
      }

      await handleWhatsAppWebhookWorkflow(req.body, orgId);
      return res.sendStatus(200);
    } catch (error) {
      console.error('WhatsApp Webhook Error:', error);
      if (error instanceof AppSecurityError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
      return res.sendStatus(500);
    }
  });

  // ============================================================================
  // PHASE 7: VISUAL AI AUTOMATION & WORKFLOW ENGINE ENDPOINTS
  // ============================================================================

  // Automation Dashboard Bundle (metrics, workflows, executions, approvals, DLQ)
  app.get(
    '/api/organizations/:orgId/automation',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId) return res.status(400).json({ error: 'Invalid organization ID.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const bundle = await getAutomationDashboardBundle(orgId);
        res.json(bundle);
      } catch (error) {
        handleControllerError(res, error, 'Failed to fetch automation dashboard data.');
      }
    }
  );

  // Create or Update Workflow
  app.post(
    '/api/organizations/:orgId/automation/workflows',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        if (!orgId) return res.status(400).json({ error: 'Invalid organization ID.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await createOrUpdateWorkflow(orgId, user.id, user.email, req.body || {});
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to save automation workflow.');
      }
    }
  );

  // Update Workflow by ID
  app.put(
    '/api/organizations/:orgId/automation/workflows/:workflowId',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const workflowId = Number(req.params.workflowId);
        if (!orgId || !workflowId) return res.status(400).json({ error: 'Invalid organization or workflow ID.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await createOrUpdateWorkflow(orgId, user.id, user.email, {
          ...(req.body || {}),
          workflowId,
        });
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to update automation workflow.');
      }
    }
  );

  // Duplicate Workflow
  app.post(
    '/api/organizations/:orgId/automation/workflows/:workflowId/duplicate',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const workflowId = Number(req.params.workflowId);
        if (!orgId || !workflowId) return res.status(400).json({ error: 'Invalid organization or workflow ID.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await duplicateWorkflow(orgId, user.id, user.email, workflowId);
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to duplicate workflow.');
      }
    }
  );

  // Set Workflow Lifecycle Status (draft, active, paused, archived)
  app.patch(
    '/api/organizations/:orgId/automation/workflows/:workflowId/status',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const workflowId = Number(req.params.workflowId);
        const { status } = req.body || {};
        if (!orgId || !workflowId || !['draft', 'active', 'paused', 'archived'].includes(status)) {
          return res.status(400).json({ error: 'Valid lifecycle status is required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const updated = await setWorkflowLifecycleStatus(orgId, user.id, user.email, workflowId, status);
        res.json({ workflow: updated });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update workflow lifecycle status.');
      }
    }
  );

  // Instantiate Workflow from Template
  app.post(
    '/api/organizations/:orgId/automation/templates/:templateKey/instantiate',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const templateKey = req.params.templateKey;
        if (!orgId || !templateKey) return res.status(400).json({ error: 'Missing organization ID or template key.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await createWorkflowFromTemplate(orgId, user.id, user.email, templateKey);
        res.status(201).json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to instantiate template workflow.');
      }
    }
  );

  // Publish / Dispatch Business Event Trigger
  app.post(
    '/api/organizations/:orgId/automation/events',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const { eventType, sourceId, payload, recursionDepth } = req.body || {};
        if (!orgId || !eventType) return res.status(400).json({ error: 'Missing organization ID or eventType.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const outcome = await publishBusinessEvent({
          organizationId: orgId,
          eventType,
          sourceId,
          payload: payload || {},
          recursionDepth: Number(recursionDepth || 0),
          executeImmediately: true,
        });
        res.status(200).json(outcome);
      } catch (error) {
        handleControllerError(res, error, 'Failed to publish business automation event.');
      }
    }
  );

  // Decide Workflow Approval Request (Approve / Reject)
  app.post(
    '/api/organizations/:orgId/automation/approvals/:approvalId/decide',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const approvalId = Number(req.params.approvalId);
        const { decision, decisionNote } = req.body || {};
        if (!orgId || !approvalId || !['approved', 'rejected'].includes(decision)) {
          return res.status(400).json({ error: 'Valid decision ("approved" or "rejected") is required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const outcome = await decideWorkflowApproval(
          orgId,
          user.id,
          user.email,
          approvalId,
          decision,
          decisionNote
        );
        res.json(outcome);
      } catch (error) {
        handleControllerError(res, error, 'Failed to process approval decision.');
      }
    }
  );

  // Cancel Workflow Execution
  app.post(
    '/api/organizations/:orgId/automation/executions/:executionId/cancel',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const executionId = Number(req.params.executionId);
        if (!orgId || !executionId) return res.status(400).json({ error: 'Missing organization or execution ID.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await cancelWorkflowExecution(orgId, user.id, user.email, executionId);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to cancel workflow execution.');
      }
    }
  );

  // Retry Failed Execution / Requeue Dead-Letter Job
  app.post(
    '/api/organizations/:orgId/automation/executions/:executionId/retry',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const executionId = Number(req.params.executionId);
        if (!orgId || !executionId) return res.status(400).json({ error: 'Missing organization or execution ID.' });
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const result = await retryFailedExecution(orgId, user.id, user.email, executionId);
        res.json({ execution: result });
      } catch (error) {
        handleControllerError(res, error, 'Failed to retry workflow execution.');
      }
    }
  );

  // AI Workflow Generator (Natural language prompt -> Validated DAG draft preview)
  app.post(
    '/api/organizations/:orgId/automation/ai/generate',
    aiApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const { prompt } = req.body || {};
        if (!orgId || !prompt || typeof prompt !== 'string') {
          return res.status(400).json({ error: 'Prompt description is required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'automation', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        // Workflow generation is part of the Full AI + Visual Automation suite.
        const aiEntitlement = await checkFeatureEntitlementAndQuota(orgId, 'ai_assistant_full', 'ai_requests');
        if (!aiEntitlement.allowed) {
          return res.status(403).json({
            error: aiEntitlement.message,
            code: aiEntitlement.code,
            feature: aiEntitlement.feature,
            requiredPlan: aiEntitlement.requiredPlan,
            quota: aiEntitlement.quota,
            currentUsage: aiEntitlement.currentUsage,
          });
        }
        const automationEntitlement = await checkFeatureEntitlementAndQuota(orgId, 'visual_automation');
        if (!automationEntitlement.allowed) {
          return res.status(403).json({
            error: automationEntitlement.message,
            code: automationEntitlement.code,
            feature: automationEntitlement.feature,
            requiredPlan: automationEntitlement.requiredPlan,
          });
        }

        const draftWorkflow = await generateWorkflowWithAi(orgId, prompt, process.env.GEMINI_API_KEY);
        recordUsageMetricWorkflow(orgId, {
          metric: 'ai_requests',
          quantity: 1,
          metadata: { userId: user.id, source: 'workflow_generator' },
        }).catch((err) =>
          console.error(
            '[AI_METERING_ERROR]',
            JSON.stringify(formatSafeErrorForLog(err, { orgId, userId: user.id }))
          )
        );
        res.json(draftWorkflow);
      } catch (error) {
        handleControllerError(res, error, 'Failed to generate workflow with AI.');
      }
    }
  );

  // ============================================================================
  // PHASE 8: SAAS SUBSCRIPTION, BILLING, PAYMENTS & MONETIZATION ENDPOINTS
  // ============================================================================

  // 1. Public / Authenticated Plan Catalog
  app.get('/api/saas/plans', generalApiLimiter, async (_req: Request, res: Response) => {
    try {
      const plans = await getPublicPlansWorkflow();
      res.json({ plans });
    } catch (error) {
      handleControllerError(res, error, 'Failed to retrieve SaaS plans.');
    }
  });

  // 2. Organization Subscription & Billing Bundle
  const handleGetBillingBundle = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      if (!orgId) return res.status(400).json({ error: 'Organization ID is required.' });

      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'view', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const bundle = await getOrgSubscriptionBundleWorkflow(orgId, user.id);
      res.json(bundle);
    } catch (error) {
      handleControllerError(res, error, 'Failed to fetch subscription billing bundle.');
    }
  };

  app.get('/api/organizations/:orgId/billing/bundle', generalApiLimiter, requireAuth, handleGetBillingBundle);
  app.get('/api/workspaces/:orgId/billing/bundle', generalApiLimiter, requireAuth, handleGetBillingBundle);

  // 3. Start Free Trial
  const handleStartTrial = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const { planKey } = req.body || {};
      if (!orgId || !planKey) return res.status(400).json({ error: 'Organization ID and Plan Key are required.' });

      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const updatedSub = await startFreeTrialWorkflow(orgId, user.id, planKey);
      res.json({ subscription: updatedSub });
    } catch (error) {
      handleControllerError(res, error, 'Failed to start free trial.');
    }
  };

  app.post('/api/organizations/:orgId/billing/trial', mutationApiLimiter, requireAuth, handleStartTrial);
  app.post('/api/workspaces/:orgId/billing/trial', mutationApiLimiter, requireAuth, handleStartTrial);

  // 4. Create Subscription Checkout Order
  const handleCreateCheckout = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const { planKey, billingCycle, provider } = req.body || {};
      if (!orgId || !planKey || !billingCycle) {
        return res.status(400).json({ error: 'Organization ID, Plan Key, and Billing Cycle are required.' });
      }

      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const checkout = await createSubscriptionCheckoutOrderWorkflow(orgId, user.id, {
        planKey,
        billingCycle,
        provider,
      });

      res.json(checkout);
    } catch (error) {
      handleControllerError(res, error, 'Failed to create subscription checkout order.');
    }
  };

  app.post('/api/organizations/:orgId/billing/checkout', mutationApiLimiter, requireAuth, handleCreateCheckout);
  app.post('/api/workspaces/:orgId/billing/checkout', mutationApiLimiter, requireAuth, handleCreateCheckout);

  // 5. Verify Payment & Activate Subscription
  const handleVerifyPayment = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const { transactionId, providerOrderId, providerPaymentId, providerSignature } = req.body || {};

      if (!orgId || !transactionId || !providerOrderId || !providerPaymentId || !providerSignature) {
        return res.status(400).json({ error: 'Missing required payment verification parameters.' });
      }

      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const activation = await verifyAndActivateSubscriptionPaymentWorkflow(orgId, user.id, {
        transactionId: Number(transactionId),
        providerOrderId,
        providerPaymentId,
        providerSignature,
      });

      res.json(activation);
    } catch (error) {
      handleControllerError(res, error, 'Failed to verify payment.');
    }
  };

  app.post('/api/organizations/:orgId/billing/verify-payment', mutationApiLimiter, requireAuth, handleVerifyPayment);
  app.post('/api/workspaces/:orgId/billing/verify-payment', mutationApiLimiter, requireAuth, handleVerifyPayment);

  // 6. Cancel Subscription
  const handleCancelSubscription = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const { atPeriodEnd, reason } = req.body || {};

      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const result = await cancelSubscriptionWorkflow(orgId, user.id, { atPeriodEnd, reason });
      res.json({ subscription: result });
    } catch (error) {
      handleControllerError(res, error, 'Failed to cancel subscription.');
    }
  };

  app.post('/api/organizations/:orgId/billing/cancel', mutationApiLimiter, requireAuth, handleCancelSubscription);
  app.post('/api/workspaces/:orgId/billing/cancel', mutationApiLimiter, requireAuth, handleCancelSubscription);

  // 7. Reactivate Subscription
  const handleReactivateSubscription = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const result = await reactivateSubscriptionWorkflow(orgId, user.id);
      res.json({ subscription: result });
    } catch (error) {
      handleControllerError(res, error, 'Failed to reactivate subscription.');
    }
  };

  app.post('/api/organizations/:orgId/billing/reactivate', mutationApiLimiter, requireAuth, handleReactivateSubscription);
  app.post('/api/workspaces/:orgId/billing/reactivate', mutationApiLimiter, requireAuth, handleReactivateSubscription);

  // 8. Update Organization Billing Profile (Legal Name, Address, GSTIN)
  const handleUpdateBillingProfile = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'subscription-billing', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const profile = await upsertOrgBillingProfileWorkflow(orgId, user.id, req.body || {});
      res.json({ profile });
    } catch (error) {
      handleControllerError(res, error, 'Failed to update billing profile.');
    }
  };

  app.post('/api/organizations/:orgId/billing/profile', mutationApiLimiter, requireAuth, handleUpdateBillingProfile);
  app.post('/api/workspaces/:orgId/billing/profile', mutationApiLimiter, requireAuth, handleUpdateBillingProfile);

  // 9. Entitlement & Quota Check Endpoint
  const handleEntitlementCheck = async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const { featureKey, requiredQuotaMetric } = req.body || {};
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'overview', 'view', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

      const check = await checkFeatureEntitlementAndQuota(orgId, featureKey, requiredQuotaMetric);
      res.json(check);
    } catch (error) {
      handleControllerError(res, error, 'Failed to check feature entitlement.');
    }
  };

  app.post('/api/organizations/:orgId/billing/entitlement-check', generalApiLimiter, requireAuth, handleEntitlementCheck);
  app.post('/api/workspaces/:orgId/billing/entitlement-check', generalApiLimiter, requireAuth, handleEntitlementCheck);

  // 10. Payment Webhook Receiver (Idempotent processing & cryptographic signature check)
  app.post('/api/billing/webhooks/:provider', webhookRateLimiter, async (req: Request, res: Response) => {
    try {
      const providerName = req.params.provider;
      if (providerName !== 'razorpay') {
        return res.status(404).json({ error: 'This payment provider webhook is not enabled in this release.' });
      }
      const provider = 'razorpay' as const;
      const signature = (req.headers['x-razorpay-signature'] as string) || '';

      const rawBody = (req as any).rawBody as string | undefined;
      if (!rawBody) return res.status(400).json({ error: 'Raw webhook body is required for signature verification.' });

      const result = await handlePaymentWebhookWorkflow({
        provider,
        rawBody,
        signature,
        eventId: req.headers['x-razorpay-event-id'] as string || undefined,
      });

      res.status(200).json(result);
    } catch (error) {
      console.error('Webhook processing failure:', error);
      if (error instanceof AppSecurityError) {
        return res.status(error.statusCode).json({ error: error.message, code: error.code });
      }
      res.status(400).json({ error: 'Webhook processing error.' });
    }
  });

  // 11. Super Admin Platform Billing Analytics
  app.get(
    '/api/super-admin/billing/analytics',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const metrics = await getSuperAdminBillingAnalyticsWorkflow(user.id);
        res.json(metrics);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load Super Admin billing analytics.');
      }
    }
  );

  // 12. Super Admin Plans Management (Create & Edit Plans, Prices, Quotas)
  app.post(
    '/api/super-admin/plans',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const plan = await upsertPlanWorkflow(user.id, req.body || {});
        res.status(201).json({ plan });
      } catch (error) {
        handleControllerError(res, error, 'Failed to save SaaS plan.');
      }
    }
  );

  // 13. Super Admin Refund Processing
  app.post(
    '/api/super-admin/refunds',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const { transactionId, amount, reason } = req.body || {};
        if (!transactionId) return res.status(400).json({ error: 'Transaction ID is required.' });

        const refund = await processSuperAdminRefundWorkflow(user.id, {
          transactionId: Number(transactionId),
          amount: amount ? Number(amount) : undefined,
          reason,
        });

        res.status(201).json({ refund });
      } catch (error) {
        handleControllerError(res, error, 'Failed to process refund.');
      }
    }
  );

  // ============================================================================
  // PHASE 9: PLATFORM SUPER ADMIN CONTROL CENTER & SYSTEM HEALTH
  // ============================================================================

  // 14. Super Admin Overview Analytics & Metrics
  app.get(
    '/api/super-admin/platform/metrics',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const metrics = await getPlatformMetricsWorkflow(user.id);
        res.json(metrics);
      } catch (error) {
        handleControllerError(res, error, 'Failed to retrieve platform metrics.');
      }
    }
  );

  // 15. Super Admin Organizations Management (List & Filter)
  app.get(
    '/api/super-admin/platform/organizations',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const search = req.query.search as string | undefined;
        const status = req.query.status as any;
        const limit = req.query.limit ? Number(req.query.limit) : 25;
        const offset = req.query.offset ? Number(req.query.offset) : 0;

        const result = await getPlatformOrganizationsWorkflow(user.id, {
          search,
          status,
          limit,
          offset,
        });
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to list platform organizations.');
      }
    }
  );

  // 16. Super Admin Toggle Organization Suspension
  app.post(
    '/api/super-admin/platform/organizations/:orgId/suspension',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const orgId = Number(req.params.orgId);
        const { isSuspended, reason } = req.body || {};

        if (!orgId || typeof isSuspended !== 'boolean') {
          return res.status(400).json({ error: 'Organization ID and isSuspended boolean are required.' });
        }

        const org = await toggleOrganizationSuspensionWorkflow(user.id, orgId, isSuspended, reason);
        res.json({ organization: org });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update organization suspension status.');
      }
    }
  );

  // 16b. Super Admin Manage Organization Subscription Lifecycle (Plan, Trial Extension, Suspend/Reactivate)
  app.post(
    '/api/super-admin/platform/organizations/:orgId/subscription',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const orgId = Number(req.params.orgId);
        const body = req.body || {};

        if (!orgId || !body.action) {
          return res.status(400).json({
            error: 'Organization ID and subscription management action are required.',
          });
        }

        const subscription = await superAdminManageOrgSubscriptionWorkflow(user.id, orgId, {
          action: body.action,
          planKey: typeof body.planKey === 'string' ? body.planKey : undefined,
          trialDays: body.trialDays !== undefined ? Number(body.trialDays) : undefined,
          status: body.status,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
        });
        res.json({ subscription });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update organization subscription lifecycle.');
      }
    }
  );

  // 17. Super Admin Users Directory (List & Filter)
  app.get(
    '/api/super-admin/platform/users',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const search = req.query.search as string | undefined;
        const status = req.query.status as any;
        const limit = req.query.limit ? Number(req.query.limit) : 25;
        const offset = req.query.offset ? Number(req.query.offset) : 0;

        const result = await getPlatformUsersWorkflow(user.id, {
          search,
          status,
          limit,
          offset,
        });
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to list platform users.');
      }
    }
  );

  // 18. Super Admin Toggle User Suspension
  app.post(
    '/api/super-admin/platform/users/:targetUserId/suspension',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const targetUserId = Number(req.params.targetUserId);
        const { isSuspended, reason } = req.body || {};

        if (!targetUserId || typeof isSuspended !== 'boolean') {
          return res.status(400).json({ error: 'Target User ID and isSuspended boolean are required.' });
        }

        const updatedUser = await toggleUserSuspensionWorkflow(
          user.id,
          targetUserId,
          isSuspended,
          reason
        );
        res.json({ user: updatedUser });
      } catch (error) {
        handleControllerError(res, error, 'Failed to update user suspension status.');
      }
    }
  );

  // 19. Super Admin Platform Settings
  app.get(
    '/api/super-admin/platform/settings',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        await verifySuperAdminUser(user.id);
        const settings = await getPlatformSettingsWorkflow();
        res.json({ settings });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load platform settings.');
      }
    }
  );

  app.post(
    '/api/super-admin/platform/settings',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const updated = await updatePlatformSettingsWorkflow(user.id, req.body || {});
        res.json({ settings: updated });
      } catch (error) {
        handleControllerError(res, error, 'Failed to save platform settings.');
      }
    }
  );

  // 20. Super Admin System Health & Diagnostic Probes
  app.get(
    '/api/super-admin/platform/health',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
        const health = await getSuperAdminSystemHealthWorkflow(user.id, {
          forceRefresh,
          ...(options.healthDiagnosticsRunner ? { runner: options.healthDiagnosticsRunner } : {}),
        });
        res.json(health);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load system diagnostics.');
      }
    }
  );

  app.post(
    '/api/super-admin/platform/health/refresh',
    diagnosticRefreshLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const health = await getSuperAdminSystemHealthWorkflow(user.id, {
          forceRefresh: true,
          ...(options.healthDiagnosticsRunner ? { runner: options.healthDiagnosticsRunner } : {}),
        });
        res.json(health);
      } catch (error) {
        handleControllerError(res, error, 'Failed to refresh system diagnostics.');
      }
    }
  );

  // 21. Super Admin Platform Security Audit Logs
  app.get(
    '/api/super-admin/platform/audit-logs',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const action = req.query.action as string | undefined;
        const severity = req.query.severity as string | undefined;
        const search = req.query.search as string | undefined;
        const limit = req.query.limit ? Number(req.query.limit) : 50;
        const offset = req.query.offset ? Number(req.query.offset) : 0;

        const logs = await getPlatformSecurityAuditLogsWorkflow(user.id, {
          action,
          severity,
          search,
          limit,
          offset,
        });
        res.json(logs);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load platform security audit logs.');
      }
    }
  );

  app.all(
    ['/api/super-admin/platform/audit-logs', '/api/super-admin/platform/audit-logs/*'],
    (req: Request, res: Response, next) => {
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        return res.status(405).json({
          error: 'Platform security audit logs are strictly immutable and cannot be modified or deleted via API.',
          code: 'AUDIT_LOGS_IMMUTABLE',
        });
      }
      next();
    }
  );

  // 22. Super Admin Production Launch Readiness Checklist
  app.get(
    '/api/super-admin/platform/launch-checklist',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const categories = await getProductionLaunchChecklistWorkflow(user.id);
        res.json({ categories });
      } catch (error) {
        handleControllerError(res, error, 'Failed to generate launch checklist.');
      }
    }
  );

  // 23. Super Admin Operator-Reviewed Account Deletion Execution Workflow (Phase 5A.1)
  app.get(
    '/api/super-admin/account-deletion-requests',
    generalApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const requests = await listAllAccountDeletionRequestsWorkflow(user.id, {
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        });
        res.json({ requests });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load account deletion requests.');
      }
    }
  );

  app.post(
    '/api/super-admin/account-deletion-requests/:requestId/review',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const body = req.body || {};
        const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : null;
        if (!decision) {
          return res.status(400).json({
            error: "Invalid review decision. Expected 'approve' or 'reject'.",
            code: 'INVALID_REVIEW_DECISION',
          });
        }
        const parsedTransferId =
          body.ownershipTransferToUserId !== undefined && body.ownershipTransferToUserId !== null
            ? Number(body.ownershipTransferToUserId)
            : undefined;
        const updated = await reviewAccountDeletionRequestWorkflow(user.id, req.params.requestId, {
          decision,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
          ownershipTransferToUserId:
            parsedTransferId !== undefined && Number.isSafeInteger(parsedTransferId)
              ? parsedTransferId
              : undefined,
          closeOrganization:
            body.closeOrganization !== undefined ? Boolean(body.closeOrganization) : undefined,
        });
        res.json({ request: updated });
      } catch (error) {
        handleControllerError(res, error, 'Failed to review account deletion request.');
      }
    }
  );

  app.post(
    '/api/super-admin/account-deletion-requests/:requestId/execute',
    accountActionLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const body = req.body || {};
        const parsedTransferId =
          body.transferOwnershipToUserId !== undefined && body.transferOwnershipToUserId !== null
            ? Number(body.transferOwnershipToUserId)
            : undefined;
        const result = await executeAccountDeletionWorkflow(user.id, req.params.requestId, {
          dryRun: body.dryRun !== false,
          confirmPhrase: typeof body.confirmPhrase === 'string' ? body.confirmPhrase : undefined,
          transferOwnershipToUserId:
            parsedTransferId !== undefined && Number.isSafeInteger(parsedTransferId)
              ? parsedTransferId
              : undefined,
          closeOrganization:
            body.closeOrganization !== undefined ? Boolean(body.closeOrganization) : undefined,
        });
        res.json({ result });
      } catch (error) {
        handleControllerError(res, error, 'Failed to execute account deletion request.');
      }
    }
  );

  // Ensure unmatched /api/* routes always return structured JSON 404 and never fall through to SPA index.html
  app.use('/api', (req: Request, res: Response) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
      code: 'API_ENDPOINT_NOT_FOUND',
    });
  });

  // Structured JSON error responses for body-parser limits, malformed JSON payloads, and unhandled route errors
  app.use((err: any, req: Request, res: Response, next: express.NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
      return res.status(413).json({
        error: 'Request payload exceeds maximum allowed size.',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      return res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
      });
    }
    if (err instanceof AppSecurityError) {
      return res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
    }
    console.error(
      '[UNHANDLED_EXPRESS_ERROR]',
      JSON.stringify(
        formatSafeErrorForLog(err, {
          method: req.method,
          path: req.path,
        })
      )
    );
    return res.status(500).json({
      error: 'An unexpected internal server error occurred.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  return app;
}

export interface GracefulShutdownOptions {
  server: { close: (cb: (err?: Error) => void) => void };
  gracePeriodMs?: number;
  beginShutdown?: () => void;
  waitForJobs?: (timeoutMs: number) => Promise<{ drained: boolean; remainingCount: number }>;
  releaseLocks?: () => Promise<{ releasedCount: number }>;
  closeDatabasePool?: () => Promise<void>;
  onExit?: (code: number) => void;
}

export interface GracefulShutdownOutcome {
  signal: string;
  httpClosed: boolean;
  jobsDrained: boolean;
  remainingCount: number;
  locksReleased: number;
  timedOut: boolean;
  exitCode: number;
}

function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<{ value: T; timedOut: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ value: fallback, timedOut: true });
    }, Math.max(10, timeoutMs));
    timer.unref?.();

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ value, timedOut: false });
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ value: fallback, timedOut: true });
      }
    );
  });
}

export function createGracefulShutdownHandler(options: GracefulShutdownOptions) {
  const gracePeriodMs = Math.max(50, Math.min(30_000, options.gracePeriodMs ?? 10_000));
  const beginShutdownFn = options.beginShutdown ?? beginWorkerShutdown;
  const waitForJobsFn = options.waitForJobs ?? waitForActiveWorkerJobs;
  const releaseLocksFn = options.releaseLocks ?? (() => releaseWorkerLocksForShutdown());
  const closePoolFn =
    options.closeDatabasePool ??
    (async () => {
      if (hasExternalPostgresConfig(process.env)) {
        const pool = createPool();
        if (typeof pool.end === 'function') {
          await pool.end();
        }
      }
    });
  const onExitFn = options.onExit ?? ((code: number) => process.exit(code));

  let shutdownPromise: Promise<GracefulShutdownOutcome> | null = null;
  let invocations = 0;

  const trigger = (signal: string): Promise<GracefulShutdownOutcome> => {
    invocations += 1;
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      beginShutdownFn();

      const httpClosePromise = new Promise<boolean>((resolve) => {
        try {
          options.server.close((err) => {
            resolve(!err);
          });
        } catch {
          resolve(false);
        }
      });

      const [httpRes, jobsRes] = await Promise.all([
        runWithTimeout(httpClosePromise, gracePeriodMs, false),
        runWithTimeout(waitForJobsFn(gracePeriodMs), gracePeriodMs + 100, {
          drained: false,
          remainingCount: 1,
        }),
      ]);

      let locksReleased = 0;
      if (!jobsRes.value.drained) {
        const lockReleaseRes = await runWithTimeout(
          releaseLocksFn(),
          Math.min(2_000, gracePeriodMs),
          { releasedCount: 0 }
        );
        locksReleased = lockReleaseRes.value.releasedCount;
      }

      await runWithTimeout(closePoolFn(), Math.min(2_000, gracePeriodMs), undefined);

      const timedOut = httpRes.timedOut || jobsRes.timedOut || !jobsRes.value.drained;
      const exitCode = timedOut ? 1 : 0;

      const outcome: GracefulShutdownOutcome = {
        signal,
        httpClosed: httpRes.value,
        jobsDrained: jobsRes.value.drained,
        remainingCount: jobsRes.value.remainingCount,
        locksReleased,
        timedOut,
        exitCode,
      };

      onExitFn(exitCode);
      return outcome;
    })();

    return shutdownPromise;
  };

  return {
    trigger,
    getInvocationCount: () => invocations,
    isShuttingDown: () => shutdownPromise !== null,
  };
}

async function startServer() {
  const app = createApp();
  const PORT = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (normalized.endsWith('/manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'public, max-age=3600');
          } else if (normalized.endsWith('/sw.js')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (normalized.endsWith('/offline.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXORA BUSINESS AI Server running on http://0.0.0.0:${PORT}`);
  });

  const gracefulShutdown = createGracefulShutdownHandler({
    server: httpServer,
    gracePeriodMs: 10_000,
  });

  const handleSignal = (signal: NodeJS.Signals) => {
    console.log(`[SERVER_SHUTDOWN] Received ${signal}. Starting bounded graceful shutdown.`);
    void gracefulShutdown.trigger(signal);
  };

  process.on('SIGTERM', handleSignal);
  process.on('SIGINT', handleSignal);
}

if (process.env.NODE_ENV !== 'test') {
  startServer();
}


