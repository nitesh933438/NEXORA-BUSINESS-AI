import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsForTesting } from '../src/middleware/rateLimit.ts';
import { db } from '../src/db/index.ts';
import {
  customers,
  employees,
  invoices,
  orders,
  organizationMemberships,
  organizations,
  payments,
  products,
  projects,
  quotations,
  rolesPermissions,
  tasks,
  users,
} from '../src/db/schema.ts';
import {
  ALLOWED_TASK_PRIORITIES,
  ALLOWED_TASK_STATUSES,
  AppSecurityError,
  validateRecordPayload,
  validateTaskStatusInput,
} from '../src/lib/validation.ts';
import {
  createOrganizationForUser,
  createWorkspaceRecord,
  getOrCreateUser,
} from '../src/db/repository.ts';
import {
  convertQuotationWorkflow,
  createInvoiceWorkflow,
  createQuotationWorkflow,
  recordInvoicePaymentWorkflow,
  updateInvoiceStatusWorkflow,
  updateQuotationStatusWorkflow,
} from '../src/db/workflows.ts';
import { updateKanbanTask } from '../src/db/phase4Workflows.ts';
import { resolveQuotationsInvoicesPermissions } from '../src/lib/quotationsInvoicesModule.ts';
import { QuotationDetailDrawer } from '../src/components/modules/quotationsInvoices/QuotationDetailDrawer.tsx';

let server: Server;
let baseUrl = '';

