import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCustomerGrowthSeries,
  buildFinancialTrendSeries,
  buildInventoryMovementSummary,
  buildLeadStageDistribution,
  buildProjectStatusDistribution,
  buildRecentBusinessActivity,
  computeDashboardKpiMetrics,
  computePeriodComparison,
  filterRecordsByDateWindow,
  parseRecordTimestamp,
  resolveDateWindow,
} from '../src/lib/dashboardAnalytics.ts';

const FIXED_NOW = Date.parse('2026-11-15T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

describe('Phase UI-4: Dashboard & Analytics Data Integrity Suite', () => {
  it('resolves date windows and filters records accurately across 7d, 30d, 90d, and all', () => {
    const win7d = resolveDateWindow('7d', FIXED_NOW);
    assert.equal(win7d.range, '7d');
    assert.equal(win7d.endMs - win7d.startMs!, 7 * DAY_MS);
    assert.equal(win7d.prevEndMs! - win7d.prevStartMs!, 7 * DAY_MS);

    const winAll = resolveDateWindow('all', FIXED_NOW);
    assert.equal(winAll.startMs, null);
    assert.equal(winAll.prevStartMs, null);

    const records = [
      { id: 1, createdAt: new Date(FIXED_NOW - 2 * DAY_MS).toISOString() },
      { id: 2, createdAt: new Date(FIXED_NOW - 15 * DAY_MS).toISOString() },
      { id: 3, createdAt: new Date(FIXED_NOW - 60 * DAY_MS).toISOString() },
      { id: 4, createdAt: null },
    ];

    assert.equal(filterRecordsByDateWindow(records, win7d).length, 1);
    assert.equal(
      filterRecordsByDateWindow(records, resolveDateWindow('30d', FIXED_NOW)).length,
      2
    );
    assert.equal(
      filterRecordsByDateWindow(records, resolveDateWindow('90d', FIXED_NOW)).length,
      3
    );
    assert.equal(filterRecordsByDateWindow(records, winAll).length, 4);
  });

  it('safely parses timestamps and rejects invalid date values', () => {
    assert.equal(parseRecordTimestamp(null), null);
    assert.equal(parseRecordTimestamp(''), null);
    assert.equal(parseRecordTimestamp('not-a-valid-date'), null);
    assert.equal(parseRecordTimestamp('2026-11-10T00:00:00.000Z'), Date.parse('2026-11-10T00:00:00.000Z'));
  });

  it('computes period-over-period comparisons only when valid baseline data exists', () => {
    const noBaselineAll = computePeriodComparison(5000, 4000, 'all');
    assert.equal(noBaselineAll.hasBaseline, false);
    assert.equal(noBaselineAll.deltaPercent, null);

    const noBaselineZero = computePeriodComparison(5000, 0, '30d');
    assert.equal(noBaselineZero.hasBaseline, false);
    assert.equal(noBaselineZero.deltaPercent, null);

    const positive = computePeriodComparison(1250, 1000, '30d');
    assert.equal(positive.hasBaseline, true);
    assert.equal(positive.deltaPercent, 25);
    assert.equal(positive.direction, 'up');
    assert.equal(positive.label, '+25.0% vs prior 30d');

    const negative = computePeriodComparison(750, 1000, '7d');
    assert.equal(negative.hasBaseline, true);
    assert.equal(negative.deltaPercent, -25);
    assert.equal(negative.direction, 'down');
    assert.equal(negative.label, '-25.0% vs prior 7d');
  });

  it('computes all 8 executive KPI groups accurately from real bundle records', () => {
    const sampleBundle = {
      invoices: [
        {
          id: 1,
          invoiceNumber: 'INV-001',
          status: 'paid',
          totalAmount: '5000.00',
          paidAmount: '5000.00',
          balanceDue: '0.00',
          createdAt: new Date(FIXED_NOW - 3 * DAY_MS).toISOString(),
        },
        {
          id: 2,
          invoiceNumber: 'INV-002',
          status: 'overdue',
          totalAmount: '2000.00',
          paidAmount: '500.00',
          balanceDue: '1500.00',
          createdAt: new Date(FIXED_NOW - 5 * DAY_MS).toISOString(),
        },
        {
          id: 3,
          invoiceNumber: 'INV-000',
          status: 'paid',
          totalAmount: '4000.00',
          createdAt: new Date(FIXED_NOW - 10 * DAY_MS).toISOString(),
        },
      ],
      orders: [
        {
          id: 10,
          orderNumber: 'ORD-10',
          status: 'confirmed',
          totalAmount: '3200.00',
          createdAt: new Date(FIXED_NOW - 2 * DAY_MS).toISOString(),
        },
      ],
      customers: [
        {
          id: 20,
          name: 'Apex Corp',
          status: 'active',
          createdAt: new Date(FIXED_NOW - 4 * DAY_MS).toISOString(),
        },
      ],
      leads: [
        {
          id: 30,
          title: 'Cloud Migration',
          stage: 'won',
          estimatedValue: '10000.00',
          createdAt: new Date(FIXED_NOW - 2 * DAY_MS).toISOString(),
        },
        {
          id: 31,
          title: 'Security Audit',
          stage: 'qualified',
          estimatedValue: '6000.00',
          createdAt: new Date(FIXED_NOW - 3 * DAY_MS).toISOString(),
        },
      ],
      expenses: [
        {
          id: 40,
          vendor: 'AWS',
          amount: '1200.00',
          createdAt: new Date(FIXED_NOW - 2 * DAY_MS).toISOString(),
        },
      ],
      products: [
        {
          id: 50,
          name: 'Gateway Pro',
          unitPrice: '500.00',
          purchaseCost: '300.00',
          stockQuantity: 5,
          reorderLevel: 10,
          isArchived: false,
        },
        {
          id: 51,
          name: 'Sensor Cable',
          unitPrice: '50.00',
          purchaseCost: '20.00',
          stockQuantity: 0,
          reorderLevel: 5,
          isArchived: false,
        },
      ],
      projects: [
        { id: 60, name: 'ERP Rollout', status: 'active', budget: '25000.00' },
        { id: 61, name: 'Legacy Archive', status: 'completed', budget: '5000.00' },
      ],
      tasks: [
        { id: 70, title: 'Configure SSO', status: 'in_progress' },
        { id: 71, title: 'Seed Roles', status: 'done' },
      ],
    };

    const kpis7d = computeDashboardKpiMetrics(sampleBundle, '7d', FIXED_NOW);
    assert.equal(kpis7d.totalRevenue, 5000);
    assert.equal(kpis7d.billedInvoiceTotal, 7000);
    assert.equal(kpis7d.totalOrders, 1);
    assert.equal(kpis7d.activeOrderValue, 3200);
    assert.equal(kpis7d.totalCustomers, 1);
    assert.equal(kpis7d.totalLeads, 2);
    assert.equal(kpis7d.openLeadsCount, 1);
    assert.equal(kpis7d.wonLeadsCount, 1);
    assert.equal(kpis7d.leadConversionRate, 50);
    assert.equal(kpis7d.pipelineValue, 16000);
    assert.equal(kpis7d.pendingPaymentsAmount, 1500);
    assert.equal(kpis7d.overdueInvoiceCount, 1);
    assert.equal(kpis7d.totalExpenses, 1200);
    assert.equal(kpis7d.netMargin, 3800);
    assert.equal(kpis7d.inventoryValueCost, 1500);
    assert.equal(kpis7d.inventoryRetailValue, 2500);
    assert.equal(kpis7d.lowStockSkuCount, 1);
    assert.equal(kpis7d.outOfStockSkuCount, 1);
    assert.equal(kpis7d.activeProjectsCount, 1);
    assert.equal(kpis7d.openTasksCount, 1);
    assert.equal(kpis7d.completedTasksCount, 1);

    // Prior 7d had INV-000 ($4000 paid), current 7d has INV-001 ($5000 paid) -> +25.0%
    assert.equal(kpis7d.comparisons.revenue.hasBaseline, true);
    assert.equal(kpis7d.comparisons.revenue.deltaPercent, 25);
  });

  it('handles missing or empty workspace bundles gracefully without NaN or crashes', () => {
    const emptyKpis = computeDashboardKpiMetrics(null, '30d', FIXED_NOW);
    assert.equal(emptyKpis.totalRevenue, 0);
    assert.equal(emptyKpis.totalOrders, 0);
    assert.equal(emptyKpis.totalCustomers, 0);
    assert.equal(emptyKpis.totalLeads, 0);
    assert.equal(emptyKpis.leadConversionRate, null);
    assert.equal(emptyKpis.pendingPaymentsAmount, 0);
    assert.equal(emptyKpis.totalExpenses, 0);
    assert.equal(emptyKpis.inventoryValueCost, 0);
    assert.equal(emptyKpis.activeProjectsCount, 0);
    assert.deepEqual(buildFinancialTrendSeries(null, '30d', FIXED_NOW), []);
    assert.deepEqual(buildLeadStageDistribution(undefined), []);
    assert.deepEqual(buildCustomerGrowthSeries(null), []);
    assert.deepEqual(buildInventoryMovementSummary([]), []);
    assert.deepEqual(buildProjectStatusDistribution(null), []);
  });

  it('builds chart series from real records for financial, lead, customer, inventory, and project charts', () => {
    const bundle = {
      invoices: [
        { status: 'paid', totalAmount: '1500', createdAt: '2026-11-10T10:00:00.000Z' },
      ],
      orders: [
        { status: 'confirmed', totalAmount: '900', createdAt: '2026-11-10T14:00:00.000Z' },
      ],
      expenses: [
        { amount: '400', createdAt: '2026-11-10T16:00:00.000Z' },
      ],
    };

    const finSeries = buildFinancialTrendSeries(bundle, '30d', FIXED_NOW);
    assert.equal(finSeries.length, 1);
    assert.equal(finSeries[0].revenue, 1500);
    assert.equal(finSeries[0].ordersValue, 900);
    assert.equal(finSeries[0].expenses, 400);

    const leadSeries = buildLeadStageDistribution([
      { stage: 'qualified', estimatedValue: '3000' },
      { stage: 'qualified', estimatedValue: '2000' },
      { stage: 'won', estimatedValue: '5000' },
    ]);
    assert.equal(leadSeries.length, 2);
    assert.equal(leadSeries[0].count, 2);
    assert.equal(leadSeries[0].value, 5000);

    const custGrowth = buildCustomerGrowthSeries(
      [
        { createdAt: '2026-10-01T00:00:00.000Z' },
        { createdAt: '2026-11-01T00:00:00.000Z' },
      ],
      'all'
    );
    assert.equal(custGrowth.length, 2);
    assert.equal(custGrowth[1].cumulativeCustomers, 2);

    const invMoves = buildInventoryMovementSummary([
      { type: 'in', quantity: 25 },
      { type: 'out', quantity: -10 },
    ]);
    assert.equal(invMoves.length, 2);
    assert.equal(invMoves[0].totalUnits, 25);
    assert.equal(invMoves[1].totalUnits, 10);

    const projDist = buildProjectStatusDistribution([
      { status: 'active', budget: '12000' },
      { status: 'planning', budget: '8000' },
    ]);
    assert.equal(projDist.length, 2);
  });

  it('enforces RBAC module visibility on Recent Business Activity items', () => {
    const bundle = {
      orders: [
        { id: 1, orderNumber: 'ORD-1', customerName: 'Acme', totalAmount: '500', createdAt: '2026-11-14T10:00:00Z' },
      ],
      payments: [
        { id: 2, paymentNumber: 'PAY-1', method: 'wire', amount: '500', createdAt: '2026-11-14T11:00:00Z' },
      ],
    };

    // Employee cannot access quotations-invoices (payments), but can access sales-orders
    const employeeFeed = buildRecentBusinessActivity(bundle, {
      effectiveRole: 'employee',
      isSuperAdmin: false,
    });
    assert.equal(employeeFeed.some((i) => i.category === 'payment'), false);
    assert.equal(employeeFeed.some((i) => i.category === 'order'), true);

    // Owner can access both
    const ownerFeed = buildRecentBusinessActivity(bundle, {
      effectiveRole: 'owner',
      isSuperAdmin: false,
    });
    assert.equal(ownerFeed.some((i) => i.category === 'payment'), true);
    assert.equal(ownerFeed.some((i) => i.category === 'order'), true);
  });

  it('verifies OverviewDashboard and AnalyticsDashboardView contain zero fabricated demo KPIs', () => {
    const overviewSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/OverviewDashboard.tsx'),
      'utf8'
    );
    const analyticsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AnalyticsDashboardView.tsx'),
      'utf8'
    );

    assert.equal(overviewSrc.includes('SAMPLE_CASHFLOW_SERIES'), false);
    assert.equal(overviewSrc.includes('SAMPLE_INVOICES'), false);
    assert.equal(overviewSrc.includes('89200'), false);
    assert.equal(overviewSrc.includes('148500'), false);
    assert.equal(overviewSrc.includes('KpiCard'), true);

    assert.equal(analyticsSrc.includes('* 0.25'), false);
    assert.equal(analyticsSrc.includes('+12.5% from last period'), false);
    assert.equal(analyticsSrc.includes('buildFinancialTrendSeries'), true);
    assert.equal(analyticsSrc.includes('buildInventoryMovementSummary'), true);
    assert.equal(analyticsSrc.includes('buildProjectStatusDistribution'), true);
  });

  it('verifies Phase UI-3.1 minor audit items are resolved in Feedback.tsx and QuickRecordModal.tsx', () => {
    const feedbackSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ui/Feedback.tsx'),
      'utf8'
    );
    const quickModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/QuickRecordModal.tsx'),
      'utf8'
    );

    assert.equal(
      feedbackSrc.includes('nx-touch-target min-w-[44px] min-h-[44px]'),
      true
    );
    assert.equal(
      quickModalSrc.includes('previousActiveElementRef.current?.focus?.()'),
      true
    );
  });
});
