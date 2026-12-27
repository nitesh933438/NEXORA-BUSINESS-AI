import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  customers,
  expenses,
  invoiceItems,
  invoices,
  leads,
  orderItems,
  orders,
  organizationMemberships,
  organizations,
  payments,
  products,
  purchaseOrderItems,
  purchaseOrders,
  rolesPermissions,
  savedReports,
  subscriptions,
  suppliers,
  users,
} from '../src/db/schema.ts';
import {
  buildFinancialReportsQueryPath,
  buildReportBuilderCsvExport,
  buildReportBuilderPreview,
  getPurchaseOrderStatusActions,
  parseSavedReportConfig,
  resolveAnalyticsReportsPermissions,
  resolveQuickRecordSubmission,
} from '../src/lib/endpointWiring.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { AnalyticsModuleView } from '../src/components/modules/AnalyticsModuleView.tsx';
import { FinancialReportsView } from '../src/components/modules/FinancialReportsView.tsx';
import { ReportBuilderView } from '../src/components/ReportBuilderView.tsx';
import { QuickRecordModal } from '../src/components/QuickRecordModal.tsx';

let server: Server;
let baseUrl = '';

const TOKEN_OWNER_A = 'phase4d5-owner-a-token';
const TOKEN_EMPLOYEE_A = 'phase4d5-employee-a-token';
const TOKEN_OWNER_B = 'phase4d5-owner-b-token';

const TEST_USERS = {
  [TOKEN_OWNER_A]: {
    uid: 'phase4d5-owner-a-uid',
    email: 'owner.a@nexora-phase4d5.test',
    email_verified: true,
    name: 'Phase4D5 Owner A',
  },
  [TOKEN_EMPLOYEE_A]: {
    uid: 'phase4d5-employee-a-uid',
    email: 'employee.a@nexora-phase4d5.test',
    email_verified: true,
    name: 'Phase4D5 Employee A',
  },
  [TOKEN_OWNER_B]: {
    uid: 'phase4d5-owner-b-uid',
    email: 'owner.b@nexora-phase4d5.test',
    email_verified: true,
    name: 'Phase4D5 Owner B',
  },
};

let orgAId = 0;
let orgBId = 0;
let ownerAId = 0;
let employeeAId = 0;
let ownerBId = 0;
let supplierAId = 0;
let draftPoAId = 0;
let receivedPoAId = 0;

