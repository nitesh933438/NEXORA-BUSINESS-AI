import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import {
  accountDeletionRequests,
  auditLogs,
  idempotencyKeys,
  organizationMemberships,
  organizations,
  rateLimitBuckets,
  storageFiles,
  users,
} from '../src/db/schema.ts';
import {
  createOrganizationForUser,
  getOrCreateUser,
} from '../src/db/repository.ts';
import {
  createAccountDeletionRequestWorkflow,
  executeAccountDeletionWorkflow,
  reviewAccountDeletionRequestWorkflow,
  setAccountDeletionAdaptersForTesting,
} from '../src/db/accountDeletionWorkflows.ts';
import {
  buildRateLimitBucketKey,
  cleanupExpiredRateLimitBuckets,
  createRateLimiter,
  resetRateLimitBucketsAsyncForTesting,
  setRateLimitDbExecutorForTesting,
  setRateLimitTestNamespaceForTesting,
} from '../src/middleware/rateLimit.ts';
import {
  cleanupExpiredIdempotencyKeys,
  clearIdempotencyStoreAsyncForTesting,
  executeIdempotentOperation,
} from '../src/lib/idempotency.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import {
  getActiveOperationalAlerts,
  redactSensitiveText,
  resetOperationalMonitoringForTesting,
} from '../src/lib/securityLogger.ts';
import {
  resetHealthDiagnosticsCacheForTesting,
  runSystemHealthDiagnostics,
} from '../src/db/healthDiagnostics.ts';
import { AppSecurityError } from '../src/lib/validation.ts';

function startServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

const TEST_TOKENS: Record<
  string,
  {
    uid: string;
    email: string;
    name: string;
    email_verified?: boolean;
    firebase?: { sign_in_provider: string };
  }
> = {
  'tok-5a1-super': {
    uid: 'uid-5a1-super-admin',
    email: 'superadmin-5a1@nexora.test',
    name: 'Super Admin Operator',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  },
  'tok-5a1-owner': {
    uid: 'uid-5a1-owner',
    email: 'owner-5a1@acme.test',
    name: 'Acme Owner',
    email_verified: true,
    firebase: { sign_in_provider: 'password' },
  },
  'tok-5a1-member': {
    uid: 'uid-5a1-member',
    email: 'member-5a1@acme.test',
    name: 'Acme Admin Member',
    email_verified: true,
    firebase: { sign_in_provider: 'password' },
  },
  'tok-5a1-other': {
    uid: 'uid-5a1-other-tenant',
    email: 'other-5a1@beta.test',
    name: 'Other Tenant Owner',
    email_verified: true,
    firebase: { sign_in_provider: 'password' },
  },
};

