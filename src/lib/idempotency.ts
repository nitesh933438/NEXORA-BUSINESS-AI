/**
 * Distributed PostgreSQL-Backed Idempotency Service
 *
 * Prevents duplicate creation or duplicate mutations across single or multiple server
 * instances when clients retry network requests or submit concurrent identical forms
 * with an `Idempotency-Key` header.
 *
 * Scoped strictly by (namespace + actorScope + organizationScope + idempotencyKey) so
 * one user or tenant can never read or collide with another user/tenant's response.
 *
 * Lifecycle states persisted in PostgreSQL (`idempotency_keys`):
 * - `in_progress`: claimed atomically by a worker with a bounded `locked_until` lease.
 * - `completed`: response status & sanitized payload cached until `expires_at`.
 * - `failed`: sanitized error metadata persisted; subsequent retry atomically reclaims
 *   the key and re-executes the operation cleanly.
 * - Expired (`expires_at <= NOW()`) or stale-locked (`status = 'in_progress' AND locked_until <= NOW()`):
 *   atomically reclaimed on next request so crashed/interrupted workers never wedge a key forever.
 */

import crypto from 'node:crypto';
import { and, eq, like, lt, lte, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { idempotencyKeys } from '../db/schema.ts';
import { redactSensitiveText, sanitizeStructuredPayload } from './securityLogger.ts';
import { AppSecurityError } from './validation.ts';

export interface IdempotentResult<T> {
  value: T;
  replayed: boolean;
  key: string | null;
  httpStatus?: number;
}

const DEFAULT_TTL_MS = (() => {
  const sec = Number.parseInt(process.env.IDEMPOTENCY_TTL_SECONDS || '', 10);
  if (Number.isFinite(sec) && sec >= 30 && sec <= 7 * 24 * 3600) {
    return sec * 1000;
  }
  return 10 * 60 * 1000; // 10 minutes
})();

const DEFAULT_LOCK_TIMEOUT_MS = (() => {
  const sec = Number.parseInt(process.env.IDEMPOTENCY_LOCK_TIMEOUT_SECONDS || '', 10);
  if (Number.isFinite(sec) && sec >= 5 && sec <= 300) {
    return sec * 1000;
  }
  return 30 * 1000; // 30 seconds
})();

const DEFAULT_WAIT_TIMEOUT_MS = 3_000;
const POLL_INTERVAL_MS = 40;
const MAX_STORED_RESPONSE_BYTES = 256 * 1024; // 256 KB safe payload limit
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

const DEFAULT_TEST_IDEMPOTENCY_NAMESPACE = `p${process.pid}-${crypto.randomBytes(6).toString('hex')}`;

let lastCleanupAtMs = 0;
let activeTestIdempotencyNamespace = DEFAULT_TEST_IDEMPOTENCY_NAMESPACE;
let testIdempotencyEpoch = 0;

export function normalizeIdempotencyKey(rawHeader: unknown): string | null {
  if (typeof rawHeader !== 'string') return null;
  const trimmed = rawHeader.trim();
  if (!trimmed || trimmed.length < 4 || trimmed.length > 128) return null;
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  return `{${sortedKeys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`;
}

export function computeRequestPayloadHash(payload: unknown): string | null {
  if (payload === undefined) return null;
  try {
    const canonical = stableStringify(payload);
    return crypto.createHash('sha256').update(canonical).digest('hex');
  } catch {
    return null;
  }
}

function serializeSafeResponsePayload(value: unknown): string {
  const sanitized = sanitizeStructuredPayload(value);
  const serialized = JSON.stringify(sanitized ?? null);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_STORED_RESPONSE_BYTES) {
    throw new AppSecurityError(
      500,
      'IDEMPOTENCY_PAYLOAD_TOO_LARGE',
      'Operation response exceeded safe idempotency persistence size.'
    );
  }
  return serialized;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function cleanupExpiredIdempotencyKeys(now: Date = new Date()): Promise<number> {
  try {
    const deleted = await db
      .delete(idempotencyKeys)
      .where(lt(idempotencyKeys.expiresAt, now))
      .returning({ id: idempotencyKeys.id });
    return deleted.length;
  } catch {
    return 0;
  }
}

function maybeScheduleCleanup(nowMs: number): void {
  if (process.env.NODE_ENV === 'test') return;
  if (nowMs - lastCleanupAtMs < CLEANUP_INTERVAL_MS) return;
  lastCleanupAtMs = nowMs;
  void cleanupExpiredIdempotencyKeys(new Date(nowMs)).catch(() => {
    // Non-blocking best-effort cleanup
  });
}

async function readIdempotencyRow(params: {
  namespace: string;
  actorScope: string;
  organizationScope: string;
  idempotencyKey: string;
}) {
  const [row] = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.namespace, params.namespace),
        eq(idempotencyKeys.actorScope, params.actorScope),
        eq(idempotencyKeys.organizationScope, params.organizationScope),
        eq(idempotencyKeys.idempotencyKey, params.idempotencyKey)
      )
    )
    .limit(1);
  return row ?? null;
}

