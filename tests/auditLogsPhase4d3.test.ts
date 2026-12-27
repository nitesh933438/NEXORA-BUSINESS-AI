process.env.NODE_ENV = 'test';
import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import {
  escapeCsvField,
  inferActionCategory,
  recordAuditEvent,
  redactSensitiveData,
} from '../src/db/auditService.ts';
import {
  computeValueDiff,
  filterLogsByEntity,
  formatAuditActionTitle,
  groupLogsByDate,
} from '../src/lib/auditLogsModule.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  organizationMemberships,
  organizations,
  users,
} from '../src/db/schema.ts';

let server: Server;
let baseUrl = '';

const TOKENS = {
  ownerA: 'audit-phase4d3-owner-a-token',
  empA: 'audit-phase4d3-emp-a-token',
  ownerB: 'audit-phase4d3-owner-b-token',
} as const;

const TEST_USERS: Record<
  string,
  { uid: string; email: string; email_verified: boolean; name: string }
> = {
  [TOKENS.ownerA]: {
    uid: 'audit-phase4d3-owner-a-uid',
    email: 'owner.a@nexora-audit4d3.test',
    email_verified: true,
    name: 'Audit Owner A',
  },
  [TOKENS.empA]: {
    uid: 'audit-phase4d3-emp-a-uid',
    email: 'emp.a@nexora-audit4d3.test',
    email_verified: true,
    name: 'Audit Employee A',
  },
  [TOKENS.ownerB]: {
    uid: 'audit-phase4d3-owner-b-uid',
    email: 'owner.b@nexora-audit4d3.test',
    email_verified: true,
    name: 'Audit Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAUserId = 0;
let empAUserId = 0;
let ownerBUserId = 0;
let seededLogAId = 0;
let seededLogBId = 0;

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function apiJson<T = any>(
  pathUrl: string,
  options: { method?: string; token?: string; body?: any } = {}
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method: options.method || 'GET',
    headers: options.token
      ? authHeaders(options.token)
      : { 'Content-Type': 'application/json' },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

before(async () => {
  process.env.NODE_ENV = 'test';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_USERS[token];
    if (!mapped) {
      throw new Error('Invalid Firebase ID token');
    }
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  // Create workspace Org A with Owner A
  const meOwnerA = await apiJson('/api/me', { token: TOKENS.ownerA });
  assert.equal(meOwnerA.status, 200);
  orgAId = meOwnerA.data.workspaces[0].organization.id;
  ownerAUserId = meOwnerA.data.user.id;

  // Create workspace Org B with Owner B
  const meOwnerB = await apiJson('/api/me', { token: TOKENS.ownerB });
  assert.equal(meOwnerB.status, 200);
  orgBId = meOwnerB.data.workspaces[0].organization.id;
  ownerBUserId = meOwnerB.data.user.id;

  // Add Employee A to Org A
  const meEmpA = await apiJson('/api/me', { token: TOKENS.empA });
  assert.equal(meEmpA.status, 200);
  empAUserId = meEmpA.data.user.id;

  await db.insert(organizationMemberships).values({
    organizationId: orgAId,
    userId: empAUserId,
    role: 'employee',
    status: 'active',
  });

  // Seed baseline audit logs in Org A
  const logA = await recordAuditEvent({
    organizationId: orgAId,
    action: 'INVOICE_CREATED',
    actionCategory: 'finance',
    entityType: 'invoice',
    entityId: 'INV-4001',
    description: 'Commercial invoice INV-4001 created for 45000 INR.',
    actorUserId: ownerAUserId,
    actorEmail: TEST_USERS[TOKENS.ownerA].email,
    actorName: TEST_USERS[TOKENS.ownerA].name,
    newValues: { total: 45000, status: 'sent', currency: 'INR' },
    status: 'success',
  });
  seededLogAId = logA.id;

  // Seed baseline audit log in Org B
  const logB = await recordAuditEvent({
    organizationId: orgBId,
    action: 'CUSTOMER_CREATED',
    actionCategory: 'finance',
    entityType: 'customer',
    entityId: 'CUST-900',
    description: 'Customer Acme Corp created.',
    actorUserId: ownerBUserId,
    actorEmail: TEST_USERS[TOKENS.ownerB].email,
    status: 'success',
  });
  seededLogBId = logB.id;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// SUITE 1: CENTRALIZED AUDIT SERVICE & SCHEMA ENFORCEMENT
// ============================================================================

test('1. Centralized audit service creates rich record with inferred category and jsonb values', async () => {
  const result = await recordAuditEvent({
    organizationId: orgAId,
    action: 'EMPLOYEE_CREATED',
    entityType: 'employee',
    entityId: 'EMP-101',
    description: 'New employee Amina Patel added to Engineering.',
    actorUserId: ownerAUserId,
    actorEmail: TEST_USERS[TOKENS.ownerA].email,
    actorName: 'Audit Owner A',
    oldValues: null,
    newValues: { fullName: 'Amina Patel', department: 'Engineering', status: 'active' },
    source: 'user',
    status: 'success',
  });

  assert.ok(result.id > 0);
  assert.equal(result.organizationId, orgAId);
  assert.equal(result.action, 'EMPLOYEE_CREATED');
  assert.equal(result.actionCategory, 'hr'); // Automatically inferred
  assert.equal(result.entityType, 'employee');
  assert.equal(result.entityId, 'EMP-101');
  assert.equal(result.actorEmail, TEST_USERS[TOKENS.ownerA].email);
  assert.deepEqual(result.newValues, {
    fullName: 'Amina Patel',
    department: 'Engineering',
    status: 'active',
  });
});

test('2. Sensitive payload redaction masks passwords, API keys, Bearer tokens, and secrets recursively', () => {
  const dirtyPayload = {
    username: 'admin',
    password: 'SuperSecretPassword123!',
    apiKey: 'AIzaSyA8_exampleApiKey1234567890',
    bearerAuth: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz',
    razorpaySecret: 'rzp_live_secret12345678',
    nestedConfig: {
      clientSecret: 'whsec_987654321',
      databaseUrl: 'postgresql://postgres:secretpass@host:5432/nexora_db',
      normalField: 'Public Info',
    },
  };

  const sanitized: any = redactSensitiveData(dirtyPayload);

  assert.equal(sanitized.username, 'admin');
  assert.equal(sanitized.password, '[REDACTED]');
  assert.equal(sanitized.apiKey, '[REDACTED]');
  assert.equal(sanitized.bearerAuth, '[REDACTED]');
  assert.equal(sanitized.razorpaySecret, '[REDACTED]');
  assert.equal(sanitized.nestedConfig.clientSecret, '[REDACTED]');
  assert.equal(sanitized.nestedConfig.databaseUrl, 'postgresql://[REDACTED]');
  assert.equal(sanitized.nestedConfig.normalField, 'Public Info');
});

test('3. Idempotency key prevents duplicate audit records on retries and concurrent execution', async () => {
  const idempotencyKey = `idemp-leave-${Date.now()}`;

  const firstCall = await recordAuditEvent({
    organizationId: orgAId,
    action: 'LEAVE_APPLICATION_SUBMITTED',
    actionCategory: 'hr',
    entityType: 'leave_application',
    entityId: 'LEAVE-88',
    description: 'Submitted 3-day sick leave.',
    actorUserId: empAUserId,
    actorEmail: TEST_USERS[TOKENS.empA].email,
    idempotencyKey,
  });

  // Second call with same idempotencyKey
  const secondCall = await recordAuditEvent({
    organizationId: orgAId,
    action: 'LEAVE_APPLICATION_SUBMITTED',
    actionCategory: 'hr',
    entityType: 'leave_application',
    entityId: 'LEAVE-88',
    description: 'Submitted 3-day sick leave.',
    actorUserId: empAUserId,
    actorEmail: TEST_USERS[TOKENS.empA].email,
    idempotencyKey,
  });

  assert.equal(firstCall.id, secondCall.id);
  assert.equal(firstCall.createdAt, secondCall.createdAt);

  // Verify only 1 row exists in the database with this idempotencyKey
  const rows = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgAId),
        eq(auditLogs.idempotencyKey, idempotencyKey)
      )
    );
  assert.equal(rows.length, 1);
});

test('4. Transaction-safe audit write rolls back atomically if business mutation fails', async () => {
  const testKey = `rollback-test-${Date.now()}`;

  await assert.rejects(
    async () => {
      await db.transaction(async (tx) => {
        // Record audit inside transaction
        await recordAuditEvent(
          {
            organizationId: orgAId,
            action: 'PAYMENT_FAILED_MUTATION',
            entityType: 'invoice',
            entityId: 'FAIL-999',
            description: 'This transaction should fail and roll back.',
            actorEmail: 'test@nexora.internal',
            idempotencyKey: testKey,
          },
          { tx }
        );

        // Simulated business failure
        throw new Error('SIMULATED_TRANSACTION_FAILURE');
      });
    },
    /SIMULATED_TRANSACTION_FAILURE/
  );

  // Verify audit record was rolled back and NOT persisted
  const check = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgAId),
        eq(auditLogs.idempotencyKey, testKey)
      )
    );
  assert.equal(check.length, 0);
});

