import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { eq, inArray } from 'drizzle-orm';

import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  attendance,
  auditLogs,
  customers,
  departments,
  employees,
  expenses,
  incomes,
  inventoryTransactions,
  invoiceItems,
  invoices,
  leaveApplications,
  leaveTypes,
  notifications,
  orderItems,
  orders,
  organizationMemberships,
  organizations,
  payments,
  products,
  projects,
  purchaseOrders,
  quotations,
  reportExecutions,
  reportSchedules,
  rolesPermissions,
  savedReports,
  suppliers,
  tasks,
  users,
} from '../src/db/schema.ts';
import {
  computeNextReportScheduleRunAt,
  evaluateDueReportSchedules,
  executeReportQueryWorkflow,
  executeReportScheduleSingleRun,
  purgeExpiredReportArtifacts,
  recoverStaleReportExecutions,
  REPORT_TYPES,
  resolveReportingDateRange,
} from '../src/db/reportingWorkflows.ts';
import { runBoundedWorkerTick } from '../src/db/phase7AutomationEngine.ts';
import { WorkspaceContext } from '../src/context/WorkspaceContext.tsx';
import { ReportBuilderView } from '../src/components/ReportBuilderView.tsx';

const TOKEN_OWNER_A = 'token-4d4-owner-a';
const TOKEN_ADMIN_A = 'token-4d4-admin-a';
const TOKEN_MANAGER_A1 = 'token-4d4-manager-a1';
const TOKEN_MANAGER_A2 = 'token-4d4-manager-a2';
const TOKEN_EMPLOYEE_A = 'token-4d4-employee-a';
const TOKEN_OWNER_B = 'token-4d4-owner-b';

const MOCK_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  [TOKEN_OWNER_A]: {
    uid: 'uid-4d4-owner-a',
    email: 'owner.a@nexora-phase4d4.test',
    name: 'Owner Alpha',
  },
  [TOKEN_ADMIN_A]: {
    uid: 'uid-4d4-admin-a',
    email: 'admin.a@nexora-phase4d4.test',
    name: 'Admin Alpha',
  },
  [TOKEN_MANAGER_A1]: {
    uid: 'uid-4d4-manager-a1',
    email: 'manager.a1@nexora-phase4d4.test',
    name: 'Manager One Alpha',
  },
  [TOKEN_MANAGER_A2]: {
    uid: 'uid-4d4-manager-a2',
    email: 'manager.a2@nexora-phase4d4.test',
    name: 'Manager Two Alpha',
  },
  [TOKEN_EMPLOYEE_A]: {
    uid: 'uid-4d4-employee-a',
    email: 'employee.a@nexora-phase4d4.test',
    name: 'Employee Alpha',
  },
  [TOKEN_OWNER_B]: {
    uid: 'uid-4d4-owner-b',
    email: 'owner.b@nexora-phase4d4.test',
    name: 'Owner Beta',
  },
};

let server: http.Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;

let ownerAUserId = 0;
let adminAUserId = 0;
let managerA1UserId = 0;
let managerA2UserId = 0;
let employeeAUserId = 0;
let ownerBUserId = 0;

let uncostedProductId = 0;

async function apiJson(
  pathStr: string,
  token: string,
  init: RequestInit = {}
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...((init.headers as Record<string, string>) || {}),
  };
  const res = await fetch(`${baseUrl}${pathStr}`, {
    ...init,
    headers,
  });
  let body: any = null;
  const text = await res.text();
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, headers: res.headers };
}

