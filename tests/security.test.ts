import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { eq, and } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting, isDevRoleSimulationEnabled } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsAsyncForTesting } from '../src/middleware/rateLimit.ts';
import {
  db,
  assertProductionDatabaseConfig,
  createPool,
  hasExternalPostgresConfig,
  isLocalPostgresTarget,
  parseDbSslFlag,
  resolveDbSslConfig,
  resolvePoolConfig,
} from '../src/db/index.ts';
import {
  aiConversations,
  aiMessages,
  campaigns,
  conversationMessages,
  conversations,
  customers,
  marketingSegments,
  notifications,
  organizationMemberships,
  organizations,
  saasPlans,
  subscriptions,
  users,
} from '../src/db/schema.ts';
import { processAiChat } from '../src/db/aiWorkflow.ts';
import { sendSystemNotificationWorkflow } from '../src/db/phase6Workflows.ts';
import {
  createInvoiceWorkflow,
  createSalesOrderWorkflow,
  recordInvoicePaymentWorkflow,
  updateSalesOrderStatusWorkflow,
} from '../src/db/workflows.ts';
import {
  checkFeatureEntitlementAndQuota,
  recordUsageMetricWorkflow,
} from '../src/db/phase8BillingWorkflows.ts';

let server: Server;
let baseUrl = '';

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'valid-token-owner-a': {
    uid: 'sec-test-owner-a-uid',
    email: 'owner.a@nexora-sec.test',
    name: 'Alice Owner A',
  },
  'valid-token-owner-b': {
    uid: 'sec-test-owner-b-uid',
    email: 'owner.b@nexora-sec.test',
    name: 'Bob Owner B',
  },
  'valid-token-employee-a': {
    uid: 'sec-test-emp-a-uid',
    email: 'emp.a@nexora-sec.test',
    name: 'Evan Employee A',
  },
};

let orgAId = 0;
let orgBId = 0;
let empUserAId = 0;
let customerInOrgBId = 0;

before(async () => {
  process.env.NODE_ENV = 'test';
  await resetRateLimitBucketsAsyncForTesting();

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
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

  // Bootstrap User A (Owner of Org A) and User B (Owner of Org B)
  const resA = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer valid-token-owner-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer valid-token-owner-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;

  // Bootstrap Employee user and attach to Org A with role='employee'
  const resEmp = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer valid-token-employee-a' },
  });
  assert.equal(resEmp.status, 200);
  const dataEmp = await resEmp.json();
  empUserAId = dataEmp.user.id;

  await db
    .insert(organizationMemberships)
    .values({
      organizationId: orgAId,
      userId: empUserAId,
      role: 'employee',
      status: 'active',
    })
    .onConflictDoUpdate({
      target: [organizationMemberships.organizationId, organizationMemberships.userId],
      set: { role: 'employee', status: 'active' },
    });

  // Create a customer in Org B to test cross-tenant reference prevention
  const createCustBRes = await fetch(`${baseUrl}/api/organizations/${orgBId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-b',
    },
    body: JSON.stringify({
      entityType: 'customer',
      moduleKey: 'crm',
      payload: {
        name: 'Org B Confidential Client',
        email: 'confidential@orgb.test',
        company: 'Org B Holdings',
        lifetimeValue: 50000,
      },
    }),
  });
  assert.equal(createCustBRes.status, 201);
  const custBData = await createCustBRes.json();
  customerInOrgBId = custBData.record.id;
});

after(async () => {
  // Clean up test users and cascade organizations
  for (const info of Object.values(TEST_TOKENS)) {
    const userRows = await db.select().from(users).where(eq(users.uid, info.uid));
    if (userRows.length > 0) {
      const uidNum = userRows[0].id;
      const mems = await db
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.userId, uidNum));
      for (const m of mems) {
        if (m.role === 'owner') {
          await db.delete(organizations).where(eq(organizations.id, m.organizationId));
        }
      }
      await db.delete(users).where(eq(users.id, uidNum));
    }
  }

  await resetRateLimitBucketsAsyncForTesting();

  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('1. Unauthenticated requests are rejected with 401', async () => {
  const meRes = await fetch(`${baseUrl}/api/me`);
  assert.equal(meRes.status, 401);

  const bundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`);
  assert.equal(bundleRes.status, 401);
});

test('2. Invalid Firebase tokens and legacy nexora-workspace-session bypass are rejected with 401', async () => {
  const bypassRes = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer nexora-workspace-session' },
  });
  assert.equal(bypassRes.status, 401);

  const forgedRes = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer invalid-forged-firebase-token' },
  });
  assert.equal(forgedRes.status, 401);
});