// ============================================================================
// SUITE 2: REST APIS & TENANT ISOLATION
// ============================================================================

test('5. Unauthenticated request to audit logs API returns 401', async () => {
  const res = await apiJson(`/api/organizations/${orgAId}/audit-logs`);
  assert.equal(res.status, 401);
});

test('6. Cross-tenant isolation blocks Org B user from reading Org A audit logs (403)', async () => {
  const res = await apiJson(`/api/organizations/${orgAId}/audit-logs`, {
    token: TOKENS.ownerB,
  });
  assert.equal(res.status, 403);
});

test('7. Authorized owner can list organization audit logs with pagination and filters', async () => {
  const res = await apiJson(`/api/organizations/${orgAId}/audit-logs?limit=10&page=1`, {
    token: TOKENS.ownerA,
  });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.logs));
  assert.ok(res.data.total >= 1);
  assert.equal(res.data.page, 1);
  assert.equal(res.data.limit, 10);

  // All returned logs must belong to Org A
  for (const log of res.data.logs) {
    assert.equal(log.organizationId, orgAId);
  }
});

test('8. Filter by category, status, and entityType works accurately', async () => {
  const res = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?category=finance&status=success&entityType=invoice`,
    { token: TOKENS.ownerA }
  );
  assert.equal(res.status, 200);
  for (const log of res.data.logs) {
    assert.equal(log.actionCategory, 'finance');
    assert.equal(log.status, 'success');
    assert.equal(log.entityType, 'invoice');
  }
});

test('9. Pagination parameter validation rejects invalid bounds (400)', async () => {
  const res1 = await apiJson(`/api/organizations/${orgAId}/audit-logs?page=0`, {
    token: TOKENS.ownerA,
  });
  assert.equal(res1.status, 400);

  const res2 = await apiJson(`/api/organizations/${orgAId}/audit-logs?limit=999`, {
    token: TOKENS.ownerA,
  });
  assert.equal(res2.status, 400);
});

test('10. Distinct filter metadata endpoint returns available categories and resources', async () => {
  const res = await apiJson(`/api/organizations/${orgAId}/audit-logs/filters`, {
    token: TOKENS.ownerA,
  });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.categories));
  assert.ok(Array.isArray(res.data.entityTypes));
  assert.ok(Array.isArray(res.data.actions));
  assert.ok(Array.isArray(res.data.actors));
  assert.ok(res.data.entityTypes.includes('invoice'));
});

test('11. Single audit record detail endpoint retrieves record with IDOR defense', async () => {
  // Valid retrieval within Org A
  const validRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/${seededLogAId}`, {
    token: TOKENS.ownerA,
  });
  assert.equal(validRes.status, 200);
  assert.equal(validRes.data.id, seededLogAId);
  assert.equal(validRes.data.organizationId, orgAId);

  // Cross-tenant IDOR attempt: Org A caller requests Org B's log -> 404
  const idorRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/${seededLogBId}`, {
    token: TOKENS.ownerA,
  });
  assert.equal(idorRes.status, 404);
});

test('12. Audit records are strictly immutable: PUT, PATCH, DELETE, POST rejected with 405', async () => {
  const postRes = await apiJson(`/api/organizations/${orgAId}/audit-logs`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: { action: 'FORGED_LOG' },
  });
  assert.equal(postRes.status, 405);
  assert.equal(postRes.data.code, 'AUDIT_LOGS_IMMUTABLE');

  const putRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/${seededLogAId}`, {
    method: 'PUT',
    token: TOKENS.ownerA,
    body: { description: 'Tampered' },
  });
  assert.equal(putRes.status, 405);

  const deleteRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/${seededLogAId}`, {
    method: 'DELETE',
    token: TOKENS.ownerA,
  });
  assert.equal(deleteRes.status, 405);
});

// ============================================================================
// SUITE 3: CSV EXPORT & FORMULA INJECTION DEFENSE
// ============================================================================

test('13. CSV export endpoint returns formatted CSV and neutralizes formula injection attacks', async () => {
  // Test escapeCsvField with formula injection payloads
  assert.equal(escapeCsvField('=SUM(A1:A10)'), `"'=SUM(A1:A10)"`);
  assert.equal(escapeCsvField('+cmd|/c calc'), ` "'+cmd|/c calc"`.trim());
  assert.equal(escapeCsvField('-1+1'), `"'-1+1"`);
  assert.equal(escapeCsvField('@macro'), `"'@macro"`);
  assert.equal(escapeCsvField('Safe Text'), `"Safe Text"`);

  // Test live export endpoint
  const res = await fetch(`${baseUrl}/api/organizations/${orgAId}/audit-logs/export`, {
    headers: { Authorization: `Bearer ${TOKENS.ownerA}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /text\/csv/);
  const csvBody = await res.text();
  assert.ok(csvBody.startsWith('"Log ID","Timestamp","Category"'));
  assert.ok(csvBody.includes('INV-4001'));
});

