import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { like, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { rateLimitBuckets } from '../db/schema.ts';
import { logSecurityEvent, recordOperationalAlert } from '../lib/securityLogger.ts';

export type RateLimitFailMode = 'closed' | 'degraded_strict';

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  scope: string;
  /**
   * Controls behavior if PostgreSQL rate-limit persistence is temporarily unavailable:
   * - 'closed': rejects with HTTP 503 RATE_LIMIT_BACKEND_UNAVAILABLE so sensitive routes
   *   can never be accessed without rate limiting.
   * - 'degraded_strict': applies a strict, tight local emergency cap (max 25% of normal limit,
   *   capped at 10 requests/window) — NEVER unlimited.
   */
  failMode?: RateLimitFailMode;
  keyGenerator?: (req: Request) => string;
}

export interface RateLimitHitResult {
  count: number;
  resetAtMs: number;
}

export type RateLimitDbExecutor = (params: {
  bucketKey: string;
  scope: string;
  windowMs: number;
  now: Date;
  expiresAt: Date;
}) => Promise<RateLimitHitResult>;

interface EmergencyLocalBucket {
  count: number;
  resetAt: number;
}

const emergencyLocalBuckets = new Map<string, EmergencyLocalBucket>();
const MAX_EMERGENCY_BUCKETS = 2000;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_TEST_PROCESS_NAMESPACE = `p${process.pid}-${crypto.randomBytes(6).toString('hex')}`;

let lastCleanupAtMs = 0;
let activeTestNamespace = DEFAULT_TEST_PROCESS_NAMESPACE;
let testBucketEpoch = 0;
let customTestDbExecutor: RateLimitDbExecutor | null = null;

const SENSITIVE_SCOPE_PATTERNS = [
  /auth/i,
  /org-create/i,
  /account-action/i,
  /deletion/i,
  /export/i,
  /gemini/i,
  /worker-tick/i,
  /super-admin/i,
  /webhook/i,
];

export function resolveRateLimitFailMode(
  scope: string,
  explicitMode?: RateLimitFailMode,
  env: NodeJS.ProcessEnv = process.env
): RateLimitFailMode {
  const globalOverride = (env.RATE_LIMIT_FAIL_MODE || '').trim().toLowerCase();
  if (globalOverride === 'closed') {
    return 'closed';
  }
  if (explicitMode) {
    return explicitMode;
  }
  if (SENSITIVE_SCOPE_PATTERNS.some((pattern) => pattern.test(scope))) {
    return 'closed';
  }
  return 'degraded_strict';
}

