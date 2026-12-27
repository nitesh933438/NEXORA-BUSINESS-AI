import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApps } from 'firebase-admin/app';
import { and, eq, lt, sql } from 'drizzle-orm';
import firebaseConfig from '../../firebase-applet-config.json';
import { createPool, db } from './index.ts';
import {
  automationDeadLetterJobs,
  automationJobs,
  automationTriggers,
  organizations,
} from './schema.ts';
import {
  isWorkerShuttingDown,
  readWorkerHeartbeat,
  WORKER_HEARTBEAT_STALE_MS,
} from './phase7AutomationEngine.ts';
import {
  getScheduledReportingHealthSnapshot,
  type ScheduledReportingHealthSnapshot,
} from './reportingWorkflows.ts';
import { getAuthRuntimeState } from '../middleware/auth.ts';
import { formatSafeErrorForLog, sanitizeDiagnosticErrorSummary } from '../lib/safeError.ts';
import {
  getActiveOperationalAlerts,
  recordOperationalAlert,
  type OperationalAlertRecord,
} from '../lib/securityLogger.ts';
import { AppSecurityError } from '../lib/validation.ts';
import {
  computeOverallDiagnosticStatus,
  DEFAULT_DIAGNOSTICS_STALE_AFTER_MS,
  evaluateHealthFreshness,
} from '../lib/superAdminModule.ts';
import type {
  DiagnosticComponentResult,
  DiagnosticComponentStatus,
  SystemDeploymentInfo,
  SystemHealthStatus,
  SystemLivenessStatus,
  SystemReadinessStatus,
} from '../types/platform.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const HEALTH_CHECK_DEFAULT_TIMEOUT_MS = 2_500;
export const HEALTH_CACHE_TTL_MS = 15_000;
export const HEALTH_CACHE_STALE_AFTER_MS = DEFAULT_DIAGNOSTICS_STALE_AFTER_MS;
export const HEALTH_REFRESH_COOLDOWN_MS = 5_000;
export const SCHEDULED_JOB_OVERDUE_GRACE_MS = 15 * 60 * 1000;

const PROCESS_STARTED_AT_ISO = new Date().toISOString();

let cachedPackageVersion: string | null = null;

function readPackageVersion(): string {
  if (cachedPackageVersion) return cachedPackageVersion;
  try {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.version === 'string' && parsed.version.trim()) {
      cachedPackageVersion = parsed.version.trim();
      return cachedPackageVersion!;
    }
  } catch {
    // Fallback below
  }
  cachedPackageVersion = '1.0.0';
  return '1.0.0';
}

export class DiagnosticTimeoutError extends Error {
  public readonly isTimeout = true;
  constructor(checkName: string, timeoutMs: number) {
    super(`${checkName} timed out after ${timeoutMs}ms.`);
    this.name = 'DiagnosticTimeoutError';
  }
}