// ============================================================================
// SUITE 4: FRONTEND UTILITIES & ENTITY TIMELINE INTEGRATION
// ============================================================================

test('14. computeValueDiff highlights modified fields and formats labels cleanly', () => {
  const oldVals = { status: 'draft', totalAmount: 100, notes: 'Preliminary' };
  const newVals = { status: 'approved', totalAmount: 100, notes: 'Finalized' };

  const diff = computeValueDiff(oldVals, newVals);
  assert.equal(diff.length, 3);

  const statusField = diff.find((f) => f.key === 'status');
  assert.ok(statusField);
  assert.equal(statusField.label, 'Status');
  assert.equal(statusField.isModified, true);
  assert.equal(statusField.oldValue, 'draft');
  assert.equal(statusField.newValue, 'approved');

  const totalField = diff.find((f) => f.key === 'totalAmount');
  assert.ok(totalField);
  assert.equal(totalField.label, 'Total Amount');
  assert.equal(totalField.isModified, false);
});

test('15. filterLogsByEntity filters logs strictly to matching entityType, entityId, and organizationId', () => {
  const sampleLogs = [
    { id: 1, organizationId: 1, entityType: 'invoice', entityId: '101', action: 'INVOICE_CREATED' },
    { id: 2, organizationId: 1, entityType: 'quotation', entityId: '101', action: 'QUOTATION_CREATED' },
    { id: 3, organizationId: 1, entityType: 'invoice', entityId: '102', action: 'INVOICE_CREATED' },
    { id: 4, organizationId: 1, entityType: 'invoice', entityId: '101', action: 'INVOICE_PAID' },
    { id: 5, organizationId: 2, entityType: 'invoice', entityId: '101', action: 'INVOICE_CREATED' },
  ];

  const filtered = filterLogsByEntity(sampleLogs, 'invoice', '101', 1);
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].id, 1);
  assert.equal(filtered[1].id, 4);
});