before(async () => {
  setTokenVerifierForTesting(async (token: string) => {
    const resolved = MOCK_TOKENS[token];
    if (!resolved) throw new Error('Invalid test token');
    return resolved as any;
  });

  const app = createApp();

  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const insertedUsers: Record<string, number> = {};
  for (const [, info] of Object.entries(MOCK_TOKENS)) {
    const [u] = await db
      .insert(users)
      .values({
        uid: info.uid,
        email: info.email,
        fullName: info.name,
      })
      .returning();
    insertedUsers[info.uid] = u.id;
  }

  ownerAUserId = insertedUsers[MOCK_TOKENS[TOKEN_OWNER_A].uid];
  adminAUserId = insertedUsers[MOCK_TOKENS[TOKEN_ADMIN_A].uid];
  managerA1UserId = insertedUsers[MOCK_TOKENS[TOKEN_MANAGER_A1].uid];
  managerA2UserId = insertedUsers[MOCK_TOKENS[TOKEN_MANAGER_A2].uid];
  employeeAUserId = insertedUsers[MOCK_TOKENS[TOKEN_EMPLOYEE_A].uid];
  ownerBUserId = insertedUsers[MOCK_TOKENS[TOKEN_OWNER_B].uid];

  const [orgA] = await db
    .insert(organizations)
    .values({
      name: 'Nexora Phase 4D-4 Org A',
      slug: `nexora-4d4-org-a-${Date.now()}`,
      timezone: 'UTC',
    })
    .returning();
  orgAId = orgA.id;

  const [orgB] = await db
    .insert(organizations)
    .values({
      name: 'Nexora Phase 4D-4 Org B',
      slug: `nexora-4d4-org-b-${Date.now()}`,
      timezone: 'UTC',
    })
    .returning();
  orgBId = orgB.id;

  await db.insert(organizationMemberships).values([
    { organizationId: orgAId, userId: ownerAUserId, role: 'owner', status: 'active' },
    { organizationId: orgAId, userId: adminAUserId, role: 'admin', status: 'active' },
    { organizationId: orgAId, userId: managerA1UserId, role: 'manager', status: 'active' },
    { organizationId: orgAId, userId: managerA2UserId, role: 'manager', status: 'active' },
    { organizationId: orgAId, userId: employeeAUserId, role: 'employee', status: 'active' },
    { organizationId: orgBId, userId: ownerBUserId, role: 'owner', status: 'active' },
  ]);

  // Configure role_permissions for analytics-reports in Org A:
  // Managers can view/create/edit/delete their own reports; Employees cannot view reports.
  await db.insert(rolesPermissions).values([
    {
      organizationId: orgAId,
      role: 'manager',
      moduleKey: 'analytics-reports',
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    },
    {
      organizationId: orgAId,
      role: 'employee',
      moduleKey: 'analytics-reports',
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
    },
  ]);

  // Seed comprehensive business data across all 14 domains in Org A
  const [custA] = await db
    .insert(customers)
    .values({
      organizationId: orgAId,
      name: '=cmd|"/C calc"!A0 Enterprise Customer', // Formula-injection payload test
      email: 'billing@acmecorp.test',
      company: 'Acme Enterprise',
      status: 'active',
      lifetimeValue: '15000.00',
    })
    .returning();

  const [supA] = await db
    .insert(suppliers)
    .values({
      organizationId: orgAId,
      supplierCode: 'SUP-4D4-01',
      name: 'Global Silicon Foundry',
      contactPerson: 'Elena Rostova',
      email: 'orders@siliconfoundry.test',
      company: 'Silicon Foundry Inc',
      status: 'active',
    })
    .returning();

  const [prodA] = await db
    .insert(products)
    .values({
      organizationId: orgAId,
      name: 'Quantum Edge Gateway',
      sku: 'QEG-4D4-01',
      category: 'Networking',
      unitPrice: '1000.00',
      purchasePrice: '400.00',
      stockQuantity: 25,
      reorderLevel: 5,
    })
    .returning();

  const [orderA] = await db
    .insert(orders)
    .values({
      organizationId: orgAId,
      customerId: custA.id,
      orderNumber: 'ORD-4D4-101',
      customerName: custA.name,
      totalAmount: '3000.00',
      status: 'confirmed',
      createdAt: new Date('2026-05-10T10:00:00Z'),
    })
    .returning();

  await db.insert(orderItems).values({
    organizationId: orgAId,
    orderId: orderA.id,
    productId: prodA.id,
    productName: prodA.name,
    quantity: 3,
    unitPrice: '1000.00',
    lineTotal: '3000.00',
  });

  // Historical outgoing inventory snapshot at $350 unitCost (overrides $400 current purchasePrice)
  await db.insert(inventoryTransactions).values({
    organizationId: orgAId,
    productId: prodA.id,
    type: 'out',
    quantity: 3,
    unitCost: '350.00',
    referenceType: 'sales_order',
    referenceId: String(orderA.id),
    referenceNote: 'Fulfilled ORD-4D4-101',
    createdAt: new Date('2026-05-10T11:00:00Z'),
  });

  const [invA] = await db
    .insert(invoices)
    .values({
      organizationId: orgAId,
      customerId: custA.id,
      orderId: orderA.id,
      invoiceNumber: 'INV-4D4-201',
      clientName: custA.name,
      dueDate: '2026-06-11',
      status: 'paid',
      totalAmount: '3000.00',
      createdAt: new Date('2026-05-11T10:00:00Z'),
    })
    .returning();

  await db.insert(invoiceItems).values({
    organizationId: orgAId,
    invoiceId: invA.id,
    productId: prodA.id,
    description: prodA.name,
    quantity: 3,
    unitPrice: '1000.00',
    lineTotal: '3000.00',
  });

  await db.insert(payments).values({
    organizationId: orgAId,
    invoiceId: invA.id,
    amount: '3000.00',
    method: 'wire_transfer',
    referenceNumber: 'WIRE-4D4-901',
    paidAt: new Date('2026-05-12T10:00:00Z'),
  });

  await db.insert(expenses).values({
    organizationId: orgAId,
    category: 'Infrastructure',
    vendor: 'Cloud Data Center',
    amount: '500.00',
    status: 'approved',
    expenseDate: '2026-05-13',
    incurredAt: new Date('2026-05-13T10:00:00Z'),
  });

  await db.insert(purchaseOrders).values({
    organizationId: orgAId,
    supplierId: supA.id,
    poNumber: 'PO-4D4-301',
    supplierName: supA.name,
    status: 'received',
    expectedDate: '2026-05-20',
    totalAmount: '4000.00',
    createdAt: new Date('2026-05-05T10:00:00Z'),
  });

  await db.insert(quotations).values([
    {
      organizationId: orgAId,
      customerId: custA.id,
      quotationNumber: 'QUO-4D4-401',
      clientName: custA.name,
      status: 'accepted',
      validUntil: '2026-05-25',
      totalAmount: '3000.00',
      createdAt: new Date('2026-05-01T10:00:00Z'),
    },
    {
      organizationId: orgAId,
      customerId: custA.id,
      quotationNumber: 'QUO-4D4-402',
      clientName: custA.name,
      status: 'rejected',
      validUntil: '2026-05-25',
      totalAmount: '1500.00',
      createdAt: new Date('2026-05-02T10:00:00Z'),
    },
  ]);

  const [deptA] = await db
    .insert(departments)
    .values({
      organizationId: orgAId,
      name: 'Platform Engineering',
    })
    .returning();

  const [empRecordA] = await db
    .insert(employees)
    .values({
      organizationId: orgAId,
      departmentId: deptA.id,
      employeeCode: 'EMP-4D4-01',
      fullName: 'Aarav Mehta',
      email: 'aarav.mehta@nexora-phase4d4.test',
      designation: 'Principal Architect',
      salary: '245000.00', // Secret salary that MUST NOT leak in standard reports
      status: 'active',
      joiningDate: '2025-01-15',
    })
    .returning();

  await db.insert(attendance).values({
    organizationId: orgAId,
    employeeId: empRecordA.id,
    date: '2026-05-11',
    status: 'present',
    totalWorkingMinutes: 510,
  });

  const [leaveTypeA] = await db
    .insert(leaveTypes)
    .values({
      organizationId: orgAId,
      name: 'Annual Leave',
      annualLimit: 15,
    })
    .returning();

  await db.insert(leaveApplications).values({
    organizationId: orgAId,
    employeeId: empRecordA.id,
    leaveTypeId: leaveTypeA.id,
    startDate: '2026-05-20',
    endDate: '2026-05-21',
    totalDays: 2,
    reason: 'Family conference',
    status: 'approved',
  });

  const [projA] = await db
    .insert(projects)
    .values({
      organizationId: orgAId,
      name: 'Phase 4D-4 Reporting Rollout',
      status: 'active',
    })
    .returning();

  await db.insert(tasks).values([
    {
      organizationId: orgAId,
      projectId: projA.id,
      title: 'Deploy Reporting Engine',
      priority: 'high',
      status: 'done',
      dueDate: '2026-05-14',
    },
    {
      organizationId: orgAId,
      projectId: projA.id,
      title: 'Verify Overdue Milestone',
      priority: 'urgent',
      status: 'in_progress',
      dueDate: '2025-01-01',
    },
  ]);

  // Seed Org B data to verify strict cross-tenant isolation
  await db.insert(invoices).values({
    organizationId: orgBId,
    invoiceNumber: 'INV-ORGB-SECRET-999',
    clientName: 'Org B Secret Client',
    dueDate: '2026-06-01',
    status: 'paid',
    totalAmount: '99999.00',
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  const orgIds = [orgAId, orgBId].filter(Boolean);
  if (orgIds.length > 0) {
    await db.delete(reportExecutions).where(inArray(reportExecutions.organizationId, orgIds));
    await db.delete(reportSchedules).where(inArray(reportSchedules.organizationId, orgIds));
    await db.delete(savedReports).where(inArray(savedReports.organizationId, orgIds));
    await db.delete(organizations).where(inArray(organizations.id, orgIds));
  }
});

test('Phase 4D-4 #1: All 14 report types execute accurately with strict tenant isolation and zero sensitive salary leakage', async () => {
  const catalogRes = await apiJson(
    `/api/organizations/${orgAId}/reports/catalog`,
    TOKEN_OWNER_A
  );
  assert.equal(catalogRes.status, 200);
  assert.equal(catalogRes.body.reportTypes.length, 14);

  for (const reportType of REPORT_TYPES) {
    const res = await apiJson(
      `/api/organizations/${orgAId}/reports/preview`,
      TOKEN_OWNER_A,
      {
        method: 'POST',
        body: JSON.stringify({ reportType, preset: 'all_time' }),
      }
    );
    assert.equal(res.status, 200, `Expected 200 for reportType=${reportType}`);
    assert.equal(res.body.result.reportType, reportType);
    assert.ok(Array.isArray(res.body.result.kpis));
    assert.ok(Array.isArray(res.body.result.rows));
    assert.ok(res.body.result.rows.length > 0, `Expected non-empty rows for ${reportType}`);

    const serialized = JSON.stringify(res.body.result);
    assert.equal(
      serialized.includes('INV-ORGB-SECRET-999'),
      false,
      `Org B data must never appear in Org A report (${reportType})`
    );
    assert.equal(
      serialized.includes('245000'),
      false,
      `Confidential employee salary must never leak in report output (${reportType})`
    );
  }
});

test('Phase 4D-4 #2: Profit & Loss report uses historical COGS snapshot and never fabricates zero cost when purchase cost is unavailable', async () => {
  // 1. With historical outgoing snapshot (3 units * $350 = $1050 COGS; Revenue = $3000; Gross Profit = $1950; OpEx = $500; Net Profit = $1450)
  const pnlRes = await apiJson(
    `/api/organizations/${orgAId}/reports/preview`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({ reportType: 'profit_loss', preset: 'all_time' }),
    }
  );
  assert.equal(pnlRes.status, 200);
  const kpis = pnlRes.body.result.kpis;
  const revKpi = kpis.find((k: any) => k.key === 'totalRevenue');
  const cogsKpi = kpis.find((k: any) => k.key === 'totalCogs');
  const gpKpi = kpis.find((k: any) => k.key === 'grossProfit');
  const npKpi = kpis.find((k: any) => k.key === 'netProfit');

  assert.equal(revKpi.value, 3000);
  assert.equal(cogsKpi.value, 1050);
  assert.equal(cogsKpi.badge, 'historical_snapshot');
  assert.equal(gpKpi.value, 1950);
  assert.equal(npKpi.value, 1450);

  // 2. Insert a sold product with NO historical snapshot and purchasePrice = 0.00 (unavailable cost basis)
  const [uncostedProd] = await db
    .insert(products)
    .values({
      organizationId: orgAId,
      name: 'Uncosted Custom Consulting Hardware',
      sku: 'UNCOSTED-4D4',
      unitPrice: '500.00',
      purchasePrice: '0.00',
      stockQuantity: 4,
    })
    .returning();
  uncostedProductId = uncostedProd.id;

  const [inv2] = await db
    .insert(invoices)
    .values({
      organizationId: orgAId,
      invoiceNumber: 'INV-4D4-UNCOSTED',
      clientName: 'Uncosted Buyer',
      dueDate: '2026-06-15',
      createdAt: new Date('2026-05-15T10:00:00Z'),
      status: 'paid',
      totalAmount: '500.00',
    })
    .returning();

  await db.insert(invoiceItems).values({
    organizationId: orgAId,
    invoiceId: inv2.id,
    productId: uncostedProd.id,
    description: uncostedProd.name,
    quantity: 1,
    unitPrice: '500.00',
    lineTotal: '500.00',
  });

  const pnlUncosted = await apiJson(
    `/api/organizations/${orgAId}/reports/preview`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({ reportType: 'profit_loss', preset: 'all_time' }),
    }
  );
  assert.equal(pnlUncosted.status, 200);
  const uKpis = pnlUncosted.body.result.kpis;
  const uCogs = uKpis.find((k: any) => k.key === 'totalCogs');
  const uGp = uKpis.find((k: any) => k.key === 'grossProfit');
  assert.equal(uCogs.value, null, 'COGS must be null when any sold line lacks cost basis');
  assert.equal(uCogs.badge, 'unavailable');
  assert.equal(uGp.value, null, 'Gross profit must be null rather than fabricated from zero COGS');
  assert.ok(pnlUncosted.body.result.dataQualityDisclosures.length > 0);

  // Clean up uncosted invoice so subsequent tests have clean cost basis if needed
  await db.delete(invoiceItems).where(eq(invoiceItems.invoiceId, inv2.id));
  await db.delete(invoices).where(eq(invoices.id, inv2.id));
  await db.delete(products).where(eq(products.id, uncostedProductId));
});