describe('Phase 5A.1 — Production Launch Hardening Suite', () => {
  let server: http.Server;
  let baseUrl: string;
  let revokeTokensMock: ((uid: string) => Promise<void>) | null = null;
  let workerTickShouldFail = false;

  before(async () => {
    setTokenVerifierForTesting(async (token: string) => {
      const entry = TEST_TOKENS[token];
      if (!entry) {
        const err: any = new Error('Invalid token');
        err.code = 'auth/argument-error';
        throw err;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      return {
        uid: entry.uid,
        email: entry.email,
        name: entry.name,
        email_verified: entry.email_verified ?? true,
        auth_time: nowSec - 120,
        iat: nowSec - 60,
        exp: nowSec + 3540,
        aud: 'nexora-business-ai-28f3d',
        iss: 'https://securetoken.google.com/nexora-business-ai-28f3d',
        sub: entry.uid,
        firebase: {
          identities: {},
          sign_in_provider: entry.firebase?.sign_in_provider || 'password',
        },
      } as any;
    });

    const app = createApp({
      revokeUserRefreshTokens: async (uid: string) => {
        if (revokeTokensMock) {
          return revokeTokensMock(uid);
        }
      },
      workerTickExecutor: async () => {
        if (workerTickShouldFail) {
          throw new Error('Simulated scheduled worker database timeout');
        }
        const nowIso = new Date().toISOString();
        return {
          status: 'ok',
          startedAt: nowIso,
          finishedAt: nowIso,
          durationMs: 12,
          staleRecovery: { recoveredCount: 0, deadLetteredCount: 0 },
          scheduleEvaluation: {
            evaluatedCount: 1,
            enqueuedCount: 0,
            duplicateSkippedCount: 0,
            invalidCount: 0,
            inactiveSkippedCount: 0,
            quotaSkippedCount: 0,
            lockedSkippedCount: 0,
            budgetExhausted: false,
          },
          reportScheduling: {
            evaluatedCount: 1,
            executedSuccessCount: 1,
            executedFailureCount: 0,
            duplicateSkippedCount: 0,
            lockedSkippedCount: 0,
            recoveredStaleCount: 0,
            purgedExpiredArtifactsCount: 0,
            durationMs: 5,
          },
          queue: {
            claimedCount: 0,
            completedCount: 0,
            retriedCount: 0,
            deadLetteredCount: 0,
            delayedCount: 0,
            waitingApprovalCount: 0,
            cancelledCount: 0,
            failedCount: 0,
            budgetExhausted: false,
            maxJobs: 20,
            maxDurationMs: 15000,
          },
        } as any;
      },
    });
    const started = await startServer(app);
    server = started.server;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    setRateLimitDbExecutorForTesting(null);
    setAccountDeletionAdaptersForTesting(null);
    await closeServer(server);
  });

  beforeEach(async () => {
    revokeTokensMock = null;
    workerTickShouldFail = false;
    setRateLimitDbExecutorForTesting(null);
    setAccountDeletionAdaptersForTesting(null);
    resetOperationalMonitoringForTesting();
    resetHealthDiagnosticsCacheForTesting();
    await resetRateLimitBucketsAsyncForTesting();
    await clearIdempotencyStoreAsyncForTesting();
  });

  // =========================================================================
  // 1. DISTRIBUTED POSTGRESQL RATE LIMITING (CONCURRENCY + EXPIRY + DB OUTAGE)
  // =========================================================================

  it('enforces concurrent distributed rate limits atomically across multiple middleware instances without bypass', async () => {
    // Two separate Express servers simulating two independent Render instances sharing PostgreSQL
    const appNodeA = express();
    const appNodeB = express();
    const limiterConfig = {
      windowMs: 60_000,
      maxRequests: 5,
      scope: 'test-concurrent-distributed',
      failMode: 'closed' as const,
      keyGenerator: () => 'shared-client-ip-1',
    };
    appNodeA.get('/ping', createRateLimiter(limiterConfig), (_req, res) => res.json({ node: 'A' }));
    appNodeB.get('/ping', createRateLimiter(limiterConfig), (_req, res) => res.json({ node: 'B' }));

    const nodeA = await startServer(appNodeA);
    const nodeB = await startServer(appNodeB);

    try {
      // Fire 12 concurrent requests split across Node A and Node B
      const requests = Array.from({ length: 12 }, (_, idx) => {
        const target = idx % 2 === 0 ? nodeA.baseUrl : nodeB.baseUrl;
        return fetch(`${target}/ping`);
      });

      const responses = await Promise.all(requests);
      const okCount = responses.filter((r) => r.status === 200).length;
      const limitedCount = responses.filter((r) => r.status === 429).length;

      assert.equal(okCount, 5, 'Exactly maxRequests=5 must succeed across both nodes');
      assert.equal(limitedCount, 7, 'All remaining 7 concurrent requests must be rejected with 429');

      // Verify PostgreSQL bucket row recorded all 12 hits atomically
      const rows = await db
        .select()
        .from(rateLimitBuckets)
        .where(eq(rateLimitBuckets.scope, 'test-concurrent-distributed'));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].hitCount, 12);

      // Verify expired bucket cleanup removes old buckets cleanly
      await db
        .update(rateLimitBuckets)
        .set({ expiresAt: new Date(Date.now() - 5_000) })
        .where(eq(rateLimitBuckets.scope, 'test-concurrent-distributed'));

      const cleaned = await cleanupExpiredRateLimitBuckets();
      assert.ok(cleaned >= 1, 'Expired rate-limit bucket should be purged by cleanup');
    } finally {
      await closeServer(nodeA.server);
      await closeServer(nodeB.server);
    }
  });

  it('fails safely on rate-limit database outage: fail-closed 503 on sensitive routes and strict bounded cap on degraded read routes', async () => {
    setRateLimitDbExecutorForTesting(async () => {
      const err: any = new Error('connect ECONNREFUSED 127.0.0.1:5432');
      err.code = 'ECONNREFUSED';
      throw err;
    });

    const app = express();
    app.post(
      '/sensitive',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 10,
        scope: 'api-org-create',
        failMode: 'closed',
      }),
      (_req, res) => res.json({ ok: true })
    );
    app.get(
      '/read-degraded',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 12,
        scope: 'api-general',
        failMode: 'degraded_strict',
      }),
      (_req, res) => res.json({ ok: true })
    );

    const started = await startServer(app);
    try {
      // Sensitive scope MUST fail closed (503) — never allowing unlimited requests
      const sensRes = await fetch(`${started.baseUrl}/sensitive`, { method: 'POST' });
      assert.equal(sensRes.status, 503);
      const sensBody = (await sensRes.json()) as any;
      assert.equal(sensBody.code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');

      // Degraded read scope enforces strict conservative cap (floor(12/4) = 3), NEVER unlimited
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        const r = await fetch(`${started.baseUrl}/read-degraded`);
        statuses.push(r.status);
        if (i === 0) {
          assert.equal(r.headers.get('x-ratelimit-mode'), 'degraded-strict');
        }
      }
      assert.deepEqual(statuses, [200, 200, 200, 429, 429]);

      // Verify operational alert was recorded for rate-limit DB failure
      const alerts = getActiveOperationalAlerts();
      assert.ok(
        alerts.some((a) => a.category === 'rate_limit_backend_failure'),
        'DB outage in rate limiter should record a rate_limit_backend_failure operational alert'
      );
    } finally {
      await closeServer(started.server);
    }
  });

  // =========================================================================
  // 2. DISTRIBUTED POSTGRESQL IDEMPOTENCY (CONCURRENT, EXPIRY, FAILED, STALE)
  // =========================================================================

  it('persists distributed idempotency across concurrent calls, enforces payload consistency, and redacts sensitive fields', async () => {
    let execCount = 0;
    const payload = { name: 'Distributed Corp', currency: 'USD' };

    // Simulate two independent workers racing on the exact same Idempotency-Key
    const [first, second] = await Promise.all([
      executeIdempotentOperation({
        namespace: 'test_distributed_create',
        actorScope: 'user-101',
        organizationId: null,
        idempotencyKey: 'idem-concurrent-001',
        requestPayload: payload,
        httpStatus: 201,
        operation: async () => {
          execCount += 1;
          await new Promise((r) => setTimeout(r, 80));
          return {
            id: 42,
            name: 'Distributed Corp',
            api_key: 'super-secret-value-should-redact',
          };
        },
      }),
      executeIdempotentOperation({
        namespace: 'test_distributed_create',
        actorScope: 'user-101',
        organizationId: null,
        idempotencyKey: 'idem-concurrent-001',
        requestPayload: payload,
        httpStatus: 201,
        operation: async () => {
          execCount += 1;
          return { id: 99, name: 'Should Never Run' };
        },
      }),
    ]);

    assert.equal(execCount, 1, 'Operation must execute strictly once under concurrency');
    assert.equal(first.value.id, 42);
    assert.equal(second.value.id, 42);
    assert.equal([first.replayed, second.replayed].filter(Boolean).length, 1);

    // Confirm sensitive field was redacted in PostgreSQL stored payload
    const [storedRow] = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.idempotencyKey, 'idem-concurrent-001'));
    assert.ok(storedRow);
    assert.equal(storedRow.status, 'completed');
    assert.equal(storedRow.httpStatus, 201);
    assert.equal(storedRow.responseJson?.includes('super-secret-value-should-redact'), false);
    assert.equal(storedRow.responseJson?.includes('[REDACTED]'), true);

    // Reusing the same key with a DIFFERENT payload must fail with 409 IDEMPOTENCY_KEY_CONFLICT
    await assert.rejects(
      async () => {
        await executeIdempotentOperation({
          namespace: 'test_distributed_create',
          actorScope: 'user-101',
          organizationId: null,
          idempotencyKey: 'idem-concurrent-001',
          requestPayload: { name: 'Tampered Corp', currency: 'EUR' },
          operation: async () => ({ id: 100 }),
        });
      },
      (err: any) => err instanceof AppSecurityError && err.statusCode === 409 && err.code === 'IDEMPOTENCY_KEY_CONFLICT'
    );

    // Different actor with the SAME key must be completely isolated
    const otherActor = await executeIdempotentOperation({
      namespace: 'test_distributed_create',
      actorScope: 'user-202',
      organizationId: null,
      idempotencyKey: 'idem-concurrent-001',
      requestPayload: { name: 'Other User Org' },
      operation: async () => ({ id: 777 }),
    });
    assert.equal(otherActor.replayed, false);
    assert.equal(otherActor.value.id, 777);
  });

  it('handles idempotency expiry, failed request retries, and stale interrupted lock recovery cleanly', async () => {
    // 1. Expiry & re-execution
    let counter = 0;
    const initial = await executeIdempotentOperation({
      namespace: 'test_expiry',
      actorScope: 'user-exp-1',
      idempotencyKey: 'idem-exp-001',
      ttlMs: 40,
      operation: async () => ({ attempt: ++counter }),
    });
    assert.equal(initial.replayed, false);
    assert.equal(initial.value.attempt, 1);

    await new Promise((r) => setTimeout(r, 80));

    const afterExpiry = await executeIdempotentOperation({
      namespace: 'test_expiry',
      actorScope: 'user-exp-1',
      idempotencyKey: 'idem-exp-001',
      ttlMs: 5_000,
      operation: async () => ({ attempt: ++counter }),
    });
    assert.equal(afterExpiry.replayed, false, 'Expired key should re-execute cleanly');
    assert.equal(afterExpiry.value.attempt, 2);

    // 2. Failed request -> recorded as 'failed' -> retried & succeeded cleanly
    let failAttempt = 0;
    await assert.rejects(async () => {
      await executeIdempotentOperation({
        namespace: 'test_failed_retry',
        actorScope: 'user-fail-1',
        idempotencyKey: 'idem-fail-001',
        operation: async () => {
          failAttempt += 1;
          throw new Error('Transient downstream error');
        },
      });
    });

    const [failedRow] = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.idempotencyKey, 'idem-fail-001'));
    assert.equal(failedRow?.status, 'failed');

    const retryOk = await executeIdempotentOperation({
      namespace: 'test_failed_retry',
      actorScope: 'user-fail-1',
      idempotencyKey: 'idem-fail-001',
      operation: async () => {
        failAttempt += 1;
        return { recovered: true, attempt: failAttempt };
      },
    });
    assert.equal(retryOk.replayed, false);
    assert.equal(retryOk.value.recovered, true);
    assert.equal(failAttempt, 2);

    // 3. Interrupted / crashed worker leaving stale `in_progress` lock -> reclaimed cleanly
    const stalePast = new Date(Date.now() - 10_000);
    const futureExpiry = new Date(Date.now() + 60_000);
    // Use actual row key via initial insert then backdate lockedUntil
    const activeRow = await executeIdempotentOperation({
      namespace: 'test_stale_lock',
      actorScope: 'user-stale-1',
      idempotencyKey: 'idem-stale-001',
      operation: async () => ({ v: 1 }),
    });
    assert.equal(activeRow.value.v, 1);

    await db
      .update(idempotencyKeys)
      .set({ status: 'in_progress', lockedUntil: stalePast, expiresAt: futureExpiry })
      .where(eq(idempotencyKeys.idempotencyKey, 'idem-stale-001'));

    const reclaimed = await executeIdempotentOperation({
      namespace: 'test_stale_lock',
      actorScope: 'user-stale-1',
      idempotencyKey: 'idem-stale-001',
      operation: async () => ({ v: 2, reclaimed: true }),
    });
    assert.equal(reclaimed.replayed, false);
    assert.equal(reclaimed.value.reclaimed, true);

    // 4. Cleanup removes expired keys
    await db
      .update(idempotencyKeys)
      .set({ expiresAt: stalePast })
      .where(eq(idempotencyKeys.idempotencyKey, 'idem-stale-001'));
    const purged = await cleanupExpiredIdempotencyKeys();
    assert.ok(purged >= 1);
  });

  // =========================================================================
  // 3. OPERATOR-REVIEWED ACCOUNT DELETION WORKFLOW (AUTH, OWNERSHIP, FIREBASE, AUDIT)
  // =========================================================================

  it('enforces deletion authorization, sole-owner protection, ownership transfer, R2 cleanup, Firebase error handling, and audit preservation', async () => {
    // Seed Super Admin, Owner, Active Member, and Other Tenant
    const superAdmin = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-super'].uid,
      TEST_TOKENS['tok-5a1-super'].email,
      TEST_TOKENS['tok-5a1-super'].name
    );
    await db.update(users).set({ isSuperAdmin: true }).where(eq(users.id, superAdmin.id));

    const ownerUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-owner'].uid,
      TEST_TOKENS['tok-5a1-owner'].email,
      TEST_TOKENS['tok-5a1-owner'].name
    );
    const memberUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-member'].uid,
      TEST_TOKENS['tok-5a1-member'].email,
      TEST_TOKENS['tok-5a1-member'].name
    );
    const otherTenantUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-other'].uid,
      TEST_TOKENS['tok-5a1-other'].email,
      TEST_TOKENS['tok-5a1-other'].name
    );

    const acmeOrg = await createOrganizationForUser(ownerUser.id, ownerUser.email, {
      name: `Acme Protected Org ${Date.now()}`,
      industry: 'Technology & Services',
    });
    const otherOrg = await createOrganizationForUser(otherTenantUser.id, otherTenantUser.email, {
      name: `Other Isolated Org ${Date.now()}`,
      industry: 'Retail',
    });

    // Add memberUser as active admin in acmeOrg
    await db.insert(organizationMemberships).values({
      organizationId: acmeOrg.id,
      userId: memberUser.id,
      role: 'admin',
      status: 'active',
    });

    // Insert a stored file uploaded by ownerUser and a historical audit log row
    const [uploadedFile] = await db
      .insert(storageFiles)
      .values({
        organizationId: acmeOrg.id,
        uploadedByUserId: ownerUser.id,
        storageProvider: 'cloudflare-r2',
        bucket: 'test-bucket',
        objectKey: `org_${acmeOrg.id}/mod_profile-settings/test-${Date.now()}.png`,
        originalFilename: 'avatar.png',
        mimeType: 'image/png',
        fileSize: 1024,
      })
      .returning();

    await db.insert(auditLogs).values({
      organizationId: acmeOrg.id,
      actorUserId: ownerUser.id,
      actorEmail: ownerUser.email,
      actorName: ownerUser.fullName,
      action: 'INVOICE_CREATED',
      actionCategory: 'finance',
      entityType: 'invoice',
      entityId: 'INV-STATUTORY-001',
      description: 'Statutory invoice record that must be preserved after account deletion.',
    });

    // A. Cross-tenant deletion request MUST be rejected (403)
    const crossTenantRes = await fetch(`${baseUrl}/api/account/deletion-request`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-5a1-owner',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        scope: 'organization_and_account',
        organizationId: otherOrg.id,
        reason: 'Attempt unauthorized deletion of another org',
      }),
    });
    assert.equal(crossTenantRes.status, 403);

    // B. Owner submits legitimate deletion request via API
    const reqRes = await fetch(`${baseUrl}/api/account/deletion-request`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-5a1-owner',
        'Content-Type': 'application/json',
        'Idempotency-Key': `del-req-${Date.now()}`,
      },
      body: JSON.stringify({
        scope: 'account_and_personal_data',
        organizationId: acmeOrg.id,
        reason: 'Leaving company; transferring business to admin.',
      }),
    });
    assert.equal(reqRes.status, 201);
    const reqBody = (await reqRes.json()) as any;
    const requestId: string = reqBody.request.requestId;
    assert.equal(reqBody.request.status, 'pending_review');

    // C. Non-Super-Admin CANNOT review or execute deletion requests (403)
    const unauthList = await fetch(`${baseUrl}/api/super-admin/account-deletion-requests`, {
      headers: { Authorization: 'Bearer tok-5a1-owner' },
    });
    assert.equal(unauthList.status, 403);

    const unauthReview = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/review`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-member',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ decision: 'approve' }),
      }
    );
    assert.equal(unauthReview.status, 403);

    // D. Super Admin dry-run BEFORE approval reports requiresApproval + sole-owner blocker
    const dryRunRes = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/execute`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ dryRun: true }),
      }
    );
    assert.equal(dryRunRes.status, 200);
    const dryRunBody = (await dryRunRes.json()) as any;
    assert.equal(dryRunBody.result.dryRun, true);
    assert.equal(dryRunBody.result.canExecute, false);
    assert.equal(dryRunBody.result.requiresApproval, true);
    assert.equal(dryRunBody.result.impact.ownedOrganizations[0].actionPlanned, 'blocked_sole_owner');
    const confirmPhrase: string = dryRunBody.result.confirmationPhrase;

    // E. Executing BEFORE approval is blocked (409 APPROVAL_REQUIRED)
    const unapprovedExec = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/execute`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dryRun: false,
          confirmPhrase,
          transferOwnershipToUserId: memberUser.id,
        }),
      }
    );
    assert.equal(unapprovedExec.status, 409);

    // F. Super Admin approves request (still does NOT execute!)
    const approveRes = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/review`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          decision: 'approve',
          notes: 'Verified owner identity and admin handover consent.',
        }),
      }
    );
    assert.equal(approveRes.status, 200);

    // G. Wrong confirmation phrase is blocked (400)
    const badPhraseRes = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/execute`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dryRun: false,
          confirmPhrase: 'WRONG-PHRASE',
          transferOwnershipToUserId: memberUser.id,
        }),
      }
    );
    assert.equal(badPhraseRes.status, 400);

    // H. Sole owner CANNOT be executed without ownership transfer or explicit closure (409)
    const noTransferRes = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/execute`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dryRun: false,
          confirmPhrase,
        }),
      }
    );
    assert.equal(noTransferRes.status, 409);
    const noTransferBody = (await noTransferRes.json()) as any;
    assert.equal(noTransferBody.code, 'OWNERSHIP_TRANSFER_REQUIRED');

    // I. Firebase Admin deleteUser failure is handled gracefully without corrupting DB or audit logs
    const deletedFirebaseUids: string[] = [];
    const deletedStorageFileIds: number[] = [];

    setAccountDeletionAdaptersForTesting({
      deleteFirebaseUser: async () => {
        const err: any = new Error('7 PERMISSION_DENIED: Missing roles/firebaseauth.admin');
        err.code = 'auth/insufficient-permission';
        throw err;
      },
      deleteStoredFile: async (_orgId, fileId) => {
        deletedStorageFileIds.push(fileId);
      },
    });

    const fbFailRes = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/execute`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dryRun: false,
          confirmPhrase,
          transferOwnershipToUserId: memberUser.id,
        }),
      }
    );
    assert.equal(fbFailRes.status, 502);
    const fbFailBody = (await fbFailRes.json()) as any;
    assert.equal(fbFailBody.code, 'FIREBASE_DELETION_FAILED');

    const [failedReqRecord] = await db
      .select()
      .from(accountDeletionRequests)
      .where(eq(accountDeletionRequests.requestId, requestId));
    assert.equal(failedReqRecord?.status, 'failed');
    assert.equal(failedReqRecord?.firebaseDeletionStatus, 'failed');

    // User row & audit logs MUST remain intact after Firebase failure
    const [intactOwner] = await db.select().from(users).where(eq(users.id, ownerUser.id));
    assert.equal(intactOwner?.email, ownerUser.email);

    // J. Retry with healthy Firebase & R2 adapters -> succeeds cleanly!
    setAccountDeletionAdaptersForTesting({
      deleteFirebaseUser: async (uid) => {
        deletedFirebaseUids.push(uid);
      },
      deleteStoredFile: async (_orgId, fileId) => {
        deletedStorageFileIds.push(fileId);
        await db
          .update(storageFiles)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(eq(storageFiles.id, fileId));
      },
    });

    const execRes = await fetch(
      `${baseUrl}/api/super-admin/account-deletion-requests/${requestId}/execute`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-5a1-super',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dryRun: false,
          confirmPhrase,
          transferOwnershipToUserId: memberUser.id,
        }),
      }
    );
    assert.equal(execRes.status, 200);
    const execBody = (await execRes.json()) as any;
    assert.equal(execBody.result.status, 'executed');
    assert.equal(execBody.result.firebaseDeletionStatus, 'deleted');
    assert.equal(deletedFirebaseUids.includes(ownerUser.uid), true);
    assert.equal(deletedStorageFileIds.includes(uploadedFile.id), true);

    // Verify ownership transferred to memberUser & org remains active
    const [promotedMembership] = await db
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, acmeOrg.id),
          eq(organizationMemberships.userId, memberUser.id)
        )
      );
    assert.equal(promotedMembership?.role, 'owner');
    assert.equal(promotedMembership?.status, 'active');

    const [acmeOrgAfter] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, acmeOrg.id));
    assert.equal(acmeOrgAfter?.isSuspended, false);

    // Verify ownerUser PII anonymized and membership deactivated
    const [anonymizedUser] = await db.select().from(users).where(eq(users.id, ownerUser.id));
    assert.match(anonymizedUser?.email || '', /^deleted-user-\d+@redacted\.nexora\.invalid$/);
    assert.equal(anonymizedUser?.fullName, 'Deleted User');
    assert.equal(anonymizedUser?.isSuspended, true);

    // Verify legally required audit logs PRESERVED with anonymized personal email
    const preservedAuditRows = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, acmeOrg.id),
          eq(auditLogs.entityId, 'INV-STATUTORY-001')
        )
      );
    assert.equal(preservedAuditRows.length, 1, 'Statutory invoice audit log MUST be preserved');
    assert.equal(preservedAuditRows[0].actorEmail, anonymizedUser?.email);
    assert.equal(preservedAuditRows[0].actorName, 'Deleted User');

    const completionAudit = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, acmeOrg.id),
          eq(auditLogs.action, 'ACCOUNT_DELETION_EXECUTED')
        )
      );
    assert.ok(completionAudit.length >= 1, 'Immutable ACCOUNT_DELETION_EXECUTED audit log must exist');

    // Verify other tenant organization was completely untouched
    const [otherOrgAfter] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, otherOrg.id));
    assert.equal(otherOrgAfter?.isSuspended, false);
  });

  it('supports controlled organization closure when explicitly approved and confirmed by Super Admin', async () => {
    const superAdmin = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-super'].uid,
      TEST_TOKENS['tok-5a1-super'].email,
      TEST_TOKENS['tok-5a1-super'].name
    );
    await db.update(users).set({ isSuperAdmin: true }).where(eq(users.id, superAdmin.id));

    const soloUser = await getOrCreateUser(
      `uid-solo-close-${Date.now()}`,
      `solo-close-${Date.now()}@closure.test`,
      'Solo Founder'
    );
    const soloOrg = await createOrganizationForUser(soloUser.id, soloUser.email, {
      name: `Solo Closure Org ${Date.now()}`,
    });

    const delReq = await createAccountDeletionRequestWorkflow(soloUser.id, soloUser.email, {
      scope: 'organization_and_account',
      organizationId: soloOrg.id,
      reason: 'Closing sole-proprietor beta workspace.',
    });

    const approved = await reviewAccountDeletionRequestWorkflow(superAdmin.id, delReq.requestId, {
      decision: 'approve',
      closeOrganization: true,
      notes: 'Approved controlled closure.',
    });

    setAccountDeletionAdaptersForTesting({
      deleteFirebaseUser: async () => {
        const err: any = new Error('User not found');
        err.code = 'auth/user-not-found';
        throw err;
      },
    });

    const result = await executeAccountDeletionWorkflow(superAdmin.id, delReq.requestId, {
      dryRun: false,
      confirmPhrase: approved.confirmationPhrase,
      closeOrganization: true,
    });

    assert.equal(result.dryRun, false);
    if (!result.dryRun) {
      assert.equal(result.firebaseDeletionStatus, 'already_missing');
      assert.equal(result.closedOrganizationIds.includes(soloOrg.id), true);
    }

    const [closedOrg] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, soloOrg.id));
    assert.equal(closedOrg?.isSuspended, true);
  });

  // =========================================================================
  // 4. SESSION VISIBILITY, REVOCATION, MONITORING ALERTS & TENANT ISOLATION
  // =========================================================================

  it('exposes verified session info, revokes refresh tokens cleanly, and discloses MFA status honestly', async () => {
    const infoRes = await fetch(`${baseUrl}/api/account/session-info`, {
      headers: { Authorization: 'Bearer tok-5a1-member' },
    });
    assert.equal(infoRes.status, 200);
    const infoBody = (await infoRes.json()) as any;
    assert.equal(infoBody.session.uid, TEST_TOKENS['tok-5a1-member'].uid);
    assert.equal(infoBody.session.signInProvider, 'password');
    assert.equal(infoBody.session.mfaImplemented, false);
    assert.ok(typeof infoBody.session.secondsUntilExpiry === 'number');

    let revokedUid: string | null = null;
    revokeTokensMock = async (uid: string) => {
      revokedUid = uid;
    };

    const revokeRes = await fetch(`${baseUrl}/api/account/revoke-sessions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-5a1-member' },
    });
    assert.equal(revokeRes.status, 200);
    const revokeBody = (await revokeRes.json()) as any;
    assert.equal(revokeBody.revoked, true);
    assert.equal(revokedUid, TEST_TOKENS['tok-5a1-member'].uid);

    // Graceful failure if Firebase Admin credentials lack revoke permissions
    revokeTokensMock = async () => {
      const err: any = new Error('PERMISSION_DENIED');
      err.code = 'auth/insufficient-permission';
      throw err;
    };
    const revokeFailRes = await fetch(`${baseUrl}/api/account/revoke-sessions`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-5a1-member' },
    });
    assert.equal(revokeFailRes.status, 502);
    const revokeFailBody = (await revokeFailRes.json()) as any;
    assert.equal(revokeFailBody.code, 'SESSION_REVOCATION_UNAVAILABLE');
  });

  it('records actionable operational alerts for repeated auth failures, worker failures, and DB failures without leaking secrets', async () => {
    // Verify redaction strips payment keys, JWTs, passwords, and card numbers
    const rawSensitive =
      'Auth failed with Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456 rzp_live_AbCdEfGhIj12 card=4111-1111-1111-1111 password=TopSecret!123';
    const redacted = redactSensitiveText(rawSensitive);
    assert.equal(redacted.includes('eyJhbGci'), false);
    assert.equal(redacted.includes('rzp_live_AbCdEfGhIj12'), false);
    assert.equal(redacted.includes('4111-1111-1111-1111'), false);
    assert.equal(redacted.includes('TopSecret!123'), false);

    // 1. Trigger 5 repeated invalid auth attempts -> raises repeated_auth_failures alert
    for (let i = 0; i < 5; i += 1) {
      const r = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: `Bearer invalid-token-${i}` },
      });
      assert.equal(r.status, 401);
    }

    // 2. Trigger worker tick failure -> raises worker_failure alert
    const prevSecret = process.env.WORKER_CRON_SECRET;
    process.env.WORKER_CRON_SECRET = 'test-cron-secret-phase5a1';
    workerTickShouldFail = true;
    try {
      const tickRes = await fetch(`${baseUrl}/api/internal/worker/tick`, {
        method: 'POST',
        headers: { Authorization: 'Bearer test-cron-secret-phase5a1' },
      });
      assert.equal(tickRes.status, 500);
    } finally {
      if (prevSecret === undefined) delete process.env.WORKER_CRON_SECRET;
      else process.env.WORKER_CRON_SECRET = prevSecret;
    }

    // 3. Trigger DB ping failure in health diagnostics -> raises database_failure alert
    const failedHealth = await runSystemHealthDiagnostics({
      probes: {
        dbPing: async () => {
          throw new Error('Simulated Neon PostgreSQL outage');
        },
      },
    });
    assert.equal(failedHealth.readiness?.ready, false);
    assert.ok(Array.isArray(failedHealth.operationalAlerts));

    const categories = new Set((failedHealth.operationalAlerts || []).map((a) => a.category));
    assert.equal(categories.has('repeated_auth_failures'), true);
    assert.equal(categories.has('worker_failure'), true);
    assert.equal(categories.has('database_failure'), true);

    // Verify /readyz preserves contract and exposes non-sensitive alert counts
    const readyzRes = await fetch(`${baseUrl}/readyz`);
    assert.equal(readyzRes.status, 200);
    const readyzBody = (await readyzRes.json()) as any;
    assert.equal(readyzBody.readiness.ready, true);
    assert.ok(readyzBody.alerts.activeCount >= 3);
    assert.ok(readyzBody.alerts.criticalCount >= 2);
  });

  it('preserves strict cross-tenant isolation and RBAC enforcement after Phase 5A.1 hardening', async () => {
    const otherUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-other'].uid,
      TEST_TOKENS['tok-5a1-other'].email,
      TEST_TOKENS['tok-5a1-other'].name
    );
    const isolatedOrg = await createOrganizationForUser(otherUser.id, otherUser.email, {
      name: `Tenant Guard Org ${Date.now()}`,
    });

    // memberUser (belongs to Acme, not isolatedOrg) must receive 403 on isolatedOrg bundle
    const bundleRes = await fetch(`${baseUrl}/api/organizations/${isolatedOrg.id}/bundle`, {
      headers: { Authorization: 'Bearer tok-5a1-member' },
    });
    assert.equal(bundleRes.status, 403);
  });

  it('enforces strict IP rate limits in production mode without test prefixes or Authorization bypass', async () => {
    const fakeReqA = {
      ip: '203.0.113.42',
      headers: { authorization: 'Bearer attacker-token-1' },
    } as any;
    const fakeReqB = {
      ip: '203.0.113.42',
      headers: { authorization: 'Bearer attacker-token-2' },
    } as any;

    const prodKeyA = buildRateLimitBucketKey(fakeReqA, { scope: 'api-mutation' }, { NODE_ENV: 'production' });
    const prodKeyB = buildRateLimitBucketKey(fakeReqB, { scope: 'api-mutation' }, { NODE_ENV: 'production' });

    assert.equal(prodKeyA.bucketKey, 'api-mutation:203.0.113.42');
    assert.equal(
      prodKeyA.bucketKey,
      prodKeyB.bucketKey,
      'Production rate-limit keys must ignore unverified Authorization headers so rotating tokens cannot bypass IP limits'
    );

    // Exercise live middleware under NODE_ENV=production to verify real 429 enforcement at maxRequests+1
    const prodScope = `prod-rl-check-${Date.now()}`;
    const app = express();
    app.post(
      '/mutate',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 3,
        scope: prodScope,
        failMode: 'closed',
      }),
      (_req, res) => res.status(201).json({ ok: true })
    );

    const started = await startServer(app);
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await fetch(`${started.baseUrl}/mutate`, {
          method: 'POST',
          headers: { Authorization: `Bearer rotating-token-${i}` },
        });
        statuses.push(res.status);
      }
      assert.deepEqual(
        statuses,
        [201, 201, 201, 429],
        'Production mode must allow exactly 3 requests and return 429 on request 4 even with different Bearer tokens'
      );

      const rows = await db
        .select()
        .from(rateLimitBuckets)
        .where(eq(rateLimitBuckets.scope, prodScope));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].bucketKey.startsWith(`${prodScope}:`), true);
      assert.equal(rows[0].hitCount, 4);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await db.delete(rateLimitBuckets).where(eq(rateLimitBuckets.scope, prodScope));
      await closeServer(started.server);
    }
  });

  it('isolates independent test users and test process namespaces while enforcing exact configured 429 limits and preserving RBAC/tenant checks', async () => {
    const scope = `test-iso-scope-${Date.now()}`;
    const app = express();
    app.post(
      '/action',
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 2,
        scope,
        failMode: 'closed',
      }),
      (_req, res) => res.status(201).json({ ok: true })
    );

    const started = await startServer(app);
    try {
      // 1. User A exceeds maxRequests=2 -> gets [201, 201, 429]
      const userAStatuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await fetch(`${started.baseUrl}/action`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-5a1-owner' },
        });
        userAStatuses.push(res.status);
      }
      assert.deepEqual(userAStatuses, [201, 201, 429]);

      // 2. Independent User B on same loopback IP is NOT affected by User A's exhausted quota
      const userBStatuses: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await fetch(`${started.baseUrl}/action`, {
          method: 'POST',
          headers: { Authorization: 'Bearer tok-5a1-member' },
        });
        userBStatuses.push(res.status);
      }
      assert.deepEqual(userBStatuses, [201, 201, 429]);

      // 3. Simulated separate CI test process namespace sharing PostgreSQL is NOT blocked by prior suite
      setRateLimitTestNamespaceForTesting(`ci-suite-b-${Date.now()}`);
      const suiteBRes = await fetch(`${started.baseUrl}/action`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-5a1-owner' },
      });
      assert.equal(suiteBRes.status, 201);
      await resetRateLimitBucketsAsyncForTesting();
    } finally {
      setRateLimitTestNamespaceForTesting(null);
      await db.delete(rateLimitBuckets).where(eq(rateLimitBuckets.scope, scope));
      await closeServer(started.server);
    }

    // 4. Exhausting one test user's mutation quota on the real app must NOT cause 429 on another user's RBAC/tenant isolation checks
    const ownerUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-owner'].uid,
      TEST_TOKENS['tok-5a1-owner'].email,
      TEST_TOKENS['tok-5a1-owner'].name
    );
    const otherUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-other'].uid,
      TEST_TOKENS['tok-5a1-other'].email,
      TEST_TOKENS['tok-5a1-other'].name
    );
    const tenantOrg = await createOrganizationForUser(ownerUser.id, ownerUser.email, {
      name: `RBAC After Quota Org ${Date.now()}`,
    });

    // Attach member as viewer (non-admin) in tenantOrg to verify RBAC 403
    const memberUser = await getOrCreateUser(
      TEST_TOKENS['tok-5a1-member'].uid,
      TEST_TOKENS['tok-5a1-member'].email,
      TEST_TOKENS['tok-5a1-member'].name
    );
    await db
      .insert(organizationMemberships)
      .values({
        organizationId: tenantOrg.id,
        userId: memberUser.id,
        role: 'viewer',
        status: 'active',
      })
      .onConflictDoUpdate({
        target: [organizationMemberships.organizationId, organizationMemberships.userId],
        set: { role: 'viewer', status: 'active' },
      });

    // Exhaust tok-5a1-owner's 15-request org-create quota until 429 is returned
    let ownerHit429 = false;
    for (let i = 0; i < 16; i += 1) {
      const r = await fetch(`${baseUrl}/api/organizations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-5a1-owner',
        },
        body: JSON.stringify({ name: '' }), // invalid name -> 400 until 16th hits 429
      });
      if (r.status === 429) {
        ownerHit429 = true;
        break;
      }
    }
    assert.equal(ownerHit429, true, 'Owner must hit 429 once actual configured org-create limit (15) is exceeded');

    // Independent test user (tok-5a1-other) on the exact same org-create scope must NOT be blocked by owner's 429
    const otherOrgCreateRes = await fetch(`${baseUrl}/api/organizations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-5a1-other',
      },
      body: JSON.stringify({ name: '' }),
    });
    assert.equal(
      otherOrgCreateRes.status,
      400,
      'Independent test user must reach endpoint validation (400), not inherit another user’s 429'
    );

    // Cross-tenant user (tok-5a1-other) must still reach tenant isolation check (403, NOT 429)
    const crossTenantRes = await fetch(`${baseUrl}/api/organizations/${tenantOrg.id}/records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-5a1-other',
      },
      body: JSON.stringify({ entityType: 'customer', moduleKey: 'crm', payload: { name: 'Blocked' } }),
    });
    assert.equal(crossTenantRes.status, 403, 'Cross-tenant check must reach 403 authorization, not 429');

    // Viewer user (tok-5a1-member) must still reach RBAC check (403, NOT 429)
    const viewerRbacRes = await fetch(`${baseUrl}/api/organizations/${tenantOrg.id}/records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok-5a1-member',
      },
      body: JSON.stringify({ entityType: 'customer', moduleKey: 'crm', payload: { name: 'Blocked Viewer' } }),
    });
    assert.equal(viewerRbacRes.status, 403, 'Viewer RBAC check must reach 403 authorization, not 429');

    assert.ok(otherUser.id > 0);
  });
});