const TS = Date.now();

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-owner-a': {
    uid: `p4c5-owner-a-${TS}`,
    email: `owner.a.${TS}@nexora-p4c5.test`,
    name: 'Owner Alpha',
  },
  'token-manager-a': {
    uid: `p4c5-manager-a-${TS}`,
    email: `manager.a.${TS}@nexora-p4c5.test`,
    name: 'Manager Alpha',
  },
  'token-employee-a': {
    uid: `p4c5-employee-a-${TS}`,
    email: `employee.a.${TS}@nexora-p4c5.test`,
    name: 'Employee Alpha',
  },
  'token-owner-b': {
    uid: `p4c5-owner-b-${TS}`,
    email: `owner.b.${TS}@nexora-p4c5.test`,
    name: 'Owner Beta',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAId = 0;
let managerAId = 0;
let employeeAId = 0;
let ownerBId = 0;

let customerAId = 0;
let customerBId = 0;
let productAId = 0;
let productBId = 0;
let orderBId = 0;
let quotationBId = 0;
let invoiceBId = 0;
let projectAId = 0;
let projectBId = 0;
let empRecordAId = 0;
let empRecordBId = 0;
let taskAId = 0;
let taskBId = 0;

async function apiCall(
  token: string,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; data: any }> {
  resetRateLimitBucketsForTesting();
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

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

  const ownerA = await getOrCreateUser(
    TEST_TOKENS['token-owner-a'].uid,
    TEST_TOKENS['token-owner-a'].email,
    TEST_TOKENS['token-owner-a'].name
  );
  const managerA = await getOrCreateUser(
    TEST_TOKENS['token-manager-a'].uid,
    TEST_TOKENS['token-manager-a'].email,
    TEST_TOKENS['token-manager-a'].name
  );
  const employeeA = await getOrCreateUser(
    TEST_TOKENS['token-employee-a'].uid,
    TEST_TOKENS['token-employee-a'].email,
    TEST_TOKENS['token-employee-a'].name
  );
  const ownerB = await getOrCreateUser(
    TEST_TOKENS['token-owner-b'].uid,
    TEST_TOKENS['token-owner-b'].email,
    TEST_TOKENS['token-owner-b'].name
  );

  ownerAId = ownerA.id;
  managerAId = managerA.id;
  employeeAId = employeeA.id;
  ownerBId = ownerB.id;

  const orgA = await createOrganizationForUser(ownerA.id, ownerA.email, {
    name: `Phase 4C-5 Org A ${TS}`,
    industry: 'SaaS',
    currency: 'USD',
    timezone: 'UTC',
  });
  const orgB = await createOrganizationForUser(ownerB.id, ownerB.email, {
    name: `Phase 4C-5 Org B ${TS}`,
    industry: 'SaaS',
    currency: 'USD',
    timezone: 'UTC',
  });

  orgAId = orgA.id;
  orgBId = orgB.id;

  await db.insert(organizationMemberships).values([
    {
      userId: managerA.id,
      organizationId: orgAId,
      role: 'manager',
      status: 'active',
    },
    {
      userId: employeeA.id,
      organizationId: orgAId,
      role: 'employee',
      status: 'active',
    },
  ]);

  const [custA] = await db
    .insert(customers)
    .values({
      organizationId: orgAId,
      name: 'Alpha Enterprise Client',
      email: `alpha.client.${TS}@test.io`,
      company: 'Alpha Corp',
      status: 'active',
    })
    .returning();
  customerAId = custA.id;

  const [custB] = await db
    .insert(customers)
    .values({
      organizationId: orgBId,
      name: 'Beta Isolated Client',
      email: `beta.client.${TS}@test.io`,
      company: 'Beta Corp',
      status: 'active',
    })
    .returning();
  customerBId = custB.id;

  const [prodA] = await db
    .insert(products)
    .values({
      organizationId: orgAId,
      sku: `SKU-A-${TS}`,
      name: 'Alpha Enterprise License',
      category: 'Software',
      unitPrice: '200.00',
      purchasePrice: '50.00',
      stockQuantity: 50,
      reorderLevel: 5,
    })
    .returning();
  productAId = prodA.id;

  const [prodB] = await db
    .insert(products)
    .values({
      organizationId: orgBId,
      sku: `SKU-B-${TS}`,
      name: 'Beta Secret Hardware',
      category: 'Hardware',
      unitPrice: '900.00',
      purchasePrice: '300.00',
      stockQuantity: 25,
      reorderLevel: 5,
    })
    .returning();
  productBId = prodB.id;

  const [ordB] = await db
    .insert(orders)
    .values({
      organizationId: orgBId,
      customerId: customerBId,
      orderNumber: `ORD-B-${TS}`,
      customerName: 'Beta Isolated Client',
      status: 'confirmed',
      subtotalAmount: '900.00',
      totalAmount: '900.00',
    })
    .returning();
  orderBId = ordB.id;

  const qtnB = await createQuotationWorkflow(orgBId, ownerBId, ownerB.email, {
    customerId: customerBId,
    clientName: 'Beta Isolated Client',
    status: 'sent',
    validUntil: '2026-12-31',
    items: [
      {
        productId: productBId,
        description: 'Beta Service',
        quantity: 1,
        unitPrice: 900,
      },
    ],
  });
  quotationBId = qtnB.id;

  const invB = await createInvoiceWorkflow(orgBId, ownerBId, ownerB.email, {
    customerId: customerBId,
    clientName: 'Beta Isolated Client',
    status: 'issued',
    dueDate: '2026-12-31',
    items: [
      {
        productId: productBId,
        description: 'Beta Invoice Line',
        quantity: 1,
        unitPrice: 900,
      },
    ],
  });
  invoiceBId = invB.id;

  const [projA] = await db
    .insert(projects)
    .values({
      organizationId: orgAId,
      name: 'Alpha Core Project',
      status: 'active',
      priority: 'high',
    })
    .returning();
  projectAId = projA.id;

  const [projB] = await db
    .insert(projects)
    .values({
      organizationId: orgBId,
      name: 'Beta Classified Project',
      status: 'active',
      priority: 'high',
    })
    .returning();
  projectBId = projB.id;

  const [empA] = await db
    .insert(employees)
    .values({
      organizationId: orgAId,
      employeeCode: `EMP-A-${TS}`,
      fullName: 'Alpha Engineer',
      email: `eng.a.${TS}@test.io`,
      designation: 'Engineer',
      employmentType: 'full_time',
      joiningDate: '2026-01-01',
      status: 'active',
    })
    .returning();
  empRecordAId = empA.id;

  const [empB] = await db
    .insert(employees)
    .values({
      organizationId: orgBId,
      employeeCode: `EMP-B-${TS}`,
      fullName: 'Beta Engineer',
      email: `eng.b.${TS}@test.io`,
      designation: 'Engineer',
      employmentType: 'full_time',
      joiningDate: '2026-01-01',
      status: 'active',
    })
    .returning();
  empRecordBId = empB.id;

  const [tA] = await db
    .insert(tasks)
    .values({
      organizationId: orgAId,
      projectId: projectAId,
      title: 'Alpha Kanban Verification Task',
      status: 'todo',
      priority: 'medium',
      sequence: 0,
    })
    .returning();
  taskAId = tA.id;

  const [tB] = await db
    .insert(tasks)
    .values({
      organizationId: orgBId,
      projectId: projectBId,
      title: 'Beta Isolated Task',
      status: 'todo',
      priority: 'high',
      sequence: 0,
    })
    .returning();
  taskBId = tB.id;
});

after(async () => {
  setTokenVerifierForTesting(null);
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (orgAId) {
    await db.delete(organizations).where(eq(organizations.id, orgAId));
  }
  if (orgBId) {
    await db.delete(organizations).where(eq(organizations.id, orgBId));
  }
  for (const uid of [
    TEST_TOKENS['token-owner-a'].uid,
    TEST_TOKENS['token-manager-a'].uid,
    TEST_TOKENS['token-employee-a'].uid,
    TEST_TOKENS['token-owner-b'].uid,
  ]) {
    await db.delete(users).where(eq(users.uid, uid));
  }
});