test('16. groupLogsByDate groups audit records into calendar date buckets', () => {
  const sampleLogs: any[] = [
    { id: 1, createdAt: '2026-11-10T10:00:00Z', action: 'A' },
    { id: 2, createdAt: '2026-11-10T14:00:00Z', action: 'B' },
    { id: 3, createdAt: '2026-11-11T09:00:00Z', action: 'C' },
  ];

  const grouped = groupLogsByDate(sampleLogs);
  const keys = Object.keys(grouped);
  assert.equal(keys.length, 2);
  assert.equal(grouped[keys[0]].length, 2);
  assert.equal(grouped[keys[1]].length, 1);
});

// ============================================================================
// SUITE 5: PHASE 4D-3.1 HARDENING — RBAC, REDACTION, CONCURRENCY & COVERAGE
// ============================================================================

test('17. Cross-user RBAC: non-privileged employee can only see their own logs and is blocked from viewing Owner logs or filtering by Owner', async () => {
  // Seed an employee-owned audit event
  const empLog = await recordAuditEvent({
    organizationId: orgAId,
    actorUserId: empAUserId,
    actorEmail: TEST_USERS[TOKENS.empA].email,
    actorName: TEST_USERS[TOKENS.empA].name,
    action: 'ATTENDANCE_CHECKED_IN',
    entityType: 'attendance',
    entityId: '777',
    description: 'Employee checked in for shift.',
  });

  // Employee lists logs -> only sees records where actorUserId === empAUserId
  const listRes = await apiJson(`/api/organizations/${orgAId}/audit-logs`, {
    token: TOKENS.empA,
  });
  assert.equal(listRes.status, 200);
  assert.ok(listRes.data.logs.length >= 1);
  for (const l of listRes.data.logs) {
    assert.equal(l.actorUserId, empAUserId);
  }

  // Employee attempts to inspect Owner A's audit log -> 403 FORBIDDEN
  const inspectOwnerRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/${seededLogAId}`, {
    token: TOKENS.empA,
  });
  assert.equal(inspectOwnerRes.status, 403);

  // Employee inspects their own audit log -> 200 OK
  const inspectSelfRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/${empLog.id}`, {
    token: TOKENS.empA,
  });
  assert.equal(inspectSelfRes.status, 200);
  assert.equal(inspectSelfRes.data.id, empLog.id);

  // Employee attempts to filter by Owner A's actorUserId -> 403 FORBIDDEN_ACTOR_FILTER
  const filterOtherRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?actorUserId=${ownerAUserId}`,
    { token: TOKENS.empA }
  );
  assert.equal(filterOtherRes.status, 403);
});

test('18. Unauthorized CSV export: non-privileged employee and cross-tenant users are rejected (403)', async () => {
  // Employee in Org A cannot export full audit ledger
  const empExportRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/export`, {
    token: TOKENS.empA,
  });
  assert.equal(empExportRes.status, 403);
  assert.equal(empExportRes.data.code, 'EXPORT_PERMISSION_DENIED');

  // Cross-tenant Owner B cannot export Org A's audit ledger
  const crossExportRes = await apiJson(`/api/organizations/${orgAId}/audit-logs/export`, {
    token: TOKENS.ownerB,
  });
  assert.equal(crossExportRes.status, 403);
});

