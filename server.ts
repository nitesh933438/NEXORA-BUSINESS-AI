import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, AuthRequest, isDevRoleSimulationEnabled } from './src/middleware/auth.ts';
import { createRateLimiter } from './src/middleware/rateLimit.ts';
import { AppSecurityError } from './src/lib/validation.ts';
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
  getOrCreateUser,
  getUserOrganizations,
  getWorkspaceBundle,
  resolveUserPermissionsMap,
  updateOrganizationSettings,
  verifyTenantAccess,
} from './src/db/repository.ts';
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
  createExpenseWorkflow,
  createIncomeWorkflow,
  createPurchaseOrderWorkflow,
  createPurchaseReturnWorkflow,
  getFinancialReportsWorkflow,
  getSupplierProfileWorkflow,
  importProductsCsvWorkflow,
  receivePurchaseOrderGoodsWorkflow,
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
  attendanceCheckIn,
  attendanceCheckOut,
  decideLeaveApplicationWorkflow,
  submitLeaveApplicationWorkflow,
  updateKanbanTask,
} from './src/db/phase4Workflows.ts';
import { processAiChat } from './src/db/aiWorkflow.ts';
import { getOrganizationAnalyticsSummaryBundle } from './src/db/aiTools.ts';
import { db } from './src/db/index.ts';
import {
  aiConversations,
  aiMessages,
  businessInsights,
  savedReports,
  projects,
  tasks,
  emailTemplates,
  storageFiles,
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
  cancelWorkflowExecution,
  createOrUpdateWorkflow,
  createWorkflowFromTemplate,
  decideWorkflowApproval,
  duplicateWorkflow,
  generateWorkflowWithAi,
  getAutomationDashboardBundle,
  processAutomationJobQueue,
  publishBusinessEvent,
  recoverStaleWorkerJobs,
  retryFailedExecution,
  setWorkflowLifecycleStatus,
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
  upsertOrgBillingProfileWorkflow,
  upsertPlanWorkflow,
  verifyAndActivateSubscriptionPaymentWorkflow,
} from './src/db/phase8BillingWorkflows.ts';
import {
  getPlatformMetricsWorkflow,
  getPlatformOrganizationsWorkflow,
  getPlatformSecurityAuditLogsWorkflow,
  getPlatformSettingsWorkflow,
  getPlatformUsersWorkflow,
  getProductionLaunchChecklistWorkflow,
  getSystemHealthWorkflow,
  toggleOrganizationSuspensionWorkflow,
  toggleUserSuspensionWorkflow,
  updatePlatformSettingsWorkflow,
  verifySuperAdminUser,
} from './src/db/phase9PlatformWorkflows.ts';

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

function handleControllerError(res: Response, error: unknown, fallbackMessage: string) {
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
  console.error(fallbackMessage, error);
  return res.status(500).json({
    error: fallbackMessage,
  });
}