// ============================================================================
// F-021: QUOTATION & INVOICE RBAC AND DATA INTEGRITY TESTS
// ============================================================================

test('F-021.1: Authorized manager and owner can create, update/approve, convert quotations, and create/pay invoices', async () => {
  // 1. Manager creates a draft quotation
  const createQtRes = await apiCall(
    'token-manager-a',
    'POST',
    `/api/organizations/${orgAId}/quotations`,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'draft',
      validUntil: '2026-12-31',
      items: [
        {
          productId: productAId,
          description: 'Alpha Enterprise License',
          quantity: 2,
          unitPrice: 200,
          discountAmount: 20,
          taxRate: 10,
        },
      ],
    }
  );
  assert.equal(createQtRes.status, 201);
  const qtnId = createQtRes.data.quotation.id;
  assert.ok(qtnId > 0);
  assert.equal(createQtRes.data.quotation.status, 'draft');
  assert.equal(createQtRes.data.quotation.totalAmount, '418.00');

  // 2. Manager sends and approves (marks accepted) the quotation
  const sendRes = await apiCall(
    'token-manager-a',
    'PATCH',
    `/api/organizations/${orgAId}/quotations/${qtnId}/status`,
    { status: 'sent' }
  );
  assert.equal(sendRes.status, 200);
  assert.equal(sendRes.data.quotation.status, 'sent');

  const acceptRes = await apiCall(
    'token-manager-a',
    'PATCH',
    `/api/organizations/${orgAId}/quotations/${qtnId}/status`,
    { status: 'accepted' }
  );
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.quotation.status, 'accepted');

  // 3. Manager converts quotation to invoice
  const convInvRes = await apiCall(
    'token-manager-a',
    'POST',
    `/api/organizations/${orgAId}/quotations/${qtnId}/convert`,
    { targetType: 'invoice' }
  );
  assert.equal(convInvRes.status, 201);
  assert.equal(convInvRes.data.targetType, 'invoice');
  const invId = convInvRes.data.invoice?.id ?? convInvRes.data.created?.invoice?.id;
  assert.ok(invId > 0);
  const [convertedQt] = await db.select().from(quotations).where(eq(quotations.id, qtnId));
  assert.equal(convertedQt.status, 'converted');
  assert.equal(convertedQt.convertedInvoiceId, invId);

  // 4. Manager records partial and remaining payment on the invoice
  const pay1Res = await apiCall(
    'token-manager-a',
    'POST',
    `/api/organizations/${orgAId}/invoices/${invId}/payments`,
    {
      amount: 200,
      method: 'Bank Transfer / NEFT',
      referenceNumber: 'UTR-P4C5-1',
    }
  );
  assert.equal(pay1Res.status, 201);
  assert.equal(pay1Res.data.invoice.status, 'partially_paid');
  assert.equal(pay1Res.data.invoice.amountPaid, '200.00');
  assert.equal(pay1Res.data.invoice.balanceDue, '218.00');

  const pay2Res = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/invoices/${invId}/payments`,
    {
      amount: 218,
      method: 'Wire Transfer',
      referenceNumber: 'UTR-P4C5-2',
    }
  );
  assert.equal(pay2Res.status, 201);
  assert.equal(pay2Res.data.invoice.status, 'paid');
  assert.equal(pay2Res.data.invoice.balanceDue, '0.00');
});

test('F-021.2: Unauthorized employee role is rejected across quotation and invoice protected actions', async () => {
  // Default employee role has canView: true, canCreate: false, canEdit: false, canDelete: false on quotations-invoices
  const createQt = await apiCall(
    'token-employee-a',
    'POST',
    `/api/organizations/${orgAId}/quotations`,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'draft',
      validUntil: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(createQt.status, 403);

  // Create a quotation and invoice as owner to test employee mutation rejections
  const ownerQt = await createQuotationWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'sent',
      validUntil: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 150 }],
    }
  );

  const ownerInv = await createInvoiceWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'issued',
      dueDate: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 150 }],
    }
  );

  // Employee cannot update/approve quotation status
  const empStatusQt = await apiCall(
    'token-employee-a',
    'PATCH',
    `/api/organizations/${orgAId}/quotations/${ownerQt.id}/status`,
    { status: 'accepted' }
  );
  assert.equal(empStatusQt.status, 403);

  // Employee cannot convert quotation
  const empConvertQt = await apiCall(
    'token-employee-a',
    'POST',
    `/api/organizations/${orgAId}/quotations/${ownerQt.id}/convert`,
    { targetType: 'invoice' }
  );
  assert.equal(empConvertQt.status, 403);

  // Employee cannot create invoice
  const empCreateInv = await apiCall(
    'token-employee-a',
    'POST',
    `/api/organizations/${orgAId}/invoices`,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'issued',
      dueDate: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 150 }],
    }
  );
  assert.equal(empCreateInv.status, 403);

  // Employee cannot update invoice status
  const empStatusInv = await apiCall(
    'token-employee-a',
    'PATCH',
    `/api/organizations/${orgAId}/invoices/${ownerInv.id}/status`,
    { status: 'cancelled' }
  );
  assert.equal(empStatusInv.status, 403);

  // Employee cannot record invoice payment
  const empPayInv = await apiCall(
    'token-employee-a',
    'POST',
    `/api/organizations/${orgAId}/invoices/${ownerInv.id}/payments`,
    { amount: 50, method: 'Cash' }
  );
  assert.equal(empPayInv.status, 403);

  // Employee cannot create quotation or invoice via generic /records endpoint
  const empRecordInv = await apiCall(
    'token-employee-a',
    'POST',
    `/api/organizations/${orgAId}/records`,
    {
      entityType: 'invoice',
      payload: {
        clientName: 'Alpha Enterprise Client',
        totalAmount: 100,
      },
    }
  );
  assert.equal(empRecordInv.status, 403);
});

test('F-021.3: Granular RBAC prevents create-only users from approving quotations, converting quotations, or creating pre-paid invoices, and enforces sales-orders:create on order conversion', async () => {
  // Grant employeeA create-only permission on quotations-invoices (canCreate: true, canEdit: false)
  await db
    .update(rolesPermissions)
    .set({ canView: true, canCreate: true, canEdit: false, canDelete: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'quotations-invoices')
      )
    );

  try {
    // 1. Create-only employee CAN create a draft or sent quotation
    const draftQtRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/quotations`,
      {
        customerId: customerAId,
        clientName: 'Alpha Enterprise Client',
        status: 'draft',
        validUntil: '2026-12-31',
        items: [{ description: 'Standard Quote Item', quantity: 1, unitPrice: 100 }],
      }
    );
    assert.equal(draftQtRes.status, 201);
    const createdQtId = draftQtRes.data.quotation.id;

    // 2. Create-only employee CANNOT create a pre-approved ('accepted') or 'rejected' quotation
    const preAcceptedQtRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/quotations`,
      {
        customerId: customerAId,
        clientName: 'Alpha Enterprise Client',
        status: 'accepted',
        validUntil: '2026-12-31',
        items: [{ description: 'Bypass Attempt', quantity: 1, unitPrice: 100 }],
      }
    );
    assert.equal(preAcceptedQtRes.status, 403);
    assert.equal(preAcceptedQtRes.data.code, 'QUOTATION_APPROVAL_PERMISSION_DENIED');

    // 3. Create-only employee CANNOT convert a quotation (requires both create and edit)
    const convertWithoutEditRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/quotations/${createdQtId}/convert`,
      { targetType: 'invoice' }
    );
    assert.equal(convertWithoutEditRes.status, 403);

    // 4. Create-only employee CANNOT create a pre-paid invoice via POST /invoices or POST /records
    const prePaidInvRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/invoices`,
      {
        customerId: customerAId,
        clientName: 'Alpha Enterprise Client',
        status: 'paid',
        dueDate: '2026-12-31',
        items: [{ description: 'Pre-paid Bypass', quantity: 1, unitPrice: 100 }],
      }
    );
    assert.equal(prePaidInvRes.status, 403);
    assert.equal(prePaidInvRes.data.code, 'INVOICE_PAYMENT_PERMISSION_DENIED');

    const prePaidRecordRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/records`,
      {
        entityType: 'invoice',
        payload: {
          customerId: customerAId,
          clientName: 'Alpha Enterprise Client',
          status: 'paid',
          totalAmount: 100,
        },
      }
    );
    assert.equal(prePaidRecordRes.status, 403);
    assert.equal(prePaidRecordRes.data.code, 'INVOICE_PAYMENT_PERMISSION_DENIED');

    // 5. Grant employeeA canEdit: true on quotations-invoices, keeping sales-orders:create = false
    await db
      .update(rolesPermissions)
      .set({ canView: true, canCreate: true, canEdit: true, canDelete: false })
      .where(
        and(
          eq(rolesPermissions.organizationId, orgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'quotations-invoices')
        )
      );

    // Employee has quotations-invoices create+edit, but sales-orders:create is false -> order conversion must be blocked (403)
    const convertToOrderDenied = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/quotations/${createdQtId}/convert`,
      { targetType: 'order' }
    );
    assert.equal(convertToOrderDenied.status, 403);
    assert.equal(convertToOrderDenied.data.code, 'SALES_ORDER_CREATE_PERMISSION_DENIED');

    // Converting to invoice succeeds because employee has quotations-invoices create+edit
    const convertToInvAllowed = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/quotations/${createdQtId}/convert`,
      { targetType: 'invoice' }
    );
    assert.equal(convertToInvAllowed.status, 201);
  } finally {
    // Restore default employee permissions on quotations-invoices
    await db
      .update(rolesPermissions)
      .set({ canView: true, canCreate: false, canEdit: false, canDelete: false })
      .where(
        and(
          eq(rolesPermissions.organizationId, orgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'quotations-invoices')
        )
      );
  }
});