export async function runBoundedDiagnosticCheck<T>(
  checkName: string,
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs = HEALTH_CHECK_DEFAULT_TIMEOUT_MS
): Promise<{ ok: true; value: T; durationMs: number } | { ok: false; error: unknown; timedOut: boolean; durationMs: number }> {
  const boundedTimeout = Math.max(25, Math.min(timeoutMs, 10_000));
  const startedMs = Date.now();
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DiagnosticTimeoutError(checkName, boundedTimeout));
    }, boundedTimeout);
    timer.unref?.();
  });

  try {
    const value = await Promise.race([fn(controller.signal), timeoutPromise]);
    return {
      ok: true,
      value,
      durationMs: Math.max(0, Date.now() - startedMs),
    };
  } catch (error) {
    return {
      ok: false,
      error,
      timedOut: error instanceof DiagnosticTimeoutError || (error as any)?.name === 'AbortError',
      durationMs: Math.max(0, Date.now() - startedMs),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface DiagnosticProbeOutcome {
  status: DiagnosticComponentStatus;
  responseTimeMs?: number | null;
  lastCheckedAt?: string | null;
  errorSummary?: string | null;
  details?: string;
  metrics?: Array<{ label: string; value: string }>;
}

export interface SystemHealthCheckOptions {
  timeoutMs?: number;
  nowFn?: () => number;
  env?: NodeJS.ProcessEnv;
  probes?: {
    backend?: () => Promise<Partial<DiagnosticProbeOutcome>>;
    dbPing?: () => Promise<void>;
    dbReadiness?: () => Promise<void>;
    auth?: () => Promise<DiagnosticProbeOutcome>;
    scheduledJobs?: () => Promise<{ activeSchedules: number; overdueSchedules: number }>;
    scheduledReports?: () => Promise<ScheduledReportingHealthSnapshot>;
    aiProvider?: () => Promise<DiagnosticProbeOutcome>;
    storage?: () => Promise<DiagnosticProbeOutcome>;
    whatsapp?: () => Promise<DiagnosticProbeOutcome>;
    razorpay?: () => Promise<DiagnosticProbeOutcome>;
  };
}

export function buildLivenessSnapshot(nowFn: () => number = Date.now): SystemLivenessStatus {
  const checkedAt = new Date(nowFn()).toISOString();
  return {
    status: 'alive',
    pid: process.pid,
    uptimeSeconds: Math.floor(process.uptime()),
    startedAt: PROCESS_STARTED_AT_ISO,
    checkedAt,
  };
}

function buildDeploymentInfo(env: NodeJS.ProcessEnv): SystemDeploymentInfo {
  const rawSha = (
    env.COMMIT_SHA ||
    env.GITHUB_SHA ||
    env.VERCEL_GIT_COMMIT_SHA ||
    env.SOURCE_VERSION ||
    ''
  ).trim();
  const commitSha = rawSha ? rawSha.slice(0, 7) : null;

  return {
    version: (env.APP_VERSION || '').trim() || readPackageVersion(),
    environment: (env.NODE_ENV || 'development').trim() || 'development',
    nodeVersion: process.version,
    service: (env.K_SERVICE || '').trim() || null,
    revision: (env.K_REVISION || '').trim() || null,
    region:
      (env.CLOUD_RUN_REGION || env.GOOGLE_CLOUD_REGION || env.REGION || '').trim() || null,
    commitSha,
  };
}

async function measureEventLoopTickMs(): Promise<number> {
  const start = performance.now();
  await new Promise<void>((resolve) => setImmediate(resolve));
  return Math.round((performance.now() - start) * 100) / 100;
}

let inFlightDefaultHealthPromise: Promise<SystemHealthStatus> | null = null;

export async function runSystemHealthDiagnostics(
  options: SystemHealthCheckOptions = {}
): Promise<SystemHealthStatus> {
  const isDefaultCall =
    !options.probes &&
    options.timeoutMs === undefined &&
    options.nowFn === undefined &&
    options.env === undefined;

  if (isDefaultCall && inFlightDefaultHealthPromise) {
    return inFlightDefaultHealthPromise;
  }

  const execPromise = executeSystemHealthChecks(options);
  if (!isDefaultCall) {
    return execPromise;
  }

  inFlightDefaultHealthPromise = execPromise;
  try {
    return await execPromise;
  } finally {
    if (inFlightDefaultHealthPromise === execPromise) {
      inFlightDefaultHealthPromise = null;
    }
  }
}

async function executeSystemHealthChecks(
  options: SystemHealthCheckOptions
): Promise<SystemHealthStatus> {
  const nowFn = options.nowFn || Date.now;
  const env = options.env || process.env;
  const timeoutMs = options.timeoutMs ?? HEALTH_CHECK_DEFAULT_TIMEOUT_MS;
  const checkStartedAtIso = new Date(nowFn()).toISOString();
  const deployment = buildDeploymentInfo(env);
  const liveness = buildLivenessSnapshot(nowFn);

  // 1. Backend / API Availability
  let serverStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
  let eventLoopLagMs: number | null = null;
  let serverErrorSummary: string | null = null;
  const mem = process.memoryUsage();
  const memoryUsageMb = Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100;

  if (options.probes?.backend) {
    const res = await runBoundedDiagnosticCheck(
      'Backend API check',
      async () => options.probes!.backend!(),
      timeoutMs
    );
    if (!res.ok) {
      serverStatus = 'unhealthy';
      serverErrorSummary = sanitizeDiagnosticErrorSummary(res.error, 'Backend API check failed.');
      eventLoopLagMs = res.durationMs;
    } else {
      const outcome = res.value;
      serverStatus =
        outcome.status === 'unhealthy' || outcome.status === 'degraded'
          ? outcome.status
          : 'healthy';
      eventLoopLagMs = outcome.responseTimeMs ?? res.durationMs;
      serverErrorSummary = outcome.errorSummary
        ? sanitizeDiagnosticErrorSummary(outcome.errorSummary)
        : null;
    }
  } else if (isWorkerShuttingDown()) {
    serverStatus = 'unhealthy';
    eventLoopLagMs = 0;
    serverErrorSummary = 'Server is shutting down and draining active requests.';
  } else {
    eventLoopLagMs = await measureEventLoopTickMs();
    if (eventLoopLagMs > 500) {
      serverStatus = 'degraded';
      serverErrorSummary = `Elevated event loop lag (${eventLoopLagMs} ms).`;
    }
  }

  // 2. Database Connectivity (SELECT 1)
  let dbStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
  let dbLatencyMs: number | null = null;
  let dbErrorSummary: string | null = null;
  let poolStats = { totalCount: 0, idleCount: 0, waitingCount: 0 };

  const dbPingRes = await runBoundedDiagnosticCheck(
    'Database connectivity check',
    async () => {
      if (options.probes?.dbPing) {
        await options.probes.dbPing();
      } else {
        await db.execute(sql`SELECT 1 as ping`);
      }
      const pool = createPool();
      return {
        totalCount: Number(pool.totalCount ?? 0),
        idleCount: Number(pool.idleCount ?? 0),
        waitingCount: Number(pool.waitingCount ?? 0),
      };
    },
    timeoutMs
  );

  if (!dbPingRes.ok) {
    dbStatus = 'unhealthy';
    dbLatencyMs = dbPingRes.durationMs;
    dbErrorSummary = sanitizeDiagnosticErrorSummary(
      dbPingRes.error,
      dbPingRes.timedOut ? 'Database connectivity check timed out.' : 'Database connection failed.'
    );
    console.error(
      '[HEALTH_DB_PING_ERROR]',
      JSON.stringify(formatSafeErrorForLog(dbPingRes.error, { check: 'database_connectivity' }))
    );
    recordOperationalAlert({
      id: 'health-database-connectivity-failure',
      category: 'database_failure',
      severity: 'critical',
      summary: dbErrorSummary || 'Database connectivity ping failed.',
      remediation:
        'Check Neon PostgreSQL availability, DATABASE_URL SSL settings, and active connection pool saturation.',
    });
  } else {
    poolStats = dbPingRes.value;
    dbLatencyMs = dbPingRes.durationMs;
    if (poolStats.waitingCount > 5) {
      dbStatus = 'degraded';
      dbErrorSummary = `Database pool saturation: ${poolStats.waitingCount} waiting request(s).`;
    }
  }

  // 3. Database Query & Schema Readiness Check (distinct from raw ping)
  let dbReadinessStatus: DiagnosticComponentStatus = 'unhealthy';
  let dbReadinessLatencyMs: number | null = null;
  let dbReadinessErrorSummary: string | null = null;

  if (dbStatus === 'unhealthy') {
    dbReadinessStatus = 'unhealthy';
    dbReadinessErrorSummary = 'Database connectivity unavailable; readiness query skipped.';
  } else {
    const dbReadyRes = await runBoundedDiagnosticCheck(
      'Database readiness query',
      async () => {
        if (options.probes?.dbReadiness) {
          await options.probes.dbReadiness();
          return { tablesPresent: true };
        }
        const tableCheck = await db.execute(sql`
          SELECT
            to_regclass('public.users') AS users_tbl,
            to_regclass('public.organizations') AS orgs_tbl,
            to_regclass('public.platform_settings') AS settings_tbl,
            to_regclass('public.subscriptions') AS subs_tbl
        `);
        const firstRow = (tableCheck as any)?.rows?.[0] || {};
        const missingTables = [
          !firstRow.users_tbl ? 'users' : null,
          !firstRow.orgs_tbl ? 'organizations' : null,
          !firstRow.settings_tbl ? 'platform_settings' : null,
          !firstRow.subs_tbl ? 'subscriptions' : null,
        ].filter(Boolean) as string[];

        if (missingTables.length > 0) {
          throw new Error(`Missing required schema tables: ${missingTables.join(', ')}`);
        }

        await db.select({ count: sql<number>`count(*)::int` }).from(organizations);
        return { tablesPresent: true };
      },
      timeoutMs
    );

    dbReadinessLatencyMs = dbReadyRes.durationMs;
    if (!dbReadyRes.ok) {
      dbReadinessStatus = 'unhealthy';
      dbReadinessErrorSummary = sanitizeDiagnosticErrorSummary(
        dbReadyRes.error,
        dbReadyRes.timedOut
          ? 'Database readiness query timed out.'
          : 'Database readiness query failed.'
      );
      console.error(
        '[HEALTH_DB_READINESS_ERROR]',
        JSON.stringify(formatSafeErrorForLog(dbReadyRes.error, { check: 'database_readiness' }))
      );
      recordOperationalAlert({
        id: 'health-database-readiness-failure',
        category: 'database_failure',
        severity: 'critical',
        summary: dbReadinessErrorSummary || 'Database schema readiness check failed.',
        remediation:
          'Verify all Drizzle SQL migrations (including 0005_phase5a1_hardening) are applied on Neon PostgreSQL.',
      });
    } else {
      dbReadinessStatus = 'healthy';
    }
  }

  // 4. Authentication Service Availability
  const authRuntime = getAuthRuntimeState();
  const resolvedProjectId =
    (env.FIREBASE_PROJECT_ID && String(env.FIREBASE_PROJECT_ID).trim()) ||
    (env.VITE_FIREBASE_PROJECT_ID && String(env.VITE_FIREBASE_PROJECT_ID).trim()) ||
    (firebaseConfig?.projectId && String(firebaseConfig.projectId).trim()) ||
    '';
  const hasFirebaseProject = Boolean(resolvedProjectId);
  let authStatus: DiagnosticComponentStatus = 'unknown';
  let authMode: 'firebase_admin' | 'test_verifier' | 'unconfigured' =
    authRuntime.mode === 'test_verifier'
      ? 'test_verifier'
      : hasFirebaseProject
        ? 'firebase_admin'
        : 'unconfigured';
  let authLatencyMs: number | null = null;
  let authLastCheckedAt: string | null = null;
  let authErrorSummary: string | null = null;
  let authDetails = '';
  let authSource: DiagnosticComponentResult['source'] = 'unverified';

  if (options.probes?.auth) {
    const authRes = await runBoundedDiagnosticCheck(
      'Authentication service check',
      async () => options.probes!.auth!(),
      timeoutMs
    );
    authLastCheckedAt = new Date(nowFn()).toISOString();
    if (!authRes.ok) {
      authStatus = 'unhealthy';
      authLatencyMs = authRes.durationMs;
      authErrorSummary = sanitizeDiagnosticErrorSummary(
        authRes.error,
        authRes.timedOut
          ? 'Authentication service check timed out.'
          : 'Authentication service unavailable.'
      );
      authSource = 'live_check';
    } else {
      authStatus = authRes.value.status;
      authLatencyMs = authRes.value.responseTimeMs ?? (authStatus === 'unknown' ? null : authRes.durationMs);
      authLastCheckedAt =
        authRes.value.lastCheckedAt !== undefined
          ? authRes.value.lastCheckedAt
          : authStatus === 'unknown'
            ? null
            : authLastCheckedAt;
      authErrorSummary = authRes.value.errorSummary
        ? sanitizeDiagnosticErrorSummary(authRes.value.errorSummary)
        : null;
      authDetails = authRes.value.details || '';
      authSource = authStatus === 'unknown' ? 'unverified' : 'live_check';
    }
  } else if ((env.NODE_ENV || process.env.NODE_ENV) === 'test') {
    if (authRuntime.hasTestVerifier) {
      authStatus = 'healthy';
      authMode = 'test_verifier';
      authLatencyMs = 0;
      authLastCheckedAt = checkStartedAtIso;
      authSource = 'live_check';
      authDetails = 'In-process test token verifier is active and registered.';
    } else {
      authStatus = 'unknown';
      authLatencyMs = null;
      authLastCheckedAt = null;
      authSource = 'unverified';
      authDetails = 'No live authentication probe or test verifier active; availability unknown.';
    }
  } else if (!hasFirebaseProject || getApps().length === 0) {
    authStatus = 'unhealthy';
    authMode = 'unconfigured';
    authLastCheckedAt = checkStartedAtIso;
    authSource = 'configuration_only';
    authErrorSummary = 'Firebase Authentication SDK is not initialized.';
  } else if (env.ENABLE_LIVE_AUTH_HEALTH_PROBE === 'false') {
    authStatus = 'unknown';
    authLatencyMs = null;
    authLastCheckedAt = authRuntime.lastSuccessAt;
    authSource = 'unverified';
    authDetails =
      'Live Firebase Auth JWKS probe is disabled; status cannot be actively verified.';
  } else {
    const jwksRes = await runBoundedDiagnosticCheck(
      'Firebase Auth JWKS probe',
      async (signal) => {
        const resp = await fetch(
          'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
          { method: 'GET', signal }
        );
        if (!resp.ok) {
          throw new Error(`Firebase JWKS endpoint returned HTTP ${resp.status}`);
        }
        const keys = (await resp.json()) as Record<string, unknown>;
        if (!keys || typeof keys !== 'object' || Object.keys(keys).length === 0) {
          throw new Error('Firebase JWKS endpoint returned empty key set.');
        }
        return Object.keys(keys).length;
      },
      timeoutMs
    );
    authLastCheckedAt = new Date(nowFn()).toISOString();
    authLatencyMs = jwksRes.durationMs;
    authSource = 'live_check';
    if (!jwksRes.ok) {
      authStatus = 'unhealthy';
      authErrorSummary = sanitizeDiagnosticErrorSummary(
        jwksRes.error,
        jwksRes.timedOut
          ? 'Firebase Auth verification endpoint timed out.'
          : 'Firebase Auth verification endpoint unreachable.'
      );
    } else {
      authStatus = 'healthy';
      authDetails = `Verified Firebase Auth public signing keys (${jwksRes.value} active keys).`;
    }
  }

  // 5. Background Workers & DLQ Check (truthful: never claim 'active' without verified recent worker heartbeat)
  const hasWorkerCronSecret = Boolean(
    env.WORKER_CRON_SECRET && env.WORKER_CRON_SECRET.trim().length > 0
  );
  let pendingJobs = 0;
  let deadLetterJobs = 0;
  let workerQueueCheckError: string | undefined;
  let automationWorkerStatus: SystemHealthStatus['checks']['backgroundWorkers']['automationWorker'] =
    'not_configured';
  let lastHeartbeatAt: string | null = null;
  let workerLastCheckedAt: string | null = null;
  let workerComponentStatus: DiagnosticComponentStatus = 'not_configured';
  let workerDurationMs: number | null = null;
  let workerErrorSummary: string | null = null;
  let workerDetails = '';
  let workerSource: DiagnosticComponentResult['source'] = 'configuration_only';
  let parsedHeartbeat: Awaited<ReturnType<typeof readWorkerHeartbeat>> = null;

  if (dbStatus === 'unhealthy') {
    automationWorkerStatus = 'stopped';
    workerQueueCheckError = 'Database unavailable; queue metrics cannot be queried.';
    workerComponentStatus = 'unhealthy';
    workerErrorSummary = workerQueueCheckError;
    workerLastCheckedAt = checkStartedAtIso;
    workerSource = 'unverified';
  } else {
    const workerRes = await runBoundedDiagnosticCheck(
      'Background worker queue check',
      async () => {
        const [pj] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(automationJobs)
          .where(eq(automationJobs.status, 'queued'));

        const [dlq] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(automationDeadLetterJobs)
          .where(eq(automationDeadLetterJobs.status, 'dead_letter'));

        const heartbeat = await readWorkerHeartbeat();
        return {
          pendingJobs: pj?.count || 0,
          deadLetterJobs: dlq?.count || 0,
          heartbeat,
        };
      },
      timeoutMs
    );

    if (!workerRes.ok) {
      workerQueueCheckError = 'Queue metrics query failed.';
      automationWorkerStatus = 'stopped';
      workerComponentStatus = 'unhealthy';
      workerDurationMs = workerRes.durationMs;
      workerLastCheckedAt = new Date(nowFn()).toISOString();
      workerErrorSummary = sanitizeDiagnosticErrorSummary(
        workerRes.error,
        'Queue metrics query failed.'
      );
      workerSource = 'live_check';
      console.error(
        '[HEALTH_QUEUE_CHECK_ERROR]',
        JSON.stringify(formatSafeErrorForLog(workerRes.error, { check: 'backgroundWorkers' }))
      );
    } else {
      pendingJobs = workerRes.value.pendingJobs;
      deadLetterJobs = workerRes.value.deadLetterJobs;
      parsedHeartbeat = workerRes.value.heartbeat;
      lastHeartbeatAt = parsedHeartbeat?.lastTickCompletedAt ?? null;
      workerDurationMs = workerRes.durationMs;

      if (!hasWorkerCronSecret) {
        automationWorkerStatus = 'not_configured';
        workerComponentStatus = 'not_configured';
        workerLastCheckedAt = checkStartedAtIso;
        workerSource = 'configuration_only';
        workerDetails =
          'WORKER_CRON_SECRET is not configured; automated background ticks are disabled.';
      } else if (!parsedHeartbeat || !parsedHeartbeat.lastTickCompletedAt) {
        automationWorkerStatus = 'stopped';
        workerComponentStatus = 'unhealthy';
        workerLastCheckedAt = null;
        workerSource = 'recorded_heartbeat';
        workerErrorSummary = 'Worker cron secret configured, but no worker heartbeat has been recorded.';
      } else {
        const lastCompletedMs = Date.parse(parsedHeartbeat.lastTickCompletedAt);
        const ageMs = Number.isFinite(lastCompletedMs)
          ? nowFn() - lastCompletedMs
          : Number.POSITIVE_INFINITY;
        workerLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        workerSource = 'recorded_heartbeat';
        if (
          parsedHeartbeat.lastTickStatus !== 'ok' ||
          ageMs > WORKER_HEARTBEAT_STALE_MS ||
          ageMs < -60_000
        ) {
          automationWorkerStatus = 'stale';
          workerComponentStatus = 'degraded';
          workerErrorSummary =
            parsedHeartbeat.lastTickStatus !== 'ok'
              ? 'Last recorded worker tick ended with an error status.'
              : 'Worker heartbeat is stale; no recent tick completion recorded.';
        } else if (deadLetterJobs > 0) {
          automationWorkerStatus = 'active';
          workerComponentStatus = 'degraded';
          workerErrorSummary = `${deadLetterJobs} dead-letter job(s) require attention.`;
        } else {
          automationWorkerStatus = 'active';
          workerComponentStatus = 'healthy';
          workerDetails = `Last worker tick completed cleanly (${parsedHeartbeat.lastTickDurationMs} ms).`;
        }
      }
    }
  }

  // 6. Scheduled Job Execution Status
  let scheduledStatus: DiagnosticComponentStatus = 'unknown';
  let activeSchedules = 0;
  let overdueSchedules = 0;
  let scheduledDurationMs: number | null = null;
  let scheduledLastCheckedAt: string | null = null;
  let scheduledErrorSummary: string | null = null;
  let scheduledDetails = '';
  let scheduledSource: DiagnosticComponentResult['source'] = 'unverified';

  if (dbStatus === 'unhealthy' && !options.probes?.scheduledJobs) {
    scheduledStatus = 'unhealthy';
    scheduledLastCheckedAt = checkStartedAtIso;
    scheduledErrorSummary = 'Database unavailable; scheduled triggers cannot be queried.';
  } else {
    const schedRes = await runBoundedDiagnosticCheck(
      'Scheduled jobs check',
      async () => {
        if (options.probes?.scheduledJobs) {
          return options.probes.scheduledJobs();
        }
        const [activeRow] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(automationTriggers)
          .where(
            and(
              eq(automationTriggers.triggerType, 'schedule'),
              eq(automationTriggers.isActive, true)
            )
          );
        const overdueCutoff = new Date(nowFn() - SCHEDULED_JOB_OVERDUE_GRACE_MS);
        const [overdueRow] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(automationTriggers)
          .where(
            and(
              eq(automationTriggers.triggerType, 'schedule'),
              eq(automationTriggers.isActive, true),
              lt(automationTriggers.nextRunAt, overdueCutoff)
            )
          );
        return {
          activeSchedules: activeRow?.count || 0,
          overdueSchedules: overdueRow?.count || 0,
        };
      },
      timeoutMs
    );

    scheduledDurationMs = schedRes.durationMs;
    if (!schedRes.ok) {
      scheduledStatus = 'unhealthy';
      scheduledLastCheckedAt = new Date(nowFn()).toISOString();
      scheduledSource = 'live_check';
      scheduledErrorSummary = sanitizeDiagnosticErrorSummary(
        schedRes.error,
        'Scheduled job status query failed.'
      );
    } else {
      activeSchedules = schedRes.value.activeSchedules;
      overdueSchedules = schedRes.value.overdueSchedules;

      if (activeSchedules === 0 && !hasWorkerCronSecret) {
        scheduledStatus = 'not_configured';
        scheduledLastCheckedAt = checkStartedAtIso;
        scheduledSource = 'configuration_only';
        scheduledDetails = 'No active scheduled triggers or worker cron secret configured.';
      } else if (activeSchedules > 0 && !hasWorkerCronSecret) {
        scheduledStatus = 'degraded';
        scheduledLastCheckedAt = checkStartedAtIso;
        scheduledSource = 'live_check';
        scheduledErrorSummary = `${activeSchedules} active schedule(s) found, but WORKER_CRON_SECRET is not configured.`;
      } else if (!parsedHeartbeat || !parsedHeartbeat.lastTickCompletedAt) {
        scheduledStatus = activeSchedules > 0 ? 'unknown' : 'unknown';
        scheduledLastCheckedAt = null;
        scheduledSource = 'unverified';
        scheduledDetails = 'No scheduled worker tick execution has been recorded yet.';
      } else if (automationWorkerStatus === 'stale') {
        scheduledStatus = 'degraded';
        scheduledLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        scheduledSource = 'recorded_heartbeat';
        scheduledErrorSummary = 'Scheduler tick heartbeat is stale.';
      } else if (overdueSchedules > 0) {
        scheduledStatus = 'degraded';
        scheduledLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        scheduledSource = 'recorded_heartbeat';
        scheduledErrorSummary = `${overdueSchedules} active schedule(s) are overdue past grace threshold.`;
      } else {
        scheduledStatus = 'healthy';
        scheduledLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        scheduledSource = 'recorded_heartbeat';
        scheduledDetails = `${activeSchedules} active schedule(s), 0 overdue.`;
      }
    }
  }

  // 6b. Scheduled Business Reports Worker Status & Failure Visibility
  let reportSchedStatus: DiagnosticComponentStatus = 'unknown';
  let reportSchedSnapshot: ScheduledReportingHealthSnapshot = {
    activeSchedules: 0,
    overdueSchedules: 0,
    failingSchedules: 0,
    staleRunningExecutions: 0,
    lastSuccessfulExecutionAt: null,
    lastFailedExecutionAt: null,
    lastErrorSummary: null,
  };
  let reportSchedDurationMs: number | null = null;
  let reportSchedLastCheckedAt: string | null = null;
  let reportSchedErrorSummary: string | null = null;
  let reportSchedDetails = '';
  let reportSchedSource: DiagnosticComponentResult['source'] = 'unverified';

  if (dbStatus === 'unhealthy' && !options.probes?.scheduledReports) {
    reportSchedStatus = 'unhealthy';
    reportSchedLastCheckedAt = checkStartedAtIso;
    reportSchedErrorSummary = 'Database unavailable; scheduled report status cannot be queried.';
  } else {
    const repSchedRes = await runBoundedDiagnosticCheck(
      'Scheduled reports check',
      async () => {
        if (options.probes?.scheduledReports) {
          return options.probes.scheduledReports();
        }
        return getScheduledReportingHealthSnapshot(new Date(nowFn()), SCHEDULED_JOB_OVERDUE_GRACE_MS);
      },
      timeoutMs
    );

    reportSchedDurationMs = repSchedRes.durationMs;
    if (!repSchedRes.ok) {
      reportSchedStatus = 'unhealthy';
      reportSchedLastCheckedAt = new Date(nowFn()).toISOString();
      reportSchedSource = 'live_check';
      reportSchedErrorSummary = sanitizeDiagnosticErrorSummary(
        repSchedRes.error,
        'Scheduled reports diagnostic query failed.'
      );
    } else {
      reportSchedSnapshot = repSchedRes.value;
      const sanitizedLastErr = reportSchedSnapshot.lastErrorSummary
        ? sanitizeDiagnosticErrorSummary(reportSchedSnapshot.lastErrorSummary)
        : null;
      reportSchedSnapshot = {
        ...reportSchedSnapshot,
        lastErrorSummary: sanitizedLastErr,
      };

      if (reportSchedSnapshot.activeSchedules === 0 && !hasWorkerCronSecret) {
        reportSchedStatus = 'not_configured';
        reportSchedLastCheckedAt = checkStartedAtIso;
        reportSchedSource = 'configuration_only';
        reportSchedDetails = 'No active scheduled reports or worker cron secret configured.';
      } else if (reportSchedSnapshot.activeSchedules > 0 && !hasWorkerCronSecret) {
        reportSchedStatus = 'degraded';
        reportSchedLastCheckedAt = checkStartedAtIso;
        reportSchedSource = 'live_check';
        reportSchedErrorSummary = `${reportSchedSnapshot.activeSchedules} active report schedule(s) found, but WORKER_CRON_SECRET is not configured.`;
      } else if (!parsedHeartbeat || !parsedHeartbeat.lastTickCompletedAt) {
        reportSchedStatus = reportSchedSnapshot.activeSchedules > 0 ? 'degraded' : 'unknown';
        reportSchedLastCheckedAt = null;
        reportSchedSource = 'unverified';
        reportSchedErrorSummary =
          reportSchedSnapshot.activeSchedules > 0
            ? 'Scheduler inactivity detected: active report schedules exist with no recorded worker tick.'
            : null;
        reportSchedDetails = 'No scheduled worker tick execution has been recorded yet.';
      } else if (automationWorkerStatus === 'stale') {
        reportSchedStatus = 'degraded';
        reportSchedLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        reportSchedSource = 'recorded_heartbeat';
        reportSchedErrorSummary = 'Report scheduler worker heartbeat is stale (inactivity detected).';
      } else if (reportSchedSnapshot.failingSchedules > 0) {
        reportSchedStatus = 'degraded';
        reportSchedLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        reportSchedSource = 'live_check';
        reportSchedErrorSummary = sanitizedLastErr
          ? `${reportSchedSnapshot.failingSchedules} report schedule(s) have repeated failures: ${sanitizedLastErr}`
          : `${reportSchedSnapshot.failingSchedules} report schedule(s) have repeated consecutive failures.`;
      } else if (reportSchedSnapshot.staleRunningExecutions > 0) {
        reportSchedStatus = 'degraded';
        reportSchedLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        reportSchedSource = 'live_check';
        reportSchedErrorSummary = `${reportSchedSnapshot.staleRunningExecutions} stale running report execution(s) awaiting recovery.`;
      } else if (reportSchedSnapshot.overdueSchedules > 0) {
        reportSchedStatus = 'degraded';
        reportSchedLastCheckedAt = parsedHeartbeat.lastTickCompletedAt;
        reportSchedSource = 'recorded_heartbeat';
        reportSchedErrorSummary = `${reportSchedSnapshot.overdueSchedules} active report schedule(s) are overdue past grace threshold.`;
      } else {
        reportSchedStatus = 'healthy';
        reportSchedLastCheckedAt =
          reportSchedSnapshot.lastSuccessfulExecutionAt || parsedHeartbeat.lastTickCompletedAt;
        reportSchedSource = 'recorded_heartbeat';
        reportSchedDetails = `${reportSchedSnapshot.activeSchedules} active report schedule(s), 0 overdue, 0 repeated failures.`;
      }
    }
  }

  // 7. Optional External Platform Integrations (never fake healthy from config!)
  // 7a. Google Gemini AI
  const hasGeminiKey = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim());
  const geminiModel = (env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  let aiCompStatus: DiagnosticComponentStatus = hasGeminiKey ? 'unknown' : 'not_configured';
  let aiLegacyStatus: SystemHealthStatus['checks']['aiProvider']['status'] = hasGeminiKey
    ? 'configured_not_verified'
    : 'not_configured';
  let aiLatencyMs: number | null = null;
  let aiLastCheckedAt: string | null = null;
  let aiErrorSummary: string | null = null;
  let aiDetails = hasGeminiKey
    ? 'GEMINI_API_KEY is configured; live API reachability not probed automatically.'
    : 'GEMINI_API_KEY is not configured.';
  let aiSource: DiagnosticComponentResult['source'] = 'configuration_only';

  if (hasGeminiKey && options.probes?.aiProvider) {
    const aiRes = await runBoundedDiagnosticCheck(
      'Gemini AI provider probe',
      async () => options.probes!.aiProvider!(),
      timeoutMs
    );
    aiLastCheckedAt = new Date(nowFn()).toISOString();
    aiSource = 'live_check';
    if (!aiRes.ok) {
      aiCompStatus = 'unhealthy';
      aiLegacyStatus = 'unreachable';
      aiLatencyMs = aiRes.durationMs;
      aiErrorSummary = sanitizeDiagnosticErrorSummary(aiRes.error, 'Gemini AI provider probe failed.');
    } else {
      aiCompStatus = aiRes.value.status;
      aiLegacyStatus = aiCompStatus === 'unknown' ? 'configured_not_verified' : (aiCompStatus as any);
      aiLatencyMs = aiRes.value.responseTimeMs ?? aiRes.durationMs;
      aiErrorSummary = aiRes.value.errorSummary
        ? sanitizeDiagnosticErrorSummary(aiRes.value.errorSummary)
        : null;
      if (aiRes.value.details) aiDetails = aiRes.value.details;
    }
  }

  // 7b. Cloudflare R2 Object Storage
  const r2Account = Boolean(env.R2_ACCOUNT_ID && env.R2_ACCOUNT_ID.trim());
  const r2Access = Boolean(env.R2_ACCESS_KEY_ID && env.R2_ACCESS_KEY_ID.trim());
  const r2Secret = Boolean(env.R2_SECRET_ACCESS_KEY && env.R2_SECRET_ACCESS_KEY.trim());
  const r2Bucket = Boolean(
    (env.CLOUDFLARE_R2_BUCKET_NAME || env.R2_BUCKET_NAME || '').trim()
  );
  const hasAnyStorageConfig = r2Account || r2Access || r2Secret || r2Bucket;
  const hasCompleteStorageConfig = r2Account && r2Access && r2Secret && r2Bucket;

  let storageCompStatus: DiagnosticComponentStatus = !hasAnyStorageConfig
    ? 'not_configured'
    : !hasCompleteStorageConfig
      ? 'degraded'
      : 'unknown';
  let storageLegacyStatus: NonNullable<SystemHealthStatus['checks']['storageService']>['status'] =
    !hasAnyStorageConfig
      ? 'not_configured'
      : 'configured_not_verified';
  let storageVerified = false;
  let storageLatencyMs: number | null = null;
  let storageLastCheckedAt: string | null = !hasAnyStorageConfig
    ? null
    : !hasCompleteStorageConfig
      ? checkStartedAtIso
      : null;
  let storageErrorSummary: string | null =
    hasAnyStorageConfig && !hasCompleteStorageConfig
      ? 'Incomplete Cloudflare R2 credentials or bucket configuration.'
      : null;
  let storageDetails = !hasAnyStorageConfig
    ? 'Cloudflare R2 storage is not configured.'
    : !hasCompleteStorageConfig
      ? 'Partial R2 configuration detected.'
      : 'R2 credentials configured; live bucket connectivity not verified without probe.';
  let storageSource: DiagnosticComponentResult['source'] = 'configuration_only';

  if (hasCompleteStorageConfig && options.probes?.storage) {
    const stRes = await runBoundedDiagnosticCheck(
      'Object storage probe',
      async () => options.probes!.storage!(),
      timeoutMs
    );
    storageLastCheckedAt = new Date(nowFn()).toISOString();
    storageSource = 'live_check';
    if (!stRes.ok) {
      storageCompStatus = 'unhealthy';
      storageLegacyStatus = 'unhealthy';
      storageLatencyMs = stRes.durationMs;
      storageErrorSummary = sanitizeDiagnosticErrorSummary(stRes.error, 'Object storage probe failed.');
    } else {
      storageCompStatus = stRes.value.status;
      storageVerified = storageCompStatus === 'healthy';
      storageLegacyStatus = storageCompStatus === 'unknown' ? 'configured_not_verified' : (storageCompStatus as any);
      storageLatencyMs = stRes.value.responseTimeMs ?? stRes.durationMs;
      storageErrorSummary = stRes.value.errorSummary
        ? sanitizeDiagnosticErrorSummary(stRes.value.errorSummary)
        : null;
      if (stRes.value.details) storageDetails = stRes.value.details;
    }
  }

  // 7c. Meta WhatsApp Cloud API
  const hasWaToken = Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_ACCESS_TOKEN.trim());
  const hasWaPhone = Boolean(env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_PHONE_NUMBER_ID.trim());
  const hasWaWebhook = Boolean(
    env.WHATSAPP_WEBHOOK_VERIFY_TOKEN && env.WHATSAPP_WEBHOOK_VERIFY_TOKEN.trim()
  );
  const hasAnyWa = hasWaToken || hasWaPhone;
  const hasCompleteWa = hasWaToken && hasWaPhone;

  let waCompStatus: DiagnosticComponentStatus = !hasAnyWa
    ? 'not_configured'
    : !hasCompleteWa
      ? 'degraded'
      : 'unknown';
  let waLegacyStatus: SystemHealthStatus['checks']['whatsappGateway']['status'] = !hasAnyWa
    ? 'not_configured'
    : 'configured_not_verified';
  let waLatencyMs: number | null = null;
  let waLastCheckedAt: string | null = !hasAnyWa
    ? null
    : !hasCompleteWa
      ? checkStartedAtIso
      : null;
  let waErrorSummary: string | null =
    hasAnyWa && !hasCompleteWa ? 'Incomplete WhatsApp Cloud API credentials.' : null;
  let waDetails = !hasAnyWa
    ? 'Meta WhatsApp Cloud API credentials are not configured.'
    : !hasCompleteWa
      ? 'Partial WhatsApp configuration detected.'
      : 'WhatsApp credentials configured; live Graph API reachability not verified.';
  let waSource: DiagnosticComponentResult['source'] = 'configuration_only';

  if (hasCompleteWa && options.probes?.whatsapp) {
    const waRes = await runBoundedDiagnosticCheck(
      'WhatsApp Gateway probe',
      async () => options.probes!.whatsapp!(),
      timeoutMs
    );
    waLastCheckedAt = new Date(nowFn()).toISOString();
    waSource = 'live_check';
    if (!waRes.ok) {
      waCompStatus = 'unhealthy';
      waLegacyStatus = 'unhealthy';
      waLatencyMs = waRes.durationMs;
      waErrorSummary = sanitizeDiagnosticErrorSummary(waRes.error, 'WhatsApp API probe failed.');
    } else {
      waCompStatus = waRes.value.status;
      waLegacyStatus = waCompStatus === 'unknown' ? 'configured_not_verified' : (waCompStatus as any);
      waLatencyMs = waRes.value.responseTimeMs ?? waRes.durationMs;
      waErrorSummary = waRes.value.errorSummary
        ? sanitizeDiagnosticErrorSummary(waRes.value.errorSummary)
        : null;
      if (waRes.value.details) waDetails = waRes.value.details;
    }
  }

  // 7d. Payment Gateways (Razorpay + Stripe)
  const rzpKeyId = (env.RAZORPAY_KEY_ID || '').trim();
  const rzpSecret = (env.RAZORPAY_KEY_SECRET || '').trim();
  const rzpWebhook = Boolean(env.RAZORPAY_WEBHOOK_SECRET && env.RAZORPAY_WEBHOOK_SECRET.trim());
  const rzpAny = Boolean(rzpKeyId || rzpSecret);
  const rzpComplete = Boolean(rzpKeyId && rzpSecret);
  const rzpIsLive = rzpKeyId.startsWith('rzp_live_') && Boolean(rzpSecret);

  let rzpCompStatus: DiagnosticComponentStatus = !rzpAny
    ? 'not_configured'
    : !rzpComplete
      ? 'degraded'
      : 'unknown';
  let rzpLatencyMs: number | null = null;
  let rzpLastCheckedAt: string | null = !rzpAny
    ? null
    : !rzpComplete
      ? checkStartedAtIso
      : null;
  let rzpErrorSummary: string | null =
    rzpAny && !rzpComplete ? 'Incomplete Razorpay API key pair.' : null;
  let rzpDetails = !rzpAny
    ? 'Razorpay payment gateway is not configured.'
    : !rzpComplete
      ? 'Razorpay key ID or secret is missing.'
      : rzpIsLive
        ? 'Razorpay live credentials configured; gateway reachability not probed.'
        : 'Razorpay sandbox credentials configured; gateway reachability not probed.';
  let rzpSource: DiagnosticComponentResult['source'] = 'configuration_only';

  if (rzpComplete && options.probes?.razorpay) {
    const rzpRes = await runBoundedDiagnosticCheck(
      'Razorpay API probe',
      async () => options.probes!.razorpay!(),
      timeoutMs
    );
    rzpLastCheckedAt = new Date(nowFn()).toISOString();
    rzpSource = 'live_check';
    if (!rzpRes.ok) {
      rzpCompStatus = 'unhealthy';
      rzpLatencyMs = rzpRes.durationMs;
      rzpErrorSummary = sanitizeDiagnosticErrorSummary(rzpRes.error, 'Razorpay probe failed.');
    } else {
      rzpCompStatus = rzpRes.value.status;
      rzpLatencyMs = rzpRes.value.responseTimeMs ?? rzpRes.durationMs;
      rzpErrorSummary = rzpRes.value.errorSummary
        ? sanitizeDiagnosticErrorSummary(rzpRes.value.errorSummary)
        : null;
      if (rzpRes.value.details) rzpDetails = rzpRes.value.details;
    }
  }

  const stripeKey = (env.STRIPE_SECRET_KEY || '').trim();
  const stripeConfigured = Boolean(stripeKey);
  const stripeIsLive = Boolean(stripeKey && !stripeKey.includes('sandbox'));
  const stripeCompStatus: DiagnosticComponentStatus = stripeConfigured
    ? 'degraded'
    : 'not_configured';

  const razorpayConfig = {
    configured: Boolean(rzpKeyId),
    isLiveMode: rzpIsLive,
    webhookConfigured: rzpWebhook,
    status: rzpCompStatus,
  };

  const stripeConfig = {
    configured: stripeConfigured,
    isLiveMode: stripeIsLive,
    status: stripeCompStatus,
  };

  // Assemble structured diagnostic components list
  const components: DiagnosticComponentResult[] = [
    {
      id: 'backend_api',
      name: 'Backend / API Runtime',
      category: 'core',
      status: serverStatus,
      required: true,
      lastCheckedAt: checkStartedAtIso,
      responseTimeMs: eventLoopLagMs,
      errorSummary: serverErrorSummary,
      details:
        serverStatus === 'healthy'
          ? `Node ${deployment.nodeVersion} responding normally.`
          : serverErrorSummary || 'Backend API runtime degraded.',
      source: 'live_check',
      metrics: [
        { label: 'Environment', value: deployment.environment },
        { label: 'Version', value: deployment.version },
        { label: 'Heap Used', value: `${memoryUsageMb} MB` },
        { label: 'Process Uptime', value: `${liveness.uptimeSeconds}s` },
      ],
    },
    {
      id: 'database_connectivity',
      name: 'Database Connectivity',
      category: 'core',
      status: dbStatus,
      required: true,
      lastCheckedAt: checkStartedAtIso,
      responseTimeMs: dbLatencyMs,
      errorSummary: dbErrorSummary,
      details:
        dbStatus === 'healthy'
          ? 'PostgreSQL / SQL connection ping succeeded.'
          : dbErrorSummary || 'Database ping failed.',
      source: 'live_check',
      metrics: [
        { label: 'Active Pool', value: String(poolStats.totalCount) },
        { label: 'Idle Sockets', value: String(poolStats.idleCount) },
        { label: 'Waiting Requests', value: String(poolStats.waitingCount) },
      ],
    },
    {
      id: 'database_readiness',
      name: 'Database Query Readiness',
      category: 'core',
      status: dbReadinessStatus,
      required: true,
      lastCheckedAt: checkStartedAtIso,
      responseTimeMs: dbReadinessLatencyMs,
      errorSummary: dbReadinessErrorSummary,
      details:
        dbReadinessStatus === 'healthy'
          ? 'Core relational schema tables and read query verified.'
          : dbReadinessErrorSummary || 'Schema readiness check failed.',
      source: 'live_check',
      metrics: [
        { label: 'Schema Tables', value: dbReadinessStatus === 'healthy' ? 'Verified' : 'Failed' },
      ],
    },
    {
      id: 'authentication_service',
      name: 'Authentication Service',
      category: 'core',
      status: authStatus,
      required: true,
      lastCheckedAt: authLastCheckedAt,
      responseTimeMs: authLatencyMs,
      errorSummary: authErrorSummary,
      details: authDetails || (authErrorSummary ?? 'Authentication verification check.'),
      source: authSource,
      metrics: [
        { label: 'Provider', value: 'Firebase Authentication' },
        { label: 'Mode', value: authMode },
      ],
    },
    {
      id: 'background_workers',
      name: 'Background Worker Queue',
      category: 'execution',
      status: workerComponentStatus,
      required: false,
      lastCheckedAt: workerLastCheckedAt,
      responseTimeMs: workerDurationMs,
      errorSummary: workerErrorSummary,
      details: workerDetails || (workerErrorSummary ?? 'Background automation worker status.'),
      source: workerSource,
      metrics: [
        { label: 'Worker State', value: automationWorkerStatus },
        { label: 'Queued Jobs', value: String(pendingJobs) },
        { label: 'Dead Letter Queue', value: String(deadLetterJobs) },
      ],
    },
    {
      id: 'scheduled_jobs',
      name: 'Scheduled Job Execution',
      category: 'execution',
      status: scheduledStatus,
      required: false,
      lastCheckedAt: scheduledLastCheckedAt,
      responseTimeMs: scheduledDurationMs,
      errorSummary: scheduledErrorSummary,
      details: scheduledDetails || (scheduledErrorSummary ?? 'Scheduled automation evaluation status.'),
      source: scheduledSource,
      metrics: [
        { label: 'Active Schedules', value: String(activeSchedules) },
        { label: 'Overdue Schedules', value: String(overdueSchedules) },
      ],
    },
    {
      id: 'scheduled_reports',
      name: 'Scheduled Reports Worker',
      category: 'execution',
      status: reportSchedStatus,
      required: false,
      lastCheckedAt: reportSchedLastCheckedAt,
      responseTimeMs: reportSchedDurationMs,
      errorSummary: reportSchedErrorSummary,
      details: reportSchedDetails || (reportSchedErrorSummary ?? 'Scheduled business reports worker status.'),
      source: reportSchedSource,
      metrics: [
        { label: 'Active Schedules', value: String(reportSchedSnapshot.activeSchedules) },
        { label: 'Overdue Schedules', value: String(reportSchedSnapshot.overdueSchedules) },
        { label: 'Repeated Failures', value: String(reportSchedSnapshot.failingSchedules) },
        { label: 'Stale Executions', value: String(reportSchedSnapshot.staleRunningExecutions) },
        {
          label: 'Last Success',
          value: reportSchedSnapshot.lastSuccessfulExecutionAt ?? 'None recorded',
        },
      ],
    },
    {
      id: 'ai_provider',
      name: 'Google Gemini AI',
      category: 'integration',
      status: aiCompStatus,
      required: false,
      lastCheckedAt: aiLastCheckedAt,
      responseTimeMs: aiLatencyMs,
      errorSummary: aiErrorSummary,
      details: aiDetails,
      source: aiSource,
      metrics: [
        { label: 'Provider', value: 'Google Gemini' },
        { label: 'Model', value: geminiModel },
      ],
    },
    {
      id: 'storage_service',
      name: 'Cloudflare R2 Storage',
      category: 'integration',
      status: storageCompStatus,
      required: false,
      lastCheckedAt: storageLastCheckedAt,
      responseTimeMs: storageLatencyMs,
      errorSummary: storageErrorSummary,
      details: storageDetails,
      source: storageSource,
      metrics: [
        { label: 'Provider', value: 'Cloudflare R2 Object Storage' },
        { label: 'Bucket Configured', value: r2Bucket ? 'Yes' : 'No' },
      ],
    },
    {
      id: 'whatsapp_gateway',
      name: 'WhatsApp Cloud Gateway',
      category: 'integration',
      status: waCompStatus,
      required: false,
      lastCheckedAt: waLastCheckedAt,
      responseTimeMs: waLatencyMs,
      errorSummary: waErrorSummary,
      details: waDetails,
      source: waSource,
      metrics: [
        { label: 'Provider', value: 'Meta WhatsApp Cloud API v21.0' },
        { label: 'Webhook Token', value: hasWaWebhook ? 'Configured' : 'Not Configured' },
      ],
    },
    {
      id: 'payment_gateway_razorpay',
      name: 'Razorpay Payment Gateway',
      category: 'integration',
      status: rzpCompStatus,
      required: false,
      lastCheckedAt: rzpLastCheckedAt,
      responseTimeMs: rzpLatencyMs,
      errorSummary: rzpErrorSummary,
      details: rzpDetails,
      source: rzpSource,
      metrics: [
        { label: 'API Key Configured', value: razorpayConfig.configured ? 'Yes' : 'No' },
        { label: 'Mode', value: razorpayConfig.isLiveMode ? 'Live' : 'Sandbox / Non-Live' },
        { label: 'Webhook Secret', value: razorpayConfig.webhookConfigured ? 'Configured' : 'No' },
      ],
    },
    {
      id: 'payment_gateway_stripe',
      name: 'Stripe Payment Adapter',
      category: 'integration',
      status: stripeCompStatus,
      required: false,
      lastCheckedAt: null,
      responseTimeMs: null,
      errorSummary: stripeConfigured
        ? 'Stripe secret key is present, but Stripe adapter is not implemented in this release.'
        : null,
      details: stripeConfigured
        ? 'Stripe adapter inactive / not implemented.'
        : 'Stripe is not configured.',
      source: 'configuration_only',
      metrics: [
        { label: 'Adapter Support', value: 'Not Implemented' },
        { label: 'Key Present', value: stripeConfigured ? 'Yes' : 'No' },
      ],
    },
  ];

  const overallSummary = computeOverallDiagnosticStatus(components, { isStale: false });

  const requiredChecksPassed =
    serverStatus !== 'unhealthy' &&
    dbStatus !== 'unhealthy' &&
    dbReadinessStatus === 'healthy' &&
    authStatus !== 'unhealthy';

  const readinessReason = requiredChecksPassed
    ? 'Backend runtime, database connectivity, and query readiness checks passed.'
    : [
        serverStatus === 'unhealthy' ? 'Backend API unavailable' : null,
        dbStatus === 'unhealthy' ? 'Database connectivity failed' : null,
        dbReadinessStatus !== 'healthy' ? 'Database query readiness failed' : null,
        authStatus === 'unhealthy' ? 'Authentication service unavailable' : null,
      ]
        .filter(Boolean)
        .join('; ');

  const readiness: SystemReadinessStatus = {
    ready: requiredChecksPassed,
    status: requiredChecksPassed ? 'ready' : 'not_ready',
    reason: readinessReason,
    checkedAt: checkStartedAtIso,
    requiredChecksPassed,
  };

  const derivedAlerts: OperationalAlertRecord[] = [...getActiveOperationalAlerts()];
  const hasAlertId = (id: string) => derivedAlerts.some((a) => a.id === id);

  if (automationWorkerStatus === 'stale' && !hasAlertId('worker-heartbeat-stale')) {
    derivedAlerts.push({
      id: 'worker-heartbeat-stale',
      category: 'worker_failure',
      severity: 'warning',
      count: 1,
      firstSeenAt: checkStartedAtIso,
      lastSeenAt: checkStartedAtIso,
      summary: workerErrorSummary || 'Scheduled worker heartbeat is stale or last tick failed.',
      remediation:
        'Check scheduled GitHub Actions / cron trigger logs for POST /api/internal/worker/tick and inspect dead-letter jobs.',
    });
  }

  if (reportSchedSnapshot.failingSchedules > 0 && !hasAlertId('scheduled-reports-failing')) {
    derivedAlerts.push({
      id: 'scheduled-reports-failing',
      category: 'worker_failure',
      severity: 'warning',
      count: reportSchedSnapshot.failingSchedules,
      firstSeenAt: reportSchedSnapshot.lastFailedExecutionAt || checkStartedAtIso,
      lastSeenAt: reportSchedSnapshot.lastFailedExecutionAt || checkStartedAtIso,
      summary:
        reportSchedErrorSummary ||
        `${reportSchedSnapshot.failingSchedules} scheduled report(s) have consecutive failures.`,
      remediation:
        'Inspect failed report execution summaries in Super Admin diagnostics and verify tenant data & worker cron execution.',
    });
  }

  return {
    status: overallSummary.status,
    timestamp: checkStartedAtIso,
    uptimeSeconds: liveness.uptimeSeconds,
    environment: deployment.environment,
    version: deployment.version,
    liveness,
    readiness,
    overallSummary,
    cache: {
      cached: false,
      stale: false,
      throttled: false,
      checkedAt: checkStartedAtIso,
      ageMs: 0,
      ttlMs: HEALTH_CACHE_TTL_MS,
      staleAfterMs: HEALTH_CACHE_STALE_AFTER_MS,
      refreshCooldownRemainingMs: 0,
      refreshError: null,
    },
    deployment,
    components,
    operationalAlerts: derivedAlerts,
    checks: {
      database: {
        status: dbStatus === 'healthy' && dbReadinessStatus !== 'healthy' ? 'unhealthy' : dbStatus,
        responseTimeMs: dbLatencyMs,
        readinessStatus: dbReadinessStatus,
        errorSummary: dbReadinessErrorSummary || dbErrorSummary,
        pool: poolStats,
      },
      server: {
        status: serverStatus,
        memoryUsageMb,
        activeConnections: poolStats.totalCount,
        eventLoopLagMs,
      },
      authentication: {
        status: authStatus,
        provider: 'Firebase Authentication',
        mode: authMode,
        responseTimeMs: authLatencyMs,
        lastCheckedAt: authLastCheckedAt,
        errorSummary: authErrorSummary,
      },
      aiProvider: {
        status: aiLegacyStatus,
        provider: 'Google Gemini',
        model: geminiModel,
        lastVerifiedAt: aiLastCheckedAt,
        latencyMs: aiLatencyMs,
      },
      storageService: {
        status: storageLegacyStatus,
        provider: 'Cloudflare R2 Object Storage',
        verified: storageVerified,
      },
      whatsappGateway: {
        status: waLegacyStatus,
        provider: 'Meta WhatsApp Cloud API v21.0',
        webhookConfigured: hasWaWebhook,
      },
      paymentGateway: {
        razorpay: razorpayConfig,
        stripe: stripeConfig,
      },
      backgroundWorkers: {
        automationWorker: automationWorkerStatus,
        pendingJobs,
        deadLetterJobs,
        lastHeartbeatAt,
        ...(workerQueueCheckError ? { error: workerQueueCheckError } : {}),
      },
      scheduledJobs: {
        status: scheduledStatus,
        activeSchedules,
        overdueSchedules,
        lastTickCompletedAt: parsedHeartbeat?.lastTickCompletedAt ?? null,
        errorSummary: scheduledErrorSummary,
      },
      scheduledReports: {
        status: reportSchedStatus,
        activeSchedules: reportSchedSnapshot.activeSchedules,
        overdueSchedules: reportSchedSnapshot.overdueSchedules,
        failingSchedules: reportSchedSnapshot.failingSchedules,
        staleRunningExecutions: reportSchedSnapshot.staleRunningExecutions,
        lastSuccessfulExecutionAt: reportSchedSnapshot.lastSuccessfulExecutionAt,
        lastFailedExecutionAt: reportSchedSnapshot.lastFailedExecutionAt,
        lastTickCompletedAt: parsedHeartbeat?.lastTickCompletedAt ?? null,
        errorSummary: reportSchedErrorSummary,
      },
    },
  };
}

/**
 * Strips detailed internal diagnostics & sensitive operational metadata for unauthenticated /readyz probes.
 * Preserves backward-compatible liveness/readiness/database/worker structure without leaking internal details.
 */
export function buildPublicReadinessPayload(health: SystemHealthStatus) {
  const isReady = Boolean(health.readiness?.ready ?? health.checks.database.status === 'healthy');
  const activeAlerts = Array.isArray(health.operationalAlerts) ? health.operationalAlerts : [];
  const criticalCount = activeAlerts.filter((a) => a.severity === 'critical').length;
  return {
    status: health.status,
    timestamp: health.timestamp,
    uptimeSeconds: health.uptimeSeconds,
    environment: health.environment,
    liveness: health.liveness,
    readiness: health.readiness,
    alerts: {
      activeCount: activeAlerts.length,
      criticalCount,
    },
    checks: {
      database: {
        status: health.checks.database.status,
        readinessStatus: health.checks.database.readinessStatus,
        responseTimeMs: health.checks.database.responseTimeMs,
        pool: health.checks.database.pool,
      },
      server: {
        status: health.checks.server.status,
        activeConnections: health.checks.server.activeConnections,
      },
      backgroundWorkers: {
        automationWorker: health.checks.backgroundWorkers.automationWorker,
        pendingJobs: health.checks.backgroundWorkers.pendingJobs,
        deadLetterJobs: health.checks.backgroundWorkers.deadLetterJobs,
        lastHeartbeatAt: health.checks.backgroundWorkers.lastHeartbeatAt ?? null,
      },
    },
    ...(isReady ? {} : { error: 'Required dependencies are not ready.' }),
  };
}

// ============================================================================
// BOUNDED DIAGNOSTICS CACHE, COOLDOWN & STALENESS ENFORCEMENT
// ============================================================================

interface CachedDiagnosticsEntry {
  snapshot: SystemHealthStatus;
  cachedAtMs: number;
  lastRefreshError: string | null;
}

let cachedDiagnostics: CachedDiagnosticsEntry | null = null;
let inFlightCacheRefresh: Promise<SystemHealthStatus> | null = null;

export function resetHealthDiagnosticsCacheForTesting(): void {
  if (process.env.NODE_ENV !== 'test') return;
  cachedDiagnostics = null;
  inFlightCacheRefresh = null;
}

export function setHealthDiagnosticsCacheForTesting(
  snapshot: SystemHealthStatus | null,
  cachedAtMs?: number,
  lastRefreshError: string | null = null
): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setHealthDiagnosticsCacheForTesting can only run in NODE_ENV=test');
  }
  if (!snapshot) {
    cachedDiagnostics = null;
    return;
  }
  cachedDiagnostics = {
    snapshot,
    cachedAtMs: cachedAtMs ?? Date.now(),
    lastRefreshError,
  };
}