async function runAndPersistClaimedOperation<T>(params: {
  rowId: number;
  normalizedKey: string;
  httpStatus: number;
  ttlMs: number;
  operation: () => Promise<T>;
}): Promise<IdempotentResult<T>> {
  try {
    const value = await params.operation();
    const safeJson = serializeSafeResponsePayload(value);
    const completedAt = new Date();
    const expiresAt = new Date(completedAt.getTime() + params.ttlMs);

    await db
      .update(idempotencyKeys)
      .set({
        status: 'completed',
        httpStatus: params.httpStatus,
        responseJson: safeJson,
        errorCode: null,
        errorMessage: null,
        expiresAt,
        updatedAt: completedAt,
      })
      .where(eq(idempotencyKeys.id, params.rowId));

    return {
      value,
      replayed: false,
      key: params.normalizedKey,
      httpStatus: params.httpStatus,
    };
  } catch (err: any) {
    const failedAt = new Date();
    const errorStatus =
      typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode <= 599
        ? err.statusCode
        : 500;
    const errorCode = typeof err?.code === 'string' ? err.code.slice(0, 80) : 'OPERATION_FAILED';
    const errorMessage = redactSensitiveText(
      err instanceof Error ? err.message : String(err)
    ).slice(0, 400);

    try {
      await db
        .update(idempotencyKeys)
        .set({
          status: 'failed',
          httpStatus: errorStatus,
          errorCode,
          errorMessage,
          updatedAt: failedAt,
        })
        .where(eq(idempotencyKeys.id, params.rowId));
    } catch {
      // Do not mask original operation failure if recording failure status also fails
    }

    throw err;
  }
}