test('F-021.4: Alternate payment bypass via POST /records (entityType=payment) is blocked and invoice financial states are locked after conversion/payment', async () => {
  // 1. Even an owner cannot bypass recordInvoicePaymentWorkflow by posting entityType: 'payment' to /records
  const directPayRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/records`,
    {
      entityType: 'payment',
      payload: {
        invoiceId: 1,
        amount: 500,
      },
    }
  );
  assert.equal(directPayRes.status, 400);
  assert.equal(directPayRes.data.code, 'DIRECT_PAYMENT_RECORD_FORBIDDEN');

  // 2. Converted quotation cannot have its status changed back to draft/rejected
  const qt = await createQuotationWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'accepted',
      validUntil: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  await convertQuotationWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    qt.id,
    'invoice'
  );

  const mutateConvertedQt = await apiCall(
    'token-owner-a',
    'PATCH',
    `/api/organizations/${orgAId}/quotations/${qt.id}/status`,
    { status: 'rejected' }
  );
  assert.equal(mutateConvertedQt.status, 400);
  assert.equal(mutateConvertedQt.data.code, 'QUOTATION_ALREADY_CONVERTED');

  // 3. Partially paid invoice cannot be cancelled or reverted to draft; paid invoice is locked
  const inv = await createInvoiceWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'issued',
      dueDate: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 300 }],
    }
  );
  await recordInvoicePaymentWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    inv.id,
    { amount: 100, method: 'Card' }
  );

  const cancelPartialRes = await apiCall(
    'token-owner-a',
    'PATCH',
    `/api/organizations/${orgAId}/invoices/${inv.id}/status`,
    { status: 'cancelled' }
  );
  assert.equal(cancelPartialRes.status, 400);
  assert.equal(cancelPartialRes.data.code, 'INVOICE_HAS_PAYMENTS');

  // Pay remaining balance
  await recordInvoicePaymentWorkflow(
    orgAId,
    ownerAId,
    TEST_TOKENS['token-owner-a'].email,
    inv.id,
    { amount: 200, method: 'Card' }
  );

  const mutatePaidRes = await apiCall(
    'token-owner-a',
    'PATCH',
    `/api/organizations/${orgAId}/invoices/${inv.id}/status`,
    { status: 'overdue' }
  );
  assert.equal(mutatePaidRes.status, 400);
  assert.equal(mutatePaidRes.data.code, 'INVOICE_STATUS_LOCKED');
});

test('F-021.5: Cross-organization quotation/invoice/customer/order/product references and tampered client fields are rejected', async () => {
  // 1. Cross-tenant customerId in quotation creation
  const crossCustQt = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/quotations`,
    {
      customerId: customerBId,
      clientName: 'Beta Isolated Client',
      status: 'draft',
      validUntil: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(crossCustQt.status, 403);
  assert.equal(crossCustQt.data.code, 'CROSS_TENANT_REFERENCE');

  // 2. Cross-tenant productId in quotation creation
  const crossProdQt = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/quotations`,
    {
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      status: 'draft',
      validUntil: '2026-12-31',
      items: [{ productId: productBId, description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(crossProdQt.status, 403);
  assert.equal(crossProdQt.data.code, 'CROSS_TENANT_REFERENCE');

  // 3. Cross-tenant orderId and quotationId in invoice creation
  const crossOrderInv = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/invoices`,
    {
      customerId: customerAId,
      orderId: orderBId,
      clientName: 'Alpha Enterprise Client',
      status: 'issued',
      dueDate: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(crossOrderInv.status, 403);
  assert.equal(crossOrderInv.data.code, 'CROSS_TENANT_REFERENCE');

  const crossQtInv = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/invoices`,
    {
      customerId: customerAId,
      quotationId: quotationBId,
      clientName: 'Alpha Enterprise Client',
      status: 'issued',
      dueDate: '2026-12-31',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(crossQtInv.status, 403);
  assert.equal(crossQtInv.data.code, 'CROSS_TENANT_REFERENCE');

  // 4. Cross-tenant quotationId via POST /records (entityType='invoice')
  const crossQtRecordInv = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/records`,
    {
      entityType: 'invoice',
      payload: {
        customerId: customerAId,
        quotationId: quotationBId,
        clientName: 'Alpha Enterprise Client',
        totalAmount: 100,
      },
    }
  );
  assert.equal(crossQtRecordInv.status, 403);
  assert.equal(crossQtRecordInv.data.code, 'CROSS_TENANT_REFERENCE');

  // 5. Cross-organization quotation status update, conversion, invoice status update, and payment recording
  const crossUpdateQt = await apiCall(
    'token-owner-a',
    'PATCH',
    `/api/organizations/${orgAId}/quotations/${quotationBId}/status`,
    { status: 'accepted' }
  );
  assert.equal(crossUpdateQt.status, 404);

  const crossConvertQt = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/quotations/${quotationBId}/convert`,
    { targetType: 'invoice' }
  );
  assert.equal(crossConvertQt.status, 404);

  const crossUpdateInv = await apiCall(
    'token-owner-a',
    'PATCH',
    `/api/organizations/${orgAId}/invoices/${invoiceBId}/status`,
    { status: 'cancelled' }
  );
  assert.equal(crossUpdateInv.status, 404);

  const crossPayInv = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/invoices/${invoiceBId}/payments`,
    { amount: 100, method: 'Card' }
  );
  assert.equal(crossPayInv.status, 404);

  // 6. Tampered client fields (organizationId, role, permissions, totalAmount, amountPaid) are rejected
  const tamperedQt = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/quotations`,
    {
      organizationId: orgBId,
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(tamperedQt.status, 400);
  assert.equal(tamperedQt.data.code, 'TENANT_OVERRIDE_FORBIDDEN');

  const tamperedRoleInv = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/invoices`,
    {
      role: 'owner',
      amountPaid: 500,
      customerId: customerAId,
      clientName: 'Alpha Enterprise Client',
      items: [{ description: 'Item', quantity: 1, unitPrice: 100 }],
    }
  );
  assert.equal(tamperedRoleInv.status, 400);
  assert.equal(tamperedRoleInv.data.code, 'PROTECTED_INVOICE_FIELD_FORBIDDEN');
});