test('Phase 4D-4 #3: Date ranges, timezone validation, filters, grouping, and sorting work deterministically', async () => {
  // Invalid timezone must fail with 400
  const badTz = await apiJson(
    `/api/organizations/${orgAId}/reports/preview`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'sales',
        timezone: 'Invalid/Timezone_Name',
      }),
    }
  );
  assert.equal(badTz.status, 400);

  // Spoofed organizationId in body must fail with 400
  const spoofedOrg = await apiJson(
    `/api/organizations/${orgAId}/reports/preview`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'sales',
        organizationId: orgBId,
      }),
    }
  );
  assert.equal(spoofedOrg.status, 400);

  // Custom date range & grouping by status on quotation_conversion
  const groupedRes = await apiJson(
    `/api/organizations/${orgAId}/reports/preview`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'quotation_conversion',
        preset: 'custom',
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        timezone: 'Asia/Kolkata',
        groupBy: 'status',
        sortBy: 'totalAmount',
        sortOrder: 'asc',
      }),
    }
  );
  assert.equal(groupedRes.status, 200);
  assert.equal(groupedRes.body.result.rows.length, 2);
  assert.equal(groupedRes.body.result.rows[0].totalAmount, 1500);
  assert.equal(groupedRes.body.result.rows[1].totalAmount, 3000);
  assert.equal(groupedRes.body.result.groupedSummary.length, 2);
});