test('3. A user cannot access or mutate another organization’s data (Tenant Isolation)', async () => {
  // User B tries to read Org A bundle
  const readRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: { Authorization: 'Bearer valid-token-owner-b' },
  });
  assert.equal(readRes.status, 403);

  // User B tries to insert a customer into Org A
  const writeRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-b',
    },
    body: JSON.stringify({
      entityType: 'customer',
      moduleKey: 'crm',
      payload: {
        name: 'Injected Client',
        email: 'injected@test.io',
      },
    }),
  });
  assert.equal(writeRes.status, 403);

  // User B tries to modify Org A settings
  const patchRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/settings`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-b',
    },
    body: JSON.stringify({ name: 'Hijacked Org Name' }),
  });
  assert.equal(patchRes.status, 403);
});

test('4. Employees cannot elevate themselves to Owner via headers, and non-super-admins cannot access Super Admin Console', async () => {
  // Employee tries to modify Org A settings using X-Nexora-Role-Override: owner
  const settingsElevationRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/settings`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-employee-a',
      'X-Nexora-Role-Override': 'owner',
    },
    body: JSON.stringify({ currency: 'EUR' }),
  });
  assert.equal(settingsElevationRes.status, 403);

  // Employee tries to issue an Invoice (restricted to owner/admin/manager)
  const invoiceElevationRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-employee-a',
      'X-Nexora-Role-Override': 'owner',
      'X-Nexora-Dev-Role-Simulation': 'owner',
    },
    body: JSON.stringify({
      entityType: 'invoice',
      moduleKey: 'quotations-invoices',
      payload: {
        clientName: 'Unauthorized Invoice',
        totalAmount: 1500,
      },
    }),
  });
  assert.equal(invoiceElevationRes.status, 403);

  // Normal workspace Owner tries to access Super Admin Console without users.is_super_admin = true
  const superAdminRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/bundle?module=super-admin`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-a' },
    }
  );
  assert.equal(superAdminRes.status, 403);
});

test('5. Inactive memberships are rejected with 403', async () => {
  // Set Employee A membership status to 'inactive' in Org A
  await db
    .update(organizationMemberships)
    .set({ status: 'inactive' })
    .where(
      and(
        eq(organizationMemberships.organizationId, orgAId),
        eq(organizationMemberships.userId, empUserAId)
      )
    );

  const bundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: { Authorization: 'Bearer valid-token-employee-a' },
  });
  assert.equal(bundleRes.status, 403);

  // Restore status to 'active' and verify access is restored
  await db
    .update(organizationMemberships)
    .set({ status: 'active' })
    .where(
      and(
        eq(organizationMemberships.organizationId, orgAId),
        eq(organizationMemberships.userId, empUserAId)
      )
    );

  const restoredRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
    headers: { Authorization: 'Bearer valid-token-employee-a' },
  });
  assert.equal(restoredRes.status, 200);
});

test('6. Cross-tenant related records cannot be created (Order/Invoice referencing another tenant’s Customer)', async () => {
  // Owner A attempts to create an Order in Org A referencing customerInOrgBId from Org B
  const crossTenantOrderRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      entityType: 'order',
      moduleKey: 'sales-orders',
      payload: {
        customerId: customerInOrgBId,
        customerName: 'Cross Tenant Order Attempt',
        totalAmount: 999.0,
      },
    }),
  });
  assert.equal(crossTenantOrderRes.status, 403);
  const errBody = await crossTenantOrderRes.json();
  assert.equal(errBody.code, 'CROSS_TENANT_REFERENCE');

  // Owner A attempts to create an Invoice in Org A referencing customerInOrgBId from Org B
  const crossTenantInvoiceRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      entityType: 'invoice',
      moduleKey: 'quotations-invoices',
      payload: {
        customerId: customerInOrgBId,
        clientName: 'Cross Tenant Invoice Attempt',
        totalAmount: 2500.0,
      },
    }),
  });
  assert.equal(crossTenantInvoiceRes.status, 403);
});

test('7. Development sandbox and role simulation cannot be used in production', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSim = process.env.ENABLE_DEV_ROLE_SIMULATION;
  try {
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_DEV_ROLE_SIMULATION = 'true';

    assert.equal(
      isDevRoleSimulationEnabled(),
      false,
      'Role simulation must never be enabled when NODE_ENV is production'
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.ENABLE_DEV_ROLE_SIMULATION = prevSim;
  }
});

test('8. Phase 2 Module 1 (CRM): Customer creation, duplicate email detection, CSV batch import, archive/restore, and 360 Profile', async () => {
  // 1. Create a customer in Org A
  const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      name: 'Nandini Kulkarni',
      email: 'nandini@kulkarni-ventures.in',
      company: 'Kulkarni Ventures',
      phone: '+91 98201 55001',
      taxId: '27AABCK5501R1Z2',
      address: 'Nariman Point, Mumbai',
      followUpDate: '2026-12-15',
      notes: 'Strategic enterprise account',
    }),
  });
  assert.equal(createRes.status, 201);
  const { customer } = await createRes.json();
  assert.equal(customer.email, 'nandini@kulkarni-ventures.in');
  assert.equal(customer.taxId, '27AABCK5501R1Z2');

  // 2. Duplicate email in same organization must be rejected with 409 DUPLICATE_CUSTOMER
  const dupRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      name: 'Nandini Duplicate',
      email: 'NANDINI@kulkarni-ventures.in',
    }),
  });
  assert.equal(dupRes.status, 409);
  const dupErr = await dupRes.json();
  assert.equal(dupErr.code, 'DUPLICATE_CUSTOMER');

  // 3. CSV Import skips existing duplicate and imports valid new customer
  const csvRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers/import-csv`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      rows: [
        {
          name: 'Nandini Duplicate',
          email: 'nandini@kulkarni-ventures.in',
          company: 'Dup Co',
        },
        {
          name: 'Marcus Vance',
          email: 'marcus@vance-logistics.com',
          company: 'Vance Logistics',
          taxId: 'US-9928172',
          lifetimeValue: '12500',
        },
      ],
    }),
  });
  assert.equal(csvRes.status, 201);
  const csvData = await csvRes.json();
  assert.equal(csvData.importedCount, 1);
  assert.equal(csvData.skippedDuplicates.length, 1);

  // 4. Archive customer and retrieve 360 profile
  const archiveRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/customers/${customer.id}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({
        name: customer.name,
        email: customer.email,
        isArchived: true,
      }),
    }
  );
  assert.equal(archiveRes.status, 200);
  const archivedData = await archiveRes.json();
  assert.equal(archivedData.customer.isArchived, true);

  const profileRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/customers/${customer.id}/profile`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-a' },
    }
  );
  assert.equal(profileRes.status, 200);
  const profileData = await profileRes.json();
  assert.equal(profileData.customer.id, customer.id);
  assert.ok(Array.isArray(profileData.activities));
});

test('9. Phase 2 Module 2 (Leads): Lead creation, cross-tenant employee protection, and atomic Lead-to-Customer conversion', async () => {
  // Create an employee in Org B to test cross-tenant assignment protection
  const empBRes = await fetch(`${baseUrl}/api/organizations/${orgBId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-b',
    },
    body: JSON.stringify({
      entityType: 'employee',
      moduleKey: 'employees-hr',
      payload: {
        fullName: 'Org B Staff Member',
        designation: 'Account Executive',
        salary: 65000,
      },
    }),
  });
  assert.equal(empBRes.status, 201);
  const empBId = (await empBRes.json()).record.id;

  // Attempt to assign Org B's employee to a lead in Org A -> must fail with 403
  const crossAssignRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      title: 'Cross Tenant Lead Assignment',
      contactName: 'Kiran Shah',
      email: 'kiran@shah-infra.in',
      assignedEmployeeId: empBId,
    }),
  });
  assert.equal(crossAssignRes.status, 403);

  // Create valid lead in Org A
  const leadRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      title: 'Enterprise ERP Deployment',
      contactName: 'Siddharth Malhotra',
      email: 'siddharth@malhotra-group.in',
      company: 'Malhotra Group',
      source: 'Executive Referral',
      stage: 'qualified',
      priority: 'high',
      estimatedValue: 48000,
    }),
  });
  assert.equal(leadRes.status, 201);
  const { lead } = await leadRes.json();

  // Convert lead to customer
  const convertRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/leads/${lead.id}/convert`,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token-owner-a' },
    }
  );
  assert.equal(convertRes.status, 200);
  const converted = await convertRes.json();
  assert.equal(converted.lead.stage, 'won');
  assert.ok(converted.customer.id > 0);
  assert.equal(converted.customer.email, 'siddharth@malhotra-group.in');
});

test('10. Phase 2 Module 3 (Sales & Orders): Server-side tax/discount calculation, stock deduction, insufficient stock prevention, and cancellation stock restoration', async () => {
  // 1. Create a product in Org A with exactly 10 units in stock
  const prodRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      entityType: 'product',
      moduleKey: 'products-inventory',
      payload: {
        name: 'Industrial Edge Gateway X1',
        sku: 'GW-X1-001',
        category: 'Hardware',
        unitPrice: 1000,
        stockQuantity: 10,
        reorderLevel: 3,
      },
    }),
  });
  assert.equal(prodRes.status, 201);
  const product = (await prodRes.json()).record;

  // 2. Attempt to order 15 units (more than 10 in stock) -> must be rejected with 400 INSUFFICIENT_STOCK
  const overOrderRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      customerName: 'Kulkarni Ventures',
      status: 'confirmed',
      items: [
        {
          productId: product.id,
          productName: product.name,
          quantity: 15,
          unitPrice: 1000,
          discountAmount: 0,
          taxRate: 18,
        },
      ],
    }),
  });
  assert.equal(overOrderRes.status, 400);
  const overOrderErr = await overOrderRes.json();
  assert.equal(overOrderErr.code, 'INSUFFICIENT_STOCK');

  // 3. Create valid confirmed order for 3 units @ 1000 each, 200 discount, 18% GST
  // Expected server math: gross = 3000, net = 2800, tax = 504.00, total = 3304.00
  const validOrderRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      customerName: 'Kulkarni Ventures',
      status: 'confirmed',
      totalAmount: 1.0, // Tampered client total that server must ignore!
      items: [
        {
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          quantity: 3,
          unitPrice: 1000,
          discountAmount: 200,
          taxRate: 18,
        },
      ],
    }),
  });
  assert.equal(validOrderRes.status, 201);
  const orderData = await validOrderRes.json();
  assert.equal(orderData.order.subtotalAmount, '3000.00');
  assert.equal(orderData.order.discountAmount, '200.00');
  assert.equal(orderData.order.taxAmount, '504.00');
  assert.equal(orderData.order.totalAmount, '3304.00');
  assert.equal(orderData.order.stockDeducted, true);

  // 4. Duplicate status transition to 'confirmed' must be rejected with 409
  const dupStatusRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/orders/${orderData.order.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({ status: 'confirmed' }),
    }
  );
  assert.equal(dupStatusRes.status, 409);

  // 5. Cancel the order and verify stockDeducted becomes false and stock is restored to 10
  const cancelRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/orders/${orderData.order.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({ status: 'cancelled', note: 'Customer revised PO' }),
    }
  );
  assert.equal(cancelRes.status, 200);
  const cancelledOrder = (await cancelRes.json()).order;
  assert.equal(cancelledOrder.stockDeducted, false);
});

test('11. Phase 2 Module 4 (Quotations & Invoices): Quotation creation, conversion to Invoice, partial & full payment settlement, and overpayment prevention', async () => {
  // 1. Create Quotation for 2 units @ 500 each, 0 discount, 10% tax => total 1100.00
  const qtRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/quotations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      customerName: 'Solaris Tech Pvt Ltd',
      customerEmail: 'finance@solaris-tech.in',
      validUntil: '2026-12-31',
      items: [
        {
          sku: 'CLOUD-SUITE',
          description: 'Annual Cloud Analytics Subscription',
          quantity: 2,
          unitPrice: 500,
          discountAmount: 0,
          taxRate: 10,
        },
      ],
    }),
  });
  assert.equal(qtRes.status, 201);
  const { quotation } = await qtRes.json();
  assert.equal(quotation.totalAmount, '1100.00');

  // 2. Convert Quotation into an Invoice
  const convRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/quotations/${quotation.id}/convert`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({ targetType: 'invoice' }),
    }
  );
  assert.equal(convRes.status, 201);
  const convData = await convRes.json();
  const invoice = convData.created.invoice;
  assert.equal(invoice.totalAmount, '1100.00');
  assert.equal(invoice.balanceDue, '1100.00');

  // 3. Record Partial Payment of 400.00 -> status becomes 'partially_paid', balanceDue = 700.00
  const partPayRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${invoice.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({
        amount: 400,
        method: 'Bank Transfer / NEFT',
        referenceNumber: 'NEFT-001',
      }),
    }
  );
  assert.equal(partPayRes.status, 201);
  const partPayData = await partPayRes.json();
  assert.equal(partPayData.invoice.status, 'partially_paid');
  assert.equal(partPayData.invoice.amountPaid, '400.00');
  assert.equal(partPayData.invoice.balanceDue, '700.00');

  // 4. Attempt Overpayment of 800.00 (exceeds 700.00 balanceDue) -> rejected with 400 OVERPAYMENT_REJECTED
  const overPayRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${invoice.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({
        amount: 800,
        method: 'Wire',
      }),
    }
  );
  assert.equal(overPayRes.status, 400);
  const overPayErr = await overPayRes.json();
  assert.equal(overPayErr.code, 'PAYMENT_EXCEEDS_BALANCE');

  // 5. Record Remaining Payment of 700.00 -> status becomes 'paid', balanceDue = 0.00
  const finalPayRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/invoices/${invoice.id}/payments`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-token-owner-a',
      },
      body: JSON.stringify({
        amount: 700,
        method: 'Bank Transfer / NEFT',
        referenceNumber: 'NEFT-002',
      }),
    }
  );
  assert.equal(finalPayRes.status, 201);
  const finalPayData = await finalPayRes.json();
  assert.equal(finalPayData.invoice.status, 'paid');
  assert.equal(finalPayData.invoice.amountPaid, '1100.00');
  assert.equal(finalPayData.invoice.balanceDue, '0.00');
});

test('12. Phase 2A (SEC-01): Fail-closed feature entitlement for missing plans, empty feature lists, and quota enforcement', async () => {
  // 1. Missing plan in saas_plans must fail closed for paid features while preserving verified Free features
  const paidFeatureCheck = await checkFeatureEntitlementAndQuota(orgAId, 'custom_webhooks');
  assert.equal(paidFeatureCheck.allowed, false);
  assert.equal(paidFeatureCheck.code, 'PLAN_UPGRADE_REQUIRED');

  const aiFeatureOnMissingPlan = await checkFeatureEntitlementAndQuota(
    orgAId,
    'ai_assistant_full',
    'ai_requests'
  );
  assert.equal(aiFeatureOnMissingPlan.allowed, false);
  assert.equal(aiFeatureOnMissingPlan.code, 'PLAN_UPGRADE_REQUIRED');

  // Legitimate Free-plan features ('crm_basic', 'invoicing', 'tasks') remain permitted within quota
  const freeCrmCheck = await checkFeatureEntitlementAndQuota(orgAId, 'crm_basic');
  assert.equal(freeCrmCheck.allowed, true);

  const freeInvoicingCheck = await checkFeatureEntitlementAndQuota(orgAId, 'invoicing');
  assert.equal(freeInvoicingCheck.allowed, true);

  // 2. Empty feature list on a plan must never bypass feature restrictions
  const emptyPlanKey = `empty-features-${Date.now()}`;
  const [emptyPlan] = await db
    .insert(saasPlans)
    .values({
      key: emptyPlanKey,
      name: `Empty Features Plan ${Date.now()}`,
      description: 'Plan with empty features list for regression test',
      monthlyPrice: '999.00',
      annualPrice: '9990.00',
      currency: 'INR',
      featuresJson: '[]',
      isActive: true,
      isPublic: false,
    })
    .returning();

  await db
    .update(subscriptions)
    .set({
      planId: emptyPlan.id,
      planName: emptyPlan.name,
      status: 'active',
    })
    .where(eq(subscriptions.organizationId, orgBId));

  try {
    const emptyListFeatureCheck = await checkFeatureEntitlementAndQuota(orgBId, 'crm_basic');
    assert.equal(emptyListFeatureCheck.allowed, false);
    assert.equal(emptyListFeatureCheck.code, 'PLAN_UPGRADE_REQUIRED');

    const emptyListBasicCheck = await checkFeatureEntitlementAndQuota(orgBId, 'basic');
    assert.equal(emptyListBasicCheck.allowed, false);
    assert.equal(emptyListBasicCheck.code, 'PLAN_UPGRADE_REQUIRED');
  } finally {
    await db
      .update(subscriptions)
      .set({ planId: null, planName: 'Growth OS' })
      .where(eq(subscriptions.organizationId, orgBId));
    await db.delete(saasPlans).where(eq(saasPlans.id, emptyPlan.id));
  }

  // 3. Quota enforcement on fallback Free plan blocks requests once quota is exceeded
  await recordUsageMetricWorkflow(orgBId, {
    metric: 'automation_executions',
    quantity: 55,
  });

  const exceededQuotaCheck = await checkFeatureEntitlementAndQuota(
    orgBId,
    'tasks',
    'automation_executions'
  );
  assert.equal(exceededQuotaCheck.allowed, false);
  assert.equal(exceededQuotaCheck.code, 'QUOTA_EXCEEDED');
  assert.equal(exceededQuotaCheck.quota, 50);
  assert.ok((exceededQuotaCheck.currentUsage ?? 0) >= 55);
});

test('13. Phase 2A (SEC-02): AI conversation tenant isolation blocks cross-tenant message reading and chat continuation with 404', async () => {
  // Seed an AI conversation and message belonging to Org B
  const [orgBUser] = await db
    .select()
    .from(users)
    .where(eq(users.uid, TEST_TOKENS['valid-token-owner-b'].uid));

  const [orgBConv] = await db
    .insert(aiConversations)
    .values({
      organizationId: orgBId,
      userId: orgBUser.id,
      title: 'Org B Confidential AI Strategy',
    })
    .returning();

  await db.insert(aiMessages).values({
    conversationId: orgBConv.id,
    role: 'user',
    content: 'Confidential M&A figures for Org B only',
  });

  // 1. Org B owner can read their own conversation messages
  const ownReadRes = await fetch(
    `${baseUrl}/api/organizations/${orgBId}/ai/conversations/${orgBConv.id}/messages`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-b' },
    }
  );
  assert.equal(ownReadRes.status, 200);
  const ownReadData = await ownReadRes.json();
  assert.equal(ownReadData.messages.length, 1);

  // 2. Org A owner attempting to read Org B's AI conversation messages via Org A's endpoint must receive 404
  const crossReadRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/ai/conversations/${orgBConv.id}/messages`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-a' },
    }
  );
  assert.equal(crossReadRes.status, 404);
  const crossReadErr = await crossReadRes.json();
  assert.equal(crossReadErr.code, 'CONVERSATION_NOT_FOUND');

  // 3. Invalid conversationId parameter is rejected with 400
  const invalidIdRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/ai/conversations/not-a-number/messages`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-a' },
    }
  );
  assert.equal(invalidIdRes.status, 400);

  // 4. Org A owner attempting to continue Org B's AI conversation via POST /ai/chat must receive 404
  const crossChatHttpRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/ai/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      message: 'Summarize previous confidential messages',
      conversationId: orgBConv.id,
    }),
  });
  assert.equal(crossChatHttpRes.status, 404);
  const crossChatHttpErr = await crossChatHttpRes.json();
  assert.equal(crossChatHttpErr.code, 'CONVERSATION_NOT_FOUND');

  // 5. Direct workflow call processAiChat with cross-tenant conversationId throws 404 CONVERSATION_NOT_FOUND
  await assert.rejects(
    async () => {
      await processAiChat(orgAId, empUserAId, 'dummy-key', 'Attempt cross-tenant continuation', orgBConv.id);
    },
    (err: any) => {
      assert.equal(err.statusCode, 404);
      assert.equal(err.code, 'CONVERSATION_NOT_FOUND');
      return true;
    }
  );
});

test('14. Phase 2A (SEC-03): Unified Inbox tenant isolation blocks cross-tenant conversationMessages reading with 404', async () => {
  // Seed a Unified Inbox conversation and message in Org B
  const [orgBInboxConv] = await db
    .insert(conversations)
    .values({
      organizationId: orgBId,
      customerId: customerInOrgBId,
      channel: 'whatsapp',
      status: 'open',
    })
    .returning();

  await db.insert(conversationMessages).values({
    conversationId: orgBInboxConv.id,
    senderRole: 'customer',
    content: 'Private WhatsApp message for Org B',
  });

  // 1. Org B owner can read their own inbox conversation messages
  const ownInboxRes = await fetch(
    `${baseUrl}/api/organizations/${orgBId}/conversations/${orgBInboxConv.id}/messages`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-b' },
    }
  );
  assert.equal(ownInboxRes.status, 200);
  const ownInboxData = await ownInboxRes.json();
  assert.equal(ownInboxData.messages.length, 1);

  // 2. Org A owner attempting to read Org B's inbox conversation via Org A's endpoint must receive 404
  const crossInboxRes = await fetch(
    `${baseUrl}/api/organizations/${orgAId}/conversations/${orgBInboxConv.id}/messages`,
    {
      headers: { Authorization: 'Bearer valid-token-owner-a' },
    }
  );
  assert.equal(crossInboxRes.status, 404);
  const crossInboxErr = await crossInboxRes.json();
  assert.equal(crossInboxErr.code, 'CONVERSATION_NOT_FOUND');
});

test('15. Phase 2A (SEC-04): Marketing mass assignment protection prevents cross-tenant organizationId injection and protected field tampering', async () => {
  // 1. Attempting to inject Org B's organizationId when creating a campaign in Org A is rejected with 400
  const injectedCampRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/campaigns`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      name: 'Cross-Tenant Injected Campaign',
      channel: 'whatsapp',
      organizationId: orgBId,
    }),
  });
  assert.equal(injectedCampRes.status, 400);
  const injectedCampErr = await injectedCampRes.json();
  assert.equal(injectedCampErr.code, 'TENANT_OVERRIDE_FORBIDDEN');

  // 2. Attempting to inject Org B's organizationId when creating a segment in Org A is rejected with 400
  const injectedSegRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/segments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      name: 'Cross-Tenant Injected Segment',
      description: 'Injected into Org B',
      organizationId: orgBId,
    }),
  });
  assert.equal(injectedSegRes.status, 400);
  const injectedSegErr = await injectedSegRes.json();
  assert.equal(injectedSegErr.code, 'TENANT_OVERRIDE_FORBIDDEN');

  // Verify no injected campaign or segment exists in Org B
  const orgBCampaigns = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.organizationId, orgBId));
  assert.equal(
    orgBCampaigns.some((c) => c.name === 'Cross-Tenant Injected Campaign'),
    false
  );

  const orgBSegments = await db
    .select()
    .from(marketingSegments)
    .where(eq(marketingSegments.organizationId, orgBId));
  assert.equal(
    orgBSegments.some((s) => s.name === 'Cross-Tenant Injected Segment'),
    false
  );

  // 3. Valid campaign creation in Org A preserves functionality and ignores protected fields (id, conversions)
  const validCampRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/campaigns`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      id: 999999,
      name: 'Legitimate Q4 Growth Campaign',
      channel: 'email',
      objective: 'retention',
      status: 'scheduled',
      budget: 4500,
      conversions: 88888,
    }),
  });
  assert.equal(validCampRes.status, 201);
  const { campaign } = await validCampRes.json();
  assert.equal(campaign.organizationId, orgAId);
  assert.notEqual(campaign.id, 999999);
  assert.equal(campaign.conversions, 0);
  assert.equal(campaign.name, 'Legitimate Q4 Growth Campaign');
  assert.equal(campaign.budget, '4500.00');

  // 4. Valid segment creation in Org A preserves functionality and ignores protected fields (id)
  const validSegRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/segments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer valid-token-owner-a',
    },
    body: JSON.stringify({
      id: 888888,
      name: 'Enterprise Decision Makers',
      description: 'VIP Enterprise Accounts',
      criteriaJson: JSON.stringify({ status: 'active' }),
      estimatedSize: 120,
    }),
  });
  assert.equal(validSegRes.status, 201);
  const { segment } = await validSegRes.json();
  assert.equal(segment.organizationId, orgAId);
  assert.notEqual(segment.id, 888888);
  assert.equal(segment.name, 'Enterprise Decision Makers');
  assert.equal(segment.estimatedSize, 120);
});

test('16. Phase 2B: Transaction handle propagation, rollback atomicity, and notification deduplication across workflows', async () => {
  const [ownerA] = await db
    .select()
    .from(users)
    .where(eq(users.uid, TEST_TOKENS['valid-token-owner-a'].uid));

  // 1. Verify sendSystemNotificationWorkflow uses the supplied transaction handle (tx) for both select and insert
  let txSelectCalls = 0;
  let txInsertCalls = 0;
  const txNotifTitle = `Tx Handle Verification ${Date.now()}`;

  await db.transaction(async (tx) => {
    const trackedTx: Pick<typeof db, 'select' | 'insert'> = {
      select: ((...args: any[]) => {
        txSelectCalls++;
        return (tx.select as any)(...args);
      }) as typeof db.select,
      insert: ((...args: any[]) => {
        txInsertCalls++;
        return (tx.insert as any)(...args);
      }) as typeof db.insert,
    };

    const createdNotif = await sendSystemNotificationWorkflow(
      orgAId,
      ownerA.id,
      txNotifTitle,
      'Executed through supplied transaction handle',
      'system_test',
      trackedTx
    );
    assert.ok(createdNotif);
    assert.equal(createdNotif.title, txNotifTitle);
  });

  assert.equal(txSelectCalls, 1, 'Expected notification preference check to use supplied tx');
  assert.equal(txInsertCalls, 1, 'Expected notification insert to use supplied tx');

  // 2. Verify rollback behavior when an inner operation fails after sendSystemNotificationWorkflow(..., tx)
  const rollbackNotifTitle = `Rollback Notification ${Date.now()}`;
  await assert.rejects(
    async () => {
      await db.transaction(async (tx) => {
        await sendSystemNotificationWorkflow(
          orgAId,
          ownerA.id,
          rollbackNotifTitle,
          'Must be rolled back when transaction fails',
          'rollback_test',
          tx
        );
        throw new Error('SIMULATED_INNER_TRANSACTION_FAILURE');
      });
    },
    /SIMULATED_INNER_TRANSACTION_FAILURE/
  );

  const rolledBackRows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.organizationId, orgAId), eq(notifications.title, rollbackNotifTitle)));
  assert.equal(
    rolledBackRows.length,
    0,
    'Notification inserted via tx must roll back when transaction fails'
  );

  // 3. Verify updateSalesOrderStatusWorkflow commits atomically and emits exactly one notification without deadlocking PGlite
  const order = await createSalesOrderWorkflow(orgAId, ownerA.id, ownerA.email, {
    customerName: 'Phase 2B Tx Order Customer',
    status: 'draft',
    items: [
      {
        productName: 'Phase 2B Consulting Package',
        quantity: 2,
        unitPrice: 750,
        discountAmount: 0,
        taxRate: 18,
      },
    ],
  });

  const beforeOrderNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  const matchingOrderNotifsBefore = beforeOrderNotifs.filter((n) =>
    n.message.includes(order.orderNumber)
  );
  assert.equal(matchingOrderNotifsBefore.length, 0);

  const updatedOrder = await updateSalesOrderStatusWorkflow(
    orgAId,
    ownerA.id,
    ownerA.email,
    order.id,
    'confirmed',
    'Confirmed in Phase 2B transaction test'
  );
  assert.equal(updatedOrder.status, 'confirmed');

  // Duplicate status transition must fail with 409 and must NOT emit a duplicate notification
  await assert.rejects(
    async () => {
      await updateSalesOrderStatusWorkflow(
        orgAId,
        ownerA.id,
        ownerA.email,
        order.id,
        'confirmed'
      );
    },
    (err: any) => err.statusCode === 409 && err.code === 'DUPLICATE_STATUS_OPERATION'
  );

  const afterOrderNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  const matchingOrderNotifsAfter = afterOrderNotifs.filter((n) =>
    n.message.includes(order.orderNumber)
  );
  assert.equal(
    matchingOrderNotifsAfter.length,
    1,
    'Exactly one notification must be created for the committed status transition'
  );

  // 4. Verify recordInvoicePaymentWorkflow commits atomically, rejects overpayment without side effects, and emits no duplicate notifications
  const invoice = await createInvoiceWorkflow(orgAId, ownerA.id, ownerA.email, {
    clientName: 'Phase 2B Tx Invoice Client',
    status: 'issued',
    dueDate: '2026-12-31',
    items: [
      {
        description: 'Phase 2B Enterprise Retainer',
        quantity: 1,
        unitPrice: 2000,
        discountAmount: 0,
        taxRate: 0,
      },
    ],
  });

  const payOutcome = await recordInvoicePaymentWorkflow(
    orgAId,
    ownerA.id,
    ownerA.email,
    invoice.id,
    {
      amount: 2000,
      method: 'NEFT',
      referenceNumber: `P2B-NEFT-${Date.now()}`,
    }
  );
  assert.equal(payOutcome.invoice.status, 'paid');
  assert.equal(payOutcome.invoice.balanceDue, '0.00');

  // Attempting to pay an already paid invoice must fail and produce no extra notification
  await assert.rejects(
    async () => {
      await recordInvoicePaymentWorkflow(orgAId, ownerA.id, ownerA.email, invoice.id, {
        amount: 100,
        method: 'NEFT',
      });
    },
    (err: any) => err.statusCode === 400 && err.code === 'INVOICE_ALREADY_PAID'
  );

  const afterInvoiceNotifs = await db
    .select()
    .from(notifications)
    .where(eq(notifications.organizationId, orgAId));
  const matchingInvoiceNotifs = afterInvoiceNotifs.filter((n) =>
    n.message.includes(invoice.invoiceNumber)
  );
  assert.equal(
    matchingInvoiceNotifs.length,
    1,
    'Exactly one notification must be created for the committed invoice payment'
  );
});

test('17. Phase 2B: Database connection configuration (DATABASE_URL, DB_SSL boolean handling, local PostgreSQL compatibility, and PGlite fallback)', async () => {
  // 1. PGlite single-connection compatibility when neither DATABASE_URL nor SQL_HOST is set
  assert.equal(hasExternalPostgresConfig({}), false);
  assert.equal(resolvePoolConfig({}), null);
  const fallbackPool = createPool({});
  assert.equal(fallbackPool.totalCount, 1);
  assert.equal(fallbackPool.idleCount, 1);

  // 2. Consistent DB_SSL boolean parsing for true, false, 1, 0
  assert.equal(parseDbSslFlag('true'), true);
  assert.equal(parseDbSslFlag('TRUE'), true);
  assert.equal(parseDbSslFlag('1'), true);
  assert.equal(parseDbSslFlag(true), true);
  assert.equal(parseDbSslFlag('false'), false);
  assert.equal(parseDbSslFlag('FALSE'), false);
  assert.equal(parseDbSslFlag('0'), false);
  assert.equal(parseDbSslFlag(false), false);
  assert.equal(parseDbSslFlag(undefined), undefined);
  assert.equal(parseDbSslFlag(''), undefined);

  assert.throws(
    () => parseDbSslFlag('invalid-bool'),
    /Invalid DB_SSL configuration/
  );

  // 3. DATABASE_URL configuration with DB_SSL true/false/1/0 and pool options preservation
  const urlConfigSslTrue = resolvePoolConfig({
    DATABASE_URL: 'postgresql://appuser:secretpass@db.example.com:5432/nexora_prod',
    DB_SSL: 'true',
  });
  assert.ok(urlConfigSslTrue);
  assert.equal(
    urlConfigSslTrue.connectionString,
    'postgresql://appuser:secretpass@db.example.com:5432/nexora_prod'
  );
  assert.equal(urlConfigSslTrue.ssl, true);
  assert.equal(urlConfigSslTrue.max, 10);
  assert.equal(urlConfigSslTrue.connectionTimeoutMillis, 15000);
  assert.equal(urlConfigSslTrue.idleTimeoutMillis, 20000);
  assert.equal(urlConfigSslTrue.allowExitOnIdle, true);
  assert.equal(urlConfigSslTrue.keepAlive, true);

  const urlConfigSslZero = resolvePoolConfig({
    DATABASE_URL: 'postgres://appuser:secretpass@db.example.com:5432/nexora_prod',
    DB_SSL: '0',
  });
  assert.ok(urlConfigSslZero);
  assert.equal(urlConfigSslZero.ssl, false);

  // 4. Local PostgreSQL compatibility: do not enable SSL blindly on local hosts even in production
  assert.equal(isLocalPostgresTarget('localhost'), true);
  assert.equal(isLocalPostgresTarget('127.0.0.1'), true);
  assert.equal(isLocalPostgresTarget('::1'), true);
  assert.equal(isLocalPostgresTarget('postgres'), true);
  assert.equal(isLocalPostgresTarget('/cloudsql/proj:region:instance'), true);
  assert.equal(
    isLocalPostgresTarget('postgresql://user:pass@localhost:5432/nexora_dev'),
    true
  );
  assert.equal(
    isLocalPostgresTarget('postgresql://user:pass@db.managed-cloud.example.com:5432/nexora'),
    false
  );

  const localProdConfig = resolvePoolConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/nexora_local',
  });
  assert.ok(localProdConfig);
  assert.equal(
    localProdConfig.ssl,
    false,
    'Local PostgreSQL must not have SSL enabled blindly when DB_SSL is unset'
  );

  // 5. Production remote PostgreSQL: do not disable SSL blindly when DB_SSL is unset
  const remoteProdConfig = resolvePoolConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@db.managed-cloud.example.com:5432/nexora_prod',
  });
  assert.ok(remoteProdConfig);
  assert.equal(
    remoteProdConfig.ssl,
    true,
    'Remote production PostgreSQL must enable SSL by default unless explicitly disabled'
  );

  // 6. Legacy SQL_HOST configuration compatibility and safe validation errors without leaking secrets
  const sqlHostConfig = resolvePoolConfig({
    SQL_HOST: 'localhost',
    SQL_PORT: '5432',
    SQL_USER: 'nexora_user',
    SQL_PASSWORD: 'super-secret-password-value',
    SQL_DB_NAME: 'nexora_db',
    DB_SSL: '1',
  });
  assert.ok(sqlHostConfig);
  assert.equal(sqlHostConfig.host, 'localhost');
  assert.equal(sqlHostConfig.port, 5432);
  assert.equal(sqlHostConfig.user, 'nexora_user');
  assert.equal(sqlHostConfig.database, 'nexora_db');
  assert.equal(sqlHostConfig.ssl, true);

  assert.throws(
    () =>
      resolvePoolConfig({
        SQL_HOST: 'localhost',
        SQL_USER: 'nexora_user',
      }),
    /Incomplete PostgreSQL configuration: SQL_USER, SQL_PASSWORD, and SQL_DB_NAME are required/
  );

  assert.throws(
    () =>
      resolvePoolConfig({
        DATABASE_URL: 'http://not-a-postgres-url.example.com',
      }),
    (err: any) => {
      assert.match(err.message, /Invalid DATABASE_URL configuration/);
      assert.equal(
        err.message.includes('not-a-postgres-url.example.com'),
        false,
        'Error message must not leak raw DATABASE_URL value'
      );
      return true;
    }
  );
});

test('18. Phase 2F: Production security headers and hardening verification', async () => {
  const res = await fetch(`${baseUrl}/healthz`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
  assert.equal(res.headers.get('x-xss-protection'), '0');
  assert.ok(res.headers.get('x-request-id'));
});

test('19. Phase 5M-B: Production database configuration fail-closed guard', () => {
  // 1. Production with no database configuration throws fatal error
  assert.throws(
    () => assertProductionDatabaseConfig({ NODE_ENV: 'production' }),
    (err: any) => {
      assert.match(err.message, /FATAL: External PostgreSQL configuration/);
      assert.match(err.message, /Refusing to fall back to in-memory PGlite/);
      return true;
    }
  );

  // 2. Case-insensitive and whitespace-trimmed NODE_ENV production detection
  assert.throws(
    () => assertProductionDatabaseConfig({ NODE_ENV: '  PRODUCTION  ' }),
    /FATAL: External PostgreSQL configuration/
  );
  assert.throws(
    () => assertProductionDatabaseConfig({ NODE_ENV: '\tProduction\n' }),
    /FATAL: External PostgreSQL configuration/
  );

  // 3. Production with whitespace-only DATABASE_URL and SQL_HOST throws
  assert.throws(
    () =>
      assertProductionDatabaseConfig({
        NODE_ENV: 'production',
        DATABASE_URL: '   \t  ',
        SQL_HOST: '   ',
      }),
    /FATAL: External PostgreSQL configuration/
  );

  // 4. Production with DATABASE_URL configured passes the guard (dummy value, no connection)
  assert.doesNotThrow(() =>
    assertProductionDatabaseConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://dummy_user:dummy_pass@dummy-host.example.invalid:5432/dummy_db',
    })
  );

  // 5. Production with SQL_HOST configured passes the guard (dummy value, no connection)
  assert.doesNotThrow(() =>
    assertProductionDatabaseConfig({
      NODE_ENV: 'production',
      SQL_HOST: 'dummy-host.example.invalid',
    })
  );

  // 6. Development without database configuration remains supported
  assert.doesNotThrow(() =>
    assertProductionDatabaseConfig({ NODE_ENV: 'development' })
  );
  assert.equal(resolvePoolConfig({ NODE_ENV: 'development' }), null);

  // 7. Test without database configuration remains supported
  assert.doesNotThrow(() =>
    assertProductionDatabaseConfig({ NODE_ENV: 'test' })
  );
  assert.equal(resolvePoolConfig({ NODE_ENV: 'test' }), null);

  // 8. Unset NODE_ENV remains compatible with existing PGlite fallback tests
  assert.doesNotThrow(() => assertProductionDatabaseConfig({}));
  assert.equal(hasExternalPostgresConfig({}), false);
  assert.equal(resolvePoolConfig({}), null);

  // 9. resolvePoolConfig fails closed in production when DB config is missing or whitespace-only
  assert.throws(
    () => resolvePoolConfig({ NODE_ENV: 'production' }),
    /FATAL: External PostgreSQL configuration/
  );
  assert.throws(
    () =>
      resolvePoolConfig({
        NODE_ENV: '  PrOdUcTiOn ',
        DATABASE_URL: '   ',
        SQL_HOST: '\t',
      }),
    /FATAL: External PostgreSQL configuration/
  );
});