test('F-021.6: Frontend QuotationDetailDrawer permission alignment hides unauthorized conversion and status actions', () => {
  const sampleQt = {
    id: 101,
    quotationNumber: 'QTN-2026-101',
    customerId: 1,
    clientName: 'Alpha Enterprise Client',
    status: 'accepted',
    validUntil: '2026-12-31',
    totalAmount: '500.00',
  };

  // Case 1: User with canCreate=true, canEdit=false -> neither status buttons nor convert buttons appear
  const createOnlyPerms = resolveQuotationsInvoicesPermissions(
    {
      permissions: [
        {
          role: 'employee',
          moduleKey: 'quotations-invoices',
          canView: true,
          canCreate: true,
          canEdit: false,
          canDelete: false,
        },
        {
          role: 'employee',
          moduleKey: 'sales-orders',
          canView: true,
          canCreate: true,
          canEdit: false,
          canDelete: false,
        },
      ],
    },
    'employee'
  );

  const createOnlyHtml = renderToStaticMarkup(
    React.createElement(QuotationDetailDrawer, {
      quotation: sampleQt,
      quotationItems: [],
      orders: [],
      invoices: [],
      auditLogs: [],
      todayIso: '2026-06-15',
      permissions: createOnlyPerms,
      onClose: () => {},
      onPrintPreview: () => {},
      onDownloadHtml: () => {},
      onRequestStatusChange: () => {},
      onRequestConvert: () => {},
      onOpenCustomerInCrm: () => {},
      onNavigateToSalesOrders: () => {},
      onOpenLinkedInvoice: () => {},
      formatCurrency: (v) => `$${Number(v).toFixed(2)}`,
    })
  );
  assert.equal(createOnlyHtml.includes('Convert to Sales Order'), false);
  assert.equal(createOnlyHtml.includes('Convert to Invoice'), false);
  assert.equal(createOnlyHtml.includes('Quotation Workflow Actions'), false);

  // Case 2: User with quotations-invoices create+edit, but sales-orders:create = false -> Convert to Invoice shown, Convert to Sales Order hidden
  const noOrderCreatePerms = resolveQuotationsInvoicesPermissions(
    {
      permissions: [
        {
          role: 'employee',
          moduleKey: 'quotations-invoices',
          canView: true,
          canCreate: true,
          canEdit: true,
          canDelete: false,
        },
        {
          role: 'employee',
          moduleKey: 'sales-orders',
          canView: true,
          canCreate: false,
          canEdit: false,
          canDelete: false,
        },
      ],
    },
    'employee'
  );

  const noOrderCreateHtml = renderToStaticMarkup(
    React.createElement(QuotationDetailDrawer, {
      quotation: sampleQt,
      quotationItems: [],
      orders: [],
      invoices: [],
      auditLogs: [],
      todayIso: '2026-06-15',
      permissions: noOrderCreatePerms,
      onClose: () => {},
      onPrintPreview: () => {},
      onDownloadHtml: () => {},
      onRequestStatusChange: () => {},
      onRequestConvert: () => {},
      onOpenCustomerInCrm: () => {},
      onNavigateToSalesOrders: () => {},
      onOpenLinkedInvoice: () => {},
      formatCurrency: (v) => `$${Number(v).toFixed(2)}`,
    })
  );
  assert.equal(noOrderCreateHtml.includes('Convert to Sales Order'), false);
  assert.equal(noOrderCreateHtml.includes('Convert to Invoice'), true);
});