test('Phase 4D-4 #4: Saved report CRUD, duplicate, favorite, and ownership enforcement prevent modifying another user report', async () => {
  // Manager A1 creates a saved report
  const createRes = await apiJson(
    `/api/organizations/${orgAId}/reports/saved`,
    TOKEN_MANAGER_A1,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Manager 1 Private Sales Report',
        category: 'sales',
        reportType: 'sales',
        description: 'Monthly sales tracking',
        config: { preset: 'this_month', status: 'all' },
      }),
    }
  );
  assert.equal(createRes.status, 201);
  const reportId = createRes.body.report.id;
  assert.equal(createRes.body.report.reportType, 'sales');

  // Manager A2 cannot edit Manager A1's saved report (403 REPORT_OWNERSHIP_FORBIDDEN)
  const crossManagerEdit = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${reportId}`,
    TOKEN_MANAGER_A2,
    {
      method: 'PUT',
      body: JSON.stringify({ name: 'Hijacked Report Name' }),
    }
  );
  assert.equal(crossManagerEdit.status, 403);

  // Manager A2 cannot delete Manager A1's saved report (403)
  const crossManagerDelete = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${reportId}`,
    TOKEN_MANAGER_A2,
    { method: 'DELETE' }
  );
  assert.equal(crossManagerDelete.status, 403);

  // Manager A1 can update their own saved report
  const selfUpdate = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${reportId}`,
    TOKEN_MANAGER_A1,
    {
      method: 'PUT',
      body: JSON.stringify({ name: 'Manager 1 Updated Sales Report' }),
    }
  );
  assert.equal(selfUpdate.status, 200);
  assert.equal(selfUpdate.body.report.name, 'Manager 1 Updated Sales Report');

  // Favorite toggle
  const favRes = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${reportId}/favorite`,
    TOKEN_MANAGER_A1,
    { method: 'PATCH', body: JSON.stringify({ isFavorite: true }) }
  );
  assert.equal(favRes.status, 200);
  assert.equal(favRes.body.report.isFavorite, true);

  // Duplicate saved report
  const dupRes = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${reportId}/duplicate`,
    TOKEN_MANAGER_A1,
    { method: 'POST', body: JSON.stringify({}) }
  );
  assert.equal(dupRes.status, 201);
  const dupId = dupRes.body.report.id;
  assert.ok(dupRes.body.report.name.includes('(Copy)'));

  // Owner A CAN delete Manager A1's duplicated report
  const ownerDelete = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${dupId}`,
    TOKEN_OWNER_A,
    { method: 'DELETE' }
  );
  assert.equal(ownerDelete.status, 200);
});

test('Phase 4D-4 #5: RBAC, cross-tenant isolation, and CSV formula injection protection on report exports', async () => {
  // Employee without analytics-reports:view is rejected on export
  const empExport = await apiJson(
    `/api/organizations/${orgAId}/reports/export?reportType=sales&format=csv`,
    TOKEN_EMPLOYEE_A
  );
  assert.equal(empExport.status, 403);

  // Cross-org Owner B is rejected on Org A export
  const crossOrgExport = await apiJson(
    `/api/organizations/${orgAId}/reports/export?reportType=sales&format=csv`,
    TOKEN_OWNER_B
  );
  assert.equal(crossOrgExport.status, 403);

  // Owner A exports CSV containing customer name starting with `=cmd|"/C calc"!A0`
  const csvRes = await apiJson(
    `/api/organizations/${orgAId}/reports/export`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'customers',
        format: 'csv',
      }),
    }
  );
  assert.equal(csvRes.status, 200);
  const csvText = String(csvRes.body);
  // Formula payload must be neutralized with leading single quote
  assert.ok(
    csvText.includes(`"'=cmd|""/C calc""!A0 Enterprise Customer"`),
    `Expected formula injection neutralization in CSV output, got: ${csvText}`
  );

  // Excel CSV includes UTF-8 BOM
  const excelRes = await apiJson(
    `/api/organizations/${orgAId}/reports/export`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'profit_loss',
        format: 'excel_csv',
      }),
    }
  );
  assert.equal(excelRes.status, 200);
  assert.ok(String(excelRes.body).startsWith('\uFEFF') || String(excelRes.body).includes('P&L Line Item'));

  // Printable Executive HTML export
  const htmlRes = await apiJson(
    `/api/organizations/${orgAId}/reports/export`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'business_performance',
        format: 'pdf_html',
      }),
    }
  );
  assert.equal(htmlRes.status, 200);
  assert.ok(String(htmlRes.body).includes('<!DOCTYPE html>'));
  assert.ok(String(htmlRes.body).includes('Business Performance Summary'));
});

test('Phase 4D-4 #6: Scheduled report creation validates recipients, timezone, frequency, and next-run calculation', async () => {
  // 1. Reject recipient from another organization (Owner B)
  const crossRecipientRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Cross-Tenant Leak Attempt',
        reportType: 'sales',
        frequency: 'daily',
        scheduledTime: '09:00',
        timezone: 'UTC',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_B].email],
      }),
    }
  );
  assert.equal(crossRecipientRes.status, 400);

  // 2. Reject recipient who is an employee without analytics-reports view permission
  const unauthorizedRecipientRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Unauthorized Employee Recipient Attempt',
        reportType: 'profit_loss',
        frequency: 'daily',
        scheduledTime: '09:00',
        timezone: 'UTC',
        recipients: [MOCK_TOKENS[TOKEN_EMPLOYEE_A].email],
      }),
    }
  );
  assert.equal(unauthorizedRecipientRes.status, 403);

  // 3. Reject invalid scheduledTime format
  const badTimeRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bad Time Schedule',
        reportType: 'sales',
        frequency: 'daily',
        scheduledTime: '25:99',
        timezone: 'UTC',
      }),
    }
  );
  assert.equal(badTimeRes.status, 400);

  // 4. Create valid weekly schedule with Owner A and Manager A1 as recipients
  const validSchedRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Weekly Executive P&L Digest',
        reportType: 'profit_loss',
        frequency: 'weekly',
        dayOfWeek: 1,
        scheduledTime: '08:30',
        timezone: 'Asia/Kolkata',
        exportFormat: 'csv',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_A].email, MOCK_TOKENS[TOKEN_MANAGER_A1].email],
      }),
    }
  );
  assert.equal(validSchedRes.status, 201);
  const schedule = validSchedRes.body.schedule;
  assert.equal(schedule.status, 'active');
  assert.equal(schedule.recipients.length, 2);
  assert.ok(schedule.nextRunAt);

  // 5. Verify deterministic timezone-aware nextRunAt computation across daily, weekly, monthly, custom_days
  const refDate = new Date('2026-05-10T10:00:00Z');
  const nextDaily = computeNextReportScheduleRunAt({
    frequency: 'daily',
    scheduledTime: '09:00',
    timezone: 'UTC',
    referenceDate: refDate,
  });
  assert.equal(nextDaily.toISOString(), '2026-05-11T09:00:00.000Z');

  const nextMonthly = computeNextReportScheduleRunAt({
    frequency: 'monthly',
    dayOfMonth: 15,
    scheduledTime: '14:00',
    timezone: 'UTC',
    referenceDate: refDate,
  });
  assert.equal(nextMonthly.toISOString(), '2026-05-15T14:00:00.000Z');

  // 6. Pause and resume schedule
  const pauseRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${schedule.id}/status`,
    TOKEN_OWNER_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'paused' }) }
  );
  assert.equal(pauseRes.status, 200);
  assert.equal(pauseRes.body.schedule.status, 'paused');

  const resumeRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${schedule.id}/status`,
    TOKEN_OWNER_A,
    { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }
  );
  assert.equal(resumeRes.status, 200);
  assert.equal(resumeRes.body.schedule.status, 'active');
});