export async function executeIdempotentOperation<T>(params: {
  namespace: string;
  actorScope: string;
  organizationId?: number | null;
  idempotencyKey?: string | null;
  requestPayload?: unknown;
  httpStatus?: number;
  ttlMs?: number;
  lockTimeoutMs?: number;
  waitTimeoutMs?: number;
  operation: () => Promise<T>;
}): Promise<IdempotentResult<T>> {
  const normalizedKey = normalizeIdempotencyKey(params.idempotencyKey);
  if (!normalizedKey) {
    const value = await params.operation();
    return { value, replayed: false, key: null, httpStatus: params.httpStatus ?? 200 };
  }

  const nowMs = Date.now();
  maybeScheduleCleanup(nowMs);

  const ttlMs = params.ttlMs ?? DEFAULT_TTL_MS;
  const lockTimeoutMs = params.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  const waitTimeoutMs = params.waitTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  const successHttpStatus = params.httpStatus ?? 200;

  const orgId =
    params.organizationId && Number.isSafeInteger(params.organizationId) && params.organizationId > 0
      ? params.organizationId
      : null;
  const organizationScope = orgId ? String(orgId) : 'global';
  const scopedNamespace =
    process.env.NODE_ENV === 'test'
      ? `t:${activeTestIdempotencyNamespace}:${testIdempotencyEpoch}:${params.namespace}`
      : params.namespace;
  const requestHash = computeRequestPayloadHash(params.requestPayload);

  const nowDate = new Date(nowMs);
  const lockUntilDate = new Date(nowMs + lockTimeoutMs);
  const expiresAtDate = new Date(nowMs + ttlMs);

  // 1. Atomic initial claim via INSERT ... ON CONFLICT DO NOTHING
  const inserted = await db
    .insert(idempotencyKeys)
    .values({
      namespace: scopedNamespace,
      actorScope: params.actorScope,
      organizationId: orgId,
      organizationScope,
      idempotencyKey: normalizedKey,
      requestHash,
      status: 'in_progress',
      lockedUntil: lockUntilDate,
      expiresAt: expiresAtDate,
      createdAt: nowDate,
      updatedAt: nowDate,
    })
    .onConflictDoNothing({
      target: [
        idempotencyKeys.namespace,
        idempotencyKeys.actorScope,
        idempotencyKeys.organizationScope,
        idempotencyKeys.idempotencyKey,
      ],
    })
    .returning({ id: idempotencyKeys.id });

  if (inserted.length > 0) {
    return runAndPersistClaimedOperation({
      rowId: inserted[0].id,
      normalizedKey,
      httpStatus: successHttpStatus,
      ttlMs,
      operation: params.operation,
    });
  }

  // 2. Existing key detected — inspect state & handle replay, reclaim, or concurrent wait
  const waitDeadline = Date.now() + waitTimeoutMs;

  while (true) {
    const existing = await readIdempotencyRow({
      namespace: scopedNamespace,
      actorScope: params.actorScope,
      organizationScope,
      idempotencyKey: normalizedKey,
    });

    if (!existing) {
      // Rare race where row was pruned right before read — retry insert once
      const retryInsert = await db
        .insert(idempotencyKeys)
        .values({
          namespace: scopedNamespace,
          actorScope: params.actorScope,
          organizationId: orgId,
          organizationScope,
          idempotencyKey: normalizedKey,
          requestHash,
          status: 'in_progress',
          lockedUntil: new Date(Date.now() + lockTimeoutMs),
          expiresAt: new Date(Date.now() + ttlMs),
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoNothing({
          target: [
            idempotencyKeys.namespace,
            idempotencyKeys.actorScope,
            idempotencyKeys.organizationScope,
            idempotencyKeys.idempotencyKey,
          ],
        })
        .returning({ id: idempotencyKeys.id });

      if (retryInsert.length > 0) {
        return runAndPersistClaimedOperation({
          rowId: retryInsert[0].id,
          normalizedKey,
          httpStatus: successHttpStatus,
          ttlMs,
          operation: params.operation,
        });
      }
      continue;
    }

    const checkNow = new Date();
    const isExpired = existing.expiresAt.getTime() <= checkNow.getTime();
    const isStaleLock =
      existing.status === 'in_progress' && existing.lockedUntil.getTime() <= checkNow.getTime();

    // Detect conflicting reuse of an active non-failed key with a different request payload
    if (
      !isExpired &&
      existing.status !== 'failed' &&
      requestHash &&
      existing.requestHash &&
      existing.requestHash !== requestHash
    ) {
      throw new AppSecurityError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'Idempotency-Key was already used with a different request payload.'
      );
    }

    // Completed & unexpired -> replay stored response
    if (existing.status === 'completed' && !isExpired) {
      const parsedValue = existing.responseJson ? JSON.parse(existing.responseJson) : null;
      return {
        value: parsedValue as T,
        replayed: true,
        key: normalizedKey,
        httpStatus: existing.httpStatus ?? successHttpStatus,
      };
    }

    // Reclaimable if failed, expired, or stale-locked (crashed/interrupted previous worker)
    if (existing.status === 'failed' || isExpired || isStaleLock) {
      const reclaimNow = new Date();
      const reclaimed = await db
        .update(idempotencyKeys)
        .set({
          status: 'in_progress',
          requestHash,
          httpStatus: null,
          responseJson: null,
          errorCode: null,
          errorMessage: null,
          lockedUntil: new Date(reclaimNow.getTime() + lockTimeoutMs),
          expiresAt: new Date(reclaimNow.getTime() + ttlMs),
          updatedAt: reclaimNow,
        })
        .where(
          and(
            eq(idempotencyKeys.id, existing.id),
            or(
              eq(idempotencyKeys.status, 'failed'),
              lte(idempotencyKeys.expiresAt, reclaimNow),
              and(
                eq(idempotencyKeys.status, 'in_progress'),
                lte(idempotencyKeys.lockedUntil, reclaimNow)
              )
            )
          )
        )
        .returning({ id: idempotencyKeys.id });

      if (reclaimed.length > 0) {
        return runAndPersistClaimedOperation({
          rowId: reclaimed[0].id,
          normalizedKey,
          httpStatus: successHttpStatus,
          ttlMs,
          operation: params.operation,
        });
      }
      // Another concurrent worker reclaimed it first; loop to observe its progress
      continue;
    }

    // Active in_progress by another concurrent request / process -> wait bounded time
    if (Date.now() >= waitDeadline) {
      throw new AppSecurityError(
        409,
        'IDEMPOTENCY_IN_PROGRESS',
        'A request with this Idempotency-Key is currently in progress. Please retry shortly.'
      );
    }

    await sleep(POLL_INTERVAL_MS);
  }
}

/**
 * Synchronously isolates idempotency keys in tests (backward-compatible with sync hooks)
 * and schedules async PostgreSQL cleanup.
 */
export function clearIdempotencyStoreForTesting(): void {
  if (process.env.NODE_ENV === 'test') {
    testIdempotencyEpoch += 1;
    const prefixPattern = `t:${activeTestIdempotencyNamespace}:%`;
    void db
      .delete(idempotencyKeys)
      .where(like(idempotencyKeys.namespace, prefixPattern))
      .catch(() => {
        // Ignore cleanup errors during test teardown
      });
  }
}

export async function clearIdempotencyStoreAsyncForTesting(): Promise<void> {
  if (process.env.NODE_ENV === 'test') {
    testIdempotencyEpoch += 1;
    const prefixPattern = `t:${activeTestIdempotencyNamespace}:%`;
    await db.delete(idempotencyKeys).where(like(idempotencyKeys.namespace, prefixPattern));
  }
}