// ============================================================================
// F-023: KANBAN & TASK STATUS VALIDATION TESTS
// ============================================================================

test('F-023.1: Valid Kanban status transitions across all 6 authoritative statuses succeed for authorized users', async () => {
  assert.deepEqual(ALLOWED_TASK_STATUSES, [
    'todo',
    'in_progress',
    'review',
    'testing',
    'done',
    'blocked',
  ]);

  let seq = 1;
  for (const validStatus of ALLOWED_TASK_STATUSES) {
    const res = await apiCall(
      'token-manager-a',
      'POST',
      `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
      {
        status: validStatus,
        sequence: seq,
      }
    );
    assert.equal(res.status, 200, `Expected 200 for status=${validStatus}`);
    assert.equal(res.data.task.status, validStatus);
    assert.equal(res.data.task.sequence, seq);
    seq += 1;
  }
});

test('F-023.2: Invalid, unknown, empty, null, array, object, or malformed task statuses are rejected across Kanban and task creation endpoints without partial mutation', async () => {
  const [beforeTask] = await db.select().from(tasks).where(eq(tasks.id, taskAId));

  const invalidStatuses: unknown[] = [
    'archived',
    'pending_approval',
    'cancelled',
    'completed',
    'in-progress',
    'DONE; DROP TABLE tasks;--',
    '',
    '   ',
    null,
    undefined,
    123,
    true,
    ['todo'],
    { status: 'done' },
  ];

  // Verify every invalid status is rejected by validateTaskStatusInput and updateKanbanTask workflow
  for (const badStatus of invalidStatuses) {
    assert.throws(
      () => validateTaskStatusInput(badStatus),
      (err: any) => err instanceof AppSecurityError && err.statusCode === 400 && err.code === 'INVALID_TASK_STATUS'
    );
    await assert.rejects(
      async () => updateKanbanTask(orgAId, taskAId, badStatus as any, 99, TEST_TOKENS['token-owner-a'].email),
      (err: any) => err instanceof AppSecurityError && err.statusCode === 400 && err.code === 'INVALID_TASK_STATUS'
    );
  }

  // Verify HTTP endpoint rejects invalid string status and malformed non-string status
  const httpBadKanban1 = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    { status: 'archived', sequence: 99 }
  );
  assert.equal(httpBadKanban1.status, 400);
  assert.equal(httpBadKanban1.data.code, 'INVALID_TASK_STATUS');

  const httpBadKanban2 = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    { status: '', sequence: 99 }
  );
  assert.equal(httpBadKanban2.status, 400);
  assert.equal(httpBadKanban2.data.code, 'INVALID_TASK_STATUS');

  // Verify taskAId was NOT mutated (neither status nor sequence changed to 99)
  const [afterTask] = await db.select().from(tasks).where(eq(tasks.id, taskAId));
  assert.equal(afterTask.status, beforeTask.status);
  assert.equal(afterTask.sequence, beforeTask.sequence);

  // Also test invalid sequence rejection on Kanban endpoint and workflow
  const badSeqHttp = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    { status: 'todo', sequence: -1 }
  );
  assert.equal(badSeqHttp.status, 400);
  assert.equal(badSeqHttp.data.code, 'INVALID_TASK_SEQUENCE');

  for (const badSeq of [-1, 3.14, 2_000_000, Number.NaN]) {
    await assert.rejects(
      async () => updateKanbanTask(orgAId, taskAId, 'todo', badSeq, TEST_TOKENS['token-owner-a'].email),
      (err: any) => err instanceof AppSecurityError && err.statusCode === 400 && err.code === 'INVALID_TASK_SEQUENCE'
    );
  }

  // Test invalid status rejection on POST /api/organizations/:orgId/tasks
  const createTaskRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks`,
    {
      title: 'Task With Invalid Status',
      projectId: projectAId,
      status: 'invalid_stage',
    }
  );
  assert.equal(createTaskRes.status, 400);
  assert.equal(createTaskRes.data.code, 'INVALID_TASK_STATUS');

  // Test invalid status rejection on POST /api/organizations/:orgId/records (entityType='task') and validateRecordPayload
  const recordTaskRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/records`,
    {
      entityType: 'task',
      payload: {
        title: 'Record Task With Invalid Status',
        projectId: projectAId,
        status: 'unknown_column',
      },
    }
  );
  assert.equal(recordTaskRes.status, 400);
  assert.equal(recordTaskRes.data.code, 'INVALID_TASK_STATUS');

  for (const badRecordStatus of ['unknown_column', 'archived', 42, { s: 'todo' }]) {
    assert.throws(
      () => validateRecordPayload('task', { title: 'Test Task', status: badRecordStatus }),
      (err: any) => err instanceof AppSecurityError && err.statusCode === 400 && err.code === 'INVALID_TASK_STATUS'
    );
  }

  // Test invalid priority rejection on POST /tasks
  const badPriorityRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks`,
    {
      title: 'Task With Invalid Priority',
      priority: 'critical_super',
    }
  );
  assert.equal(badPriorityRes.status, 400);
  assert.equal(badPriorityRes.data.code, 'INVALID_TASK_PRIORITY');
});