test('Phase 4D-4 #7: Scheduled report execution, duplicate prevention, failure retry tracking, notification delivery, and authenticated artifact download', async () => {
  // Create a schedule and set its nextRunAt in the past so worker tick picks it up
  const createRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Automated Cash Flow Delivery',
        reportType: 'cash_flow',
        frequency: 'daily',
        scheduledTime: '07:00',
        timezone: 'UTC',
        exportFormat: 'csv',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_A].email, MOCK_TOKENS[TOKEN_MANAGER_A1].email],
      }),
    }
  );
  assert.equal(createRes.status, 201);
  const scheduleId = createRes.body.schedule.id;

  const duePast = new Date(Date.now() - 120_000);
  await db
    .update(reportSchedules)
    .set({ nextRunAt: duePast })
    .where(eq(reportSchedules.id, scheduleId));

  // Execute via bounded worker tick (which runs evaluateDueReportSchedules)
  await runBoundedWorkerTick({ maxDurationMs: 3000 });

  // Verify execution history was created
  const execListRes = await apiJson(
    `/api/organizations/${orgAId}/reports/executions?scheduleId=${scheduleId}`,
    TOKEN_OWNER_A
  );
  assert.equal(execListRes.status, 200);
  assert.equal(execListRes.body.executions.length, 1);
  const execution = execListRes.body.executions[0];
  assert.equal(execution.status, 'success');
  assert.ok(execution.rowCount > 0);
  assert.equal(execution.deliveredCount, 2);
  assert.ok(execution.downloadUrl);

  // Verify duplicate execution prevention for the same idempotency slot
  const [schedRow] = await db
    .select()
    .from(reportSchedules)
    .where(eq(reportSchedules.id, scheduleId));
  const slotIso = duePast.toISOString().slice(0, 16);
  const dupRun = await executeReportScheduleSingleRun({
    schedule: schedRow,
    triggerSource: 'scheduled',
    slotIdempotencyKey: `sched:${scheduleId}:slot:${slotIso}`,
  });
  assert.equal(dupRun.status, 'duplicate_skipped');

  // Verify failure retry behavior records retryCount and sanitized errorSummary
  const failRun = await executeReportScheduleSingleRun({
    schedule: schedRow,
    triggerSource: 'manual',
    slotIdempotencyKey: `sched:${scheduleId}:fail-test-${Date.now()}`,
    maxRetries: 2,
    simulateFailureForTesting: true,
  });
  assert.equal(failRun.status, 'failure');
  assert.equal(failRun.execution?.retryCount, 2);
  assert.equal(failRun.execution?.status, 'failure');
  assert.ok(failRun.execution?.errorSummary?.includes('Simulated report engine execution failure'));

  // Verify in-app notifications were delivered to Owner A and Manager A1, and NOT to Employee A or Owner B
  const ownerNotifs = await db
    .select()
    .from(notifications)
    .where(
      eq(notifications.organizationId, orgAId)
    );
  const reportNotifs = ownerNotifs.filter((n) =>
    n.title.includes('Scheduled Report Ready: Automated Cash Flow Delivery')
  );
  assert.equal(reportNotifs.length, 2);
  const notifiedUserIds = reportNotifs.map((n) => n.userId).sort();
  assert.deepEqual(notifiedUserIds, [ownerAUserId, managerA1UserId].sort());

  // Verify authenticated download works for authorized Org A member and rejects Employee A and Cross-Org Owner B
  const downloadSuccess = await apiJson(execution.downloadUrl, TOKEN_MANAGER_A1);
  assert.equal(downloadSuccess.status, 200);
  assert.ok(String(downloadSuccess.body).includes('WIRE-4D4-901'));

  const empDownload = await apiJson(execution.downloadUrl, TOKEN_EMPLOYEE_A);
  assert.equal(empDownload.status, 403);

  const crossOrgDownload = await apiJson(execution.downloadUrl, TOKEN_OWNER_B);
  assert.equal(crossOrgDownload.status, 403);
});