function cleanupEmergencyLocalBuckets(now: number): void {
  if (emergencyLocalBuckets.size <= MAX_EMERGENCY_BUCKETS) return;
  for (const [k, v] of emergencyLocalBuckets.entries()) {
    if (now >= v.resetAt) {
      emergencyLocalBuckets.delete(k);
    }
  }
  if (emergencyLocalBuckets.size > MAX_EMERGENCY_BUCKETS) {
    const excess = emergencyLocalBuckets.size - MAX_EMERGENCY_BUCKETS;
    let removed = 0;
    for (const k of emergencyLocalBuckets.keys()) {
      emergencyLocalBuckets.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

/**
 * Atomic PostgreSQL upsert for distributed rate limiting.
 * Uses row-level locking on PRIMARY KEY (bucket_key) so concurrent requests
 * across one or multiple server processes cannot race or bypass maxRequests.
 */
async function defaultPostgresRateLimitExecutor(params: {
  bucketKey: string;
  scope: string;
  windowMs: number;
  now: Date;
  expiresAt: Date;
}): Promise<RateLimitHitResult> {
  const safeWindowMs = Math.max(100, Math.floor(params.windowMs));

  const res = await db.execute(sql`
    INSERT INTO rate_limit_buckets (bucket_key, scope, hit_count, window_start, expires_at, updated_at)
    VALUES (
      ${params.bucketKey},
      ${params.scope},
      1,
      NOW(),
      NOW() + (${safeWindowMs} * interval '1 millisecond'),
      NOW()
    )
    ON CONFLICT (bucket_key) DO UPDATE
    SET
      hit_count = CASE
        WHEN rate_limit_buckets.expires_at <= NOW() THEN 1
        ELSE rate_limit_buckets.hit_count + 1
      END,
      window_start = CASE
        WHEN rate_limit_buckets.expires_at <= NOW() THEN NOW()
        ELSE rate_limit_buckets.window_start
      END,
      expires_at = CASE
        WHEN rate_limit_buckets.expires_at <= NOW() THEN NOW() + (${safeWindowMs} * interval '1 millisecond')
        ELSE rate_limit_buckets.expires_at
      END,
      updated_at = NOW()
    RETURNING hit_count, expires_at
  `);

  const row = (res as any)?.rows?.[0];
  if (!row) {
    throw new Error('PostgreSQL rate limit upsert returned no rows.');
  }

  const count = Number(row.hit_count);
  const resetAtMs =
    row.expires_at instanceof Date
      ? row.expires_at.getTime()
      : Date.parse(String(row.expires_at));

  return {
    count: Number.isFinite(count) ? count : 1,
    resetAtMs: Number.isFinite(resetAtMs) ? resetAtMs : params.expiresAt.getTime(),
  };
}

/**
 * Deletes expired rate-limit buckets from PostgreSQL to prevent unbounded table growth.
 */
export async function cleanupExpiredRateLimitBuckets(): Promise<number> {
  try {
    const res = await db.execute(sql`
      DELETE FROM rate_limit_buckets
      WHERE expires_at <= NOW()
      RETURNING bucket_key
    `);
    return Array.isArray((res as any)?.rows) ? (res as any).rows.length : 0;
  } catch {
    return 0;
  }
}

function maybeScheduleCleanup(nowMs: number): void {
  if (process.env.NODE_ENV === 'test') return;
  if (nowMs - lastCleanupAtMs < CLEANUP_INTERVAL_MS) return;
  lastCleanupAtMs = nowMs;
  void cleanupExpiredRateLimitBuckets().catch(() => {
    // Non-blocking best-effort cleanup
  });
}

/**
 * Builds the PostgreSQL rate-limit bucket key.
 * - Production / non-test: strictly `${scope}:${keyGenerator(req) || clientIp}` with zero test
 *   prefixes and zero trust in unverified Authorization headers so attackers cannot spoof keys.
 * - NODE_ENV=test only: namespaces buckets by unique per-process test namespace + epoch (preventing
 *   cross-file collisions on shared CI PostgreSQL databases) and scopes default IP buckets by a
 *   hashed Bearer token digest when present so independent loopback test users do not interfere.
 */
export function buildRateLimitBucketKey(
  req: Request,
  options: Pick<RateLimiterOptions, 'scope' | 'keyGenerator'>,
  env: NodeJS.ProcessEnv = process.env
): { clientIp: string; bucketKey: string } {
  // Use Express's proxy-aware IP resolution; do not trust arbitrary X-Forwarded-For values.
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown-ip';
  const isTestEnv = env.NODE_ENV === 'test';

  if (!isTestEnv) {
    const rawIdentifier = options.keyGenerator ? options.keyGenerator(req) : clientIp;
    return {
      clientIp,
      bucketKey: `${options.scope}:${rawIdentifier}`.slice(0, 256),
    };
  }

  let rawIdentifier: string;
  if (options.keyGenerator) {
    rawIdentifier = options.keyGenerator(req);
  } else {
    const authHeader =
      typeof req.headers?.authorization === 'string' ? req.headers.authorization.trim() : '';
    if (authHeader.toLowerCase().startsWith('bearer ') && authHeader.length > 7) {
      const tokenDigest = crypto
        .createHash('sha256')
        .update(authHeader.slice(7).trim())
        .digest('hex')
        .slice(0, 12);
      rawIdentifier = `${clientIp}:u:${tokenDigest}`;
    } else {
      rawIdentifier = clientIp;
    }
  }

  const testPrefix = `t:${activeTestNamespace}:${testBucketEpoch}:`;
  return {
    clientIp,
    bucketKey: `${testPrefix}${options.scope}:${rawIdentifier}`.slice(0, 256),
  };
}

export function getRateLimitTestNamespaceForTesting(): string {
  return activeTestNamespace;
}

export function setRateLimitTestNamespaceForTesting(namespace: string | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setRateLimitTestNamespaceForTesting can only be invoked in NODE_ENV=test');
  }
  activeTestNamespace =
    namespace && namespace.trim() ? namespace.trim().slice(0, 48) : DEFAULT_TEST_PROCESS_NAMESPACE;
}

/**
 * Synchronously isolates subsequent rate-limit keys in the current test process
 * (backward-compatible with existing synchronous test hooks) and fires non-blocking
 * cleanup limited to this test process's namespace.
 */
export function resetRateLimitBucketsForTesting(): void {
  emergencyLocalBuckets.clear();
  if (process.env.NODE_ENV === 'test') {
    testBucketEpoch += 1;
    const prefixPattern = `t:${activeTestNamespace}:%`;
    void db
      .delete(rateLimitBuckets)
      .where(like(rateLimitBuckets.bucketKey, prefixPattern))
      .catch(() => {
        // Ignore cleanup errors during test teardown
      });
  }
}

/**
 * Async test helper that removes this test process's rows from rate_limit_buckets
 * and advances the process test epoch cleanly.
 */
export async function resetRateLimitBucketsAsyncForTesting(): Promise<void> {
  emergencyLocalBuckets.clear();
  if (process.env.NODE_ENV === 'test') {
    testBucketEpoch += 1;
    const prefixPattern = `t:${activeTestNamespace}:%`;
    await db.delete(rateLimitBuckets).where(like(rateLimitBuckets.bucketKey, prefixPattern));
  }
}

export function setRateLimitDbExecutorForTesting(executor: RateLimitDbExecutor | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setRateLimitDbExecutorForTesting can only be invoked in NODE_ENV=test');
  }
  customTestDbExecutor = executor;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const effectiveFailMode = resolveRateLimitFailMode(options.scope, options.failMode);

  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const nowMs = Date.now();
      maybeScheduleCleanup(nowMs);

      const { clientIp, bucketKey } = buildRateLimitBucketKey(req, options);

      const nowDate = new Date(nowMs);
      const expiresDate = new Date(nowMs + options.windowMs);

      let hit: RateLimitHitResult;
      let effectiveLimit = options.maxRequests;

      try {
        const executor =
          process.env.NODE_ENV === 'test' && customTestDbExecutor
            ? customTestDbExecutor
            : defaultPostgresRateLimitExecutor;

        hit = await executor({
          bucketKey,
          scope: options.scope,
          windowMs: options.windowMs,
          now: nowDate,
          expiresAt: expiresDate,
        });
      } catch (err) {
        const errMessage = err instanceof Error ? err.message : String(err);
        logSecurityEvent({
          event: 'RATE_LIMIT_BACKEND_FAILURE',
          ip: clientIp,
          path: req.originalUrl,
          details: `PostgreSQL distributed rate limit store failed for scope '${options.scope}' (failMode=${effectiveFailMode}): ${errMessage}`,
        });
        recordOperationalAlert({
          id: `rate-limit-db-failure:${options.scope}`,
          category: 'rate_limit_backend_failure',
          severity: effectiveFailMode === 'closed' ? 'critical' : 'warning',
          summary: `Distributed rate-limit PostgreSQL store failed for scope '${options.scope}'.`,
          remediation:
            'Verify Neon PostgreSQL connectivity, pool capacity, and ensure migration 0005_phase5a1_hardening is applied.',
          context: {
            scope: options.scope,
            failMode: effectiveFailMode,
          },
        });

        if (effectiveFailMode === 'closed') {
          res.setHeader('Retry-After', '30');
          return res.status(503).json({
            error: 'Service temporarily unavailable while verifying security rate limits. Please retry shortly.',
            code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
          });
        }

        // Strict conservative emergency cap for non-sensitive read scopes — NEVER unlimited
        cleanupEmergencyLocalBuckets(nowMs);
        effectiveLimit = Math.max(1, Math.min(10, Math.floor(options.maxRequests / 4)));
        const existingLocal = emergencyLocalBuckets.get(bucketKey);
        if (!existingLocal || nowMs >= existingLocal.resetAt) {
          const resetAt = nowMs + options.windowMs;
          emergencyLocalBuckets.set(bucketKey, { count: 1, resetAt });
          hit = { count: 1, resetAtMs: resetAt };
        } else {
          existingLocal.count += 1;
          hit = { count: existingLocal.count, resetAtMs: existingLocal.resetAt };
        }
        res.setHeader('X-RateLimit-Mode', 'degraded-strict');
      }

      const remaining = Math.max(0, effectiveLimit - hit.count);
      res.setHeader('X-RateLimit-Limit', String(effectiveLimit));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(hit.resetAtMs / 1000)));

      if (hit.count > effectiveLimit) {
        const retryAfterSec = Math.max(1, Math.ceil((hit.resetAtMs - nowMs) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        logSecurityEvent({
          event: 'RATE_LIMIT_EXCEEDED',
          ip: clientIp,
          path: req.originalUrl,
          details: `Rate limit exceeded for scope '${options.scope}' (${hit.count}/${effectiveLimit})`,
        });
        return res.status(429).json({
          error: 'Too many requests. Please wait before retrying.',
          code: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: retryAfterSec,
        });
      }

      return next();
    })().catch((unexpectedErr) => next(unexpectedErr));
  };
}
