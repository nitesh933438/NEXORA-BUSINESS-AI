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
  inventoryTransactions,
  invoiceItems,
  invoices,
  orderItems,
  orders,
  organizationMemberships,
  organizations,
  products,
  suppliers,
  users,
} from '../src/db/schema.ts';
import {
  getBiAnalyticsDashboardWorkflow,
  getBiKpisWorkflow,
} from '../src/db/biAnalyticsWorkflow.ts';
import {
  getCashFlowIntelligenceWorkflow,
  getSalesForecastingWorkflow,
  getCustomerIntelligenceWorkflow,
  getProductProfitabilityWorkflow,
  getBusinessHealthWorkflow,
  getAdvancedBiDashboardWorkflow,
} from '../src/db/advancedBiWorkflow.ts';
import { WorkspaceContext } from '../src/context/WorkspaceContext.tsx';
import { BiAnalyticsDashboardView } from '../src/components/modules/BiAnalyticsDashboardView.tsx';
import { AdvancedBiDashboardView } from '../src/components/modules/AdvancedBiDashboardView.tsx';

function isoDateDaysAgo(daysAgo: number): string {
  const dt = new Date(Date.now() - daysAgo * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

describe('Phase 4B.2.2: Accounting Integrity & COGS Historical Cost Validation', () => {
  let server: Server;
  let baseUrl: string;

  let orgAId: number;
  let orgBId: number;
  let ownerAId: number;
  let ownerBId: number;

  const ts = Date.now();
  const ownerAUid = `adv-integ-a-${ts}`;
  const ownerAEmail = `adv-integ-a-${ts}@nexora.test`;
  const ownerBUid = `adv-integ-b-${ts}`;
  const ownerBEmail = `adv-integ-b-${ts}@nexora.test`;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    setTokenVerifierForTesting(async (token: string) => {
      if (token === 'INTEG_OWNER_A') {
        return { uid: ownerAUid, email: ownerAEmail, email_verified: true } as any;
      }
      if (token === 'INTEG_OWNER_B') {
        return { uid: ownerBUid, email: ownerBEmail, email_verified: true } as any;
      }
      throw new Error('Invalid test token');
    });

    const [oA] = await db
      .insert(organizations)
      .values({ name: `Integ Org A ${ts}`, slug: `integ-org-a-${ts}` })
      .returning();
    orgAId = oA.id;

    const [oB] = await db
      .insert(organizations)
      .values({ name: `Integ Org B ${ts}`, slug: `integ-org-b-${ts}` })
      .returning();
    orgBId = oB.id;

    const [uA] = await db
      .insert(users)
      .values({ uid: ownerAUid, email: ownerAEmail, fullName: 'Integ Owner A' })
      .returning();
    ownerAId = uA.id;

    const [uB] = await db
      .insert(users)
      .values({ uid: ownerBUid, email: ownerBEmail, fullName: 'Integ Owner B' })
      .returning();
    ownerBId = uB.id;

    await db.insert(organizationMemberships).values([
      { userId: ownerAId, organizationId: orgAId, role: 'owner', status: 'active' },
      { userId: ownerBId, organizationId: orgBId, role: 'owner', status: 'active' },
    ]);

    const [supp1] = await db
      .insert(suppliers)
      .values({
        organizationId: orgAId,
        supplierCode: `SUP-I1-${ts}`,
        name: 'Precision Castings',
        status: 'active',
      })
      .returning();

    const [cust1] = await db
      .insert(customers)
      .values({
        organizationId: orgAId,
        name: 'Delta Industries',
        email: 'delta@industries.test',
      })
      .returning();

    // Products covering all 5 Phase 4B.2.2 COGS scenarios:
    // 1. SKU-DIFF-HIST: historical snapshot ($180) differs from current products.purchasePrice ($300)
    // 2. SKU-HIST-UNINV: uninvoiced order with historical snapshot ($100) vs current purchasePrice ($999)
    // 3. SKU-CURR-ONLY: standalone invoice with ONLY current products.purchasePrice ($120), no snapshot
    // 4. SKU-NOCOST-1: standalone invoice with NO snapshot and purchasePrice = 0.00 -> unavailable
    // 5. SKU-MIXED-PROD: 1 order-backed invoice with snapshot ($150) + 1 standalone invoice using current purchasePrice ($200)
    const [prodDiffHist, prodHistUninv, prodCurrOnly, prodNoCost, prodMixed] = await db
      .insert(products)
      .values([
        {
          organizationId: orgAId,
          sku: 'SKU-DIFF-HIST',
          name: 'Forged Titanium Shaft',
          category: 'Metals',
          unitPrice: '500.00',
          purchasePrice: '300.00', // Current mutable purchasePrice — differs from $180.00 snapshot
          stockQuantity: 100,
        },
        {
          organizationId: orgAId,
          sku: 'SKU-HIST-UNINV',
          name: 'CNC Aluminum Bracket',
          category: 'Metals',
          unitPrice: '250.00',
          purchasePrice: '999.00', // Inflated later — must NOT override $100.00 fulfillment snapshot
          stockQuantity: 100,
        },
        {
          organizationId: orgAId,
          sku: 'SKU-CURR-ONLY',
          name: 'Precision Bearing',
          category: 'Hardware',
          unitPrice: '300.00',
          purchasePrice: '120.00', // Current purchasePrice only (no tx snapshot) -> estimated_current_purchase_price
          stockQuantity: 100,
        },
        {
          organizationId: orgAId,
          sku: 'SKU-NOCOST-1',
          name: 'Custom Plastic Housing',
          category: 'Polymers',
          unitPrice: '100.00',
          purchasePrice: '0.00', // No cost anywhere -> unavailable
          stockQuantity: 100,
        },
        {
          organizationId: orgAId,
          sku: 'SKU-MIXED-PROD',
          name: 'Industrial Valve Assembly',
          category: 'Hydraulics',
          unitPrice: '400.00',
          purchasePrice: '200.00', // Used as fallback for standalone invoice portion only
          stockQuantity: 100,
        },
      ])
      .returning();

    // 1. Two independent same-amount, same-date receipts (should BOTH be counted independently)
    await db.insert(incomes).values([
      {
        organizationId: orgAId,
        incomeNumber: `INC-INDEP-1-${ts}`,
        category: 'Services',
        sourceName: 'Client A Retainer',
        amount: '250.00',
        status: 'paid',
        incomeDate: isoDateDaysAgo(2),
      },
      {
        organizationId: orgAId,
        incomeNumber: `INC-INDEP-2-${ts}`,
        category: 'Services',
        sourceName: 'Client B Retainer',
        amount: '250.00',
        status: 'paid',
        incomeDate: isoDateDaysAgo(2),
      },
    ]);

    // 2. Supplier disbursements test cases
    await db.insert(expenses).values([
      {
        organizationId: orgAId,
        category: 'Materials',
        vendor: supp1.name,
        supplierId: supp1.id,
        amount: '1200.00',
        status: 'paid',
        expenseDate: isoDateDaysAgo(3),
      },
      {
        organizationId: orgAId,
        category: 'Materials',
        vendor: supp1.name,
        supplierId: supp1.id,
        amount: '800.00',
        status: 'approved', // unpaid - must not count as cash outflow
        expenseDate: isoDateDaysAgo(3),
      },
      {
        organizationId: orgAId,
        category: 'Office Supplies',
        vendor: 'Local Store',
        supplierId: null,
        amount: '150.00',
        status: 'paid', // paid operating expense, no supplierId
        expenseDate: isoDateDaysAgo(3),
      },
    ]);

    const txDate = new Date(Date.now() - 4 * 86_400_000);

    // Order + Order-backed Invoice for SKU-DIFF-HIST (10 units * $500 = $5000, historical snapshot = $180 vs current $300)
    const [ordDiff] = await db
      .insert(orders)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderNumber: `SO-DIFF-${ts}`,
        customerName: cust1.name,
        status: 'completed',
        stockDeducted: true,
        subtotalAmount: '5000.00',
        totalAmount: '5000.00',
        createdAt: txDate,
      })
      .returning();

    await db.insert(orderItems).values({
      organizationId: orgAId,
      orderId: ordDiff.id,
      productId: prodDiffHist.id,
      sku: prodDiffHist.sku,
      productName: prodDiffHist.name,
      quantity: 10,
      unitPrice: '500.00',
      lineTotal: '5000.00',
    });

    await db.insert(inventoryTransactions).values({
      organizationId: orgAId,
      productId: prodDiffHist.id,
      type: 'out',
      quantity: 10,
      unitCost: '180.00', // Historical snapshot at fulfillment
      referenceType: 'sales_order',
      referenceId: String(ordDiff.id),
      reason: 'Sales Order Fulfillment',
      createdAt: txDate,
    });

    const [invDiff] = await db
      .insert(invoices)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderId: ordDiff.id,
        invoiceNumber: `INV-DIFF-${ts}`,
        clientName: cust1.name,
        status: 'sent',
        createdAt: txDate,
        dueDate: isoDateDaysAgo(1),
        subtotalAmount: '5000.00',
        totalAmount: '5000.00',
        balanceDue: '5000.00',
      })
      .returning();

    await db.insert(invoiceItems).values({
      organizationId: orgAId,
      invoiceId: invDiff.id,
      productId: prodDiffHist.id,
      sku: prodDiffHist.sku,
      description: prodDiffHist.name,
      quantity: 10,
      unitPrice: '500.00',
      lineTotal: '5000.00',
    });

    // Uninvoiced active Sales Order for SKU-HIST-UNINV (4 units * $250 = $1000, snapshot = $100)
    const [ordUninv] = await db
      .insert(orders)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderNumber: `SO-UNINV-${ts}`,
        customerName: cust1.name,
        status: 'confirmed',
        stockDeducted: true,
        subtotalAmount: '1000.00',
        totalAmount: '1000.00',
        createdAt: txDate,
      })
      .returning();

    await db.insert(orderItems).values({
      organizationId: orgAId,
      orderId: ordUninv.id,
      productId: prodHistUninv.id,
      sku: prodHistUninv.sku,
      productName: prodHistUninv.name,
      quantity: 4,
      unitPrice: '250.00',
      lineTotal: '1000.00',
    });

    await db.insert(inventoryTransactions).values({
      organizationId: orgAId,
      productId: prodHistUninv.id,
      type: 'out',
      quantity: 4,
      unitCost: '100.00',
      referenceType: 'sales_order',
      referenceId: String(ordUninv.id),
      reason: 'Sales Order Confirmed',
      createdAt: txDate,
    });

    // Cancelled Sales Order (must be excluded even though order_items & inventoryTransactions exist)
    const [ordCancelled] = await db
      .insert(orders)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderNumber: `SO-CANCEL-${ts}`,
        customerName: cust1.name,
        status: 'cancelled',
        stockDeducted: false,
        subtotalAmount: '2500.00',
        totalAmount: '2500.00',
        createdAt: txDate,
      })
      .returning();

    await db.insert(orderItems).values({
      organizationId: orgAId,
      orderId: ordCancelled.id,
      productId: prodHistUninv.id,
      sku: prodHistUninv.sku,
      productName: prodHistUninv.name,
      quantity: 10,
      unitPrice: '250.00',
      lineTotal: '2500.00',
    });

    // Order + Order-backed Invoice for Mixed Product portion 1 (4 units * $400 = $1600, historical snapshot = $150)
    const [ordMixedHist] = await db
      .insert(orders)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderNumber: `SO-MIX-${ts}`,
        customerName: cust1.name,
        status: 'completed',
        stockDeducted: true,
        subtotalAmount: '1600.00',
        totalAmount: '1600.00',
        createdAt: txDate,
      })
      .returning();

    await db.insert(orderItems).values({
      organizationId: orgAId,
      orderId: ordMixedHist.id,
      productId: prodMixed.id,
      sku: prodMixed.sku,
      productName: prodMixed.name,
      quantity: 4,
      unitPrice: '400.00',
      lineTotal: '1600.00',
    });

    await db.insert(inventoryTransactions).values({
      organizationId: orgAId,
      productId: prodMixed.id,
      type: 'out',
      quantity: 4,
      unitCost: '150.00',
      referenceType: 'sales_order',
      referenceId: String(ordMixedHist.id),
      reason: 'Sales Order Fulfillment',
      createdAt: txDate,
    });

    const [invMixedHist] = await db
      .insert(invoices)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderId: ordMixedHist.id,
        invoiceNumber: `INV-MIX-HIST-${ts}`,
        clientName: cust1.name,
        status: 'paid',
        createdAt: txDate,
        dueDate: isoDateDaysAgo(1),
        subtotalAmount: '1600.00',
        totalAmount: '1600.00',
        amountPaid: '1600.00',
        balanceDue: '0.00',
      })
      .returning();

    await db.insert(invoiceItems).values({
      organizationId: orgAId,
      invoiceId: invMixedHist.id,
      productId: prodMixed.id,
      sku: prodMixed.sku,
      description: prodMixed.name,
      quantity: 4,
      unitPrice: '400.00',
      lineTotal: '1600.00',
    });

    // Standalone Invoice (orderId: null, no tx snapshots):
    // - SKU-CURR-ONLY (5 * $300 = $1500, current purchasePrice = $120 -> estimated_current_purchase_price)
    // - SKU-NOCOST-1 (5 * $100 = $500, purchasePrice = 0 -> unavailable)
    // - SKU-MIXED-PROD portion 2 (2 * $400 = $800, current purchasePrice = $200 -> combined with $150 hist = mixed)
    const [invStandalone] = await db
      .insert(invoices)
      .values({
        organizationId: orgAId,
        customerId: cust1.id,
        orderId: null,
        invoiceNumber: `INV-STAND-${ts}`,
        clientName: cust1.name,
        status: 'sent',
        createdAt: txDate,
        dueDate: isoDateDaysAgo(1),
        subtotalAmount: '2800.00',
        totalAmount: '2800.00',
        balanceDue: '2800.00',
      })
      .returning();

    await db.insert(invoiceItems).values([
      {
        organizationId: orgAId,
        invoiceId: invStandalone.id,
        productId: prodCurrOnly.id,
        sku: prodCurrOnly.sku,
        description: prodCurrOnly.name,
        quantity: 5,
        unitPrice: '300.00',
        lineTotal: '1500.00',
      },
      {
        organizationId: orgAId,
        invoiceId: invStandalone.id,
        productId: prodNoCost.id,
        sku: prodNoCost.sku,
        description: prodNoCost.name,
        quantity: 5,
        unitPrice: '100.00',
        lineTotal: '500.00',
      },
      {
        organizationId: orgAId,
        invoiceId: invStandalone.id,
        productId: prodMixed.id,
        sku: prodMixed.sku,
        description: prodMixed.name,
        quantity: 2,
        unitPrice: '400.00',
        lineTotal: '800.00',
      },
    ]);
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('1. Two independent same-amount, same-date receipts are both counted without being merged', async () => {
    const cf = await getCashFlowIntelligenceWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    assert.equal(cf.summary.paidDirectIncomes, 500);
  });

  it('2. Supplier disbursements require valid supplierId AND paid/completed status; unpaid/approved expenses are excluded', async () => {
    const cf = await getCashFlowIntelligenceWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    assert.equal(cf.summary.supplierDisbursements, 1200);
    assert.equal(cf.summary.paidExpenses, 150);
    assert.equal(cf.summary.totalCashOutflow, 1350);
  });

  it('3. Historical transaction cost differs from current products.purchasePrice -> historical snapshot is selected', async () => {
    const prodProf = await getProductProfitabilityWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    const item = prodProf.items.find((i) => i.sku === 'SKU-DIFF-HIST');
    assert.ok(item);
    assert.equal(item.costBasis, 'historical_snapshot');
    // Must use $180.00 transaction snapshot * 10 = $1800, NOT current $300.00 * 10 = $3000
    assert.equal(item.cogs, 1800);
    assert.equal(item.grossProfit, 3200);
    assert.equal(item.marginPercent, 64);
  });

  it('4. Historical cost is available and correctly selected for uninvoiced sales orders (and excludes cancelled orders)', async () => {
    const prodProf = await getProductProfitabilityWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    const item = prodProf.items.find((i) => i.sku === 'SKU-HIST-UNINV');
    assert.ok(item);
    assert.equal(item.unitsSold, 4); // Cancelled order (10 units) excluded
    assert.equal(item.revenue, 1000);
    assert.equal(item.costBasis, 'historical_snapshot');
    assert.equal(item.cogs, 400); // 4 * $100 snapshot, NOT $999 current purchasePrice
    assert.equal(item.grossProfit, 600);
    assert.equal(item.marginPercent, 60);
  });

  it('5. Only current products.purchasePrice is available -> explicitly classified as estimated_current_purchase_price (never historical_snapshot)', async () => {
    const prodProf = await getProductProfitabilityWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    const item = prodProf.items.find((i) => i.sku === 'SKU-CURR-ONLY');
    assert.ok(item);
    assert.equal(item.costBasis, 'estimated_current_purchase_price');
    assert.equal(item.cogs, 600); // 5 * $120 current purchasePrice fallback
    assert.equal(item.grossProfit, 900);
    assert.equal(item.marginPercent, 60);
  });

  it('6. No cost information is available -> represented explicitly as unavailable without inventing COGS or margin', async () => {
    const prodProf = await getProductProfitabilityWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    const item = prodProf.items.find((i) => i.sku === 'SKU-NOCOST-1');
    assert.ok(item);
    assert.equal(item.unitsSold, 5);
    assert.equal(item.revenue, 500);
    assert.equal(item.costBasis, 'unavailable');
    assert.equal(item.cogs, null);
    assert.equal(item.grossProfit, null);
    assert.equal(item.marginPercent, null);
    assert.equal(item.status, 'cost_unavailable');
  });

  it('7. Mixed historical and estimated costs across products and transactions compute accurately with summary disclosures', async () => {
    const prodProf = await getProductProfitabilityWorkflow(orgAId, {
      startDate: isoDateDaysAgo(30),
      endDate: isoDateDaysAgo(0),
    });
    assert.equal(prodProf.items.length, 5);

    const mixedItem = prodProf.items.find((i) => i.sku === 'SKU-MIXED-PROD');
    assert.ok(mixedItem);
    assert.equal(mixedItem.unitsSold, 6);
    assert.equal(mixedItem.revenue, 2400);
    // 4 * $150 (historical snapshot) + 2 * $200 (current purchasePrice fallback) = $600 + $400 = $1000
    assert.equal(mixedItem.cogs, 1000);
    assert.equal(mixedItem.grossProfit, 1400);
    assert.equal(mixedItem.marginPercent, 58.3);
    assert.equal(mixedItem.costBasis, 'mixed');
    assert.deepEqual(mixedItem.costBreakdown, {
      historicalUnits: 4,
      estimatedUnits: 2,
      unavailableUnits: 0,
    });

    assert.equal(prodProf.summary.historicalSnapshotProductsCount, 2);
    assert.equal(prodProf.summary.estimatedCostProductsCount, 1);
    assert.equal(prodProf.summary.mixedCostProductsCount, 1);
    assert.equal(prodProf.summary.unavailableCostProductsCount, 1);
    assert.equal(prodProf.summary.hasEstimatedCosts, true);
    assert.equal(prodProf.summary.hasUnavailableCosts, true);
    assert.match(prodProf.summary.costBasisDisclosure, /estimated_current_purchase_price/);
    assert.match(prodProf.summary.costBasisDisclosure, /unavailable/);
  });

  it('8. Customer intelligence, sales forecasting, full dashboard aggregator, and SSR view render cleanly without regressions', async () => {
    const [custIntel, forecast, full] = await Promise.all([
      getCustomerIntelligenceWorkflow(orgAId, {
        startDate: isoDateDaysAgo(30),
        endDate: isoDateDaysAgo(0),
      }),
      getSalesForecastingWorkflow(orgAId),
      getAdvancedBiDashboardWorkflow(orgAId, {
        startDate: isoDateDaysAgo(30),
        endDate: isoDateDaysAgo(0),
      }),
    ]);

    assert.equal(Number.isFinite(custIntel.summary.overallRetentionRatePercent), true);
    assert.equal(custIntel.summary.newCustomersCount, 1);
    assert.equal(forecast.horizonDays, 90);
    assert.equal(full.productProfitability.items.length, 5);
    // orgA includes SKU-NOCOST-1 (unavailable COGS), so Business Health must not invent 0% or 'healthy'
    assert.equal(full.businessHealth.hasUnavailableCosts, true);
    assert.equal(full.businessHealth.indicators.grossMarginPercent, null);
    assert.equal(full.businessHealth.indicators.netMarginPercent, null);
    assert.equal(full.businessHealth.overallHealthStatus, 'unavailable');

    const ownerHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: {
            activeOrg: { id: orgAId, name: 'Integ Org A', currency: 'USD', timezone: 'UTC' },
            bundle: { permissions: [] },
            effectiveRole: 'owner',
            actualRole: 'owner',
            formatCurrency: (v: number) => `$${v.toFixed(2)}`,
            resolvedTheme: 'light',
            setActiveModule: () => {},
            refreshWorkspace: async () => {},
          } as any,
        },
        React.createElement(AdvancedBiDashboardView)
      )
    );
    assert.ok(ownerHtml.includes('Loading Advanced BI Dashboard'));

    const empHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: {
            activeOrg: { id: orgAId, name: 'Integ Org A', currency: 'USD', timezone: 'UTC' },
            bundle: { permissions: [] },
            effectiveRole: 'employee',
            actualRole: 'employee',
            formatCurrency: (v: number) => `$${v.toFixed(2)}`,
            resolvedTheme: 'light',
            setActiveModule: () => {},
            refreshWorkspace: async () => {},
          } as any,
        },
        React.createElement(AdvancedBiDashboardView)
      )
    );
    assert.ok(empHtml.includes('Advanced Intelligence Restricted'));
  });

  it('9. Organization isolation and RBAC security remain intact', async () => {
    const resUnauth = await fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/advanced-bi?preset=month`);
    assert.equal(resUnauth.status, 401);

    const resCross = await fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/advanced-bi?preset=month`, {
      headers: {
        Authorization: 'Bearer INTEG_OWNER_B',
      },
    });
    assert.ok(resCross.status === 403 || resCross.status === 404);

    const resOwn = await fetch(`${baseUrl}/api/organizations/${orgAId}/analytics/advanced-bi?preset=month`, {
      headers: {
        Authorization: 'Bearer INTEG_OWNER_A',
      },
    });
    assert.equal(resOwn.status, 200);
    const body = await resOwn.json();
    assert.equal(body.organization.id, orgAId);
    assert.equal(body.productProfitability.items.length, 5);
    assert.equal(body.businessHealth.overallHealthStatus, 'unavailable');
  });
});

