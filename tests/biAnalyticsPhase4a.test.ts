import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  customers,
  expenses,
  incomes,
  invoiceItems,
  invoices,
  orderItems,
  orders,
  organizationMemberships,
  organizations,
  payments,
  products,
  purchaseOrders,
  rolesPermissions,
  stockTransferItems,
  stockTransfers,
  suppliers,
  users,
  warehouses,
} from '../src/db/schema.ts';
import { resolveBiDateRange } from '../src/db/biAnalyticsWorkflow.ts';
import {
  buildBiAnalyticsQueryPath,
  buildBiDashboardCsv,
  validateCustomDateRange,
} from '../src/lib/biAnalytics.ts';
import { WorkspaceContext } from '../src/context/WorkspaceContext.tsx';
import { AnalyticsModuleView } from '../src/components/modules/AnalyticsModuleView.tsx';
import { BiAnalyticsDashboardView } from '../src/components/modules/BiAnalyticsDashboardView.tsx';

function isoDateDaysAgo(daysAgo: number): string {
  const dt = new Date(Date.now() - daysAgo * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

describe('Phase 4A: Business Intelligence & Analytics Dashboard', () => {
  let server: Server;
  let baseUrl: string;

  let orgAId: number;
  let orgBId: number;
  let ownerAId: number;
  let employeeAId: number;
  let salesOnlyAId: number;
  let ownerBId: number;

  const ts = Date.now();
  const ownerAUid = `bi-own-a-${ts}`;
  const ownerAEmail = `bi-own-a-${ts}@nexora.test`;
  const empAUid = `bi-emp-a-${ts}`;
  const empAEmail = `bi-emp-a-${ts}@nexora.test`;
  const salesOnlyAUid = `bi-sales-a-${ts}`;
  const salesOnlyAEmail = `bi-sales-a-${ts}@nexora.test`;
  const ownerBUid = `bi-own-b-${ts}`;
  const ownerBEmail = `bi-own-b-${ts}@nexora.test`;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    setTokenVerifierForTesting(async (token: string) => {
      if (token === 'BI_OWNER_A') {
        return { uid: ownerAUid, email: ownerAEmail, email_verified: true } as any;
      }
      if (token === 'BI_EMP_A') {
        return { uid: empAUid, email: empAEmail, email_verified: true } as any;
      }
      if (token === 'BI_SALES_ONLY_A') {
        return { uid: salesOnlyAUid, email: salesOnlyAEmail, email_verified: true } as any;
      }
      if (token === 'BI_OWNER_B') {
        return { uid: ownerBUid, email: ownerBEmail, email_verified: true } as any;
      }
      throw new Error('Invalid test token');
    });

    // Create two isolated organizations
    const [oA] = await db
      .insert(organizations)
      .values({
        name: 'BI Org Alpha',
        slug: `bi-org-a-${ts}`,
        currency: 'USD',
        timezone: 'UTC',
      })
      .returning();
    const [oB] = await db
      .insert(organizations)
      .values({
        name: 'BI Org Beta',
        slug: `bi-org-b-${ts}`,
        currency: 'EUR',
        timezone: 'UTC',
      })
      .returning();
    orgAId = oA.id;
    orgBId = oB.id;

    // Create test users
    const [uOwnA, uEmpA, uSalesA, uOwnB] = await db
      .insert(users)
      .values([
        { uid: ownerAUid, email: ownerAEmail, fullName: 'BI Owner Alpha' },
        { uid: empAUid, email: empAEmail, fullName: 'BI Employee Alpha' },
        { uid: salesOnlyAUid, email: salesOnlyAEmail, fullName: 'BI Sales Only Alpha' },
        { uid: ownerBUid, email: ownerBEmail, fullName: 'BI Owner Beta' },
      ])
      .returning();
    ownerAId = uOwnA.id;
    employeeAId = uEmpA.id;
    salesOnlyAId = uSalesA.id;
    ownerBId = uOwnB.id;

    await db.insert(organizationMemberships).values([
      { userId: ownerAId, organizationId: orgAId, role: 'owner', status: 'active' },
      { userId: employeeAId, organizationId: orgAId, role: 'employee', status: 'active' },
      { userId: salesOnlyAId, organizationId: orgAId, role: 'sales', status: 'active' },
      { userId: ownerBId, organizationId: orgBId, role: 'owner', status: 'active' },
    ]);

    // Configure explicit RBAC for 'sales' role in Org A: can view analytics-reports + quotations-invoices + sales-orders,
    // but CANNOT view income-expenses or products-inventory
    await db.insert(rolesPermissions).values([
      {
        organizationId: orgAId,
        role: 'sales',
        moduleKey: 'analytics-reports',
        canView: true,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
      {
        organizationId: orgAId,
        role: 'sales',
        moduleKey: 'quotations-invoices',
        canView: true,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
      {
        organizationId: orgAId,
        role: 'sales',
        moduleKey: 'sales-orders',
        canView: true,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
      {
        organizationId: orgAId,
        role: 'sales',
        moduleKey: 'income-expenses',
        canView: false,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
      {
        organizationId: orgAId,
        role: 'sales',
        moduleKey: 'products-inventory',
        canView: false,
        canCreate: false,
        canEdit: false,
        canDelete: false,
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

    // Seed Org A business records
    const [custA] = await db
      .insert(customers)
      .values({
        organizationId: orgAId,
        name: 'Acme Enterprise',
        email: 'billing@acme.test',
        status: 'active',
      })
      .returning();

    const [whMain, whBranch] = await db
      .insert(warehouses)
      .values([
        {
          organizationId: orgAId,
          code: 'WH-A1',
          name: 'Main Depot',
          location: 'Austin',
          isDefault: true,
          status: 'active',
        },
        {
          organizationId: orgAId,
          code: 'WH-A2',
          name: 'East Hub',
          location: 'Boston',
          isDefault: false,
          status: 'active',
        },
      ])
      .returning();

    const [prodHealthy, prodLow, prodOut] = await db
      .insert(products)
      .values([
        {
          organizationId: orgAId,
          sku: 'SKU-WIDGET',
          name: 'Industrial Widget Pro',
          category: 'Hardware',
          purchasePrice: '40.00',
          unitPrice: '100.00',
          stockQuantity: 50,
          reservedQuantity: 5,
          reorderLevel: 10,
          isArchived: false,
        },
        {
          organizationId: orgAId,
          sku: 'SKU-SENSOR',
          name: 'Smart Pressure Sensor',
          category: 'Electronics',
          purchasePrice: '20.00',
          unitPrice: '60.00',
          stockQuantity: 6,
          reservedQuantity: 2,
          reorderLevel: 10,
          isArchived: false,
        },
        {
          organizationId: orgAId,
          sku: 'SKU-CABLE',
          name: 'Shielded Fiber Cable',
          category: 'Accessories',
          purchasePrice: '10.00',
          unitPrice: '25.00',
          stockQuantity: 0,
          reservedQuantity: 0,
          reorderLevel: 15,
          isArchived: false,
        },
      ])
      .returning();

    // Active in-transit stock transfer for prodLow (4 units dispatched, 1 received => 3 in transit)
    const [trfInTransit] = await db
      .insert(stockTransfers)
      .values({
        organizationId: orgAId,
        transferNumber: `TRF-BI-${ts}`,
        fromWarehouseId: whMain.id,
        toWarehouseId: whBranch.id,
        status: 'in_transit',
      })
      .returning();
    await db.insert(stockTransferItems).values({
      organizationId: orgAId,
      stockTransferId: trfInTransit.id,
      productId: prodLow.id,
      sku: prodLow.sku,
      productName: prodLow.name,
      requestedQuantity: 4,
      dispatchedQuantity: 4,
      receivedQuantity: 1,
      damagedQuantity: 0,
      unitCost: '20.00',
    });

    // Order #1 (today) -> 10 x Widget ($1000 rev, $400 COGS)
    const nowDate = new Date();
    const [ord1] = await db
      .insert(orders)
      .values({
        organizationId: orgAId,
        customerId: custA.id,
        orderNumber: `SO-BI-1-${ts}`,
        customerName: custA.name,
        status: 'confirmed',
        subtotalAmount: '1000.00',
        discountAmount: '0.00',
        taxRate: '0.00',
        taxAmount: '0.00',
        totalAmount: '1000.00',
        createdAt: nowDate,
      })
      .returning();
    await db.insert(orderItems).values({
      organizationId: orgAId,
      orderId: ord1.id,
      productId: prodHealthy.id,
      sku: prodHealthy.sku,
      productName: prodHealthy.name,
      quantity: 10,
      unitPrice: '100.00',
      lineTotal: '1000.00',
    });

    // Invoice #1 linked to Order #1 (today, partially paid: total 1000, paid 600, balanceDue 400)
    const [inv1] = await db
      .insert(invoices)
      .values({
        organizationId: orgAId,
        customerId: custA.id,
        orderId: ord1.id,
        invoiceNumber: `INV-BI-1-${ts}`,
        clientName: custA.name,
        status: 'partially_paid',
        dueDate: isoDateDaysAgo(-10), // future due date
        subtotalAmount: '1000.00',
        discountAmount: '0.00',
        taxRate: '0.00',
        taxAmount: '0.00',
        totalAmount: '1000.00',
        amountPaid: '600.00',
        balanceDue: '400.00',
        createdAt: nowDate,
      })
      .returning();
    await db.insert(payments).values({
      organizationId: orgAId,
      invoiceId: inv1.id,
      amount: '600.00',
      method: 'Bank Transfer',
      paidAt: nowDate,
    });

    // Invoice #2 standalone (no orderId, today, overdue: 5 x Sensor = 300 rev, 100 COGS, balanceDue 300)
    const [inv2] = await db
      .insert(invoices)
      .values({
        organizationId: orgAId,
        customerId: custA.id,
        orderId: null,
        invoiceNumber: `INV-BI-2-${ts}`,
        clientName: custA.name,
        status: 'overdue',
        dueDate: isoDateDaysAgo(5),
        subtotalAmount: '300.00',
        discountAmount: '0.00',
        taxRate: '0.00',
        taxAmount: '0.00',
        totalAmount: '300.00',
        amountPaid: '0.00',
        balanceDue: '300.00',
        createdAt: nowDate,
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgAId,
      invoiceId: inv2.id,
      productId: prodLow.id,
      sku: prodLow.sku,
      description: prodLow.name,
      quantity: 5,
      unitPrice: '60.00',
      lineTotal: '300.00',
    });

    // Cancelled invoice (MUST BE EXCLUDED from sales & receivables)
    await db.insert(invoices).values({
      organizationId: orgAId,
      customerId: custA.id,
      invoiceNumber: `INV-BI-CANCEL-${ts}`,
      clientName: custA.name,
      status: 'cancelled',
      dueDate: isoDateDaysAgo(1),
      subtotalAmount: '9999.00',
      totalAmount: '9999.00',
      balanceDue: '9999.00',
      createdAt: nowDate,
    });

    // Direct income (paid today: $200) + reversed income (MUST BE EXCLUDED)
    await db.insert(incomes).values([
      {
        organizationId: orgAId,
        incomeNumber: `INC-BI-1-${ts}`,
        category: 'Consulting',
        sourceName: 'Advisory Retainer',
        amount: '200.00',
        taxAmount: '0.00',
        status: 'paid',
        incomeDate: isoDateDaysAgo(0),
        createdAt: nowDate,
      },
      {
        organizationId: orgAId,
        incomeNumber: `INC-BI-REV-${ts}`,
        category: 'Consulting',
        sourceName: 'Reversed Entry',
        amount: '5000.00',
        taxAmount: '0.00',
        status: 'reversed',
        incomeDate: isoDateDaysAgo(0),
        createdAt: nowDate,
      },
    ]);

    // Suppliers & Purchase Orders in Org A
    const [supA] = await db
      .insert(suppliers)
      .values({
        organizationId: orgAId,
        supplierCode: `SUP-BI-${ts}`,
        name: 'Global Components Ltd',
        status: 'active',
        outstandingBalance: '250.00',
        totalPurchased: '550.00',
      })
      .returning();

    await db.insert(purchaseOrders).values([
      {
        organizationId: orgAId,
        supplierId: supA.id,
        warehouseId: whMain.id,
        poNumber: `PO-BI-1-${ts}`,
        supplierName: supA.name,
        status: 'received',
        subtotalAmount: '550.00',
        totalAmount: '550.00',
        amountPaid: '300.00',
        balanceDue: '250.00',
        createdAt: nowDate,
      },
      {
        organizationId: orgAId,
        supplierId: supA.id,
        warehouseId: whMain.id,
        poNumber: `PO-BI-CANCEL-${ts}`,
        supplierName: supA.name,
        status: 'cancelled',
        subtotalAmount: '8888.00',
        totalAmount: '8888.00',
        balanceDue: '0.00',
        createdAt: nowDate,
      },
    ]);

    // Expenses in Org A: Paid $150 Cloud, Approved $100 Logistics, Rejected $4000 (excluded)
    await db.insert(expenses).values([
      {
        organizationId: orgAId,
        category: 'Cloud Infrastructure',
        vendor: 'Cloud Host',
        amount: '150.00',
        taxAmount: '0.00',
        status: 'paid',
        expenseDate: isoDateDaysAgo(0),
        incurredAt: nowDate,
      },
      {
        organizationId: orgAId,
        category: 'Logistics',
        vendor: 'Express Freight',
        amount: '100.00',
        taxAmount: '0.00',
        status: 'approved',
        expenseDate: isoDateDaysAgo(0),
        incurredAt: nowDate,
      },
      {
        organizationId: orgAId,
        category: 'Rejected Spend',
        vendor: 'Invalid Vendor',
        amount: '4000.00',
        taxAmount: '0.00',
        status: 'rejected',
        expenseDate: isoDateDaysAgo(0),
        incurredAt: nowDate,
      },
    ]);

    // Seed Org B with large decoy numbers to verify strict multi-tenant isolation
    const [custB] = await db
      .insert(customers)
      .values({
        organizationId: orgBId,
        name: 'Beta Corp',
        email: 'billing@beta.test',
        status: 'active',
      })
      .returning();
    await db.insert(invoices).values({
      organizationId: orgBId,
      customerId: custB.id,
      invoiceNumber: `INV-B-${ts}`,
      clientName: custB.name,
      status: 'issued',
      dueDate: isoDateDaysAgo(0),
      subtotalAmount: '77777.00',
      totalAmount: '77777.00',
      balanceDue: '77777.00',
      createdAt: nowDate,
    });
    await db.insert(expenses).values({
      organizationId: orgBId,
      category: 'Org B Secret Category',
      vendor: 'Beta Vendor',
      amount: '55555.00',
      status: 'paid',
      expenseDate: isoDateDaysAgo(0),
      incurredAt: nowDate,
    });
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('1. Computes all 7 exact Business KPIs, trends, top products, and low-stock insights from real PostgreSQL data', async () => {
    const res = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard?preset=today`,
      { headers: { Authorization: 'Bearer BI_OWNER_A' } }
    );
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.organization.id, orgAId);
    assert.equal(body.filters.preset, 'today');
    assert.equal(body.filters.granularity, '4hour');

    // Total Sales = INV-1 (1000) + INV-2 (300) = 1300 (cancelled 9999 excluded, Org B 77777 excluded)
    assert.equal(body.kpis.totalSales, 1300);
    assert.equal(body.kpis.directIncome, 200);
    // Total Purchases = PO-1 (550) (cancelled 8888 excluded)
    assert.equal(body.kpis.totalPurchases, 550);
    // Total Expenses = 150 + 100 = 250 (rejected 4000 excluded, Org B 55555 excluded)
    assert.equal(body.kpis.totalExpenses, 250);
    // COGS = (10 * 40 from Order 1) + (5 * 20 from standalone Invoice 2) = 500
    assert.equal(body.kpis.costOfGoodsSold, 500);
    // Operating Revenue = 1300 invoiced net + 200 direct income net = 1500
    // Gross Profit = 1500 - 500 = 1000
    assert.equal(body.kpis.grossProfit, 1000);
    // Net Profit = 1000 - 250 = 750
    assert.equal(body.kpis.netProfit, 750);
    // Outstanding Receivables = 400 (INV-1) + 300 (INV-2) = 700, 1 overdue (300)
    assert.equal(body.kpis.outstandingReceivables, 700);
    assert.equal(body.kpis.unpaidInvoicesCount, 2);
    assert.equal(body.kpis.overdueInvoicesCount, 1);
    assert.equal(body.kpis.overdueReceivables, 300);
    // Outstanding Payables = 250
    assert.equal(body.kpis.outstandingPayables, 250);

    // Sales & Purchase Trends (6 four-hour buckets for Today)
    assert.equal(body.salesPurchaseTrends.length, 6);
    const trendSalesSum = body.salesPurchaseTrends.reduce((s: number, p: any) => s + p.sales, 0);
    const trendPurchSum = body.salesPurchaseTrends.reduce((s: number, p: any) => s + p.purchases, 0);
    assert.equal(trendSalesSum, 1300);
    assert.equal(trendPurchSum, 550);

    // Monthly Revenue Chart (trailing 12 months)
    assert.equal(body.monthlyRevenue.length, 12);
    const currentMonthPoint = body.monthlyRevenue[body.monthlyRevenue.length - 1];
    assert.equal(currentMonthPoint.invoicedRevenue, 1300);
    assert.equal(currentMonthPoint.directIncome, 200);
    assert.equal(currentMonthPoint.totalRevenue, 1500);
    assert.equal(currentMonthPoint.collectedCash, 800); // 600 payment + 200 paid direct income

    // Expense Breakdown (sorted desc, rejected excluded)
    assert.equal(body.expenseBreakdown.length, 2);
    assert.equal(body.expenseBreakdown[0].category, 'Cloud Infrastructure');
    assert.equal(body.expenseBreakdown[0].amount, 150);
    assert.equal(body.expenseBreakdown[0].sharePercent, 60);
    assert.equal(body.expenseBreakdown[1].category, 'Logistics');
    assert.equal(body.expenseBreakdown[1].amount, 100);
    assert.equal(body.expenseBreakdown[1].sharePercent, 40);

    // Profit Trends
    assert.equal(body.profitTrends.length, 6);
    const trendGrossProfit = body.profitTrends.reduce((s: number, p: any) => s + p.grossProfit, 0);
    const trendNetProfit = body.profitTrends.reduce((s: number, p: any) => s + p.netProfit, 0);
    assert.equal(trendGrossProfit, 1000);
    assert.equal(trendNetProfit, 750);

    // Top-Selling Products (no double counting between Order 1 and Invoice 1; standalone Invoice 2 included)
    assert.equal(body.topSellingProducts.length, 2);
    assert.equal(body.topSellingProducts[0].sku, 'SKU-WIDGET');
    assert.equal(body.topSellingProducts[0].unitsSold, 10);
    assert.equal(body.topSellingProducts[0].revenue, 1000);
    assert.equal(body.topSellingProducts[0].grossProfit, 600);
    assert.equal(body.topSellingProducts[1].sku, 'SKU-SENSOR');
    assert.equal(body.topSellingProducts[1].unitsSold, 5);
    assert.equal(body.topSellingProducts[1].revenue, 300);
    assert.equal(body.topSellingProducts[1].grossProfit, 200);

    // Low-Stock Inventory Insights (prodOut = out_of_stock, prodLow = critical with 4 avail, 3 in transit)
    assert.equal(body.lowStockInsights.summary.totalActiveSkus, 3);
    assert.equal(body.lowStockInsights.summary.outOfStockCount, 1);
    assert.equal(body.lowStockInsights.summary.lowStockCount, 1);
    assert.equal(body.lowStockInsights.summary.healthyStockCount, 1);
    assert.equal(body.lowStockInsights.summary.inTransitUnitsTotal, 3);
    assert.equal(body.lowStockInsights.items.length, 2);
    assert.equal(body.lowStockInsights.items[0].sku, 'SKU-CABLE');
    assert.equal(body.lowStockInsights.items[0].status, 'out_of_stock');
    assert.equal(body.lowStockInsights.items[1].sku, 'SKU-SENSOR');
    assert.equal(body.lowStockInsights.items[1].availableQuantity, 4);
    assert.equal(body.lowStockInsights.items[1].inTransitQuantity, 3);
  });

  it('2. Supports all date presets (today, week, month, year, custom) and rejects invalid date ranges', async () => {
    for (const preset of ['today', 'week', 'month', 'year']) {
      const res = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/analytics/bi-kpis?preset=${preset}`,
        { headers: { Authorization: 'Bearer BI_OWNER_A' } }
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.filters.preset, preset);
      assert.equal(data.kpis.totalSales, 1300);
    }

    // Historical custom window with no records should return zeros cleanly (no mock data)
    const pastRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard?preset=custom&startDate=2020-01-01&endDate=2020-01-31`,
      { headers: { Authorization: 'Bearer BI_OWNER_A' } }
    );
    assert.equal(pastRes.status, 200);
    const pastBody = await pastRes.json();
    assert.equal(pastBody.kpis.totalSales, 0);
    assert.equal(pastBody.kpis.totalPurchases, 0);
    assert.equal(pastBody.kpis.totalExpenses, 0);
    assert.equal(pastBody.kpis.grossProfit, 0);
    assert.equal(pastBody.kpis.netProfit, 0);
    assert.equal(pastBody.topSellingProducts.length, 0);
    assert.equal(pastBody.expenseBreakdown.length, 0);
    // Receivables & Payables are live balances regardless of window
    assert.equal(pastBody.kpis.outstandingReceivables, 700);
    assert.equal(pastBody.kpis.outstandingPayables, 250);

    // Invalid custom date range (reversed) -> 400
    const reversedRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard?preset=custom&startDate=2026-05-10&endDate=2026-05-01`,
      { headers: { Authorization: 'Bearer BI_OWNER_A' } }
    );
    assert.equal(reversedRes.status, 400);

    // Invalid calendar date -> 400
    const badDateRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard?preset=custom&startDate=2026-02-31&endDate=2026-03-05`,
      { headers: { Authorization: 'Bearer BI_OWNER_A' } }
    );
    assert.equal(badDateRes.status, 400);

    // Unsupported preset -> 400
    const badPresetRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard?preset=decade`,
      { headers: { Authorization: 'Bearer BI_OWNER_A' } }
    );
    assert.equal(badPresetRes.status, 400);
  });

  it('3. Serves modular /bi-kpis, /bi-trends, and /bi-inventory endpoints accurately', async () => {
    const [kpiRes, trendRes, invRes] = await Promise.all([
      fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/bi-kpis?preset=month`, {
        headers: { Authorization: 'Bearer BI_OWNER_A' },
      }),
      fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/bi-trends?preset=month`, {
        headers: { Authorization: 'Bearer BI_OWNER_A' },
      }),
      fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/bi-inventory?preset=month&topProductsLimit=1&lowStockLimit=1`, {
        headers: { Authorization: 'Bearer BI_OWNER_A' },
      }),
    ]);

    assert.equal(kpiRes.status, 200);
    assert.equal(trendRes.status, 200);
    assert.equal(invRes.status, 200);

    const kpiData = await kpiRes.json();
    const trendData = await trendRes.json();
    const invData = await invRes.json();

    assert.equal(kpiData.kpis.netProfit, 750);
    assert.ok(Array.isArray(trendData.salesPurchaseTrends));
    assert.ok(Array.isArray(trendData.monthlyRevenue));
    assert.ok(Array.isArray(trendData.expenseBreakdown));
    assert.ok(Array.isArray(trendData.profitTrends));
    assert.equal(invData.topSellingProducts.length, 1);
    assert.equal(invData.lowStockInsights.items.length, 1);
  });

  it('4. Enforces Firebase auth (401), strict multi-tenant isolation (403), and RBAC section gating', async () => {
    // No Authorization header -> 401
    const unauth = await fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard`);
    assert.equal(unauth.status, 401);

    // Cross-tenant access: Owner B requesting Org A -> 403
    const crossTenant = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard`,
      { headers: { Authorization: 'Bearer BI_OWNER_B' } }
    );
    assert.equal(crossTenant.status, 403);

    // Org B Owner querying Org B sees ONLY Org B's data
    const orgBRes = await fetch(
      `${baseUrl}/api/organizations/${orgBId}/analytics/bi-dashboard?preset=today`,
      { headers: { Authorization: 'Bearer BI_OWNER_B' } }
    );
    assert.equal(orgBRes.status, 200);
    const orgBData = await orgBRes.json();
    assert.equal(orgBData.kpis.totalSales, 77777);
    assert.equal(orgBData.kpis.totalExpenses, 55555);
    assert.equal(orgBData.kpis.totalPurchases, 0);

    // Employee without analytics-reports:view -> 403
    const deniedEmp = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard`,
      { headers: { Authorization: 'Bearer BI_EMP_A' } }
    );
    assert.equal(deniedEmp.status, 403);

    // Partial RBAC ('sales' role): allowed sales/receivables/topProducts, but expenses/inventory/profit MUST be null (not fabricated 0)
    const partialRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/analytics/bi-dashboard?preset=today`,
      { headers: { Authorization: 'Bearer BI_SALES_ONLY_A' } }
    );
    assert.equal(partialRes.status, 200);
    const partialData = await partialRes.json();
    assert.equal(partialData.kpis.totalSales, 1300);
    assert.equal(partialData.kpis.outstandingReceivables, 700);
    assert.equal(partialData.kpis.totalExpenses, null);
    assert.equal(partialData.kpis.totalPurchases, null);
    assert.equal(partialData.kpis.grossProfit, null);
    assert.equal(partialData.kpis.netProfit, null);
    assert.equal(partialData.kpis.outstandingPayables, null);
    assert.equal(partialData.expenseBreakdown, null);
    assert.equal(partialData.profitTrends, null);
    assert.equal(partialData.lowStockInsights, null);
    assert.ok(Array.isArray(partialData.restrictedSections));
    assert.ok(partialData.restrictedSections.includes('expenses'));
    assert.ok(partialData.restrictedSections.includes('lowStockInsights'));
  });

  it('5. Validates date helpers, query builder, CSV export, and SSR rendering of AnalyticsModuleView & BiAnalyticsDashboardView', () => {
    const resolved = resolveBiDateRange({
      preset: 'custom',
      startDate: '2026-01-01',
      endDate: '2026-06-30',
    });
    assert.equal(resolved.granularity, 'month');

    assert.equal(validateCustomDateRange('2026-01-01', '2026-01-31').valid, true);
    assert.equal(validateCustomDateRange('2026-02-01', '2026-01-01').valid, false);
    assert.equal(
      buildBiAnalyticsQueryPath(7, {
        preset: 'custom',
        startDate: '2026-03-01',
        endDate: '2026-03-31',
      }),
      '/api/organizations/7/analytics/bi-dashboard?preset=custom&startDate=2026-03-01&endDate=2026-03-31'
    );

    const csv = buildBiDashboardCsv({
      organization: { id: 1, name: 'Test Org', currency: 'USD', timezone: 'UTC' },
      filters: {
        preset: 'month',
        startDate: '2026-12-01',
        endDate: '2026-12-05',
        label: 'This Month',
        granularity: 'day',
      },
      kpis: {
        totalSales: 1300,
        invoicedSalesNet: 1300,
        directIncome: 200,
        salesOrdersTotal: 1000,
        invoiceCount: 2,
        totalPurchases: 550,
        purchaseOrdersCount: 1,
        totalExpenses: 250,
        totalExpensesNet: 250,
        recognizedExpenseCount: 2,
        costOfGoodsSold: 500,
        grossProfit: 1000,
        grossMarginPercent: 66.67,
        netProfit: 750,
        netMarginPercent: 50,
        outstandingReceivables: 700,
        unpaidInvoicesCount: 2,
        overdueInvoicesCount: 1,
        overdueReceivables: 300,
        outstandingPayables: 250,
        supplierLedgerPayables: 250,
        unpaidPurchaseOrdersBalance: 250,
        unpaidPurchaseOrdersCount: 1,
        suppliersWithBalanceCount: 1,
      },
      salesPurchaseTrends: [],
      monthlyRevenue: [],
      expenseBreakdown: [],
      profitTrends: [],
      topSellingProducts: [],
      lowStockInsights: null,
    });
    assert.match(csv, /Total Sales \(Invoiced\)/);
    assert.match(csv, /Outstanding Payables/);

    const baseCtx: any = {
      activeOrg: { id: 1, name: 'Test Org', currency: 'USD', timezone: 'UTC' },
      bundle: { permissions: [] },
      effectiveRole: 'owner',
      actualRole: 'owner',
      formatCurrency: (v: number) => `$${v.toFixed(2)}`,
      resolvedTheme: 'light',
      setActiveModule: () => {},
      refreshWorkspace: async () => {},
    };

    const analyticsHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: baseCtx },
        React.createElement(AnalyticsModuleView)
      )
    );
    assert.ok(analyticsHtml.includes('Business Intelligence'));
    assert.ok(analyticsHtml.includes('Financial Reports'));
    assert.ok(analyticsHtml.includes('Report Builder'));

    const restrictedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: { ...baseCtx, effectiveRole: 'employee', actualRole: 'employee' } },
        React.createElement(BiAnalyticsDashboardView)
      )
    );
    assert.ok(restrictedHtml.includes('Business Intelligence Restricted'));
  });
});