export function applyDiagnosticSnapshotFreshness(
  snapshot: SystemHealthStatus,
  options: {
    nowMs: number;
    cached: boolean;
    throttled?: boolean;
    ttlMs: number;
    staleAfterMs: number;
    cooldownMs: number;
    refreshError?: string | null;
  }
): SystemHealthStatus {
  const checkedMs = Date.parse(snapshot.timestamp);
  const ageMs = Number.isFinite(checkedMs) ? Math.max(0, options.nowMs - checkedMs) : 0;
  const isStale = Boolean(options.refreshError) || ageMs > options.staleAfterMs;
  const cooldownRemaining = options.cached
    ? Math.max(0, options.cooldownMs - ageMs)
    : options.cooldownMs;

  const freshness = evaluateHealthFreshness(
    {
      ...snapshot,
      cache: {
        cached: options.cached,
        stale: isStale,
        throttled: Boolean(options.throttled),
        checkedAt: snapshot.timestamp,
        ageMs,
        ttlMs: options.ttlMs,
        staleAfterMs: options.staleAfterMs,
        refreshCooldownRemainingMs: cooldownRemaining,
        refreshError: options.refreshError ?? null,
      },
    },
    options.nowMs,
    options.staleAfterMs
  );

  return {
    ...snapshot,
    status: freshness.effectiveStatus,
    overallSummary: freshness.summary,
    cache: {
      cached: options.cached,
      stale: freshness.isStale,
      throttled: Boolean(options.throttled),
      checkedAt: snapshot.timestamp,
      ageMs,
      ttlMs: options.ttlMs,
      staleAfterMs: options.staleAfterMs,
      refreshCooldownRemainingMs: cooldownRemaining,
      refreshError: options.refreshError ?? null,
    },
  };
}