describe('Phase 4B.3: Unified COGS & Cross-Dashboard Margin Consistency', () => {
  let server: Server;
  let baseUrl: string;

  let orgHistId: number;
  let orgEstId: number;
  let orgUnavailId: number;
  let orgMixedId: number;
  let orgBoundaryId: number;
  let orgOtherId: number;
  let ownerMainId: number;
  let ownerOtherId: number;

  const ts = Date.now() + 1000;
  const ownerMainUid = `p4b3-main-${ts}`;
  const ownerMainEmail = `p4b3-main-${ts}@nexora.test`;
  const ownerOtherUid = `p4b3-other-${ts}`;
  const ownerOtherEmail = `p4b3-other-${ts}@nexora.test`;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    setTokenVerifierForTesting(async (token: string) => {
      if (token === 'P4B3_MAIN_OWNER') {
        return { uid: ownerMainUid, email: ownerMainEmail, email_verified: true } as any;
      }
      if (token === 'P4B3_OTHER_OWNER') {
        return { uid: ownerOtherUid, email: ownerOtherEmail, email_verified: true } as any;
      }
      throw new Error('Invalid test token');
    });

    const [oHist, oEst, oUnavail, oMixed, oBoundary, oOther] = await db
      .insert(organizations)
      .values([
        { name: `P4B3 Hist ${ts}`, slug: `p4b3-hist-${ts}` },
        { name: `P4B3 Est ${ts}`, slug: `p4b3-est-${ts}` },
        { name: `P4B3 Unavail ${ts}`, slug: `p4b3-unavail-${ts}` },
        { name: `P4B3 Mixed ${ts}`, slug: `p4b3-mixed-${ts}` },
        { name: `P4B3 Boundary ${ts}`, slug: `p4b3-boundary-${ts}` },
        { name: `P4B3 Other ${ts}`, slug: `p4b3-other-${ts}` },
      ])
      .returning();

    orgHistId = oHist.id;
    orgEstId = oEst.id;
    orgUnavailId = oUnavail.id;
    orgMixedId = oMixed.id;
    orgBoundaryId = oBoundary.id;
    orgOtherId = oOther.id;

    const [uMain] = await db
      .insert(users)
      .values({ uid: ownerMainUid, email: ownerMainEmail, fullName: 'P4B3 Main Owner' })
      .returning();
    ownerMainId = uMain.id;

    const [uOther] = await db
      .insert(users)
      .values({ uid: ownerOtherUid, email: ownerOtherEmail, fullName: 'P4B3 Other Owner' })
      .returning();
    ownerOtherId = uOther.id;

    await db.insert(organizationMemberships).values([
      { userId: ownerMainId, organizationId: orgHistId, role: 'owner', status: 'active' },
      { userId: ownerMainId, organizationId: orgEstId, role: 'owner', status: 'active' },
      { userId: ownerMainId, organizationId: orgUnavailId, role: 'owner', status: 'active' },
      { userId: ownerMainId, organizationId: orgMixedId, role: 'owner', status: 'active' },
      { userId: ownerMainId, organizationId: orgBoundaryId, role: 'owner', status: 'active' },
      { userId: ownerOtherId, organizationId: orgOtherId, role: 'owner', status: 'active' },
    ]);

    const txRecent = new Date(Date.now() - 2 * 86_400_000);
    const txOld = new Date(Date.now() - 20 * 86_400_000);

    // -----------------------------------------------------------------------
    // 1. orgHist: pure historical snapshot ($180 vs mutable purchasePrice $300)
    // -----------------------------------------------------------------------
    const [custHist] = await db
      .insert(customers)
      .values({ organizationId: orgHistId, name: 'Hist Client', email: 'hist@test.local' })
      .returning();
    const [prodHist] = await db
      .insert(products)
      .values({
        organizationId: orgHistId,
        sku: 'HIST-ONLY-1',
        name: 'Titanium Rotor',
        category: 'Aerospace',
        unitPrice: '500.00',
        purchasePrice: '300.00',
        stockQuantity: 40,
        reorderLevel: 5,
      })
      .returning();
    const [ordHist] = await db
      .insert(orders)
      .values({
        organizationId: orgHistId,
        customerId: custHist.id,
        orderNumber: `SO-HIST-${ts}`,
        customerName: custHist.name,
        status: 'completed',
        stockDeducted: true,
        subtotalAmount: '5000.00',
        totalAmount: '5000.00',
        createdAt: txRecent,
      })
      .returning();
    await db.insert(orderItems).values({
      organizationId: orgHistId,
      orderId: ordHist.id,
      productId: prodHist.id,
      sku: prodHist.sku,
      productName: prodHist.name,
      quantity: 10,
      unitPrice: '500.00',
      lineTotal: '5000.00',
    });
    await db.insert(inventoryTransactions).values({
      organizationId: orgHistId,
      productId: prodHist.id,
      type: 'out',
      quantity: 10,
      unitCost: '180.00',
      referenceType: 'sales_order',
      referenceId: String(ordHist.id),
      reason: 'Fulfillment Snapshot',
      createdAt: txRecent,
    });
    const [invHist] = await db
      .insert(invoices)
      .values({
        organizationId: orgHistId,
        customerId: custHist.id,
        orderId: ordHist.id,
        invoiceNumber: `INV-HIST-${ts}`,
        clientName: custHist.name,
        status: 'paid',
        createdAt: txRecent,
        dueDate: isoDateDaysAgo(0),
        subtotalAmount: '5000.00',
        totalAmount: '5000.00',
        amountPaid: '5000.00',
        balanceDue: '0.00',
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgHistId,
      invoiceId: invHist.id,
      productId: prodHist.id,
      sku: prodHist.sku,
      description: prodHist.name,
      quantity: 10,
      unitPrice: '500.00',
      lineTotal: '5000.00',
    });
    await db.insert(expenses).values({
      organizationId: orgHistId,
      category: 'Operations',
      vendor: 'Shop Power',
      amount: '200.00',
      status: 'paid',
      expenseDate: isoDateDaysAgo(2),
      incurredAt: txRecent,
    });

    // -----------------------------------------------------------------------
    // 2. orgEst: pure estimated_current_purchase_price ($120 fallback, no tx)
    // -----------------------------------------------------------------------
    const [custEst] = await db
      .insert(customers)
      .values({ organizationId: orgEstId, name: 'Est Client', email: 'est@test.local' })
      .returning();
    const [prodEst] = await db
      .insert(products)
      .values({
        organizationId: orgEstId,
        sku: 'EST-ONLY-1',
        name: 'Linear Actuator',
        category: 'Robotics',
        unitPrice: '300.00',
        purchasePrice: '120.00',
        stockQuantity: 25,
        reorderLevel: 5,
      })
      .returning();
    const [invEst] = await db
      .insert(invoices)
      .values({
        organizationId: orgEstId,
        customerId: custEst.id,
        orderId: null,
        invoiceNumber: `INV-EST-${ts}`,
        clientName: custEst.name,
        status: 'paid',
        createdAt: txRecent,
        dueDate: isoDateDaysAgo(0),
        subtotalAmount: '1500.00',
        totalAmount: '1500.00',
        amountPaid: '1500.00',
        balanceDue: '0.00',
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgEstId,
      invoiceId: invEst.id,
      productId: prodEst.id,
      sku: prodEst.sku,
      description: prodEst.name,
      quantity: 5,
      unitPrice: '300.00',
      lineTotal: '1500.00',
    });

    // -----------------------------------------------------------------------
    // 3. orgUnavail: sold product with no snapshot & purchasePrice = 0
    // -----------------------------------------------------------------------
    const [custUnavail] = await db
      .insert(customers)
      .values({ organizationId: orgUnavailId, name: 'Unavail Client', email: 'unavail@test.local' })
      .returning();
    const [prodUnavail] = await db
      .insert(products)
      .values({
        organizationId: orgUnavailId,
        sku: 'UNAVAIL-1',
        name: 'Custom Gasket',
        category: 'Seals',
        unitPrice: '100.00',
        purchasePrice: '0.00',
        stockQuantity: 50,
        reorderLevel: 5,
      })
      .returning();
    const [invUnavail] = await db
      .insert(invoices)
      .values({
        organizationId: orgUnavailId,
        customerId: custUnavail.id,
        orderId: null,
        invoiceNumber: `INV-UNAV-${ts}`,
        clientName: custUnavail.name,
        status: 'sent',
        createdAt: txRecent,
        dueDate: isoDateDaysAgo(0),
        subtotalAmount: '500.00',
        totalAmount: '500.00',
        balanceDue: '500.00',
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgUnavailId,
      invoiceId: invUnavail.id,
      productId: prodUnavail.id,
      sku: prodUnavail.sku,
      description: prodUnavail.name,
      quantity: 5,
      unitPrice: '100.00',
      lineTotal: '500.00',
    });

    // -----------------------------------------------------------------------
    // 4. orgMixed: mixed historical snapshot + current purchasePrice fallback
    // -----------------------------------------------------------------------
    const [custMixed] = await db
      .insert(customers)
      .values({ organizationId: orgMixedId, name: 'Mixed Client', email: 'mixed@test.local' })
      .returning();
    const [prodMixed] = await db
      .insert(products)
      .values({
        organizationId: orgMixedId,
        sku: 'MIXED-1',
        name: 'Servo Module',
        category: 'Electronics',
        unitPrice: '400.00',
        purchasePrice: '200.00',
        stockQuantity: 30,
        reorderLevel: 5,
      })
      .returning();
    const [ordMix] = await db
      .insert(orders)
      .values({
        organizationId: orgMixedId,
        customerId: custMixed.id,
        orderNumber: `SO-MX-${ts}`,
        customerName: custMixed.name,
        status: 'completed',
        stockDeducted: true,
        subtotalAmount: '1600.00',
        totalAmount: '1600.00',
        createdAt: txRecent,
      })
      .returning();
    await db.insert(orderItems).values({
      organizationId: orgMixedId,
      orderId: ordMix.id,
      productId: prodMixed.id,
      sku: prodMixed.sku,
      productName: prodMixed.name,
      quantity: 4,
      unitPrice: '400.00',
      lineTotal: '1600.00',
    });
    await db.insert(inventoryTransactions).values({
      organizationId: orgMixedId,
      productId: prodMixed.id,
      type: 'out',
      quantity: 4,
      unitCost: '150.00',
      referenceType: 'sales_order',
      referenceId: String(ordMix.id),
      reason: 'Order Snapshot',
      createdAt: txRecent,
    });
    const [invMix1] = await db
      .insert(invoices)
      .values({
        organizationId: orgMixedId,
        customerId: custMixed.id,
        orderId: ordMix.id,
        invoiceNumber: `INV-MX1-${ts}`,
        clientName: custMixed.name,
        status: 'paid',
        createdAt: txRecent,
        dueDate: isoDateDaysAgo(0),
        subtotalAmount: '1600.00',
        totalAmount: '1600.00',
        amountPaid: '1600.00',
        balanceDue: '0.00',
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgMixedId,
      invoiceId: invMix1.id,
      productId: prodMixed.id,
      sku: prodMixed.sku,
      description: prodMixed.name,
      quantity: 4,
      unitPrice: '400.00',
      lineTotal: '1600.00',
    });
    const [invMix2] = await db
      .insert(invoices)
      .values({
        organizationId: orgMixedId,
        customerId: custMixed.id,
        orderId: null,
        invoiceNumber: `INV-MX2-${ts}`,
        clientName: custMixed.name,
        status: 'paid',
        createdAt: txRecent,
        dueDate: isoDateDaysAgo(0),
        subtotalAmount: '800.00',
        totalAmount: '800.00',
        amountPaid: '800.00',
        balanceDue: '0.00',
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgMixedId,
      invoiceId: invMix2.id,
      productId: prodMixed.id,
      sku: prodMixed.sku,
      description: prodMixed.name,
      quantity: 2,
      unitPrice: '400.00',
      lineTotal: '800.00',
    });

    // -----------------------------------------------------------------------
    // 5. orgBoundary: order created 20 days ago (outside 7d range) with snapshot ($125),
    //    invoiced 2 days ago (inside 7d range) -> both Phase 4A and Phase 4B must align!
    // -----------------------------------------------------------------------
    const [custBound] = await db
      .insert(customers)
      .values({ organizationId: orgBoundaryId, name: 'Boundary Client', email: 'bound@test.local' })
      .returning();
    const [prodBound] = await db
      .insert(products)
      .values({
        organizationId: orgBoundaryId,
        sku: 'BOUND-1',
        name: 'Optical Lens',
        category: 'Optics',
        unitPrice: '500.00',
        purchasePrice: '300.00', // Current price differs from old fulfillment snapshot ($125)
        stockQuantity: 20,
        reorderLevel: 4,
      })
      .returning();
    const [ordBound] = await db
      .insert(orders)
      .values({
        organizationId: orgBoundaryId,
        customerId: custBound.id,
        orderNumber: `SO-BND-${ts}`,
        customerName: custBound.name,
        status: 'completed',
        stockDeducted: true,
        subtotalAmount: '5000.00',
        totalAmount: '5000.00',
        createdAt: txOld,
      })
      .returning();
    await db.insert(orderItems).values({
      organizationId: orgBoundaryId,
      orderId: ordBound.id,
      productId: prodBound.id,
      sku: prodBound.sku,
      productName: prodBound.name,
      quantity: 10,
      unitPrice: '500.00',
      lineTotal: '5000.00',
    });
    await db.insert(inventoryTransactions).values({
      organizationId: orgBoundaryId,
      productId: prodBound.id,
      type: 'out',
      quantity: 10,
      unitCost: '125.00',
      referenceType: 'sales_order',
      referenceId: String(ordBound.id),
      reason: 'Prior-Month Fulfillment Snapshot',
      createdAt: txOld,
    });
    const [invBound] = await db
      .insert(invoices)
      .values({
        organizationId: orgBoundaryId,
        customerId: custBound.id,
        orderId: ordBound.id,
        invoiceNumber: `INV-BND-${ts}`,
        clientName: custBound.name,
        status: 'paid',
        createdAt: txRecent,
        dueDate: isoDateDaysAgo(0),
        subtotalAmount: '5000.00',
        totalAmount: '5000.00',
        amountPaid: '5000.00',
        balanceDue: '0.00',
      })
      .returning();
    await db.insert(invoiceItems).values({
      organizationId: orgBoundaryId,
      invoiceId: invBound.id,
      productId: prodBound.id,
      sku: prodBound.sku,
      description: prodBound.name,
      quantity: 10,
      unitPrice: '500.00',
      lineTotal: '5000.00',
    });
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('10. Uses identical historical transaction COGS and gross margin across Phase 4A, Product Profitability, and Business Health', async () => {
    const rangeOpts = { startDate: isoDateDaysAgo(30), endDate: isoDateDaysAgo(0) };
    const [bi, kpisResp, prof, health] = await Promise.all([
      getBiAnalyticsDashboardWorkflow(orgHistId, rangeOpts),
      getBiKpisWorkflow(orgHistId, rangeOpts),
      getProductProfitabilityWorkflow(orgHistId, rangeOpts),
      getBusinessHealthWorkflow(orgHistId, rangeOpts),
    ]);

    assert.equal(bi.kpis.costOfGoodsSold, 1800);
    assert.equal(bi.kpis.grossProfit, 3200);
    assert.equal(bi.kpis.grossMarginPercent, 64);
    assert.equal(bi.kpis.netProfit, 3000);
    assert.equal(bi.cogsSummary?.costBasis, 'historical_snapshot');
    assert.equal(bi.cogsSummary?.isEstimated, false);
    assert.equal(bi.topSellingProducts?.[0]?.costBasis, 'historical_snapshot');
    assert.equal(bi.topSellingProducts?.[0]?.grossProfit, 3200);

    assert.equal(kpisResp.kpis.costOfGoodsSold, 1800);
    assert.equal(kpisResp.cogsSummary?.costBasis, 'historical_snapshot');

    assert.equal(prof.summary.totalProductCogs, 1800);
    assert.equal(prof.summary.totalProductGrossProfit, 3200);
    assert.equal(prof.summary.productGrossMarginPercent, 64);
    assert.equal(prof.summary.costBasis, 'historical_snapshot');

    assert.equal(health.indicators.grossMarginPercent, 64);
    assert.equal(health.indicators.netMarginPercent, 60);
    assert.equal(health.costBasis, 'historical_snapshot');
    assert.equal(health.hasEstimatedCosts, false);
    assert.equal(health.hasUnavailableCosts, false);
    assert.equal(health.overallHealthStatus, 'healthy');
  });

  it('11. Classifies current products.purchasePrice fallback explicitly as estimated_current_purchase_price across Phase 4A and Phase 4B', async () => {
    const rangeOpts = { startDate: isoDateDaysAgo(30), endDate: isoDateDaysAgo(0) };
    const [bi, prof, health] = await Promise.all([
      getBiAnalyticsDashboardWorkflow(orgEstId, rangeOpts),
      getProductProfitabilityWorkflow(orgEstId, rangeOpts),
      getBusinessHealthWorkflow(orgEstId, rangeOpts),
    ]);

    assert.equal(bi.kpis.costOfGoodsSold, 600);
    assert.equal(bi.kpis.grossProfit, 900);
    assert.equal(bi.kpis.grossMarginPercent, 60);
    assert.equal(bi.cogsSummary?.costBasis, 'estimated_current_purchase_price');
    assert.equal(bi.cogsSummary?.isEstimated, true);
    assert.equal(bi.topSellingProducts?.[0]?.costBasis, 'estimated_current_purchase_price');

    assert.equal(prof.summary.totalProductCogs, 600);
    assert.equal(prof.summary.productGrossMarginPercent, 60);
    assert.equal(prof.summary.hasEstimatedCosts, true);
    assert.equal(prof.summary.costBasis, 'estimated_current_purchase_price');

    assert.equal(health.indicators.grossMarginPercent, 60);
    assert.equal(health.costBasis, 'estimated_current_purchase_price');
    assert.equal(health.hasEstimatedCosts, true);
    assert.match(health.explanations.grossMarginPercent, /estimated/i);
  });

  it('12. Represents unavailable COGS consistently as null across Phase 4A/4B and avoids inventing Business Health defaults on restricted access', async () => {
    const rangeOpts = { startDate: isoDateDaysAgo(30), endDate: isoDateDaysAgo(0) };
    const [bi, prof, health, restrictedHealth] = await Promise.all([
      getBiAnalyticsDashboardWorkflow(orgUnavailId, rangeOpts),
      getProductProfitabilityWorkflow(orgUnavailId, rangeOpts),
      getBusinessHealthWorkflow(orgUnavailId, rangeOpts),
      getBusinessHealthWorkflow(orgHistId, {
        ...rangeOpts,
        allowedModules: {
          'analytics-reports': true,
          'quotations-invoices': false,
          'sales-orders': false,
          'products-inventory': false,
          'income-expenses': false,
        },
      }),
    ]);

    assert.equal(bi.kpis.costOfGoodsSold, null);
    assert.equal(bi.kpis.grossProfit, null);
    assert.equal(bi.kpis.grossMarginPercent, null);
    assert.equal(bi.kpis.netProfit, null);
    assert.equal(bi.kpis.netMarginPercent, null);
    assert.equal(bi.cogsSummary?.costBasis, 'unavailable');
    assert.equal(bi.cogsSummary?.hasUnavailableCosts, true);
    assert.equal(bi.topSellingProducts?.[0]?.cogs, null);
    assert.equal(bi.topSellingProducts?.[0]?.grossProfit, null);
    assert.equal(bi.topSellingProducts?.[0]?.marginPercent, null);
    assert.equal(bi.topSellingProducts?.[0]?.costBasis, 'unavailable');

    assert.equal(prof.summary.totalProductCogs, null);
    assert.equal(prof.summary.totalProductGrossProfit, null);
    assert.equal(prof.summary.productGrossMarginPercent, null);
    assert.equal(prof.summary.costBasis, 'unavailable');

    assert.equal(health.indicators.grossMarginPercent, null);
    assert.equal(health.indicators.netMarginPercent, null);
    assert.equal(health.hasUnavailableCosts, true);
    assert.equal(health.overallHealthStatus, 'unavailable');

    assert.equal(restrictedHealth.indicators.grossMarginPercent, null);
    assert.equal(restrictedHealth.indicators.netMarginPercent, null);
    assert.equal(restrictedHealth.indicators.inventoryStockHealthScore, null);
    assert.equal(restrictedHealth.overallHealthStatus, 'unavailable');
  });

  it('13. Computes mixed historical and estimated cost populations identically across Phase 4A, Product Profitability, and Business Health', async () => {
    const rangeOpts = { startDate: isoDateDaysAgo(30), endDate: isoDateDaysAgo(0) };
    const [bi, prof, health] = await Promise.all([
      getBiAnalyticsDashboardWorkflow(orgMixedId, rangeOpts),
      getProductProfitabilityWorkflow(orgMixedId, rangeOpts),
      getBusinessHealthWorkflow(orgMixedId, rangeOpts),
    ]);

    // 4 * $150 (historical) + 2 * $200 (current purchasePrice) = $1000 COGS on $2400 revenue
    assert.equal(bi.kpis.costOfGoodsSold, 1000);
    assert.equal(bi.kpis.grossProfit, 1400);
    assert.equal(bi.kpis.grossMarginPercent, 58.33);
    assert.equal(bi.cogsSummary?.costBasis, 'mixed');
    assert.equal(bi.cogsSummary?.isEstimated, true);
    assert.equal(bi.cogsSummary?.hasUnavailableCosts, false);

    assert.equal(prof.summary.totalProductCogs, 1000);
    assert.equal(prof.summary.totalProductGrossProfit, 1400);
    assert.equal(prof.summary.productGrossMarginPercent, 58.3);
    assert.equal(prof.summary.costBasis, 'mixed');

    assert.equal(health.indicators.grossMarginPercent, 58.3);
    assert.equal(health.costBasis, 'mixed');
    assert.equal(health.hasEstimatedCosts, true);
    assert.equal(health.hasUnavailableCosts, false);
  });

  it('14. Aligns date boundaries and historical snapshots when an order is created outside range and invoiced inside range', async () => {
    const sevenDayOpts = { startDate: isoDateDaysAgo(7), endDate: isoDateDaysAgo(0) };
    const [bi, prof, health] = await Promise.all([
      getBiAnalyticsDashboardWorkflow(orgBoundaryId, sevenDayOpts),
      getProductProfitabilityWorkflow(orgBoundaryId, sevenDayOpts),
      getBusinessHealthWorkflow(orgBoundaryId, sevenDayOpts),
    ]);

    // Invoice is in range ($5000) and resolves historical snapshot from linked prior-month order ($125 * 10 = $1250)
    assert.equal(bi.kpis.totalSales, 5000);
    assert.equal(bi.kpis.costOfGoodsSold, 1250);
    assert.equal(bi.kpis.grossProfit, 3750);
    assert.equal(bi.kpis.grossMarginPercent, 75);
    assert.equal(bi.cogsSummary?.costBasis, 'historical_snapshot');

    assert.equal(prof.summary.totalProductRevenue, 5000);
    assert.equal(prof.summary.totalProductCogs, 1250);
    assert.equal(prof.summary.productGrossMarginPercent, 75);
    assert.equal(prof.summary.costBasis, 'historical_snapshot');

    assert.equal(health.indicators.grossMarginPercent, 75);
    assert.equal(health.costBasis, 'historical_snapshot');
  });

  it('15. Enforces cross-tenant isolation, API contract compatibility, and SSR UI rendering across Phase 4A and 4B views', async () => {
    const resUnauth = await fetch(
      `${baseUrl}/api/organizations/${orgHistId}/analytics/bi-kpis?preset=month`
    );
    assert.equal(resUnauth.status, 401);

    const resCrossTenant = await fetch(
      `${baseUrl}/api/organizations/${orgHistId}/analytics/advanced-bi?preset=month`,
      { headers: { Authorization: 'Bearer P4B3_OTHER_OWNER' } }
    );
    assert.ok(resCrossTenant.status === 403 || resCrossTenant.status === 404);

    const [resKpis, resBi, resAdv] = await Promise.all([
      fetch(`${baseUrl}/api/organizations/${orgHistId}/analytics/bi-kpis?preset=month`, {
        headers: { Authorization: 'Bearer P4B3_MAIN_OWNER' },
      }),
      fetch(`${baseUrl}/api/organizations/${orgHistId}/analytics/bi-dashboard?preset=month`, {
        headers: { Authorization: 'Bearer P4B3_MAIN_OWNER' },
      }),
      fetch(`${baseUrl}/api/organizations/${orgHistId}/analytics/advanced-bi?preset=month`, {
        headers: { Authorization: 'Bearer P4B3_MAIN_OWNER' },
      }),
    ]);

    assert.equal(resKpis.status, 200);
    assert.equal(resBi.status, 200);
    assert.equal(resAdv.status, 200);

    const [kpisBody, biBody, advBody] = await Promise.all([
      resKpis.json(),
      resBi.json(),
      resAdv.json(),
    ]);

    assert.equal(kpisBody.kpis.costOfGoodsSold, 1800);
    assert.equal(kpisBody.cogsSummary.costBasis, 'historical_snapshot');
    assert.equal(biBody.kpis.grossMarginPercent, 64);
    assert.equal(advBody.productProfitability.summary.productGrossMarginPercent, 64);
    assert.equal(advBody.businessHealth.indicators.grossMarginPercent, 64);

    const biHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: {
            activeOrg: { id: orgHistId, name: 'P4B3 Hist', currency: 'USD', timezone: 'UTC' },
            bundle: { permissions: [] },
            effectiveRole: 'owner',
            actualRole: 'owner',
            formatCurrency: (v: number) => `$${v.toFixed(2)}`,
            resolvedTheme: 'light',
            setActiveModule: () => {},
            refreshWorkspace: async () => {},
          } as any,
        },
        React.createElement(BiAnalyticsDashboardView)
      )
    );
    assert.ok(biHtml.length > 0);
  });
});