export function createApp() {
  const app = express();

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

  const generalApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    scope: 'api-general',
  });

  const mutationApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    scope: 'api-mutation',
  });

  const aiApiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 15,
    scope: 'api-gemini',
  });

  // Health check probes (Liveness & Readiness for Cloud Run / k8s)
  app.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: Math.floor(process.uptime()),
    });
  });

  app.get('/readyz', async (_req: Request, res: Response) => {
    try {
      const health = await getSystemHealthWorkflow();
      const isReady = health.checks.database.status === 'healthy';
      res.status(isReady ? 200 : 503).json(health);
    } catch {
      res.status(503).json({ status: 'unready', error: 'Database or dependencies not ready' });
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

  // 2. Create New Isolated Multi-Tenant Organization Workspace
  app.post(
    '/api/organizations',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const org = await createOrganizationForUser(user.id, user.email, req.body || {});
        res.status(201).json({ organization: org });
      } catch (error) {
        handleControllerError(res, error, 'Failed to create organization workspace.');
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
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
        }

        const requestedModule =
          typeof req.query.module === 'string' && ALLOWED_MODULE_KEYS.has(req.query.module)
            ? req.query.module
            : 'overview';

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

        const rawBundle = await getWorkspaceBundle(orgId);
        const bundle = filterBundleByRolePermissions(
          rawBundle,
          access.role || 'employee',
          Boolean(user.isSuperAdmin)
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

        const downloadUrl = `/api/organizations/${orgId}/storage/download/${record.id}`;
        const signedUrl = await getOrganizationFileSignedUrl(orgId, record.id).catch(() => null);

        res.status(201).json({
          file: {
            ...record,
            moduleKey: uploadModule,
            downloadUrl,
          },
          downloadUrl,
          signedUrl,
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

        const ENTITY_REQUIRED_MODULE: Record<string, string> = {
          customer: 'crm',
          lead: 'leads',
          product: 'products-inventory',
          order: 'sales-orders',
          invoice: 'quotations-invoices',
          expense: 'income-expenses',
          employee: 'employees-hr',
          task: 'projects-tasks',
        };

        const authoritativeModuleKey =
          ENTITY_REQUIRED_MODULE[entityType] ||
          (typeof moduleKey === 'string' && ALLOWED_MODULE_KEYS.has(moduleKey)
            ? moduleKey
            : 'overview');

        const uid = req.user!.uid;
        const email = req.user!.email || 'user@nexora-os.io';
        const user = await getOrCreateUser(uid, email);

        const access = await verifyTenantAccess(
          user.id,
          orgId,
          authoritativeModuleKey,
          'create',
          req.devRequestedRoleSimulation
        );

        if (!access.allowed) {
          return res.status(access.statusCode).json({ error: access.reason });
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
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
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
        const quotation = await createQuotationWorkflow(
          orgId,
          user.id,
          user.email,
          req.body || {}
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
        if (!orgId || Number.isNaN(orgId) || !quotationId || Number.isNaN(quotationId)) {
          return res.status(400).json({ error: 'Invalid organization or quotation ID.' });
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
        if (!orgId || Number.isNaN(orgId) || !quotationId || Number.isNaN(quotationId)) {
          return res.status(400).json({ error: 'Invalid organization or quotation ID.' });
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
        const result = await convertQuotationWorkflow(
          orgId,
          user.id,
          user.email,
          quotationId,
          req.body?.targetType === 'order' ? 'order' : 'invoice'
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
        if (!orgId || Number.isNaN(orgId) || orgId <= 0) {
          return res.status(400).json({ error: 'Invalid organization ID.' });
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
        const invoice = await createInvoiceWorkflow(orgId, user.id, user.email, req.body || {});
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
        if (!orgId || Number.isNaN(orgId) || !invoiceId || Number.isNaN(invoiceId)) {
          return res.status(400).json({ error: 'Invalid organization or invoice ID.' });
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
        if (!orgId || Number.isNaN(orgId) || !invoiceId || Number.isNaN(invoiceId)) {
          return res.status(400).json({ error: 'Invalid organization or invoice ID.' });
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
          req.body || {}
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
        const { employeeId, location } = req.body || {};
        if (!orgId || !employeeId) {
          return res.status(400).json({ error: 'Organization ID and Employee ID are required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'attendance', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const record = await attendanceCheckIn(orgId, Number(employeeId), user.email, location);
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
        const { employeeId, location } = req.body || {};
        if (!orgId || !employeeId) {
          return res.status(400).json({ error: 'Organization ID and Employee ID are required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'attendance', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const record = await attendanceCheckOut(orgId, Number(employeeId), user.email, location);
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
        const { employeeId, leaveTypeId, startDate, endDate, totalDays, reason } = req.body || {};
        if (!orgId || !employeeId || !startDate) {
          return res.status(400).json({ error: 'Organization ID, Employee ID, and Start Date are required.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'attendance', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const leaveApplication = await submitLeaveApplicationWorkflow(orgId, user.id, user.email, {
          employeeId: Number(employeeId),
          leaveTypeId: leaveTypeId ? Number(leaveTypeId) : undefined,
          startDate,
          endDate: endDate || startDate,
          totalDays: totalDays ? Number(totalDays) : 1,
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
        }).catch((err) => console.error('Automation event dispatch failed on leave.submitted:', err));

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
        const decision = req.body?.decision || req.body?.status;
        const rejectionReason = req.body?.rejectionReason;
        if (!orgId || !leaveId || !['approved', 'rejected'].includes(decision)) {
          return res.status(400).json({ error: 'Valid organization, leave ID, and decision (approved|rejected) are required.' });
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
        }).catch((err) => console.error('Automation event dispatch failed on leave.decided:', err));

        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to decide leave application.');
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
      const [project] = await db.insert(projects).values({ organizationId: orgId, name: name.trim(), description: typeof description === 'string' ? description.slice(0, 5000) : null, clientName: typeof clientName === 'string' ? clientName.slice(0, 160) : null, status: ['planning','active','completed','on_hold','archived'].includes(status) ? status : 'planning', priority: ['low','medium','high','urgent'].includes(priority) ? priority : 'medium', budget: String(Math.max(0, Number(budget) || 0)), startDate: typeof startDate === 'string' ? startDate : null, dueDate: typeof dueDate === 'string' ? dueDate : null }).returning();
      res.status(201).json({ project });
    } catch (error) { handleControllerError(res, error, 'Failed to create project.'); }
  });

  app.post('/api/organizations/:orgId/tasks', mutationApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'projects-tasks', 'create', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const { title, description, projectId, assigneeName, priority, dueDate } = req.body || {};
      if (typeof title !== 'string' || !title.trim() || title.length > 200) return res.status(400).json({ error: 'Task title is required (max 200 characters).' });
      let validProjectId: number | null = null;
      if (projectId !== undefined && projectId !== null && projectId !== '') {
        validProjectId = Number(projectId);
        const [project] = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, validProjectId), eq(projects.organizationId, orgId)));
        if (!project) return res.status(400).json({ error: 'Project does not belong to this organization.' });
      }
      const [task] = await db.insert(tasks).values({ organizationId: orgId, projectId: validProjectId, title: title.trim(), description: typeof description === 'string' ? description.slice(0, 5000) : null, assigneeName: typeof assigneeName === 'string' ? assigneeName.slice(0, 160) : null, priority: ['low','medium','high','urgent'].includes(priority) ? priority : 'medium', dueDate: typeof dueDate === 'string' ? dueDate : null }).returning();
      res.status(201).json({ task });
    } catch (error) { handleControllerError(res, error, 'Failed to create task.'); }
  });

  app.get('/api/organizations/:orgId/email-templates', generalApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'view', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const rows = await db.select().from(emailTemplates).where(eq(emailTemplates.organizationId, orgId)).orderBy(desc(emailTemplates.createdAt));
      res.json({ templates: rows });
    } catch (error) { handleControllerError(res, error, 'Failed to load email templates.'); }
  });

  app.post('/api/organizations/:orgId/email-templates', mutationApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'create', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const { name, subject, bodyHtml, category } = req.body || {};
      if (![name, subject, bodyHtml].every((v) => typeof v === 'string' && v.trim()) || name.length > 160 || subject.length > 240 || bodyHtml.length > 100000) return res.status(400).json({ error: 'Valid name, subject and HTML body are required.' });
      const [template] = await db.insert(emailTemplates).values({ organizationId: orgId, name: name.trim(), subject: subject.trim(), bodyHtml, category: ['transactional','campaign','financial','security'].includes(category) ? category : 'transactional' }).returning();
      res.status(201).json({ template });
    } catch (error) { handleControllerError(res, error, 'Failed to create email template.'); }
  });

  app.put('/api/organizations/:orgId/email-templates/:templateId', mutationApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId); const templateId = Number(req.params.templateId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'edit', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const { name, subject, bodyHtml, category } = req.body || {};
      if (![name, subject, bodyHtml].every((v) => typeof v === 'string' && v.trim()) || name.length > 160 || subject.length > 240 || bodyHtml.length > 100000) return res.status(400).json({ error: 'Valid name, subject and HTML body are required.' });
      const [template] = await db.update(emailTemplates).set({ name: name.trim(), subject: subject.trim(), bodyHtml, category: ['transactional','campaign','financial','security'].includes(category) ? category : 'transactional' }).where(and(eq(emailTemplates.id, templateId), eq(emailTemplates.organizationId, orgId))).returning();
      if (!template) return res.status(404).json({ error: 'Email template not found.' });
      res.json({ template });
    } catch (error) { handleControllerError(res, error, 'Failed to update email template.'); }
  });

  app.delete('/api/organizations/:orgId/email-templates/:templateId', mutationApiLimiter, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId); const templateId = Number(req.params.templateId);
      const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
      const access = await verifyTenantAccess(user.id, orgId, 'marketing-campaigns', 'delete', req.devRequestedRoleSimulation);
      if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });
      const deleted = await db.delete(emailTemplates).where(and(eq(emailTemplates.id, templateId), eq(emailTemplates.organizationId, orgId))).returning({ id: emailTemplates.id });
      if (!deleted.length) return res.status(404).json({ error: 'Email template not found.' });
      res.json({ success: true });
    } catch (error) { handleControllerError(res, error, 'Failed to delete email template.'); }
  });

  // --- PROJECTS & KANBAN ---
  app.post(
    '/api/organizations/:orgId/tasks/:taskId/kanban',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const taskId = Number(req.params.taskId);
        const { status, sequence } = req.body || {};
        if (!orgId || !taskId || !status) {
          return res.status(400).json({ error: 'Invalid organization, task, or status.' });
        }
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'projects-tasks', 'edit', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const task = await updateKanbanTask(orgId, taskId, status, Number(sequence || 0), user.email);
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
        const { token } = req.body || {};
        if (!token) return res.status(400).json({ error: 'Invitation token is required.' });

        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const result = await acceptOrgInvitation(token, user.id, user.email);
        res.json(result);
      } catch (error) {
        handleControllerError(res, error, 'Failed to accept invitation.');
      }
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
        const quotaCheck = await checkFeatureEntitlementAndQuota(orgId, 'ai_assistant_full', 'ai_requests');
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
        }).catch((err) => console.error('Failed to meter AI request:', err));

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
              eq(aiConversations.organizationId, orgId)
            )
          )
          .limit(1);

        if (!conversation) {
          return res.status(404).json({
            error: 'AI conversation not found in this organization.',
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

  app.post(
    '/api/organizations/:orgId/reports/saved',
    mutationApiLimiter,
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = Number(req.params.orgId);
        const user = await getOrCreateUser(req.user!.uid, req.user!.email || 'user@nexora-os.io');
        const access = await verifyTenantAccess(user.id, orgId, 'analytics-reports', 'create', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const [report] = await db
          .insert(savedReports)
          .values({
            organizationId: orgId,
            userId: user.id,
            name: req.body.name,
            category: req.body.category,
            configJson: JSON.stringify(req.body.config),
          })
          .returning();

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
        const access = await verifyTenantAccess(user.id, orgId, 'analytics-reports', 'view', req.devRequestedRoleSimulation);
        if (!access.allowed) return res.status(access.statusCode).json({ error: access.reason });

        const reports = await db
          .select()
          .from(savedReports)
          .where(eq(savedReports.organizationId, orgId))
          .orderBy(desc(savedReports.createdAt));

        res.json({ reports });
      } catch (error) {
        handleControllerError(res, error, 'Failed to load saved reports.');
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
  app.get('/api/webhooks/whatsapp/:orgId', async (req, res) => {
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

  app.post('/api/webhooks/whatsapp/:orgId', async (req: Request, res: Response) => {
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

      await handleWhatsAppWebhookWorkflow(req.body);
      return res.sendStatus(200);
    } catch (error) {
      console.error('WhatsApp Webhook Error:', error);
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

        await recoverStaleWorkerJobs();
        await processAutomationJobQueue({ organizationId: orgId, maxJobs: 10 });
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

        const draftWorkflow = await generateWorkflowWithAi(orgId, prompt, process.env.GEMINI_API_KEY);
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
  app.post('/api/billing/webhooks/:provider', async (req: Request, res: Response) => {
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
        await verifySuperAdminUser(user.id);
        const health = await getSystemHealthWorkflow();
        res.json(health);
      } catch (error) {
        handleControllerError(res, error, 'Failed to load system diagnostics.');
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

  // Structured JSON error responses for body-parser limits and malformed JSON payloads
  app.use((err: any, _req: Request, res: Response, next: express.NextFunction) => {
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
    return next(err);
  });

  return app;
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
    app.use(express.static(distPath));
    app.get('*all', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEXORA BUSINESS AI Server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.NODE_ENV !== 'test') {
  startServer();
}