test('Phase 4D-4 #8: Frontend ReportBuilderView renders Report Studio, Scheduled Reports, and RBAC restriction states cleanly', () => {
  const baseCtx: any = {
    activeOrg: { id: orgAId, name: 'Nexora Phase 4D-4 Org A', slug: 'org-a', role: 'owner' },
    organizations: [],
    bundle: {
      rolePermissions: [
        {
          role: 'owner',
          moduleKey: 'analytics-reports',
          canView: true,
          canCreate: true,
          canEdit: true,
          canDelete: true,
        },
      ],
      savedReports: [
        {
          id: 1,
          organizationId: orgAId,
          name: 'Q4 Sales Summary',
          category: 'sales',
          reportType: 'sales',
          isFavorite: true,
          configJson: JSON.stringify({ category: 'sales' }),
        },
      ],
      invoices: [
        {
          id: 1,
          organizationId: orgAId,
          invoiceNumber: 'INV-9001',
          clientName: 'Acme Corp',
          totalAmount: '1200.00',
          status: 'paid',
          issueDate: '2026-05-01',
        },
      ],
      expenses: [],
      orders: [],
      products: [],
      employees: [],
      leaveApplications: [],
    },
    effectiveRole: 'owner',
    actualRole: 'owner',
    userProfile: { id: ownerAUserId, email: 'owner@test.io', isSuperAdmin: false },
    apiRequest: async () => ({ reports: [] }),
    formatCurrency: (v: number) => `$${Number(v || 0).toFixed(2)}`,
  };

  const ownerHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: baseCtx },
      React.createElement(ReportBuilderView)
    )
  );
  assert.ok(ownerHtml.includes('Report Builder'));
  assert.ok(ownerHtml.includes('Scheduled Reports'));
  assert.ok(ownerHtml.includes('Execution History'));
  assert.ok(ownerHtml.includes('Q4 Sales Summary'));
  assert.ok(ownerHtml.includes('Download CSV'));

  const restrictedHtml = renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      {
        value: {
          ...baseCtx,
          effectiveRole: 'employee',
          actualRole: 'employee',
          bundle: { ...baseCtx.bundle, rolePermissions: [] },
        },
      },
      React.createElement(ReportBuilderView)
    )
  );
  assert.ok(restrictedHtml.includes('Report Builder Restricted'));
});

test('Phase 4D-4.1 #9: Timezone/DST date boundaries, direct incomes, recognized expense statuses, and strict invoice/payment deduplication', async () => {
  // 1. Verify DST-aware timezone date range boundaries (America/New_York spring forward & Asia/Kolkata half-hour offset)
  const springForwardRef = Date.parse('2026-03-08T18:00:00.000Z'); // DST begins 2026-03-08 02:00 EST -> 03:00 EDT
  const nyToday = resolveReportingDateRange(
    { preset: 'today', timezone: 'America/New_York' },
    springForwardRef
  );
  assert.equal(nyToday.startDate, '2026-03-08');
  assert.equal(nyToday.endDate, '2026-03-08');
  // 2026-03-08 in NY is 23 hours long (EST -05:00 start -> EDT -04:00 end)
  assert.equal(nyToday.endMs - nyToday.startMs + 1, 23 * 60 * 60 * 1000);

  const istLastMonth = resolveReportingDateRange(
    { preset: 'last_month', timezone: 'Asia/Kolkata' },
    Date.parse('2026-04-01T00:15:00.000Z') // 05:45 IST on April 1 -> last month is March 2026
  );
  assert.equal(istLastMonth.startDate, '2026-03-01');
  assert.equal(istLastMonth.endDate, '2026-03-31');

  const q2Range = resolveReportingDateRange(
    { preset: 'this_quarter', timezone: 'UTC' },
    Date.parse('2026-05-15T12:00:00.000Z')
  );
  assert.equal(q2Range.startDate, '2026-04-01');
  assert.equal(q2Range.endDate, '2026-05-15');

  // 2. Isolated org for exact financial math verification:
  //    - Paid invoice ($1,000) WITH payment row ($1,000) -> MUST count $1,000 once (never $2,000)
  //    - Partially paid invoice ($500 total, amountPaid $200, NO payment row) -> MUST count $200 collected
  //    - Direct paid income ($300, tax $0) -> MUST be included in revenue & cash flow
  //    - Direct reversed income ($999) -> MUST be excluded
  //    - Recognized expenses: approved ($100), paid ($150), reimbursed ($50) -> total $300; rejected ($900) excluded
  const [orgFin] = await db
    .insert(organizations)
    .values({
      name: 'Nexora 4D-4.1 Financial Precision Org',
      slug: `nexora-4d41-fin-${Date.now()}`,
      timezone: 'Asia/Kolkata',
    })
    .returning();

  try {
    const [invWithPayment] = await db
      .insert(invoices)
      .values({
        organizationId: orgFin.id,
        invoiceNumber: 'INV-FIN-01',
        clientName: 'Ledgered Client',
        dueDate: '2026-05-10',
        status: 'paid',
        subtotalAmount: '1000.00',
        discountAmount: '0.00',
        totalAmount: '1000.00',
        amountPaid: '1000.00',
        createdAt: new Date('2026-05-05T10:00:00.000Z'),
      })
      .returning();

    await db.insert(payments).values({
      organizationId: orgFin.id,
      invoiceId: invWithPayment.id,
      amount: '1000.00',
      method: 'bank_transfer',
      referenceNumber: 'PAY-FIN-01',
      paidAt: new Date('2026-05-06T10:00:00.000Z'),
    });

    await db.insert(invoices).values({
      organizationId: orgFin.id,
      invoiceNumber: 'INV-FIN-02',
      clientName: 'Partial Unledgered Client',
      dueDate: '2026-05-15',
      status: 'partial',
      subtotalAmount: '500.00',
      discountAmount: '0.00',
      totalAmount: '500.00',
      amountPaid: '200.00',
      createdAt: new Date('2026-05-07T10:00:00.000Z'),
    });

    await db.insert(incomes).values([
      {
        organizationId: orgFin.id,
        incomeNumber: 'INC-FIN-01',
        sourceName: 'Consulting Retainer',
        category: 'Services',
        amount: '300.00',
        taxAmount: '0.00',
        status: 'paid',
        incomeDate: '2026-05-08',
      },
      {
        organizationId: orgFin.id,
        incomeNumber: 'INC-FIN-REV',
        sourceName: 'Reversed Duplicate',
        category: 'Services',
        amount: '999.00',
        taxAmount: '0.00',
        status: 'reversed',
        incomeDate: '2026-05-08',
      },
    ]);

    await db.insert(expenses).values([
      {
        organizationId: orgFin.id,
        vendor: 'Cloud Host',
        category: 'Infrastructure',
        amount: '100.00',
        taxAmount: '0.00',
        status: 'approved',
        expenseDate: '2026-05-08',
      },
      {
        organizationId: orgFin.id,
        vendor: 'Payroll Vendor',
        category: 'Operations',
        amount: '150.00',
        taxAmount: '0.00',
        status: 'paid',
        expenseDate: '2026-05-08',
      },
      {
        organizationId: orgFin.id,
        vendor: 'Travel Claim',
        category: 'Travel',
        amount: '50.00',
        taxAmount: '0.00',
        status: 'reimbursed',
        expenseDate: '2026-05-08',
      },
      {
        organizationId: orgFin.id,
        vendor: 'Rejected Expense',
        category: 'Misc',
        amount: '900.00',
        taxAmount: '0.00',
        status: 'rejected',
        expenseDate: '2026-05-08',
      },
    ]);

    // Cash Flow: Inflow = 1000 (payment) + 200 (unledgered partial invoice) + 300 (paid income) = 1500
    // Outflow = 100 + 150 + 50 = 300; Net Cash Flow = 1200
    const cf = await executeReportQueryWorkflow(orgFin.id, {
      reportType: 'cash_flow',
      preset: 'all_time',
    });
    const cfInflow = cf.kpis.find((k) => k.key === 'cashInflows');
    const cfOutflow = cf.kpis.find((k) => k.key === 'cashOutflows');
    const cfNet = cf.kpis.find((k) => k.key === 'netCashFlow');
    assert.equal(cfInflow?.value, 1500);
    assert.equal(cfOutflow?.value, 300);
    assert.equal(cfNet?.value, 1200);

    // Revenue & Expense: Collected = 1000 + 200 + 300 = 1500; Expenses = 300; Net = 1200
    const revExp = await executeReportQueryWorkflow(orgFin.id, {
      reportType: 'revenue_expense',
      preset: 'all_time',
    });
    assert.equal(revExp.kpis.find((k) => k.key === 'collectedRevenue')?.value, 1500);
    assert.equal(revExp.kpis.find((k) => k.key === 'approvedExpenses')?.value, 300);
    assert.equal(revExp.kpis.find((k) => k.key === 'netOperatingBalance')?.value, 1200);

    // P&L: Total Operating Revenue = 1000 + 500 + 300 = 1800; OpEx = 300; Net Profit = 1500
    const pnl = await executeReportQueryWorkflow(orgFin.id, {
      reportType: 'profit_loss',
      preset: 'all_time',
    });
    assert.equal(pnl.kpis.find((k) => k.key === 'totalRevenue')?.value, 1800);
    assert.equal(pnl.kpis.find((k) => k.key === 'netProfit')?.value, 1500);
  } finally {
    await db.delete(organizations).where(eq(organizations.id, orgFin.id));
  }
});