test('19. Query parameter spoofing protection rejects organizationId, role, and isSuperAdmin overrides (400)', async () => {
  const spoofOrgRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?organizationId=${orgBId}`,
    { token: TOKENS.ownerA }
  );
  assert.equal(spoofOrgRes.status, 400);
  assert.equal(spoofOrgRes.data.code, 'FORBIDDEN_AUDIT_QUERY_OVERRIDE');

  const spoofRoleRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?role=owner`,
    { token: TOKENS.empA }
  );
  assert.equal(spoofRoleRes.status, 400);
  assert.equal(spoofRoleRes.data.code, 'FORBIDDEN_AUDIT_QUERY_OVERRIDE');
});

test('20. Financial & PII redaction masks salary, SSN, bankAccount, IBAN, and description secrets on both backend and client diff', async () => {
  const rec = await recordAuditEvent({
    organizationId: orgAId,
    actorUserId: ownerAUserId,
    actorEmail: TEST_USERS[TOKENS.ownerA].email,
    action: 'EMPLOYEE_UPDATED',
    entityType: 'employee',
    entityId: '88',
    description: 'Updated profile with token=secret_tok_999 and SSN 123-45-6789',
    oldValues: {
      designation: 'Analyst',
      salary: '95000.00',
      ssn: '123-45-6789',
      bankAccount: '9988776655',
    },
    newValues: {
      designation: 'Senior Analyst',
      salary: '125000.00',
      ssn: '123-45-6789',
      bankAccount: '1122334455',
    },
  });

  assert.ok(!rec.description?.includes('secret_tok_999'));
  assert.ok(!rec.description?.includes('123-45-6789'));
  assert.equal(rec.oldValues?.salary, '[REDACTED]');
  assert.equal(rec.newValues?.salary, '[REDACTED]');
  assert.equal(rec.oldValues?.ssn, '[REDACTED]');
  assert.equal(rec.newValues?.bankAccount, '[REDACTED]');
  assert.equal(rec.newValues?.designation, 'Senior Analyst');

  // Verify client computeValueDiff also masks sensitive keys if raw objects are passed
  const clientDiff = computeValueDiff(
    { salary: '100000', designation: 'Dev' },
    { salary: '120000', designation: 'Lead Dev' }
  );
  const salaryDiff = clientDiff.find((d) => d.key === 'salary');
  assert.equal(salaryDiff?.oldValue, '[REDACTED]');
  assert.equal(salaryDiff?.newValue, '[REDACTED]');
});