async function apiJson(pathUrl: string, token: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

function makeTestPermissions(orgId: number) {
  const modules = [
    'overview',
    'crm',
    'leads',
    'sales-orders',
    'products-inventory',
    'quotations-invoices',
    'income-expenses',
    'employees-hr',
    'projects-tasks',
    'marketing-campaigns',
    'analytics-reports',
  ];
  const rows: Array<{
    organizationId: number;
    role: string;
    moduleKey: string;
    canView: boolean;
    canCreate: boolean;
    canEdit: boolean;
    canDelete: boolean;
  }> = [];
  for (const mod of modules) {
    rows.push({
      organizationId: orgId,
      role: 'owner',
      moduleKey: mod,
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    });
    const empCanView = ['overview', 'crm', 'leads', 'sales-orders', 'products-inventory', 'quotations-invoices', 'projects-tasks'].includes(mod);
    const empCanCreateEdit = ['leads', 'projects-tasks'].includes(mod);
    rows.push({
      organizationId: orgId,
      role: 'employee',
      moduleKey: mod,
      canView: empCanView,
      canCreate: empCanCreateEdit,
      canEdit: empCanCreateEdit,
      canDelete: false,
    });
  }
  return rows;
}

function makeWorkspaceCtx(overrides: Partial<WorkspaceContextValue> = {}): WorkspaceContextValue {
  return {
    firebaseUser: {
      uid: 'phase4d5-owner-a-uid',
      email: 'owner.a@nexora-phase4d5.test',
      displayName: 'Phase4D5 Owner A',
    } as any,
    userProfile: {
      id: ownerAId || 1,
      uid: 'phase4d5-owner-a-uid',
      email: 'owner.a@nexora-phase4d5.test',
      fullName: 'Phase4D5 Owner A',
      isSuperAdmin: false,
    },
    workspaces: [],
    activeOrg: {
      id: orgAId || 1,
      name: 'Phase4D5 Workspace',
      slug: 'phase4d5-workspace',
      industry: 'SaaS',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth OS',
      defaultTaxRate: '0',
      createdAt: new Date().toISOString(),
    },
    bundle: {
      organization: { id: orgAId || 1, name: 'Phase4D5 Workspace', currency: 'USD' },
      effectiveRole: 'owner',
      permissions: makeTestPermissions(orgAId || 1),
      savedReports: [
        {
          id: 901,
          name: 'Q4 Sales Summary',
          category: 'sales',
          configJson: JSON.stringify({ category: 'sales', columns: ['date', 'amount'] }),
          createdAt: new Date().toISOString(),
        },
      ],
      invoices: [
        {
          id: 101,
          invoiceNumber: 'INV-9001',
          clientName: 'Acme Corp',
          status: 'paid',
          totalAmount: '1250.00',
          createdAt: '2026-11-10T00:00:00.000Z',
        },
      ],
      orders: [
        {
          id: 201,
          orderNumber: 'ORD-9001',
          customerName: 'Acme Corp',
          status: 'confirmed',
          totalAmount: '890.00',
          createdAt: '2026-11-11T00:00:00.000Z',
        },
      ],
      products: [
        {
          id: 301,
          sku: 'SKU-4D5',
          name: 'Edge Sensor',
          category: 'Hardware',
          stockQuantity: 10,
          reorderLevel: 3,
          purchasePrice: '45.00',
          unitPrice: '99.00',
          isArchived: false,
          createdAt: '2026-11-12T00:00:00.000Z',
        },
      ],
      employees: [
        {
          id: 401,
          employeeCode: 'EMP-401',
          fullName: 'Ava Patel',
          designation: 'Revenue Operations',
          status: 'active',
          salary: '6000.00',
          joiningDate: '2026-01-15',
          createdAt: '2026-01-15T00:00:00.000Z',
        },
      ],
    } as any,
    effectiveRole: 'owner',
    actualRole: 'owner',
    sampleMode: false,
    setSampleMode: () => {},
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    authInitializing: false,
    loading: false,
    syncState: 'ready',
    syncErrorDetails: null,
    error: null,
    activeModule: 'analytics-reports',
    setActiveModule: () => {},
    viewMode: 'app',
    setViewMode: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    signInWithGoogle: async () => {},
    signInWithEmail: async () => {},
    registerWithEmail: async () => {},
    sendPasswordReset: async () => {},
    enterWorkspaceSandbox: async () => {},
    logoutWorkspace: async () => {},
    switchOrganization: () => {},
    refreshWorkspace: async () => {},
    createOrganization: async () => {},
    createRecord: async () => {},
    updateOrgSettings: async () => {},
    apiRequest: (async () => ({})) as any,
    formatCurrency: (val) => `$${Number(val || 0).toFixed(2)}`,
    joinWorkspaceWithToken: async () => {},
    ...overrides,
  };
}

before(async () => {
  setTokenVerifierForTesting(async (token: string) => {
    const u = (TEST_USERS as any)[token];
    if (!u) throw new Error('Invalid test token');
    return u;
  });

  const app = createApp();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;

  for (const userDef of Object.values(TEST_USERS)) {
    await db
      .insert(users)
      .values({
        uid: userDef.uid,
        email: userDef.email,
        fullName: userDef.name,
        isSuperAdmin: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: userDef.email, fullName: userDef.name },
      });
  }

  const [uOwnerA] = await db.select().from(users).where(eq(users.uid, TEST_USERS[TOKEN_OWNER_A].uid));
  const [uEmpA] = await db.select().from(users).where(eq(users.uid, TEST_USERS[TOKEN_EMPLOYEE_A].uid));
  const [uOwnerB] = await db.select().from(users).where(eq(users.uid, TEST_USERS[TOKEN_OWNER_B].uid));
  ownerAId = uOwnerA.id;
  employeeAId = uEmpA.id;
  ownerBId = uOwnerB.id;

  const [orgA] = await db
    .insert(organizations)
    .values({
      name: 'Phase 4D5 Org A',
      slug: `phase4d5-org-a-${Date.now()}`,
      industry: 'Enterprise SaaS',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth OS',
    })
    .returning();
  orgAId = orgA.id;

  const [orgB] = await db
    .insert(organizations)
    .values({
      name: 'Phase 4D5 Org B',
      slug: `phase4d5-org-b-${Date.now()}`,
      industry: 'Enterprise SaaS',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth OS',
    })
    .returning();
  orgBId = orgB.id;

  await db.insert(organizationMemberships).values([
    { organizationId: orgAId, userId: ownerAId, role: 'owner', status: 'active' },
    { organizationId: orgAId, userId: employeeAId, role: 'employee', status: 'active' },
    { organizationId: orgBId, userId: ownerBId, role: 'owner', status: 'active' },
  ]);

  const renewsAt = new Date(Date.now() + 30 * 86400 * 1000).toISOString();
  await db.insert(subscriptions).values([
    { organizationId: orgAId, planName: 'Growth OS', status: 'active', billingCycle: 'monthly', amount: '0.00', currency: 'USD', renewsAt },
    { organizationId: orgBId, planName: 'Growth OS', status: 'active', billingCycle: 'monthly', amount: '0.00', currency: 'USD', renewsAt },
  ]);

  await db.insert(rolesPermissions).values([
    ...makeTestPermissions(orgAId),
    ...makeTestPermissions(orgBId),
  ]);

  const [supA] = await db
    .insert(suppliers)
    .values({
      organizationId: orgAId,
      supplierCode: 'SUP-4D5-A',
      name: 'Global Hardware Supply',
      outstandingBalance: '500.00',
      totalPurchased: '500.00',
    })
    .returning();
  supplierAId = supA.id;

  const [draftPo] = await db
    .insert(purchaseOrders)
    .values({
      organizationId: orgAId,
      supplierId: supplierAId,
      supplierName: supA.name,
      poNumber: 'PO-4D5-DRAFT',
      status: 'draft',
      subtotalAmount: '300.00',
      taxAmount: '0.00',
      totalAmount: '300.00',
      amountPaid: '0.00',
      balanceDue: '300.00',
    })
    .returning();
  draftPoAId = draftPo.id;

  const [recPo] = await db
    .insert(purchaseOrders)
    .values({
      organizationId: orgAId,
      supplierId: supplierAId,
      supplierName: supA.name,
      poNumber: 'PO-4D5-RECEIVED',
      status: 'received',
      subtotalAmount: '200.00',
      taxAmount: '0.00',
      totalAmount: '200.00',
      amountPaid: '0.00',
      balanceDue: '200.00',
    })
    .returning();
  receivedPoAId = recPo.id;

  await db.insert(purchaseOrderItems).values({
    organizationId: orgAId,
    purchaseOrderId: receivedPoAId,
    productName: 'Received Rack Unit',
    orderedQuantity: 2,
    receivedQuantity: 2,
    unitCost: '100.00',
    lineTotal: '200.00',
  });
});

