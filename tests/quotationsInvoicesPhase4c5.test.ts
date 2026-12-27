import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import { organizations, users, organizationMemberships, quotations, invoices, tasks } from '../src/db/schema.ts';
import { setTokenVerifierForTesting, resetAuthRuntimeTelemetryForTesting } from '../src/middleware/auth.ts';

test('Phase 4C-5: Quotation / Invoice RBAC, Atomic Conversion & Kanban Transitions', async (t) => {
  resetAuthRuntimeTelemetryForTesting();

  let testUidCounter = 1000;
  const generateTestUid = () => `test_uid_4c5_${testUidCounter++}`;

  const app = createApp();
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 3000;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Setup Organizations and Users
    const [org1] = await db.insert(organizations).values({ name: 'Alpha Corp 4C5', slug: 'alpha-4c5', currency: 'INR' }).returning();
    const [org2] = await db.insert(organizations).values({ name: 'Beta Corp 4C5', slug: 'beta-4c5', currency: 'INR' }).returning();

    const ownerUid = generateTestUid();
    const [ownerUser] = await db.insert(users).values({ uid: ownerUid, email: `owner_${ownerUid}@nexora.io`, fullName: 'Alpha Owner' }).returning();
    await db.insert(organizationMemberships).values({ organizationId: org1.id, userId: ownerUser.id, role: 'owner', status: 'active' });

    const employeeUid = generateTestUid();
    const [employeeUser] = await db.insert(users).values({ uid: employeeUid, email: `emp_${employeeUid}@nexora.io`, fullName: 'Alpha Employee' }).returning();
    await db.insert(organizationMemberships).values({ organizationId: org1.id, userId: employeeUser.id, role: 'employee', status: 'active' });

    const hackerUid = generateTestUid();
    const [hackerUser] = await db.insert(users).values({ uid: hackerUid, email: `hacker_${hackerUid}@nexora.io`, fullName: 'Beta Hacker' }).returning();
    await db.insert(organizationMemberships).values({ organizationId: org2.id, userId: hackerUser.id, role: 'owner', status: 'active' });

    setTokenVerifierForTesting(async (token: string) => {
      if (token === 'token_owner') return { uid: ownerUid, email: ownerUser.email! } as any;
      if (token === 'token_employee') return { uid: employeeUid, email: employeeUser.email! } as any;
      if (token === 'token_hacker') return { uid: hackerUid, email: hackerUser.email! } as any;
      throw new Error('Invalid test token');
    });

    // Test 1: Authorized quotation creation by owner
    await t.test('1. Authorized quotation creation', async () => {
      const res = await fetch(`${baseUrl}/api/organizations/${org1.id}/quotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_owner' },
        body: JSON.stringify({
          clientName: 'Acme Client',
          clientEmail: 'client@acme.com',
          status: 'draft',
          validUntil: '2026-12-31',
          taxRate: 18,
          items: [{ productName: 'Enterprise Cloud License', quantity: 2, unitPrice: 5000 }]
        }),
      });
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.ok(data.quotation);
      assert.equal(data.quotation.clientName, 'Acme Client');
    });

    // Test 3: Cross-organization quotation access (Hacker accessing Org1 quotation)
    await t.test('3. Cross-organization quotation access', async () => {
      const listRes = await fetch(`${baseUrl}/api/organizations/${org1.id}/quotations`, {
        headers: { Authorization: 'Bearer token_hacker' },
      });
      assert.equal(listRes.status, 404);
    });

    // Test 7: Atomic quotation-to-invoice conversion & Test 8: Duplicate conversion prevention
    await t.test('7 & 8. Atomic conversion & duplicate prevention', async () => {
      // Create quotation first
      const createRes = await fetch(`${baseUrl}/api/organizations/${org1.id}/quotations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_owner' },
        body: JSON.stringify({
          clientName: 'Beta Client',
          clientEmail: 'beta@client.com',
          status: 'sent',
          validUntil: '2026-12-31',
          taxRate: 18,
          items: [{ productName: 'Consulting', quantity: 1, unitPrice: 10000 }]
        }),
      });
      const createData = await createRes.json();
      const qId = createData.quotation.id;

      // Convert to invoice
      const convertRes = await fetch(`${baseUrl}/api/organizations/${org1.id}/quotations/${qId}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_owner' },
        body: JSON.stringify({ targetType: 'invoice' }),
      });
      assert.equal(convertRes.status, 201);
      const convertData = await convertRes.json();
      assert.ok(convertData.invoice);

      // Attempt duplicate conversion
      const dupRes = await fetch(`${baseUrl}/api/organizations/${org1.id}/quotations/${qId}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_owner' },
        body: JSON.stringify({ targetType: 'invoice' }),
      });
      assert.equal(dupRes.status, 409);
    });

    // Test 10 & 11: Kanban transition tests
    await t.test('10 & 11. Kanban task status transitions', async () => {
      const [task] = await db.insert(tasks).values({
        organizationId: org1.id,
        title: 'Test Kanban Task',
        status: 'todo',
        priority: 'medium',
      }).returning();

      // Valid transition: todo -> in_progress
      const resValid = await fetch(`${baseUrl}/api/organizations/${org1.id}/tasks/${task.id}/kanban`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_owner' },
        body: JSON.stringify({ status: 'in_progress', sequence: 0 }),
      });
      assert.equal(resValid.status, 200);

      // Cross-organization task kanban update
      const resHacker = await fetch(`${baseUrl}/api/organizations/${org1.id}/tasks/${task.id}/kanban`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_hacker' },
        body: JSON.stringify({ status: 'done', sequence: 1 }),
      });
      assert.equal(resHacker.status, 403);
    });

  } finally {
    server.close();
  }
});