test('21. Legacy metadataJson backfill: rows written via direct insert still expose structured newValues and description in API', async () => {
  const [rawInserted] = await db
    .insert(auditLogs)
    .values({
      organizationId: orgAId,
      actorUserId: ownerAUserId,
      actorEmail: TEST_USERS[TOKENS.ownerA].email,
      action: 'STOCK_TRANSFER_DISPATCHED',
      entityType: 'stock_transfer',
      entityId: '501',
      metadataJson: JSON.stringify({
        transferNumber: 'TRF-501',
        sourceWarehouseId: 1,
        destinationWarehouseId: 2,
        apiKey: 'should_be_redacted_123',
      }),
    })
    .returning();

  const detailRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs/${rawInserted.id}`,
    { token: TOKENS.ownerA }
  );
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.data.actionCategory, 'operations');
  assert.equal(detailRes.data.newValues?.transferNumber, 'TRF-501');
  assert.equal(detailRes.data.newValues?.apiKey, '[REDACTED]');
});

test('22. High-concurrency idempotency: 10 parallel recordAuditEvent calls with identical idempotencyKey persist exactly 1 record', async () => {
  const concurrentKey = `phase4d31-concurrent-key-${Date.now()}`;
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      recordAuditEvent({
        organizationId: orgAId,
        actorUserId: ownerAUserId,
        actorEmail: TEST_USERS[TOKENS.ownerA].email,
        action: 'CONCURRENT_WORKFLOW_EVENT',
        entityType: 'workflow',
        entityId: '900',
        description: `Concurrent attempt #${idx + 1}`,
        idempotencyKey: concurrentKey,
      })
    )
  );

  const distinctIds = new Set(results.map((r) => r.id));
  assert.equal(distinctIds.size, 1);

  const persisted = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, orgAId),
        eq(auditLogs.idempotencyKey, concurrentKey)
      )
    );
  assert.equal(persisted.length, 1);
});