after(async () => {
  setTokenVerifierForTesting(null);
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const testOrgIds = [orgAId, orgBId].filter(Boolean);
  if (testOrgIds.length > 0) {
    await db.delete(auditLogs).where(inArray(auditLogs.organizationId, testOrgIds));
    await db.delete(savedReports).where(inArray(savedReports.organizationId, testOrgIds));
    await db.delete(payments).where(inArray(payments.organizationId, testOrgIds));
    await db.delete(invoiceItems).where(inArray(invoiceItems.organizationId, testOrgIds));
    await db.delete(invoices).where(inArray(invoices.organizationId, testOrgIds));
    await db.delete(orderItems).where(inArray(orderItems.organizationId, testOrgIds));
    await db.delete(orders).where(inArray(orders.organizationId, testOrgIds));
    await db.delete(expenses).where(inArray(expenses.organizationId, testOrgIds));
    await db.delete(leads).where(inArray(leads.organizationId, testOrgIds));
    await db.delete(customers).where(inArray(customers.organizationId, testOrgIds));
    await db.delete(products).where(inArray(products.organizationId, testOrgIds));
    await db.delete(purchaseOrderItems).where(inArray(purchaseOrderItems.organizationId, testOrgIds));
    await db.delete(purchaseOrders).where(inArray(purchaseOrders.organizationId, testOrgIds));
    await db.delete(suppliers).where(inArray(suppliers.organizationId, testOrgIds));
    await db.delete(rolesPermissions).where(inArray(rolesPermissions.organizationId, testOrgIds));
    await db.delete(subscriptions).where(inArray(subscriptions.organizationId, testOrgIds));
    await db.delete(organizationMemberships).where(inArray(organizationMemberships.organizationId, testOrgIds));
    await db.delete(organizations).where(inArray(organizations.id, testOrgIds));
  }

  const testUserIds = [ownerAId, employeeAId, ownerBId].filter(Boolean);
  if (testUserIds.length > 0) {
    await db.delete(users).where(inArray(users.id, testUserIds));
  }
});

