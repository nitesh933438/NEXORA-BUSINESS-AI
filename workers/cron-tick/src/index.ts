/**
 * NEXORA BUSINESS AI — Cloudflare Cron Worker
 *
 * Executes every 15 minutes via Cloudflare Workers Cron Triggers (`*\/15 * * * *`)
 * and triggers the authenticated backend endpoint POST /api/internal/worker/tick.
 *
 * Public HTTP requests are unconditionally denied so the Worker exposes no public
 * HTTP surface. All credentials are read strictly from Worker bindings (`env`).
 */

export interface WorkerEnv {
  /** Non-secret HTTPS origin for the NEXORA backend (e.g. https://nexora-api.onrender.com). */
  PRODUCTION_BACKEND_URL?: string;
  /** Encrypted Cloudflare Worker secret matching Render's WORKER_CRON_SECRET. */
  WORKER_CRON_SECRET?: string;
}

export interface WorkerScheduledController {
  cron: string;
  scheduledTime: number;
  noRetry?: () => void;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export const WORKER_TICK_PATH = '/api/internal/worker/tick' as const;
export const WORKER_TICK_TIMEOUT_MS = 60_000 as const;

interface SanitizedTickResponse {
  status?: unknown;
  code?: unknown;
  durationMs?: unknown;
  staleRecovery?: {
    recoveredCount?: unknown;
    deadLetteredCount?: unknown;
  };
  scheduleEvaluation?: {
    evaluatedCount?: unknown;
    enqueuedCount?: unknown;
    duplicateSkippedCount?: unknown;
  };
  queue?: {
    claimedCount?: unknown;
    completedCount?: unknown;
    retriedCount?: unknown;
    deadLetteredCount?: unknown;
    failedCount?: unknown;
  };
}

function validateConfig(env: WorkerEnv | undefined): {
  endpoint: string;
  secret: string;
} {
  const rawBaseUrl =
    typeof env?.PRODUCTION_BACKEND_URL === 'string' ? env.PRODUCTION_BACKEND_URL.trim() : '';
  const secret =
    typeof env?.WORKER_CRON_SECRET === 'string' ? env.WORKER_CRON_SECRET.trim() : '';

  if (!rawBaseUrl) {
    throw new Error('WORKER_CONFIG_ERROR: PRODUCTION_BACKEND_URL is missing or empty.');
  }
  if (!secret) {
    throw new Error('WORKER_CONFIG_ERROR: WORKER_CRON_SECRET is missing or empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error('WORKER_CONFIG_ERROR: PRODUCTION_BACKEND_URL is not a valid URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('WORKER_CONFIG_ERROR: PRODUCTION_BACKEND_URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('WORKER_CONFIG_ERROR: PRODUCTION_BACKEND_URL must not contain credentials.');
  }

  const normalizedOrigin = parsed.origin.replace(/\/+$/, '');
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  const endpoint =
    normalizedPath && normalizedPath !== '/'
      ? `${normalizedOrigin}${normalizedPath}${WORKER_TICK_PATH}`
      : `${normalizedOrigin}${WORKER_TICK_PATH}`;

  return { endpoint, secret };
}

function safeJsonParse(rawText: string): SanitizedTickResponse | null {
  if (!rawText) return null;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as SanitizedTickResponse;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeCode(value: unknown): string {
  if (typeof value !== 'string') return 'UNKNOWN';
  const cleaned = value.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
  return cleaned || 'UNKNOWN';
}

function asNonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

export async function triggerBackendWorkerTick(
  controller: WorkerScheduledController,
  env: WorkerEnv
): Promise<void> {
  const startedAtMs = Date.now();
  const { endpoint, secret } = validateConfig(env);

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(WORKER_TICK_TIMEOUT_MS),
    });
  } catch (err) {
    const durationMs = Math.max(0, Date.now() - startedAtMs);
    const errName = err instanceof Error ? err.name : 'UnknownError';
    const isTimeout = errName === 'TimeoutError' || errName === 'AbortError';
    const failureKind = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR';

    console.error(
      '[NEXORA_CRON_TICK_FAILED]',
      JSON.stringify({
        failureKind,
        errorName: sanitizeCode(errName),
        cron: controller.cron,
        durationMs,
        timeoutMs: WORKER_TICK_TIMEOUT_MS,
      })
    );

    throw new Error(`Worker tick request failed (${failureKind}, durationMs=${durationMs}).`);
  }

  const durationMs = Math.max(0, Date.now() - startedAtMs);
  const rawBody = await response.text().catch(() => '');
  const parsed = safeJsonParse(rawBody);

  if (response.status === 200) {
    console.log(
      '[NEXORA_CRON_TICK_OK]',
      JSON.stringify({
        httpStatus: response.status,
        cron: controller.cron,
        durationMs,
        backendStatus: typeof parsed?.status === 'string' ? sanitizeCode(parsed.status) : 'ok',
        backendDurationMs: asNonNegativeInt(parsed?.durationMs),
        staleRecovered: asNonNegativeInt(parsed?.staleRecovery?.recoveredCount),
        schedulesEvaluated: asNonNegativeInt(parsed?.scheduleEvaluation?.evaluatedCount),
        schedulesEnqueued: asNonNegativeInt(parsed?.scheduleEvaluation?.enqueuedCount),
        jobsClaimed: asNonNegativeInt(parsed?.queue?.claimedCount),
        jobsCompleted: asNonNegativeInt(parsed?.queue?.completedCount),
        jobsFailed: asNonNegativeInt(parsed?.queue?.failedCount),
        jobsDeadLettered: asNonNegativeInt(parsed?.queue?.deadLetteredCount),
      })
    );
    return;
  }

  const responseCode = sanitizeCode(parsed?.code);

  if (response.status === 409 && responseCode === 'WORKER_TICK_IN_PROGRESS') {
    console.log(
      '[NEXORA_CRON_TICK_OVERLAP_SKIPPED]',
      JSON.stringify({
        httpStatus: response.status,
        code: responseCode,
        cron: controller.cron,
        durationMs,
      })
    );
    return;
  }

  console.error(
    '[NEXORA_CRON_TICK_FAILED]',
    JSON.stringify({
      httpStatus: response.status,
      code: responseCode,
      cron: controller.cron,
      durationMs,
    })
  );

  throw new Error(
    `Worker tick endpoint returned HTTP ${response.status} (${responseCode}).`
  );
}

const worker = {
  async scheduled(
    controller: WorkerScheduledController,
    env: WorkerEnv,
    _ctx: WorkerExecutionContext
  ): Promise<void> {
    await triggerBackendWorkerTick(controller, env);
  },

  async fetch(
    _request: Request,
    _env: WorkerEnv,
    _ctx: WorkerExecutionContext
  ): Promise<Response> {
    return new Response('Forbidden', {
      status: 403,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};

export default worker;