test('F-023.3: Unauthorized user cannot change task status or create tasks, and cross-organization task/project/assignee attempts are rejected', async () => {
  // 1. Revoke create/edit on projects-tasks for employee role and verify 403 rejection
  await db
    .update(rolesPermissions)
    .set({ canView: true, canCreate: false, canEdit: false, canDelete: false })
    .where(
      and(
        eq(rolesPermissions.organizationId, orgAId),
        eq(rolesPermissions.role, 'employee'),
        eq(rolesPermissions.moduleKey, 'projects-tasks')
      )
    );

  try {
    const empKanbanRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
      {
        status: 'in_progress',
        sequence: 2,
      }
    );
    assert.equal(empKanbanRes.status, 403);

    const empCreateTaskRes = await apiCall(
      'token-employee-a',
      'POST',
      `/api/organizations/${orgAId}/tasks`,
      {
        title: 'Unauthorized Employee Task',
        status: 'todo',
      }
    );
    assert.equal(empCreateTaskRes.status, 403);
  } finally {
    await db
      .update(rolesPermissions)
      .set({ canView: true, canCreate: true, canEdit: true, canDelete: false })
      .where(
        and(
          eq(rolesPermissions.organizationId, orgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'projects-tasks')
        )
      );
  }

  // Also verify non-member user (Owner B) is rejected with 403 when attempting to move Task A in Org A
  const nonMemberKanbanRes = await apiCall(
    'token-owner-b',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    {
      status: 'done',
      sequence: 1,
    }
  );
  assert.equal(nonMemberKanbanRes.status, 403);

  // 2. Cross-organization task update attempt by Owner A targeting Task B in Org B
  const crossOrgKanbanRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskBId}/kanban`,
    {
      status: 'done',
      sequence: 1,
    }
  );
  assert.equal(crossOrgKanbanRes.status, 404);

  // Verify Task B in Org B remains 'todo'
  const [taskBAfter] = await db.select().from(tasks).where(eq(tasks.id, taskBId));
  assert.equal(taskBAfter.status, 'todo');

  // 3. Cross-organization projectId and assigneeId on POST /tasks are rejected with 403 CROSS_TENANT_REFERENCE
  const crossProjTaskRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks`,
    {
      title: 'Cross Project Task',
      projectId: projectBId,
      status: 'todo',
    }
  );
  assert.equal(crossProjTaskRes.status, 403);
  assert.equal(crossProjTaskRes.data.code, 'CROSS_TENANT_REFERENCE');

  const crossAssigneeTaskRes = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks`,
    {
      title: 'Cross Assignee Task',
      assigneeId: empRecordBId,
      status: 'todo',
    }
  );
  assert.equal(crossAssigneeTaskRes.status, 403);
  assert.equal(crossAssigneeTaskRes.data.code, 'CROSS_TENANT_REFERENCE');

  // 4. Client-injected fields (organizationId, projectId, role, title) on Kanban status endpoint are rejected
  const injectedTenantKanban = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    {
      status: 'todo',
      sequence: 1,
      organizationId: orgBId,
    }
  );
  assert.equal(injectedTenantKanban.status, 400);
  assert.equal(injectedTenantKanban.data.code, 'TENANT_OVERRIDE_FORBIDDEN');

  const injectedFieldKanban = await apiCall(
    'token-owner-a',
    'POST',
    `/api/organizations/${orgAId}/tasks/${taskAId}/kanban`,
    {
      status: 'todo',
      sequence: 1,
      projectId: projectBId,
    }
  );
  assert.equal(injectedFieldKanban.status, 400);
  assert.equal(injectedFieldKanban.data.code, 'TASK_FIELD_MUTATION_FORBIDDEN');
});