test('F-026 - 1: Unit tests for financial reports query builder, PO status transitions, ReportBuilder helpers & QuickRecord routing', () => {
  assert.equal(buildFinancialReportsQueryPath(12), '/api/organizations/12/financial-reports');
  assert.equal(
    buildFinancialReportsQueryPath(12, { startDate: '2026-01-01', endDate: '2026-12-31' }),
    '/api/organizations/12/financial-reports?startDate=2026-01-01&endDate=2026-12-31'
  );
  assert.equal(
    buildFinancialReportsQueryPath(12, { startDate: 'invalid', endDate: '' }),
    '/api/organizations/12/financial-reports'
  );
  assert.throws(() => buildFinancialReportsQueryPath(null), /No active organization/);

  assert.deepEqual(
    getPurchaseOrderStatusActions('draft', 0).map((a) => a.targetStatus),
    ['submitted', 'cancelled']
  );
  assert.deepEqual(
    getPurchaseOrderStatusActions('submitted', 0).map((a) => a.targetStatus),
    ['cancelled']
  );
  assert.deepEqual(getPurchaseOrderStatusActions('submitted', 3), []);
  assert.deepEqual(getPurchaseOrderStatusActions('partially_received', 2), []);
  assert.deepEqual(getPurchaseOrderStatusActions('received', 5), []);
  assert.deepEqual(getPurchaseOrderStatusActions('cancelled', 0), []);

  const parsedValid = parseSavedReportConfig('{"category":"inventory","columns":["sku"]}');
  assert.equal(parsedValid.category, 'inventory');
  assert.deepEqual(parsedValid.columns, ['sku']);

  const parsedFallback = parseSavedReportConfig('{bad-json', 'hr');
  assert.equal(parsedFallback.category, 'hr');

  const sampleBundle = makeWorkspaceCtx().bundle!;
  const format = (v: number | string) => `$${Number(v || 0).toFixed(2)}`;

  assert.equal(buildReportBuilderPreview('financial', sampleBundle, format, true).rows.length, 1);
  assert.equal(buildReportBuilderPreview('sales', sampleBundle, format, true).rows.length, 1);
  assert.equal(buildReportBuilderPreview('inventory', sampleBundle, format, true).rows.length, 1);
  assert.equal(buildReportBuilderPreview('hr', sampleBundle, format, true).rows.length, 1);

  const denied = buildReportBuilderPreview('sales', sampleBundle, format, false);
  assert.equal(denied.allowed, false);
  assert.equal(denied.rows.length, 0);

  const csv = buildReportBuilderCsvExport('sales', sampleBundle, format, true);
  assert.ok(csv.includes('ORD-9001'));
  assert.ok(csv.includes('890.00'));

  assert.equal(resolveAnalyticsReportsPermissions(sampleBundle, 'employee').canView, false);
  assert.equal(resolveAnalyticsReportsPermissions(sampleBundle, 'owner').canView, true);

  // QuickRecordModal routing checks
  const custPlan = resolveQuickRecordSubmission(42, 'customer', { name: 'Jane', email: 'jane@co.io' });
  assert.equal(custPlan.mode, 'dedicated');
  if (custPlan.mode === 'dedicated') {
    assert.equal(custPlan.path, '/organizations/42/customers');
  }

  const invPlan = resolveQuickRecordSubmission(42, 'invoice', { clientName: 'Acme', totalAmount: '100' });
  assert.equal(invPlan.mode, 'dedicated');
  if (invPlan.mode === 'dedicated') {
    assert.equal(invPlan.path, '/organizations/42/invoices');
    assert.equal(invPlan.body.status, 'paid');
  }

  const expPlan = resolveQuickRecordSubmission(42, 'expense', { vendor: 'AWS', amount: '50' });
  assert.equal(expPlan.mode, 'dedicated');
  if (expPlan.mode === 'dedicated') {
    assert.equal(expPlan.path, '/organizations/42/expenses');
    assert.equal(expPlan.body.status, 'approved');
  }

  const taskPlan = resolveQuickRecordSubmission(42, 'task', { title: 'Audit SKUs' });
  assert.equal(taskPlan.mode, 'records');
  if (taskPlan.mode === 'records') {
    assert.equal(taskPlan.moduleKey, 'projects-tasks');
  }

  const empPlan = resolveQuickRecordSubmission(42, 'employee', { fullName: 'Bob', designation: 'Ops' });
  assert.equal(empPlan.mode, 'records');
  if (empPlan.mode === 'records') {
    assert.equal(empPlan.moduleKey, 'employees-hr');
  }
});