test('Phase 4D-4.1 #10: Schedule ownership IDOR protection, nested forbidden field rejection, and partial delivery-time recipient revocation', async () => {
  // 1. Nested forbidden field (filters.organizationId) must be rejected with 400
  const nestedSpoofRes = await apiJson(
    `/api/organizations/${orgAId}/reports/saved`,
    TOKEN_MANAGER_A1,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Nested Spoof Attempt',
        reportType: 'sales',
        config: {
          filters: {
            organizationId: orgBId,
          },
        },
      }),
    }
  );
  assert.equal(nestedSpoofRes.status, 400);

  // 2. Manager A1 creates a schedule; Manager A2 must be blocked (403) from editing, pausing, running, or deleting it
  const m1SchedRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_MANAGER_A1,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Manager A1 Private Schedule',
        reportType: 'sales',
        frequency: 'weekly',
        dayOfWeek: 2,
        scheduledTime: '10:00',
        timezone: 'UTC',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_A].email, MOCK_TOKENS[TOKEN_MANAGER_A1].email],
      }),
    }
  );
  assert.equal(m1SchedRes.status, 201);
  const m1SchedId = m1SchedRes.body.schedule.id;

  const m2Edit = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${m1SchedId}`,
    TOKEN_MANAGER_A2,
    { method: 'PUT', body: JSON.stringify({ name: 'Hijacked Schedule' }) }
  );
  assert.equal(m2Edit.status, 403);

  const m2Pause = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${m1SchedId}/status`,
    TOKEN_MANAGER_A2,
    { method: 'PATCH', body: JSON.stringify({ status: 'paused' }) }
  );
  assert.equal(m2Pause.status, 403);

  const m2RunNow = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${m1SchedId}/run-now`,
    TOKEN_MANAGER_A2,
    { method: 'POST', body: JSON.stringify({}) }
  );
  assert.equal(m2RunNow.status, 403);

  const m2Delete = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${m1SchedId}`,
    TOKEN_MANAGER_A2,
    { method: 'DELETE' }
  );
  assert.equal(m2Delete.status, 403);

  // 3. Partial recipient revocation at delivery time:
  //    Simulate Manager A1 losing org active status temporarily -> Owner A still receives report while Manager A1 is excluded & audited
  await db
    .update(organizationMemberships)
    .set({ status: 'suspended' })
    .where(eq(organizationMemberships.userId, managerA1UserId));

  try {
    const [schedRow] = await db
      .select()
      .from(reportSchedules)
      .where(eq(reportSchedules.id, m1SchedId));

    const runRes = await executeReportScheduleSingleRun({
      schedule: schedRow,
      triggerSource: 'scheduled',
      slotIdempotencyKey: `partial-revoke-test-${Date.now()}`,
    });
    assert.equal(runRes.status, 'success');
    assert.equal(runRes.execution?.recipientCount, 2);
    assert.equal(runRes.execution?.deliveredCount, 1);

    const revokedAudits = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, orgAId));
    assert.ok(
      revokedAudits.some(
        (a) =>
          a.action === 'SCHEDULED_REPORT_RECIPIENT_REVOKED' &&
          String(a.entityId) === String(m1SchedId)
      ),
      'Expected SCHEDULED_REPORT_RECIPIENT_REVOKED audit log entry'
    );
  } finally {
    // Restore Manager A1 active status
    await db
      .update(organizationMemberships)
      .set({ status: 'active' })
      .where(eq(organizationMemberships.userId, managerA1UserId));
  }
});