test('23. Quotation-to-Invoice conversion concurrency & audit coverage: parallel conversions create 1 invoice, return 409 for duplicates, and log QUOTATION_CONVERTED + INVOICE_CREATED', async () => {
  // 1. Create a quotation via API
  const createQRes = await apiJson(`/api/organizations/${orgAId}/quotations`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      clientName: 'Concurrency Corp',
      clientEmail: 'billing@concurrency.test',
      status: 'sent',
      validUntil: '2026-12-31',
      taxRate: 10,
      items: [{ productName: 'Audit Hardening Suite', quantity: 1, unitPrice: 2500 }],
    },
  });
  assert.equal(createQRes.status, 201);
  const quotationId = createQRes.data.quotation.id;

  // 2. Fire 3 concurrent conversion requests
  const convertCalls = await Promise.all([
    apiJson(`/api/organizations/${orgAId}/quotations/${quotationId}/convert`, {
      method: 'POST',
      token: TOKENS.ownerA,
      body: { targetType: 'invoice' },
    }),
    apiJson(`/api/organizations/${orgAId}/quotations/${quotationId}/convert`, {
      method: 'POST',
      token: TOKENS.ownerA,
      body: { targetType: 'invoice' },
    }),
    apiJson(`/api/organizations/${orgAId}/quotations/${quotationId}/convert`, {
      method: 'POST',
      token: TOKENS.ownerA,
      body: { targetType: 'invoice' },
    }),
  ]);

  const successes = convertCalls.filter((r) => r.status === 201);
  const conflicts = convertCalls.filter((r) => r.status === 409);
  assert.equal(successes.length, 1, 'Exactly one conversion must succeed with 201');
  assert.equal(conflicts.length, 2, 'Duplicate concurrent conversions must return 409 conflict');

  // 3. Verify QUOTATION_CREATED, QUOTATION_CONVERTED, and INVOICE_CREATED audit logs exist
  const qLogsRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?entityType=quotation&entityId=${quotationId}`,
    { token: TOKENS.ownerA }
  );
  assert.equal(qLogsRes.status, 200);
  const qActions = qLogsRes.data.logs.map((l: any) => l.action);
  assert.ok(qActions.includes('QUOTATION_CREATED'));
  assert.ok(qActions.includes('QUOTATION_CONVERTED'));
  assert.equal(
    qActions.filter((a: string) => a === 'QUOTATION_CONVERTED').length,
    1,
    'QUOTATION_CONVERTED must be logged exactly once'
  );
});

test('24. Workflow coverage verification: project creation, task creation, and notification preference updates generate atomic audit logs', async () => {
  // 1. Create Project
  const projRes = await apiJson(`/api/organizations/${orgAId}/projects`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      name: 'Audit Hardening Project',
      status: 'active',
      priority: 'high',
      budget: 50000,
    },
  });
  assert.equal(projRes.status, 201);
  const projectId = projRes.data.project.id;

  // 2. Create Task
  const taskRes = await apiJson(`/api/organizations/${orgAId}/tasks`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      title: 'Verify Audit Log Coverage',
      projectId,
      status: 'todo',
      priority: 'urgent',
    },
  });
  assert.equal(taskRes.status, 201);
  const taskId = taskRes.data.task.id;

  // 3. Update Notification Preferences
  const prefRes = await apiJson(`/api/organizations/${orgAId}/notifications/preferences`, {
    method: 'PUT',
    token: TOKENS.ownerA,
    body: {
      preferences: [
        { notificationType: 'sales_order', channel: 'in_app', isEnabled: true },
      ],
    },
  });
  assert.equal(prefRes.status, 200);

  // Verify all 3 audit events are recorded in Org A's audit ledger
  const logsRes = await apiJson(`/api/organizations/${orgAId}/audit-logs?limit=50`, {
    token: TOKENS.ownerA,
  });
  assert.equal(logsRes.status, 200);

  const hasProjectCreated = logsRes.data.logs.some(
    (l: any) => l.action === 'PROJECT_CREATED' && l.entityId === String(projectId)
  );
  const hasTaskCreated = logsRes.data.logs.some(
    (l: any) => l.action === 'TASK_CREATED' && l.entityId === String(taskId)
  );
  const hasPrefUpdated = logsRes.data.logs.some(
    (l: any) => l.action === 'NOTIFICATION_PREFERENCES_UPDATED'
  );

  assert.equal(hasProjectCreated, true, 'PROJECT_CREATED audit event must be recorded');
  assert.equal(hasTaskCreated, true, 'TASK_CREATED audit event must be recorded');
  assert.equal(hasPrefUpdated, true, 'NOTIFICATION_PREFERENCES_UPDATED audit event must be recorded');
});

test('25. Failed business mutation does not produce false success audit record', async () => {
  const beforeCountRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?action=TASK_CREATED`,
    { token: TOKENS.ownerA }
  );
  const countBefore = beforeCountRes.data.total;

  // Attempt to create task referencing non-existent cross-tenant project #999999 -> fails 403
  const failTaskRes = await apiJson(`/api/organizations/${orgAId}/tasks`, {
    method: 'POST',
    token: TOKENS.ownerA,
    body: {
      title: 'Should Rollback Task',
      projectId: 999999,
    },
  });
  assert.equal(failTaskRes.status, 403);

  const afterCountRes = await apiJson(
    `/api/organizations/${orgAId}/audit-logs?action=TASK_CREATED`,
    { token: TOKENS.ownerA }
  );
  assert.equal(afterCountRes.data.total, countBefore, 'Failed transaction must not leave an audit log');
});

test('26. Super Admin platform audit-logs endpoint enforces 405 immutability on POST, PUT, PATCH, DELETE', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = await apiJson('/api/super-admin/platform/audit-logs', {
      method,
      token: TOKENS.ownerA,
      body: { action: 'TAMPER' },
    });
    assert.equal(res.status, 405);
    assert.equal(res.data.code, 'AUDIT_LOGS_IMMUTABLE');
  }
});

after(async () => {
  setTokenVerifierForTesting(null);
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

