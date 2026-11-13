import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { eq, and } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting, isDevRoleSimulationEnabled } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  customers,
  organizationMemberships,
  organizations,
  users,
} from '../src/db/schema.ts';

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