export interface SuperAdminDiagnosticsExecutionOptions {
  forceRefresh?: boolean;
  ttlMs?: number;
  staleAfterMs?: number;
  cooldownMs?: number;
  nowFn?: () => number;
  runner?: () => Promise<SystemHealthStatus>;
}

export async function getSuperAdminHealthDiagnostics(
  options: SuperAdminDiagnosticsExecutionOptions = {}
): Promise<SystemHealthStatus> {
  const nowFn = options.nowFn || Date.now;
  const nowMs = nowFn();
  const ttlMs = options.ttlMs ?? HEALTH_CACHE_TTL_MS;
  const staleAfterMs = options.staleAfterMs ?? HEALTH_CACHE_STALE_AFTER_MS;
  const cooldownMs = options.cooldownMs ?? HEALTH_REFRESH_COOLDOWN_MS;
  const forceRefresh = Boolean(options.forceRefresh);
  const runner = options.runner || (() => runSystemHealthDiagnostics({ nowFn }));

  if (cachedDiagnostics) {
    const ageMs = Math.max(0, nowMs - cachedDiagnostics.cachedAtMs);

    if (forceRefresh && ageMs < cooldownMs) {
      return applyDiagnosticSnapshotFreshness(cachedDiagnostics.snapshot, {
        nowMs,
        cached: true,
        throttled: true,
        ttlMs,
        staleAfterMs,
        cooldownMs,
        refreshError: cachedDiagnostics.lastRefreshError,
      });
    }

    if (!forceRefresh && ageMs < ttlMs && !cachedDiagnostics.lastRefreshError) {
      return applyDiagnosticSnapshotFreshness(cachedDiagnostics.snapshot, {
        nowMs,
        cached: true,
        throttled: false,
        ttlMs,
        staleAfterMs,
        cooldownMs,
        refreshError: null,
      });
    }
  }

  if (inFlightCacheRefresh) {
    return inFlightCacheRefresh;
  }

  let runPromise: Promise<SystemHealthStatus> | null = null;
  runPromise = (async () => {
    try {
      const fresh = await runner();
      const finishedMs = nowFn();
      cachedDiagnostics = {
        snapshot: fresh,
        cachedAtMs: finishedMs,
        lastRefreshError: null,
      };
      return applyDiagnosticSnapshotFreshness(fresh, {
        nowMs: finishedMs,
        cached: false,
        throttled: false,
        ttlMs,
        staleAfterMs,
        cooldownMs,
        refreshError: null,
      });
    } catch (err) {
      const safeErr = sanitizeDiagnosticErrorSummary(
        err,
        'Diagnostics refresh failed unexpectedly.'
      );
      if (cachedDiagnostics) {
        cachedDiagnostics.lastRefreshError = safeErr;
      }
      throw new AppSecurityError(503, 'DIAGNOSTICS_REFRESH_FAILED', safeErr);
    } finally {
      if (inFlightCacheRefresh === runPromise) {
        inFlightCacheRefresh = null;
      }
    }
  })();

  inFlightCacheRefresh = runPromise;
  return runPromise;
}