test('F-026 - 2: GET /api/organizations/:orgId/financial-reports returns statements with date filters and enforces RBAC & tenant isolation', async () => {
  const ok = await apiJson(
    `/api/organizations/${orgAId}/financial-reports?startDate=2026-01-01&endDate=2026-12-31`,
    TOKEN_OWNER_A
  );
  assert.equal(ok.status, 200);
  assert.ok(ok.body?.profitAndLoss);
  assert.ok(ok.body?.cashFlow);
  assert.ok(ok.body?.taxSummary);
  assert.ok(ok.body?.accountsReceivable);
  assert.ok(ok.body?.accountsPayable);
  assert.equal(ok.body?.filters?.startDate, '2026-01-01');
  assert.equal(ok.body?.filters?.endDate, '2026-12-31');

  const empDenied = await apiJson(`/api/organizations/${orgAId}/financial-reports`, TOKEN_EMPLOYEE_A);
  assert.equal(empDenied.status, 403);

  const crossTenantDenied = await apiJson(`/api/organizations/${orgAId}/financial-reports`, TOKEN_OWNER_B);
  assert.equal(crossTenantDenied.status, 403);
});

test('F-026 - 3: PATCH /api/organizations/:orgId/purchase-orders/:poId/status transitions draft->submitted->cancelled and enforces guards', async () => {
  // Employee lacks products-inventory edit permission
  const empDenied = await apiJson(
    `/api/organizations/${orgAId}/purchase-orders/${draftPoAId}/status`,
    TOKEN_EMPLOYEE_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'submitted' }) }
  );
  assert.equal(empDenied.status, 403);

  // Cross-tenant rejected
  const crossDenied = await apiJson(
    `/api/organizations/${orgAId}/purchase-orders/${draftPoAId}/status`,
    TOKEN_OWNER_B,
    { method: 'PATCH', body: JSON.stringify({ status: 'submitted' }) }
  );
  assert.equal(crossDenied.status, 403);

  // Submit draft PO
  const submitRes = await apiJson(
    `/api/organizations/${orgAId}/purchase-orders/${draftPoAId}/status`,
    TOKEN_OWNER_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'submitted' }) }
  );
  assert.equal(submitRes.status, 200);
  assert.equal(submitRes.body?.purchaseOrder?.status, 'submitted');

  // Invalid status blocked
  const invalidStatus = await apiJson(
    `/api/organizations/${orgAId}/purchase-orders/${draftPoAId}/status`,
    TOKEN_OWNER_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'received' }) }
  );
  assert.equal(invalidStatus.status, 400);

  // Cancel submitted PO resets balanceDue
  const cancelRes = await apiJson(
    `/api/organizations/${orgAId}/purchase-orders/${draftPoAId}/status`,
    TOKEN_OWNER_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) }
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body?.purchaseOrder?.status, 'cancelled');
  assert.equal(cancelRes.body?.purchaseOrder?.balanceDue, '0.00');

  // Cannot cancel already-received PO
  const cancelReceived = await apiJson(
    `/api/organizations/${orgAId}/purchase-orders/${receivedPoAId}/status`,
    TOKEN_OWNER_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) }
  );
  assert.equal(cancelReceived.status, 400);
});