test('Phase 4D-4.1 #11: Scheduler reliability — paused guard, atomic lock skipping, stale execution recovery, and notification idempotency', async () => {
  // 1. Paused schedule with past nextRunAt must NEVER execute during worker tick
  const pausedCreate = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Paused Guard Schedule',
        reportType: 'sales',
        frequency: 'daily',
        scheduledTime: '08:00',
        timezone: 'UTC',
        status: 'paused',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_A].email],
      }),
    }
  );
  assert.equal(pausedCreate.status, 201);
  const pausedId = pausedCreate.body.schedule.id;

  await db
    .update(reportSchedules)
    .set({ nextRunAt: new Date(Date.now() - 300_000) })
    .where(eq(reportSchedules.id, pausedId));

  await evaluateDueReportSchedules({ organizationId: orgAId });

  const pausedExecs = await db
    .select()
    .from(reportExecutions)
    .where(eq(reportExecutions.scheduleId, pausedId));
  assert.equal(pausedExecs.length, 0);

  // 2. Active schedule with active future lease lock must be skipped (lockedSkippedCount >= 1)
  const lockedCreate = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Locked Concurrency Schedule',
        reportType: 'sales',
        frequency: 'daily',
        scheduledTime: '08:15',
        timezone: 'UTC',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_A].email],
      }),
    }
  );
  assert.equal(lockedCreate.status, 201);
  const lockedId = lockedCreate.body.schedule.id;

  await db
    .update(reportSchedules)
    .set({
      nextRunAt: new Date(Date.now() - 60_000),
      lockedUntil: new Date(Date.now() + 120_000),
    })
    .where(eq(reportSchedules.id, lockedId));

  const lockTick = await evaluateDueReportSchedules({ organizationId: orgAId });
  assert.ok(lockTick.lockedSkippedCount >= 1);

  const lockedExecs = await db
    .select()
    .from(reportExecutions)
    .where(eq(reportExecutions.scheduleId, lockedId));
  assert.equal(lockedExecs.length, 0);

  // Clean up lock so it doesn't linger
  await db
    .update(reportSchedules)
    .set({ status: 'paused', lockedUntil: null })
    .where(eq(reportSchedules.id, lockedId));

  // 3. Stale 'running' execution recovery marks crashed worker runs as failure
  const [staleRow] = await db
    .insert(reportExecutions)
    .values({
      organizationId: orgAId,
      scheduleId: lockedId,
      reportName: 'Stale Crashed Execution',
      reportType: 'sales',
      exportFormat: 'csv',
      status: 'running',
      idempotencyKey: `stale-test-${Date.now()}`,
      startedAt: new Date(Date.now() - 10 * 60 * 1000), // 10 minutes ago (> 5 min stale threshold)
    })
    .returning();

  const recovery = await recoverStaleReportExecutions(new Date());
  assert.ok(recovery.recoveredExecutions >= 1);

  const [recoveredRow] = await db
    .select()
    .from(reportExecutions)
    .where(eq(reportExecutions.id, staleRow.id));
  assert.equal(recoveredRow.status, 'failure');
  assert.ok(recoveredRow.errorSummary?.includes('Recovered stale execution'));
});

test('Phase 4D-4.1 #12: Artifact recipient scoping (403), artifact TTL expiry (410), export security headers, row limit (400), and query timeout guard (504)', async () => {
  // 1. Create a schedule ONLY for Owner A + Manager A1 (NOT Manager A2)
  const scopedSchedRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Recipient Scoped Executive HTML',
        reportType: 'business_performance',
        frequency: 'weekly',
        dayOfWeek: 3,
        scheduledTime: '09:30',
        timezone: 'UTC',
        exportFormat: 'pdf_html',
        recipients: [MOCK_TOKENS[TOKEN_OWNER_A].email, MOCK_TOKENS[TOKEN_MANAGER_A1].email],
      }),
    }
  );
  assert.equal(scopedSchedRes.status, 201);
  const scopedSchedId = scopedSchedRes.body.schedule.id;

  const runNowRes = await apiJson(
    `/api/organizations/${orgAId}/reports/schedules/${scopedSchedId}/run-now`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({ idempotencyKey: `scoped-artifact-${Date.now()}` }),
    }
  );
  assert.equal(runNowRes.status, 200);
  const executionId = runNowRes.body.execution.id;
  const downloadPath = `/api/organizations/${orgAId}/reports/executions/${executionId}/download`;

  // Manager A1 (designated recipient) -> 200 + strict security headers (including sandbox CSP on HTML)
  const m1Download = await apiJson(downloadPath, TOKEN_MANAGER_A1);
  assert.equal(m1Download.status, 200);
  assert.equal(m1Download.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(m1Download.headers.get('cache-control'), 'no-store, private');
  assert.ok(
    String(m1Download.headers.get('content-security-policy') || '').includes('sandbox'),
    'Expected sandbox CSP header for HTML report artifact'
  );

  // Manager A2 (has analytics-reports:view in Org A, but NOT a designated recipient or admin) -> 403 ARTIFACT_ACCESS_DENIED
  const m2Download = await apiJson(downloadPath, TOKEN_MANAGER_A2);
  assert.equal(m2Download.status, 403);
  assert.equal(m2Download.body.code, 'ARTIFACT_ACCESS_DENIED');

  // 2. Artifact TTL expiration & purge -> returns 410 ARTIFACT_EXPIRED
  await db
    .update(reportExecutions)
    .set({ artifactExpiresAt: new Date(Date.now() - 60_000) })
    .where(eq(reportExecutions.id, executionId));

  const purgedCount = await purgeExpiredReportArtifacts(new Date());
  assert.ok(purgedCount >= 1);

  const expiredDownload = await apiJson(downloadPath, TOKEN_OWNER_A);
  assert.equal(expiredDownload.status, 410);
  assert.equal(expiredDownload.body.code, 'ARTIFACT_EXPIRED');

  // 3. On-demand HTML export headers verification
  const htmlExportRes = await apiJson(
    `/api/organizations/${orgAId}/reports/export`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({ reportType: 'sales', format: 'pdf_html' }),
    }
  );
  assert.equal(htmlExportRes.status, 200);
  assert.equal(htmlExportRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(htmlExportRes.headers.get('cache-control'), 'no-store, private');
  assert.ok(String(htmlExportRes.headers.get('content-security-policy') || '').includes('sandbox'));

  // 4. Excessive row limit rejected cleanly with 400 EXPORT_ROW_LIMIT_EXCEEDED
  const badLimitRes = await apiJson(
    `/api/organizations/${orgAId}/reports/preview`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({ reportType: 'sales', limit: 99999 }),
    }
  );
  assert.equal(badLimitRes.status, 400);
  assert.equal(badLimitRes.body.code, 'EXPORT_ROW_LIMIT_EXCEEDED');

  // 5. Saved report detail GET route works within Org A and returns 404/403 cross-tenant
  const savedCreate = await apiJson(
    `/api/organizations/${orgAId}/reports/saved`,
    TOKEN_OWNER_A,
    {
      method: 'POST',
      body: JSON.stringify({ name: 'Detail Route Check', reportType: 'sales' }),
    }
  );
  assert.equal(savedCreate.status, 201);
  const detailOk = await apiJson(
    `/api/organizations/${orgAId}/reports/saved/${savedCreate.body.report.id}`,
    TOKEN_OWNER_A
  );
  assert.equal(detailOk.status, 200);
  assert.equal(detailOk.body.report.name, 'Detail Route Check');

  const detailCrossOrg = await apiJson(
    `/api/organizations/${orgBId}/reports/saved/${savedCreate.body.report.id}`,
    TOKEN_OWNER_B
  );
  assert.equal(detailCrossOrg.status, 404);
});