test('F-026 - 4: GET & POST /api/organizations/:orgId/reports/saved persist and list saved reports with tenant & RBAC isolation', async () => {
  const empCreate = await apiJson(`/api/organizations/${orgAId}/reports/saved`, TOKEN_EMPLOYEE_A, {
    method: 'POST',
    body: JSON.stringify({ name: 'Unauthorized Report', category: 'sales', config: {} }),
  });
  assert.equal(empCreate.status, 403);

  const createRes = await apiJson(`/api/organizations/${orgAId}/reports/saved`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Inventory Valuation Snapshot',
      category: 'inventory',
      config: { category: 'inventory', columns: ['date', 'amount', 'status'], filters: {} },
    }),
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.body?.report?.name, 'Inventory Valuation Snapshot');

  const listRes = await apiJson(`/api/organizations/${orgAId}/reports/saved`, TOKEN_OWNER_A);
  assert.equal(listRes.status, 200);
  assert.ok(Array.isArray(listRes.body?.reports));
  assert.ok(listRes.body.reports.some((r: any) => r.name === 'Inventory Valuation Snapshot'));

  const crossList = await apiJson(`/api/organizations/${orgAId}/reports/saved`, TOKEN_OWNER_B);
  assert.equal(crossList.status, 403);
});

test('F-026 - 5: QuickRecordModal dedicated endpoints work end-to-end and enforce invoice payment RBAC', async () => {
  const custRes = await apiJson(`/api/organizations/${orgAId}/customers`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      name: 'QuickModal Customer',
      email: 'quickmodal.cust@nexora-phase4d5.test',
      company: 'QuickCo',
      lifetimeValue: '1200.00',
    }),
  });
  assert.equal(custRes.status, 201);

  const leadRes = await apiJson(`/api/organizations/${orgAId}/leads`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      title: 'QuickModal Deal',
      contactName: 'Lead Contact',
      email: 'quickmodal.lead@nexora-phase4d5.test',
      stage: 'qualified',
      estimatedValue: '5500.00',
    }),
  });
  assert.equal(leadRes.status, 201);

  const prodRes = await apiJson(`/api/organizations/${orgAId}/products`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      name: 'QuickModal Router',
      sku: 'SKU-QM-4D5',
      unitPrice: '199.00',
      stockQuantity: 15,
    }),
  });
  assert.equal(prodRes.status, 201);

  const ordRes = await apiJson(`/api/organizations/${orgAId}/orders`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      customerName: 'QuickModal Customer',
      totalAmount: '450.00',
      status: 'confirmed',
    }),
  });
  assert.equal(ordRes.status, 201);

  // Employee cannot directly create a 'paid' invoice (F-021 quotations-invoices:create/edit enforcement)
  const empPaidInv = await apiJson(`/api/organizations/${orgAId}/invoices`, TOKEN_EMPLOYEE_A, {
    method: 'POST',
    body: JSON.stringify({
      clientName: 'QuickModal Customer',
      totalAmount: '800.00',
      status: 'paid',
      dueDate: '2026-12-01',
    }),
  });
  assert.equal(empPaidInv.status, 403);

  const ownerPaidInv = await apiJson(`/api/organizations/${orgAId}/invoices`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      clientName: 'QuickModal Customer',
      totalAmount: '800.00',
      status: 'paid',
      dueDate: '2026-12-01',
    }),
  });
  assert.equal(ownerPaidInv.status, 201);
  assert.equal(ownerPaidInv.body?.invoice?.status, 'paid');

  const expRes = await apiJson(`/api/organizations/${orgAId}/expenses`, TOKEN_OWNER_A, {
    method: 'POST',
    body: JSON.stringify({
      vendor: 'Cloud Compute Provider',
      amount: '320.00',
      status: 'approved',
    }),
  });
  assert.equal(expRes.status, 201);
  assert.equal(expRes.body?.expense?.status, 'approved');
});

test('F-026 - 6: Frontend UI views render cleanly, enforce analytics RBAC, and remove unbacked controls', () => {
  const ownerCtx = makeWorkspaceCtx();
  const empCtx = makeWorkspaceCtx({
    effectiveRole: 'employee',
    actualRole: 'employee',
  });

  const analyticsHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ownerCtx },
      React.createElement(AnalyticsModuleView)
    )
  );
  assert.ok(analyticsHtml.includes('Financial Reports'));
  assert.ok(analyticsHtml.includes('Report Builder'));

  const restrictedFinHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: empCtx },
      React.createElement(FinancialReportsView)
    )
  );
  assert.ok(restrictedFinHtml.includes('Financial Reports Restricted'));

  const restrictedBuilderHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: empCtx },
      React.createElement(ReportBuilderView)
    )
  );
  assert.ok(restrictedBuilderHtml.includes('Report Builder Restricted'));

  const ownerBuilderHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ownerCtx },
      React.createElement(ReportBuilderView)
    )
  );
  assert.ok(ownerBuilderHtml.includes('Download CSV'));
  assert.ok(ownerBuilderHtml.includes('Q4 Sales Summary'));
  assert.ok(ownerBuilderHtml.includes('INV-9001'));

  const quickModalHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ownerCtx },
      React.createElement(QuickRecordModal, {
        isOpen: true,
        initialEntityType: 'invoice',
        onClose: () => {},
      })
    )
  );
  assert.ok(quickModalHtml.includes('Create Workspace Record'));

  // Source integrity contracts
  const reportBuilderSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ReportBuilderView.tsx'),
    'utf8'
  );
  assert.equal(reportBuilderSrc.includes('Trash2'), false);
  assert.ok(reportBuilderSrc.includes('/reports/saved'));
  assert.ok(reportBuilderSrc.includes('handleDownloadReport'));
  assert.ok(reportBuilderSrc.includes('handleSelectSavedReport'));

  const quickRecordSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/QuickRecordModal.tsx'),
    'utf8'
  );
  assert.ok(quickRecordSrc.includes('resolveQuickRecordSubmission'));

  const inventorySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/modules/InventoryPurchaseModuleView.tsx'),
    'utf8'
  );
  assert.ok(inventorySrc.includes('/status'));
  assert.ok(inventorySrc.includes('getPurchaseOrderStatusActions'));
});
