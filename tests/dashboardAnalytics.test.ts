import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCustomerGrowthSeries,
  buildFinancialTrendSeries,
  buildInventoryMovementSummary,
  buildLeadStageDistribution,
  buildOperationalOverviewSummary,
  buildProjectStatusDistribution,
  buildRecentBusinessActivity,
  computeDashboardKpiMetrics,
  computeInvoiceOutstandingBalance,
  computePeriodComparison,
  computeRecognizedIncomeTotal,
  createAnalyticsRequestGuard,
  extractRecognizedFinancialEventsInBounds,
  filterRecordsByDateWindow,
  INVENTORY_MOVEMENT_LABELS,
  isInvoiceOverdue,
  isRecognizedOperatingExpense,
  isSettledPaymentRecord,
  parseRecordTimestamp,
  PROJECT_STATUS_LABELS,
  resolveAnalyticsErrorViewState,
  resolveDateWindow,
  resolveEndOfDayInTimezoneMs,
  resolveProductUnitCost,
  resolveSafeTimezone,
} from '../src/lib/dashboardAnalytics.ts';
import {
  filterRecordsForOrganization,
  getBusinessPerformanceSummary,
  getOrganizationAnalyticsSummaryBundle,
  getProfitLoss,
  getRevenueStats,
  getUnpaidInvoices,
} from '../src/db/aiTools.ts';

const FIXED_NOW = Date.parse('2026-11-15T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

describe('Phase UI-4, UI-4.2 & UI-4.4: Dashboard & Analytics Data Integrity Suite', () => {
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
    assert.equal(parseRecordTimestamp('2026-02-31'), null);
    assert.equal(
      parseRecordTimestamp('2026-11-10T00:00:00.000Z'),
      Date.parse('2026-11-10T00:00:00.000Z')
    );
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
          amountPaid: '5000.00',
          balanceDue: '0.00',
          createdAt: new Date(FIXED_NOW - 3 * DAY_MS).toISOString(),
        },
        {
          id: 2,
          invoiceNumber: 'INV-002',
          status: 'overdue',
          totalAmount: '2000.00',
          amountPaid: '500.00',
          balanceDue: '1500.00',
          dueDate: '2026-11-01',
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
          isArchived: false,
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
          purchasePrice: '300.00',
          stockQuantity: 5,
          reorderLevel: 10,
          isArchived: false,
        },
        {
          id: 51,
          name: 'Sensor Cable',
          unitPrice: '50.00',
          purchasePrice: '20.00',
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
      expenses: [{ amount: '400', createdAt: '2026-11-10T16:00:00.000Z' }],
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
        {
          id: 1,
          orderNumber: 'ORD-1',
          customerName: 'Acme',
          totalAmount: '500',
          createdAt: '2026-11-14T10:00:00Z',
        },
      ],
      payments: [
        {
          id: 2,
          paymentNumber: 'PAY-1',
          method: 'wire',
          amount: '500',
          createdAt: '2026-11-14T11:00:00Z',
        },
      ],
    };

    const employeeFeed = buildRecentBusinessActivity(bundle, {
      effectiveRole: 'employee',
      isSuperAdmin: false,
    });
    assert.equal(employeeFeed.some((i) => i.category === 'payment'), false);
    assert.equal(employeeFeed.some((i) => i.category === 'order'), true);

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

  describe('Phase UI-4.2 Remediation Regression Tests', () => {
    it('MEDIUM-1: computes inventory cost valuation from purchasePrice primary, purchaseCost legacy, and unitPrice fallback', () => {
      assert.equal(
        resolveProductUnitCost({ purchasePrice: '120.50', unitPrice: '200.00' }),
        120.5
      );
      assert.equal(
        resolveProductUnitCost({ purchasePrice: null, unitPrice: '200.00' }),
        200
      );
      assert.equal(
        resolveProductUnitCost({ purchaseCost: '140.00', unitPrice: '200.00' }),
        140
      );
      assert.equal(
        resolveProductUnitCost({ purchasePrice: '0.00', unitPrice: '180.00' }),
        180
      );
      assert.equal(
        resolveProductUnitCost({ purchasePrice: 'invalid-cost', unitPrice: '95.00' }),
        95
      );
      assert.equal(
        resolveProductUnitCost({ purchasePrice: -50, purchaseCost: -10, unitPrice: '75.00' }),
        75
      );
      assert.equal(
        resolveProductUnitCost({ purchasePrice: 'invalid', unitPrice: 'invalid' }),
        0
      );

      const kpis = computeDashboardKpiMetrics(
        {
          products: [
            {
              id: 1,
              purchasePrice: '100.00',
              unitPrice: '250.00',
              stockQuantity: 10,
              isArchived: false,
            },
            {
              id: 2,
              purchasePrice: '0.00',
              unitPrice: '80.00',
              stockQuantity: 5,
              isArchived: false,
            },
            {
              id: 3,
              purchaseCost: '45.00',
              unitPrice: '90.00',
              stockQuantity: 4,
              isArchived: false,
            },
            {
              id: 4,
              purchasePrice: '500.00',
              unitPrice: '900.00',
              stockQuantity: 10,
              isArchived: true,
            },
          ],
        },
        'all',
        FIXED_NOW
      );
      assert.equal(kpis.inventoryValueCost, 1580);
      assert.equal(kpis.inventoryRetailValue, 3260);
    });

    it('MEDIUM-2: computes pending receivables and overdue counts accurately across all invoice states and due dates', () => {
      const quickRecordInv = {
        id: 101,
        status: 'sent',
        totalAmount: '8400.00',
        amountPaid: '0.00',
        balanceDue: '0.00',
        dueDate: '2026-12-01',
      };
      assert.equal(computeInvoiceOutstandingBalance(quickRecordInv), 8400);
      assert.equal(isInvoiceOverdue(quickRecordInv, FIXED_NOW), false);

      const partialInv = {
        id: 102,
        status: 'partially_paid',
        totalAmount: '5000.00',
        amountPaid: '1800.00',
        balanceDue: '3200.00',
        dueDate: '2026-11-25',
      };
      assert.equal(computeInvoiceOutstandingBalance(partialInv), 3200);

      const staleBalancePartial = {
        id: 103,
        status: 'partially_paid',
        totalAmount: '5000.00',
        amountPaid: '2000.00',
        balanceDue: '5000.00',
      };
      assert.equal(computeInvoiceOutstandingBalance(staleBalancePartial), 3000);

      assert.equal(
        computeInvoiceOutstandingBalance({ status: 'paid', totalAmount: '1000', balanceDue: '1000' }),
        0
      );
      assert.equal(
        computeInvoiceOutstandingBalance({ status: 'cancelled', totalAmount: '1000', balanceDue: '1000' }),
        0
      );
      assert.equal(
        computeInvoiceOutstandingBalance({ status: 'draft', totalAmount: '1000', balanceDue: '1000' }),
        0
      );
      assert.equal(
        isInvoiceOverdue({ status: 'paid', totalAmount: '1000', dueDate: '2020-01-01' }, FIXED_NOW),
        false
      );
      assert.equal(
        isInvoiceOverdue({ status: 'cancelled', totalAmount: '1000', dueDate: '2020-01-01' }, FIXED_NOW),
        false
      );
      assert.equal(
        isInvoiceOverdue({ status: 'draft', totalAmount: '1000', dueDate: '2020-01-01' }, FIXED_NOW),
        false
      );

      assert.equal(
        computeInvoiceOutstandingBalance({ status: 'issued', totalAmount: '950.50' }),
        950.5
      );
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'sent',
          totalAmount: '500.00',
          amountPaid: '700.00',
          balanceDue: '-200.00',
        }),
        0
      );

      const pastDueSent = {
        id: 104,
        status: 'sent',
        totalAmount: '1200.00',
        amountPaid: '0.00',
        balanceDue: '0.00',
        dueDate: '2026-11-01',
      };
      assert.equal(isInvoiceOverdue(pastDueSent, FIXED_NOW), true);

      const futureSent = {
        id: 105,
        status: 'issued',
        totalAmount: '1200.00',
        amountPaid: '0.00',
        balanceDue: '1200.00',
        dueDate: '2026-11-30',
      };
      assert.equal(isInvoiceOverdue(futureSent, FIXED_NOW), false);

      const invalidDueSent = {
        id: 106,
        status: 'sent',
        totalAmount: '1200.00',
        dueDate: 'not-a-valid-date',
      };
      assert.equal(isInvoiceOverdue(invalidDueSent, FIXED_NOW), false);

      const kpis = computeDashboardKpiMetrics(
        {
          invoices: [
            quickRecordInv,
            partialInv,
            pastDueSent,
            { id: 107, status: 'paid', totalAmount: '3000.00', dueDate: '2026-10-01' },
            { id: 108, status: 'cancelled', totalAmount: '4000.00', dueDate: '2026-10-01' },
            { id: 109, status: 'draft', totalAmount: '2500.00', dueDate: '2026-10-01' },
          ],
        },
        'all',
        FIXED_NOW
      );
      assert.equal(kpis.pendingPaymentsAmount, 12800);
      assert.equal(kpis.pendingInvoiceCount, 3);
      assert.equal(kpis.overdueInvoiceCount, 1);
    });

    it('MEDIUM-3: surfaces analytics summary API errors even when bundle is loaded and guards against stale org requests', () => {
      const withBundleErr = resolveAnalyticsErrorViewState({
        summaryError: 'Analytics database timeout',
        hasBundle: true,
      });
      assert.equal(withBundleErr.showErrorBanner, true);
      assert.equal(withBundleErr.showFullPageError, false);
      assert.equal(withBundleErr.preserveBundleMetrics, true);
      assert.equal(withBundleErr.errorMessage, 'Analytics database timeout');

      const withoutBundleErr = resolveAnalyticsErrorViewState({
        summaryError: 'Network error',
        hasBundle: false,
      });
      assert.equal(withoutBundleErr.showErrorBanner, true);
      assert.equal(withoutBundleErr.showFullPageError, true);
      assert.equal(withoutBundleErr.preserveBundleMetrics, false);

      const recovered = resolveAnalyticsErrorViewState({
        summaryError: null,
        hasBundle: true,
      });
      assert.equal(recovered.showErrorBanner, false);
      assert.equal(recovered.showFullPageError, false);
      assert.equal(recovered.errorMessage, null);

      const guard = createAnalyticsRequestGuard();
      const reqOrg1First = guard.beginRequest(1);
      const reqOrg1Retry = guard.beginRequest(1);
      assert.equal(guard.isCurrent(1, reqOrg1First), false);
      assert.equal(guard.isCurrent(1, reqOrg1Retry), true);

      guard.switchOrganization(2);
      assert.equal(guard.isCurrent(1, reqOrg1Retry), false);
      const reqOrg2 = guard.beginRequest(2);
      assert.equal(guard.isCurrent(2, reqOrg2), true);

      // A -> B -> A transition
      guard.switchOrganization(1);
      const reqOrg1Return = guard.beginRequest(1);
      assert.equal(guard.isCurrent(1, reqOrg1Retry), false);
      assert.equal(guard.isCurrent(2, reqOrg2), false);
      assert.equal(guard.isCurrent(1, reqOrg1Return), true);

      const analyticsSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/AnalyticsDashboardView.tsx'),
        'utf8'
      );
      assert.equal(analyticsSrc.includes('errorViewState.showErrorBanner'), true);
      assert.equal(analyticsSrc.includes('Analytics Summary API Error'), true);
    });

    it('LOW-1: excludes archived customers from activeCustomerCount while preserving totalCustomers', () => {
      const kpis = computeDashboardKpiMetrics(
        {
          customers: [
            { id: 1, name: 'Active Co', status: 'active', isArchived: false },
            { id: 2, name: 'Archived Active Co', status: 'active', isArchived: true },
            { id: 3, name: 'Status Archived Co', status: 'archived', isArchived: false },
            { id: 4, name: 'Default Status Co' },
            { id: 5, name: 'Missing isArchived Co', status: 'active' },
          ],
        },
        'all',
        FIXED_NOW
      );
      assert.equal(kpis.totalCustomers, 5);
      assert.equal(kpis.activeCustomerCount, 3);
    });

    it('LOW-2: includes only settled paid income and prevents double-counting invoice-linked income', () => {
      const result = computeRecognizedIncomeTotal(
        {
          invoices: [
            {
              id: 10,
              invoiceNumber: 'INV-2026-100',
              status: 'paid',
              totalAmount: '4000.00',
              createdAt: '2026-11-12T00:00:00Z',
            },
            {
              id: 11,
              invoiceNumber: 'INV-2026-101',
              status: 'sent',
              totalAmount: '1500.00',
              createdAt: '2026-11-12T00:00:00Z',
            },
          ],
          incomes: [
            {
              id: 1,
              incomeNumber: 'INC-1',
              status: 'paid',
              amount: '1200.00',
              referenceNumber: 'CONSULT-01',
              incomeDate: '2026-11-12',
            },
            {
              id: 2,
              incomeNumber: 'INC-2',
              status: 'pending',
              amount: '800.00',
              incomeDate: '2026-11-12',
            },
            {
              id: 3,
              incomeNumber: 'INC-3',
              status: 'overdue',
              amount: '600.00',
              incomeDate: '2026-11-12',
            },
            {
              id: 4,
              incomeNumber: 'INC-4',
              status: 'reversed',
              amount: '900.00',
              incomeDate: '2026-11-12',
            },
            {
              id: 5,
              incomeNumber: 'INC-5',
              status: 'paid',
              amount: '4000.00',
              referenceNumber: 'INV-2026-100',
              incomeDate: '2026-11-12',
            },
            {
              id: 6,
              incomeNumber: 'INC-6',
              status: 'paid',
              amount: '4000.00',
              invoiceId: 10,
              incomeDate: '2026-11-12',
            },
          ],
        },
        '30d',
        FIXED_NOW
      );

      assert.equal(result.settledInvoiceRevenue, 4000);
      assert.equal(result.settledDirectIncome, 1200);
      assert.equal(result.totalRecognizedIncome, 5200);
    });

    it('LOW-3: provides human-readable labels for all inventory movement types and project statuses while preserving raw values', () => {
      const movements = buildInventoryMovementSummary([
        { type: 'in', quantity: 10 },
        { type: 'out', quantity: -4 },
        { type: 'adjustment', quantity: 2 },
        { type: 'transfer', quantity: 8 },
      ]);
      assert.equal(movements.length, 4);
      assert.deepEqual(
        movements.map((m) => ({ type: m.type, label: m.label })),
        [
          { type: 'in', label: INVENTORY_MOVEMENT_LABELS.in },
          { type: 'out', label: INVENTORY_MOVEMENT_LABELS.out },
          { type: 'adjustment', label: INVENTORY_MOVEMENT_LABELS.adjustment },
          { type: 'transfer', label: 'Warehouse Transfers' },
        ]
      );

      const projects = buildProjectStatusDistribution([
        { status: 'planning', budget: '1000' },
        { status: 'active', budget: '2000' },
        { status: 'on_hold', budget: '3000' },
        { status: 'completed', budget: '4000' },
        { status: 'cancelled', budget: '500' },
        { status: 'archived', budget: '1500' },
      ]);
      assert.equal(projects.length, 6);
      assert.deepEqual(
        projects.map((p) => ({ status: p.status, label: p.label })),
        [
          { status: 'planning', label: PROJECT_STATUS_LABELS.planning },
          { status: 'active', label: PROJECT_STATUS_LABELS.active },
          { status: 'on_hold', label: PROJECT_STATUS_LABELS.on_hold },
          { status: 'completed', label: PROJECT_STATUS_LABELS.completed },
          { status: 'cancelled', label: PROJECT_STATUS_LABELS.cancelled },
          { status: 'archived', label: 'Archived' },
        ]
      );
    });
  });

  describe('Phase UI-4.4 Critical Accounting & Receivables Corrections', () => {
    it('MEDIUM-2A: enforces authoritative totalAmount - amountPaid across all 10 receivable edge cases and excludes zero-balance overdue invoices', () => {
      // Case 1: totalAmount 1000, amountPaid 200, balanceDue 0 -> 800
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: 1000,
          amountPaid: 200,
          balanceDue: 0,
        }),
        800
      );

      // Case 2: totalAmount 1000, amountPaid 200, balanceDue 900 -> 800
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: 1000,
          amountPaid: 200,
          balanceDue: 900,
        }),
        800
      );

      // Case 3: totalAmount 1000, amountPaid 200, balanceDue 500 -> 800 (never understates valid totalAmount - amountPaid)
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: 1000,
          amountPaid: 200,
          balanceDue: 500,
        }),
        800
      );

      // Case 4: totalAmount 1000, amountPaid 0, balanceDue 500 -> 1000
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'sent',
          totalAmount: 1000,
          amountPaid: 0,
          balanceDue: 500,
        }),
        1000
      );

      // Case 5: totalAmount 1000, amountPaid 0, balanceDue 1200 -> 1000
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'sent',
          totalAmount: 1000,
          amountPaid: 0,
          balanceDue: 1200,
        }),
        1000
      );

      // Case 6: totalAmount 1000, amountPaid 1000, balanceDue 500 -> 0
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: 1000,
          amountPaid: 1000,
          balanceDue: 500,
        }),
        0
      );

      // Case 7: status 'overdue' with zero outstanding -> not pending and not overdue
      const zeroOutstandingOverdue1 = {
        id: 201,
        status: 'overdue',
        totalAmount: '1000.00',
        amountPaid: '1000.00',
        balanceDue: '0.00',
        dueDate: '2026-10-01',
      };
      const zeroOutstandingOverdue2 = {
        id: 202,
        status: 'overdue',
        totalAmount: '0.00',
        amountPaid: '0.00',
        balanceDue: '0.00',
        dueDate: '2026-10-01',
      };
      assert.equal(computeInvoiceOutstandingBalance(zeroOutstandingOverdue1), 0);
      assert.equal(computeInvoiceOutstandingBalance(zeroOutstandingOverdue2), 0);
      assert.equal(isInvoiceOverdue(zeroOutstandingOverdue1, FIXED_NOW, 'UTC'), false);
      assert.equal(isInvoiceOverdue(zeroOutstandingOverdue2, FIXED_NOW, 'UTC'), false);

      const zeroOverdueKpis = computeDashboardKpiMetrics(
        { invoices: [zeroOutstandingOverdue1, zeroOutstandingOverdue2] },
        'all',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(zeroOverdueKpis.pendingPaymentsAmount, 0);
      assert.equal(zeroOverdueKpis.pendingInvoiceCount, 0);
      assert.equal(zeroOverdueKpis.overdueInvoiceCount, 0);

      // Case 8: Negative, missing, malformed, and non-finite numeric inputs; balanceDue fallback when totalAmount is unavailable/invalid
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'sent',
          totalAmount: 'NaN',
          amountPaid: '-400',
          balanceDue: 'invalid',
        }),
        0
      );
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'sent',
          totalAmount: Infinity,
          amountPaid: 100,
          balanceDue: -50,
        }),
        0
      );
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'sent',
          totalAmount: null,
          balanceDue: '425.75',
        }),
        425.75
      );

      // Case 9: Partially paid invoice with positive outstanding and currency precision
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: '1000.55',
          amountPaid: '300.20',
          balanceDue: '100.00',
        }),
        700.35
      );

      // Case 10: Legacy paidAmount compatibility & canonical amountPaid precedence
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: '1000.00',
          paidAmount: '350.00',
        }),
        650
      );
      assert.equal(
        computeInvoiceOutstandingBalance({
          status: 'partially_paid',
          totalAmount: '1000.00',
          amountPaid: '400.00',
          paidAmount: '150.00',
        }),
        600
      );
    });

    it('MEDIUM-2B: evaluates date-only due dates in the organization IANA timezone (Asia/Kolkata, America/New_York, UTC) with safe fallbacks', () => {
      // 1. Asia/Kolkata (UTC+05:30): 2026-11-15 23:59:59.999 IST == 2026-11-15T18:29:59.999Z
      const kolkataDeadlineMs = resolveEndOfDayInTimezoneMs('2026-11-15', 'Asia/Kolkata');
      assert.equal(kolkataDeadlineMs, Date.parse('2026-11-15T18:29:59.999Z'));

      const invDueNov15 = {
        id: 301,
        status: 'sent',
        totalAmount: '1000.00',
        amountPaid: '0.00',
        dueDate: '2026-11-15',
      };

      // Before local end-of-day in Asia/Kolkata
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-15T18:29:59.998Z'),
          'Asia/Kolkata'
        ),
        false
      );
      // Exactly at local end-of-day in Asia/Kolkata (due through end of day)
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-15T18:29:59.999Z'),
          'Asia/Kolkata'
        ),
        false
      );
      // 1ms after local end-of-day in Asia/Kolkata (2026-11-16 00:00:00.000 IST)
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-15T18:30:00.000Z'),
          'Asia/Kolkata'
        ),
        true
      );

      // 2. America/New_York (UTC-05:00 EST in Nov): 2026-11-15 23:59:59.999 EST == 2026-11-16T04:59:59.999Z
      const nyDeadlineMs = resolveEndOfDayInTimezoneMs('2026-11-15', 'America/New_York');
      assert.equal(nyDeadlineMs, Date.parse('2026-11-16T04:59:59.999Z'));

      // At 2026-11-16T02:00:00.000Z (already Nov 16 in UTC, but 9:00 PM Nov 15 in New York): NOT overdue!
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-16T02:00:00.000Z'),
          'America/New_York'
        ),
        false
      );
      // Exactly at local end-of-day in America/New_York
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-16T04:59:59.999Z'),
          'America/New_York'
        ),
        false
      );
      // 1ms after local end-of-day in America/New_York
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-16T05:00:00.000Z'),
          'America/New_York'
        ),
        true
      );

      // 3. UTC timezone
      assert.equal(
        isInvoiceOverdue(invDueNov15, Date.parse('2026-11-15T23:59:59.999Z'), 'UTC'),
        false
      );
      assert.equal(
        isInvoiceOverdue(invDueNov15, Date.parse('2026-11-16T00:00:00.000Z'), 'UTC'),
        true
      );

      // 4. Invalid timezone safely falls back to UTC
      assert.equal(resolveSafeTimezone('Invalid/Timezone_Name'), 'UTC');
      assert.equal(resolveSafeTimezone(''), 'UTC');
      assert.equal(resolveSafeTimezone(null), 'UTC');
      assert.equal(
        isInvoiceOverdue(
          invDueNov15,
          Date.parse('2026-11-15T20:00:00.000Z'),
          'Invalid/Timezone_Name'
        ),
        false
      );

      // 5. Invalid calendar date (e.g. 2026-02-31) never becomes overdue accidentally
      assert.equal(resolveEndOfDayInTimezoneMs('2026-02-31', 'Asia/Kolkata'), null);
      assert.equal(
        isInvoiceOverdue(
          { status: 'sent', totalAmount: '500', dueDate: '2026-02-31' },
          FIXED_NOW,
          'Asia/Kolkata'
        ),
        false
      );

      // 6. Timestamp with explicit timezone offset
      const offsetDueInv = {
        status: 'sent',
        totalAmount: '500',
        dueDate: '2026-11-15T15:00:00+05:30', // == 2026-11-15T09:30:00.000Z
      };
      assert.equal(
        isInvoiceOverdue(offsetDueInv, Date.parse('2026-11-15T09:30:00.000Z'), 'Asia/Kolkata'),
        false
      );
      assert.equal(
        isInvoiceOverdue(offsetDueInv, Date.parse('2026-11-15T09:30:00.001Z'), 'Asia/Kolkata'),
        true
      );

      // 7. computeDashboardKpiMetrics uses bundle.organization.timezone automatically
      const kpisKolkata = computeDashboardKpiMetrics(
        {
          organization: {
            id: 1,
            name: 'India Org',
            slug: 'india-org',
            industry: 'Tech',
            currency: 'INR',
            timezone: 'Asia/Kolkata',
            tier: 'Growth',
            createdAt: '2026-01-01T00:00:00Z',
          },
          invoices: [invDueNov15],
        },
        'all',
        Date.parse('2026-11-15T19:00:00.000Z') // Past 23:59:59.999 IST, but before 23:59:59.999 UTC
      );
      assert.equal(kpisKolkata.overdueInvoiceCount, 1);

      const kpisNy = computeDashboardKpiMetrics(
        {
          organization: {
            id: 2,
            name: 'NY Org',
            slug: 'ny-org',
            industry: 'Tech',
            currency: 'USD',
            timezone: 'America/New_York',
            tier: 'Growth',
            createdAt: '2026-01-01T00:00:00Z',
          },
          invoices: [invDueNov15],
        },
        'all',
        Date.parse('2026-11-15T19:00:00.000Z')
      );
      assert.equal(kpisNy.overdueInvoiceCount, 0);
    });

    it('LOW-2A: deduplicates direct income only against genuinely settled invoices/payments and preserves income matching unpaid, draft, cancelled, or non-settled IDs', () => {
      const res = computeRecognizedIncomeTotal(
        {
          invoices: [
            {
              id: 10,
              invoiceNumber: 'INV-PAID-10',
              status: 'paid',
              totalAmount: '2000.00',
              amountPaid: '2000.00',
              createdAt: '2026-11-10T10:00:00Z',
            },
            {
              id: 11,
              invoiceNumber: 'INV-UNPAID-11',
              status: 'sent',
              totalAmount: '1500.00',
              amountPaid: '0.00',
              createdAt: '2026-11-10T10:00:00Z',
            },
            {
              id: 12,
              invoiceNumber: 'INV-CANCELLED-12',
              status: 'cancelled',
              totalAmount: '3000.00',
              amountPaid: '0.00',
              createdAt: '2026-11-10T10:00:00Z',
            },
            {
              id: 13,
              invoiceNumber: 'INV-DRAFT-13',
              status: 'draft',
              totalAmount: '1800.00',
              amountPaid: '0.00',
              createdAt: '2026-11-10T10:00:00Z',
            },
          ],
          incomes: [
            // 1. Paid invoice with matching direct-income reference -> deduplicated (not double-counted)
            {
              id: 501,
              incomeNumber: 'INC-501',
              status: 'paid',
              amount: '2000.00',
              referenceNumber: 'INV-PAID-10',
              incomeDate: '2026-11-11',
            },
            // 2. Unpaid invoice with matching direct-income reference -> MUST BE COUNTED (1500)
            {
              id: 502,
              incomeNumber: 'INC-502',
              status: 'paid',
              amount: '1500.00',
              referenceNumber: 'INV-UNPAID-11',
              incomeDate: '2026-11-11',
            },
            // 3. Cancelled invoice with matching direct-income reference -> MUST BE COUNTED (3000)
            {
              id: 503,
              incomeNumber: 'INC-503',
              status: 'paid',
              amount: '3000.00',
              referenceNumber: 'INV-CANCELLED-12',
              incomeDate: '2026-11-11',
            },
            // 4. Draft invoice with matching direct-income reference -> MUST BE COUNTED (1800)
            {
              id: 504,
              incomeNumber: 'INC-504',
              status: 'paid',
              amount: '1800.00',
              referenceNumber: 'INV-DRAFT-13',
              incomeDate: '2026-11-11',
            },
            // 5. Numeric invoiceId that does not identify a settled invoice (999 and unpaid 11) -> MUST BE COUNTED (700 + 400)
            {
              id: 505,
              incomeNumber: 'INC-505',
              status: 'paid',
              amount: '700.00',
              invoiceId: 999,
              incomeDate: '2026-11-11',
            },
            {
              id: 506,
              incomeNumber: 'INC-506',
              status: 'paid',
              amount: '400.00',
              invoiceId: 11, // invoice #11 is unpaid ('sent')
              incomeDate: '2026-11-11',
            },
            // 6. Two distinct legitimate income transactions with similar references -> BOTH COUNTED (600 + 900)
            {
              id: 507,
              incomeNumber: 'INC-507',
              status: 'paid',
              amount: '600.00',
              referenceNumber: 'RET-2026-A',
              incomeDate: '2026-11-12',
            },
            {
              id: 508,
              incomeNumber: 'INC-508',
              status: 'paid',
              amount: '900.00',
              referenceNumber: 'RET-2026-B',
              incomeDate: '2026-11-12',
            },
          ],
        },
        '30d',
        FIXED_NOW
      );

      // Settled invoice revenue = 2000 (from INV-PAID-10)
      assert.equal(res.settledInvoiceRevenue, 2000);
      // Settled direct income = 1500 + 3000 + 1800 + 700 + 400 + 600 + 900 = 8900
      assert.equal(res.settledDirectIncome, 8900);
      assert.equal(res.totalRecognizedIncome, 10900);
    });

    it('LOW-2B: accounts for partial invoice payments, reconciles payment rows with paid/partially_paid invoices without double counting, and filters by date window', () => {
      // 1. Multiple partial payments against a partially_paid invoice + fully paid invoice with its payment rows
      const bundleWithPayments = {
        invoices: [
          {
            id: 20,
            invoiceNumber: 'INV-PARTIAL-20',
            status: 'partially_paid',
            totalAmount: '5000.00',
            amountPaid: '2200.00',
            balanceDue: '2800.00',
            createdAt: '2026-10-01T00:00:00Z', // 45 days before FIXED_NOW
          },
          {
            id: 21,
            invoiceNumber: 'INV-FULL-21',
            status: 'paid',
            totalAmount: '3000.00',
            amountPaid: '3000.00',
            balanceDue: '0.00',
            createdAt: '2026-11-10T00:00:00Z',
          },
        ],
        payments: [
          // First partial payment on INV-PARTIAL-20 occurred 40 days ago (outside 30d window, inside 90d/all)
          {
            id: 901,
            invoiceId: 20,
            amount: '1000.00',
            referenceNumber: 'PAY-20-1',
            paidAt: new Date(FIXED_NOW - 40 * DAY_MS).toISOString(),
          },
          // Second partial payment on INV-PARTIAL-20 occurred 5 days ago (inside 30d window)
          {
            id: 902,
            invoiceId: 20,
            amount: '1200.00',
            referenceNumber: 'PAY-20-2',
            paidAt: new Date(FIXED_NOW - 5 * DAY_MS).toISOString(),
          },
          // Duplicate of payment #902 -> must be ignored
          {
            id: 902,
            invoiceId: 20,
            amount: '1200.00',
            referenceNumber: 'PAY-20-2',
            paidAt: new Date(FIXED_NOW - 5 * DAY_MS).toISOString(),
          },
          // Failed, pending, reversed, and cancelled payments -> must be excluded
          {
            id: 903,
            invoiceId: 20,
            amount: '800.00',
            status: 'failed',
            paidAt: new Date(FIXED_NOW - 3 * DAY_MS).toISOString(),
          },
          {
            id: 904,
            invoiceId: 20,
            amount: '800.00',
            status: 'pending',
            paidAt: new Date(FIXED_NOW - 3 * DAY_MS).toISOString(),
          },
          {
            id: 905,
            invoiceId: 20,
            amount: '800.00',
            status: 'reversed',
            paidAt: new Date(FIXED_NOW - 3 * DAY_MS).toISOString(),
          },
          // Payment rows for fully paid invoice #21 -> must NOT double-count with invoice #21 totalAmount
          {
            id: 906,
            invoiceId: 21,
            amount: '1800.00',
            referenceNumber: 'PAY-21-1',
            paidAt: new Date(FIXED_NOW - 4 * DAY_MS).toISOString(),
          },
          {
            id: 907,
            invoiceId: 21,
            amount: '1200.00',
            referenceNumber: 'PAY-21-2',
            paidAt: new Date(FIXED_NOW - 2 * DAY_MS).toISOString(),
          },
        ],
      };

      // In 30d window: payment #902 (1200) + payments #906 & #907 (3000) = 4200
      const rec30d = computeRecognizedIncomeTotal(bundleWithPayments, '30d', FIXED_NOW);
      assert.equal(rec30d.settledInvoiceRevenue, 4200);
      assert.equal(rec30d.totalRecognizedIncome, 4200);

      // In 'all' window: payment #901 (1000) + payment #902 (1200) + payments #906 & #907 (3000) = 5200
      const recAll = computeRecognizedIncomeTotal(bundleWithPayments, 'all', FIXED_NOW);
      assert.equal(recAll.settledInvoiceRevenue, 5200);
      assert.equal(recAll.totalRecognizedIncome, 5200);

      // 2. Partially paid invoice without separate rows in bundle.payments still recognizes amountPaid
      const headerOnlyPartial = computeRecognizedIncomeTotal(
        {
          invoices: [
            {
              id: 30,
              invoiceNumber: 'INV-30',
              status: 'partially_paid',
              totalAmount: '2500.00',
              amountPaid: '950.00',
              createdAt: new Date(FIXED_NOW - 2 * DAY_MS).toISOString(),
            },
          ],
        },
        '30d',
        FIXED_NOW
      );
      assert.equal(headerOnlyPartial.settledInvoiceRevenue, 950);

      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'failed' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'pending' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'reversed' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'cancelled' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100' }), true);
    });

    it('LOW-2C & Dashboard Consistency: includes only approved, paid, and reimbursed expenses, excludes rejected/pending/overdue expenses, and keeps KPIs and charts consistent', () => {
      // Verify every schema status: pending | approved | paid | overdue | rejected | reimbursed
      assert.equal(isRecognizedOperatingExpense({ amount: '100', status: 'approved' }), true);
      assert.equal(isRecognizedOperatingExpense({ amount: '100', status: 'paid' }), true);
      assert.equal(isRecognizedOperatingExpense({ amount: '100', status: 'reimbursed' }), true);
      assert.equal(isRecognizedOperatingExpense({ amount: '100' }), true); // schema default is 'approved'
      assert.equal(isRecognizedOperatingExpense({ amount: '100', status: 'rejected' }), false);
      assert.equal(isRecognizedOperatingExpense({ amount: '100', status: 'pending' }), false);
      assert.equal(isRecognizedOperatingExpense({ amount: '100', status: 'overdue' }), false);

      const bundle = {
        invoices: [
          {
            id: 1,
            invoiceNumber: 'INV-1',
            status: 'paid',
            totalAmount: '4000.00',
            amountPaid: '4000.00',
            createdAt: '2026-11-10T10:00:00Z',
          },
          {
            id: 2,
            invoiceNumber: 'INV-2',
            status: 'partially_paid',
            totalAmount: '2000.00',
            amountPaid: '750.00',
            createdAt: '2026-11-10T12:00:00Z',
          },
        ],
        incomes: [
          {
            id: 10,
            incomeNumber: 'INC-10',
            status: 'paid',
            amount: '550.00',
            referenceNumber: 'ADVISORY-FEE',
            incomeDate: '2026-11-10',
          },
        ],
        expenses: [
          { id: 1, vendor: 'AWS', amount: '500.00', status: 'approved', incurredAt: '2026-11-10T08:00:00Z' },
          { id: 2, vendor: 'Stripe', amount: '300.00', status: 'paid', incurredAt: '2026-11-10T09:00:00Z' },
          { id: 3, vendor: 'Travel', amount: '200.00', status: 'reimbursed', incurredAt: '2026-11-10T10:00:00Z' },
          { id: 3, vendor: 'Travel', amount: '200.00', status: 'reimbursed', incurredAt: '2026-11-10T10:00:00Z' }, // duplicate ID #3 ignored
          { id: 4, vendor: 'Luxury', amount: '900.00', status: 'rejected', incurredAt: '2026-11-10T11:00:00Z' }, // excluded
          { id: 5, vendor: 'Draft Vendor', amount: '400.00', status: 'pending', incurredAt: '2026-11-10T12:00:00Z' }, // excluded
          { id: 6, vendor: 'Late Vendor', amount: '600.00', status: 'overdue', incurredAt: '2026-11-10T13:00:00Z' }, // excluded
        ],
      };

      const kpis = computeDashboardKpiMetrics(bundle, '30d', FIXED_NOW, 'UTC');
      const rec = computeRecognizedIncomeTotal(bundle, '30d', FIXED_NOW);
      const trend = buildFinancialTrendSeries(bundle, '30d', FIXED_NOW);

      // Revenue: 4000 (paid invoice) + 750 (partial invoice) + 550 (direct income) = 5300
      assert.equal(kpis.settledInvoiceRevenue, 4750);
      assert.equal(kpis.settledDirectIncome, 550);
      assert.equal(kpis.totalRevenue, 5300);
      assert.equal(rec.totalRecognizedIncome, 5300);

      // Expenses: 500 (approved) + 300 (paid) + 200 (reimbursed) = 1000 (3 recognized vouchers)
      assert.equal(kpis.totalExpenses, 1000);
      assert.equal(kpis.expenseVoucherCount, 3);

      // Net margin / Net profit: 5300 - 1000 = 4300
      assert.equal(kpis.netMargin, 4300);

      // Financial trend chart bucket totals match KPI totals
      const trendRevenueSum = trend.reduce((s, b) => s + b.revenue, 0);
      const trendExpenseSum = trend.reduce((s, b) => s + b.expenses, 0);
      assert.equal(trendRevenueSum, kpis.totalRevenue);
      assert.equal(trendExpenseSum, kpis.totalExpenses);
    });
  });

  describe('Phase UI-4.6 Financial Accounting Consistency & Reconciliation Remediation', () => {
    it('LOW-4.5-1: enforces Payment Ledger Authority across Scenarios A through F without unverified header remainders', () => {
      const recentIso = new Date(FIXED_NOW - 2 * DAY_MS).toISOString();

      // Scenario A: Header ₹600, payment ledger ₹400 -> recognize ₹400 (never adds unverified ₹200 remainder)
      const scenarioA = computeDashboardKpiMetrics(
        {
          invoices: [
            {
              id: 101,
              invoiceNumber: 'INV-A',
              status: 'partially_paid',
              totalAmount: '1000.00',
              amountPaid: '600.00',
              createdAt: recentIso,
            },
          ],
          payments: [
            {
              id: 501,
              invoiceId: 101,
              amount: '400.00',
              status: 'paid',
              paidAt: recentIso,
            },
          ],
        },
        '30d',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(scenarioA.settledInvoiceRevenue, 400);
      assert.equal(scenarioA.totalRevenue, 400);

      // Scenario B: Header ₹400, payment ledger ₹600 -> recognize ₹600 (capped at totalAmount ₹1000)
      const scenarioB = computeDashboardKpiMetrics(
        {
          invoices: [
            {
              id: 102,
              invoiceNumber: 'INV-B',
              status: 'partially_paid',
              totalAmount: '1000.00',
              amountPaid: '400.00',
              createdAt: recentIso,
            },
          ],
          payments: [
            {
              id: 502,
              invoiceId: 102,
              amount: '600.00',
              status: 'paid',
              paidAt: recentIso,
            },
          ],
        },
        '30d',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(scenarioB.settledInvoiceRevenue, 600);
      assert.equal(scenarioB.totalRevenue, 600);

      // Scenario C: Header ₹600, no payment rows, status partially_paid -> recognize ₹600 via header fallback
      const scenarioC = computeDashboardKpiMetrics(
        {
          invoices: [
            {
              id: 103,
              invoiceNumber: 'INV-C',
              status: 'partially_paid',
              totalAmount: '1000.00',
              amountPaid: '600.00',
              createdAt: recentIso,
            },
          ],
          payments: [],
        },
        '30d',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(scenarioC.settledInvoiceRevenue, 600);
      assert.equal(scenarioC.totalRevenue, 600);

      // Scenario D: Header ₹1,000, no payment rows, status paid -> recognize ₹1,000 via header fallback
      const scenarioD = computeDashboardKpiMetrics(
        {
          invoices: [
            {
              id: 104,
              invoiceNumber: 'INV-D',
              status: 'paid',
              totalAmount: '1000.00',
              amountPaid: '1000.00',
              createdAt: recentIso,
            },
          ],
          payments: [],
        },
        '30d',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(scenarioD.settledInvoiceRevenue, 1000);
      assert.equal(scenarioD.totalRevenue, 1000);

      // Scenario E: Header ₹1,000, payment ledger ₹250 + ₹350 -> recognize ₹600 (even if status is 'paid')
      const scenarioE = computeDashboardKpiMetrics(
        {
          invoices: [
            {
              id: 105,
              invoiceNumber: 'INV-E',
              status: 'paid',
              totalAmount: '1000.00',
              amountPaid: '1000.00',
              createdAt: recentIso,
            },
          ],
          payments: [
            {
              id: 505,
              invoiceId: 105,
              amount: '250.00',
              referenceNumber: 'PAY-E-1',
              paidAt: recentIso,
            },
            {
              id: 506,
              invoiceId: 105,
              amount: '350.00',
              referenceNumber: 'PAY-E-2',
              paidAt: recentIso,
            },
          ],
        },
        '30d',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(scenarioE.settledInvoiceRevenue, 600);
      assert.equal(scenarioE.totalRevenue, 600);

      // Scenario F: Duplicate payment records (by ID or by signature) do not inflate revenue
      const scenarioF = computeDashboardKpiMetrics(
        {
          invoices: [
            {
              id: 106,
              invoiceNumber: 'INV-F',
              status: 'partially_paid',
              totalAmount: '1000.00',
              amountPaid: '500.00',
              createdAt: recentIso,
            },
          ],
          payments: [
            {
              id: 507,
              invoiceId: 106,
              amount: '500.00',
              referenceNumber: 'PAY-F-1',
              paidAt: recentIso,
            },
            // Exact duplicate payment ID
            {
              id: 507,
              invoiceId: 106,
              amount: '500.00',
              referenceNumber: 'PAY-F-1',
              paidAt: recentIso,
            },
            // Different ID, identical signature (same invoice, reference, amount, timestamp)
            {
              id: 508,
              invoiceId: 106,
              amount: '500.00',
              referenceNumber: 'PAY-F-1',
              paidAt: recentIso,
            },
          ],
        },
        '30d',
        FIXED_NOW,
        'UTC'
      );
      assert.equal(scenarioF.settledInvoiceRevenue, 500);
      assert.equal(scenarioF.totalRevenue, 500);
    });

    it('LOW-4.5-2: unifies KPI and Financial Trend Series onto extractRecognizedFinancialEventsInBounds across 7d, 30d, 90d, and all', () => {
      const day2Ago = new Date(FIXED_NOW - 2 * DAY_MS).toISOString();
      const day5Ago = new Date(FIXED_NOW - 5 * DAY_MS).toISOString();
      const day20Ago = new Date(FIXED_NOW - 20 * DAY_MS).toISOString();
      const day60Ago = new Date(FIXED_NOW - 60 * DAY_MS).toISOString();

      const complexBundle = {
        invoices: [
          // 1. Duplicate invoice rows (same ID and same invoiceNumber)
          {
            id: 201,
            invoiceNumber: 'INV-201',
            status: 'paid',
            totalAmount: '1000.00',
            amountPaid: '1000.00',
            createdAt: day2Ago,
          },
          {
            id: 201,
            invoiceNumber: 'INV-201',
            status: 'paid',
            totalAmount: '1000.00',
            amountPaid: '1000.00',
            createdAt: day2Ago,
          },
          {
            id: 999,
            invoiceNumber: 'INV-201', // duplicate invoiceNumber with different ID
            status: 'paid',
            totalAmount: '1000.00',
            amountPaid: '1000.00',
            createdAt: day2Ago,
          },
          // 2. Invoice with payments exceeding invoice total & duplicate payment IDs/signatures
          {
            id: 202,
            invoiceNumber: 'INV-202',
            status: 'paid',
            totalAmount: '800.00',
            amountPaid: '800.00',
            createdAt: day5Ago,
          },
          // 3. Invoice with multiple partial payments across different windows (60d ago and 5d ago) + header mismatch
          {
            id: 203,
            invoiceNumber: 'INV-203',
            status: 'partially_paid',
            totalAmount: '2000.00',
            amountPaid: '1500.00', // header says 1500, but ledger has 400 (60d ago) + 600 (5d ago) = 1000
            createdAt: day60Ago,
          },
          // 4. Header-only paid invoice in 30d window (20d ago)
          {
            id: 204,
            invoiceNumber: 'INV-204',
            status: 'paid',
            totalAmount: '1200.00',
            amountPaid: '1200.00',
            createdAt: day20Ago,
          },
        ],
        payments: [
          // Duplicate payment IDs on INV-202
          {
            id: 601,
            invoiceId: 202,
            amount: '500.00',
            referenceNumber: 'REF-202-A',
            paidAt: day5Ago,
          },
          {
            id: 601,
            invoiceId: 202,
            amount: '500.00',
            referenceNumber: 'REF-202-A',
            paidAt: day5Ago,
          },
          // Duplicate payment signature on INV-202
          {
            id: 602,
            invoiceId: 202,
            amount: '500.00',
            referenceNumber: 'REF-202-A',
            paidAt: day5Ago,
          },
          // Second payment on INV-202 that pushes raw sum (500 + 500 = 1000) above invoice totalAmount (800) -> capped to 300
          {
            id: 603,
            invoiceId: 202,
            amount: '500.00',
            referenceNumber: 'REF-202-B',
            paidAt: day2Ago,
          },
          // Partial payments on INV-203 across windows
          {
            id: 604,
            invoiceId: 203,
            amount: '400.00',
            referenceNumber: 'REF-203-OLD',
            paidAt: day60Ago,
          },
          {
            id: 605,
            invoiceId: 203,
            amount: '600.00',
            referenceNumber: 'REF-203-RECENT',
            paidAt: day5Ago,
          },
        ],
        incomes: [
          {
            id: 701,
            incomeNumber: 'INC-701',
            status: 'paid',
            amount: '350.00',
            referenceNumber: 'STANDALONE-INC',
            createdAt: day2Ago,
          },
          // Duplicate direct income pointing to settled payment reference REF-203-RECENT -> excluded
          {
            id: 702,
            incomeNumber: 'INC-702',
            status: 'paid',
            amount: '600.00',
            referenceNumber: 'REF-203-RECENT',
            createdAt: day5Ago,
          },
        ],
        expenses: [
          { id: 801, vendor: 'Cloud', amount: '250.00', status: 'approved', incurredAt: day2Ago },
          { id: 802, vendor: 'Ops', amount: '150.00', status: 'paid', incurredAt: day20Ago },
          { id: 803, vendor: 'Archive', amount: '100.00', status: 'reimbursed', incurredAt: day60Ago },
          { id: 804, vendor: 'Rejected', amount: '999.00', status: 'rejected', incurredAt: day2Ago },
        ],
      };

      // Verify exact reconciliation between KPIs and Financial Trend Series across all 4 ranges
      for (const range of ['7d', '30d', '90d', 'all'] as const) {
        const kpis = computeDashboardKpiMetrics(complexBundle, range, FIXED_NOW, 'UTC');
        const trend = buildFinancialTrendSeries(complexBundle, range, FIXED_NOW);
        const win = resolveDateWindow(range, FIXED_NOW);
        const extracted = extractRecognizedFinancialEventsInBounds(
          complexBundle,
          win.startMs,
          win.endMs,
          true
        );

        const trendRevenueSum = Math.round(trend.reduce((s, b) => s + b.revenue, 0) * 100) / 100;
        const trendExpenseSum = Math.round(trend.reduce((s, b) => s + b.expenses, 0) * 100) / 100;
        const trendNetSum = Math.round(trend.reduce((s, b) => s + (b.revenue - b.expenses), 0) * 100) / 100;

        assert.equal(
          trendRevenueSum,
          kpis.totalRevenue,
          `Trend revenue sum (${trendRevenueSum}) must equal KPI totalRevenue (${kpis.totalRevenue}) for range=${range}`
        );
        assert.equal(
          trendExpenseSum,
          kpis.totalExpenses,
          `Trend expense sum (${trendExpenseSum}) must equal KPI totalExpenses (${kpis.totalExpenses}) for range=${range}`
        );
        assert.equal(
          trendNetSum,
          kpis.netMargin,
          `Trend net sum (${trendNetSum}) must equal KPI netMargin (${kpis.netMargin}) for range=${range}`
        );
        assert.equal(extracted.totalRecognizedIncome, kpis.totalRevenue);
        assert.equal(extracted.totalExpenses, kpis.totalExpenses);
      }

      // Verify specific expected totals:
      // 7d: INV-201 (1000) + INV-202 capped (500 + 300 = 800) + INV-203 recent payment (600) + INC-701 (350) = 2750
      const kpi7d = computeDashboardKpiMetrics(complexBundle, '7d', FIXED_NOW, 'UTC');
      assert.equal(kpi7d.settledInvoiceRevenue, 2400);
      assert.equal(kpi7d.settledDirectIncome, 350);
      assert.equal(kpi7d.totalRevenue, 2750);
      assert.equal(kpi7d.totalExpenses, 250);
      assert.equal(kpi7d.netMargin, 2500);

      // 30d: 7d (2750) + INV-204 (1200) = 3950 revenue; 250 + 150 = 400 expenses
      const kpi30d = computeDashboardKpiMetrics(complexBundle, '30d', FIXED_NOW, 'UTC');
      assert.equal(kpi30d.totalRevenue, 3950);
      assert.equal(kpi30d.totalExpenses, 400);
      assert.equal(kpi30d.netMargin, 3550);

      // 90d & all: 30d (3950) + INV-203 old payment (400) = 4350 revenue; 400 + 100 = 500 expenses
      const kpi90d = computeDashboardKpiMetrics(complexBundle, '90d', FIXED_NOW, 'UTC');
      assert.equal(kpi90d.totalRevenue, 4350);
      assert.equal(kpi90d.totalExpenses, 500);
      assert.equal(kpi90d.netMargin, 3850);
    });

    it('LOW-4.5-3: excludes refunded, partially_refunded, refund, unpaid, disputed, chargeback, and unknown payment statuses (fail-closed)', () => {
      // Required explicit exclusions
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'refunded' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'REFUNDED' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'partially_refunded' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'refund' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'pending' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'failed' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'reversed' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'cancelled' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'unpaid' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'disputed' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'chargeback' }), false);

      // Unknown non-empty status string fails closed
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'unknown_custom_state' }), false);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'on_hold' }), false);

      // Valid settled payment statuses and standard PostgreSQL rows (undefined/null/empty status)
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'paid' }), true);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'settled' }), true);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'completed' }), true);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: 'succeeded' }), true);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: '' }), true);
      assert.equal(isSettledPaymentRecord({ amount: '100', status: undefined }), true);

      // Verify refunded payments never inflate KPI or chart revenue
      const recentIso = new Date(FIXED_NOW - 2 * DAY_MS).toISOString();
      const bundle = {
        invoices: [
          {
            id: 301,
            invoiceNumber: 'INV-301',
            status: 'partially_paid',
            totalAmount: '1000.00',
            amountPaid: '400.00',
            createdAt: recentIso,
          },
        ],
        payments: [
          { id: 910, invoiceId: 301, amount: '400.00', status: 'paid', paidAt: recentIso },
          { id: 911, invoiceId: 301, amount: '300.00', status: 'refunded', paidAt: recentIso },
          { id: 912, invoiceId: 301, amount: '200.00', status: 'partially_refunded', paidAt: recentIso },
          { id: 913, invoiceId: 301, amount: '150.00', status: 'refund', paidAt: recentIso },
          { id: 914, invoiceId: 301, amount: '100.00', status: 'mystery_status', paidAt: recentIso },
        ],
      };

      const kpis = computeDashboardKpiMetrics(bundle, '30d', FIXED_NOW, 'UTC');
      assert.equal(kpis.settledInvoiceRevenue, 400);
      assert.equal(kpis.totalRevenue, 400);
    });

    it('LOW-4.5-4: aligns backend AI financial tools (getRevenueStats, getProfitLoss, getUnpaidInvoices, getBusinessPerformanceSummary) with dashboard accounting and enforces multi-tenant isolation', async () => {
      const recentIso = '2026-11-10T10:00:00.000Z';
      const oldIso = '2026-09-15T10:00:00.000Z';

      // Multi-organization dataset containing Org 101 and Org 202 records
      const sharedDataset = {
        invoices: [
          // Org 101: Fully paid invoice (header-only)
          {
            id: 1,
            organizationId: 101,
            invoiceNumber: 'INV-101-1',
            status: 'paid',
            totalAmount: '2000.00',
            amountPaid: '2000.00',
            balanceDue: '0.00',
            createdAt: recentIso,
          },
          // Org 101: Partially paid invoice with multiple partial payments + duplicate + refunded payment + stale balanceDue
          {
            id: 2,
            organizationId: 101,
            invoiceNumber: 'INV-101-2',
            status: 'partially_paid',
            totalAmount: '1500.00',
            amountPaid: '900.00',
            balanceDue: '1500.00', // stale balanceDue -> authoritative outstanding is 1500 - 900 = 600
            dueDate: '2026-11-01', // overdue relative to FIXED_NOW (2026-11-15)
            createdAt: oldIso,
          },
          // Org 101: Sent (unpaid) invoice not yet due
          {
            id: 3,
            organizationId: 101,
            invoiceNumber: 'INV-101-3',
            status: 'sent',
            totalAmount: '500.00',
            amountPaid: '0.00',
            balanceDue: '500.00',
            dueDate: '2026-11-25',
            createdAt: recentIso,
          },
          // Org 101: Cancelled & Draft invoices -> excluded from revenue and receivables
          {
            id: 4,
            organizationId: 101,
            invoiceNumber: 'INV-101-CANCELLED',
            status: 'cancelled',
            totalAmount: '5000.00',
            amountPaid: '0.00',
            balanceDue: '5000.00',
            dueDate: '2026-11-01',
            createdAt: recentIso,
          },
          {
            id: 5,
            organizationId: 101,
            invoiceNumber: 'INV-101-DRAFT',
            status: 'draft',
            totalAmount: '3000.00',
            amountPaid: '0.00',
            balanceDue: '3000.00',
            dueDate: '2026-11-01',
            createdAt: recentIso,
          },
          // Org 202: Foreign tenant paid and unpaid invoices (MUST NEVER leak into Org 101)
          {
            id: 90,
            organizationId: 202,
            invoiceNumber: 'INV-202-FOREIGN',
            status: 'paid',
            totalAmount: '99000.00',
            amountPaid: '99000.00',
            balanceDue: '0.00',
            createdAt: recentIso,
          },
          {
            id: 91,
            organizationId: 202,
            invoiceNumber: 'INV-202-UNPAID',
            status: 'overdue',
            totalAmount: '44000.00',
            amountPaid: '0.00',
            balanceDue: '44000.00',
            dueDate: '2026-10-01',
            createdAt: recentIso,
          },
        ],
        payments: [
          // Org 101: Two partial payments for INV-101-2 (400 in Sept, 500 in Nov)
          {
            id: 11,
            organizationId: 101,
            invoiceId: 2,
            amount: '400.00',
            status: 'paid',
            referenceNumber: 'PAY-101-2A',
            paidAt: oldIso,
          },
          {
            id: 12,
            organizationId: 101,
            invoiceId: 2,
            amount: '500.00',
            status: 'paid',
            referenceNumber: 'PAY-101-2B',
            paidAt: recentIso,
          },
          // Duplicate of payment #12 -> ignored
          {
            id: 12,
            organizationId: 101,
            invoiceId: 2,
            amount: '500.00',
            status: 'paid',
            referenceNumber: 'PAY-101-2B',
            paidAt: recentIso,
          },
          // Refunded payment on INV-101-2 -> ignored
          {
            id: 13,
            organizationId: 101,
            invoiceId: 2,
            amount: '300.00',
            status: 'refunded',
            referenceNumber: 'PAY-101-REFUND',
            paidAt: recentIso,
          },
          // Pending payment on INV-101-2 -> ignored
          {
            id: 14,
            organizationId: 101,
            invoiceId: 2,
            amount: '200.00',
            status: 'pending',
            referenceNumber: 'PAY-101-PENDING',
            paidAt: recentIso,
          },
          // Org 202 foreign payment -> ignored for Org 101
          {
            id: 99,
            organizationId: 202,
            invoiceId: 90,
            amount: '99000.00',
            status: 'paid',
            referenceNumber: 'PAY-202-FOREIGN',
            paidAt: recentIso,
          },
        ],
        incomes: [
          // Org 101: Paid direct income -> included (300)
          {
            id: 21,
            organizationId: 101,
            incomeNumber: 'INC-101-PAID',
            status: 'paid',
            amount: '300.00',
            referenceNumber: 'CONSULTING-101',
            incomeDate: '2026-11-10',
            createdAt: recentIso,
          },
          // Org 101: Pending direct income -> excluded
          {
            id: 22,
            organizationId: 101,
            incomeNumber: 'INC-101-PENDING',
            status: 'pending',
            amount: '700.00',
            referenceNumber: 'PENDING-INC',
            incomeDate: '2026-11-10',
            createdAt: recentIso,
          },
          // Org 101: Reversed direct income -> excluded
          {
            id: 23,
            organizationId: 101,
            incomeNumber: 'INC-101-REVERSED',
            status: 'reversed',
            amount: '800.00',
            referenceNumber: 'REV-INC',
            incomeDate: '2026-11-10',
            createdAt: recentIso,
          },
          // Org 202: Foreign paid direct income -> excluded from Org 101
          {
            id: 92,
            organizationId: 202,
            incomeNumber: 'INC-202-FOREIGN',
            status: 'paid',
            amount: '55000.00',
            referenceNumber: 'FOREIGN-INC',
            incomeDate: '2026-11-10',
            createdAt: recentIso,
          },
        ],
        expenses: [
          // Org 101: Approved (400), Paid (250), Reimbursed (150) -> included (800 total)
          {
            id: 31,
            organizationId: 101,
            vendor: 'AWS',
            amount: '400.00',
            status: 'approved',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
          {
            id: 32,
            organizationId: 101,
            vendor: 'Payroll',
            amount: '250.00',
            status: 'paid',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
          {
            id: 33,
            organizationId: 101,
            vendor: 'Travel',
            amount: '150.00',
            status: 'reimbursed',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
          // Org 101: Rejected (900), Pending (500), Overdue (350) -> excluded
          {
            id: 34,
            organizationId: 101,
            vendor: 'Rejected Corp',
            amount: '900.00',
            status: 'rejected',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
          {
            id: 35,
            organizationId: 101,
            vendor: 'Pending Corp',
            amount: '500.00',
            status: 'pending',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
          {
            id: 36,
            organizationId: 101,
            vendor: 'Overdue Corp',
            amount: '350.00',
            status: 'overdue',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
          // Org 202: Foreign approved expense -> excluded from Org 101
          {
            id: 93,
            organizationId: 202,
            vendor: 'Foreign Vendor',
            amount: '77000.00',
            status: 'approved',
            incurredAt: recentIso,
            createdAt: recentIso,
          },
        ],
        customers: [
          { id: 1, organizationId: 101, name: 'Acme', status: 'active' },
          { id: 2, organizationId: 202, name: 'Foreign Cust', status: 'active' },
        ],
        leads: [
          { id: 1, organizationId: 101, name: 'Lead A', stage: 'qualified' },
          { id: 2, organizationId: 101, name: 'Lead Won', stage: 'won' },
          { id: 3, organizationId: 202, name: 'Foreign Lead', stage: 'qualified' },
        ],
        products: [
          { id: 1, organizationId: 101, name: 'SKU-1', stockQuantity: 3, reorderLevel: 10 },
          { id: 2, organizationId: 202, name: 'Foreign SKU', stockQuantity: 0, reorderLevel: 10 },
        ],
        tasks: [
          { id: 1, organizationId: 101, title: 'Task 1', status: 'todo' },
          { id: 2, organizationId: 101, title: 'Task 2', status: 'done' },
          { id: 3, organizationId: 202, title: 'Foreign Task', status: 'todo' },
        ],
      };

      const toolOptions = {
        dataset: sharedDataset,
        nowMs: FIXED_NOW,
        timezone: 'UTC',
      };

      // 1. All-time AI tools for Org 101 vs Dashboard KPIs for Org 101
      const org101Bundle = {
        invoices: sharedDataset.invoices.filter((r) => r.organizationId === 101),
        payments: sharedDataset.payments.filter((r) => r.organizationId === 101),
        incomes: sharedDataset.incomes.filter((r) => r.organizationId === 101),
        expenses: sharedDataset.expenses.filter((r) => r.organizationId === 101),
        customers: sharedDataset.customers.filter((r) => r.organizationId === 101),
        leads: sharedDataset.leads.filter((r) => r.organizationId === 101),
        products: sharedDataset.products.filter((r) => r.organizationId === 101),
        tasks: sharedDataset.tasks.filter((r) => r.organizationId === 101),
      };

      const dashboardAllKpis = computeDashboardKpiMetrics(org101Bundle, 'all', FIXED_NOW, 'UTC');
      const revStatsAll = await getRevenueStats(101, undefined, undefined, toolOptions);
      const pnlAll = await getProfitLoss(101, undefined, undefined, toolOptions);
      const unpaid101 = await getUnpaidInvoices(101, toolOptions);
      const perf101 = await getBusinessPerformanceSummary(101, toolOptions);

      // Expected all-time Org 101 revenue:
      // INV-101-1 (2000) + INV-101-2 payments (400 + 500 = 900) + INC-101-PAID (300) = 3200
      assert.equal(revStatsAll.settledInvoiceRevenue, 2900);
      assert.equal(revStatsAll.paidRevenue, 2900);
      assert.equal(revStatsAll.settledDirectIncome, 300);
      assert.equal(revStatsAll.totalRevenue, 3200);
      assert.equal(revStatsAll.invoiceCount, 3); // INV-101-1, INV-101-2, INV-101-3 (excludes cancelled & draft)
      assert.equal(revStatsAll.paidInvoiceCount, 1);
      assert.equal(revStatsAll.partiallyPaidInvoiceCount, 1);
      assert.equal(revStatsAll.pendingInvoiceCount, 2);
      assert.equal(revStatsAll.overdueInvoiceCount, 1);
      assert.equal(revStatsAll.pendingReceivables, 1100);

      // Expected all-time Org 101 expenses: 400 (approved) + 250 (paid) + 150 (reimbursed) = 800
      assert.equal(pnlAll.income, 3200);
      assert.equal(pnlAll.settledInvoiceRevenue, 2900);
      assert.equal(pnlAll.settledDirectIncome, 300);
      assert.equal(pnlAll.expenses, 800);
      assert.equal(pnlAll.netProfit, 2400);
      assert.equal(pnlAll.expenseVoucherCount, 3);

      // Expected Org 101 unpaid receivables: INV-101-2 (600, overdue) + INV-101-3 (500, not overdue) = 1100
      const unpaid101Total = unpaid101.reduce((sum, inv) => sum + inv.outstandingBalance, 0);
      const unpaid101OverdueCount = unpaid101.filter((inv) => inv.isOverdue).length;
      assert.equal(unpaid101.length, 2);
      assert.equal(unpaid101OverdueCount, 1);
      assert.equal(unpaid101Total, 1100);

      // Exact reconciliation between Dashboard KPIs and AI Financial Tools
      assert.equal(revStatsAll.totalRevenue, dashboardAllKpis.totalRevenue);
      assert.equal(pnlAll.income, dashboardAllKpis.totalRevenue);
      assert.equal(pnlAll.expenses, dashboardAllKpis.totalExpenses);
      assert.equal(pnlAll.netProfit, dashboardAllKpis.netMargin);
      assert.equal(revStatsAll.pendingReceivables, dashboardAllKpis.pendingPaymentsAmount);
      assert.equal(unpaid101Total, dashboardAllKpis.pendingPaymentsAmount);
      assert.equal(unpaid101OverdueCount, dashboardAllKpis.overdueInvoiceCount);
      assert.equal(perf101.totalRevenue, dashboardAllKpis.totalRevenue);
      assert.equal(perf101.paidRevenue, dashboardAllKpis.settledInvoiceRevenue);
      assert.equal(perf101.pendingReceivables, dashboardAllKpis.pendingPaymentsAmount);
      assert.equal(perf101.activeLeads, 2);
      assert.equal(perf101.lowStockAlerts, 1);
      assert.equal(perf101.pendingTasks, 1);

      // 2. Date-window filtering on AI tools (Nov 2026 only: excludes Sept 400 partial payment)
      const revNov = await getRevenueStats(101, '2026-11-01', '2026-11-15', toolOptions);
      const pnlNov = await getProfitLoss(101, '2026-11-01', '2026-11-15', toolOptions);
      // In Nov 2026: INV-101-1 (2000) + INV-101-2 Nov payment (500) + INC-101-PAID (300) = 2800
      assert.equal(revNov.settledInvoiceRevenue, 2500);
      assert.equal(revNov.settledDirectIncome, 300);
      assert.equal(revNov.totalRevenue, 2800);
      assert.equal(pnlNov.income, 2800);
      assert.equal(pnlNov.expenses, 800);
      assert.equal(pnlNov.netProfit, 2000);

      // 3. Multi-organization isolation check for Org 202
      const revOrg202 = await getRevenueStats(202, undefined, undefined, toolOptions);
      const unpaidOrg202 = await getUnpaidInvoices(202, toolOptions);
      assert.equal(revOrg202.settledInvoiceRevenue, 99000);
      assert.equal(revOrg202.settledDirectIncome, 55000);
      assert.equal(revOrg202.totalRevenue, 154000);
      assert.equal(revOrg202.pendingReceivables, 44000);
      assert.equal(unpaidOrg202.length, 1);
      assert.equal(unpaidOrg202[0].outstandingBalance, 44000);
      assert.equal(unpaidOrg202[0].isOverdue, true);

      // 4. Empty dataset handling (Org 999 with zero records)
      const emptyRev = await getRevenueStats(999, undefined, undefined, toolOptions);
      const emptyPnl = await getProfitLoss(999, undefined, undefined, toolOptions);
      const emptyUnpaid = await getUnpaidInvoices(999, toolOptions);
      assert.equal(emptyRev.totalRevenue, 0);
      assert.equal(emptyPnl.income, 0);
      assert.equal(emptyPnl.expenses, 0);
      assert.equal(emptyPnl.netProfit, 0);
      assert.equal(emptyUnpaid.length, 0);
    });
  });

  describe('Phase UI-4.8: Final Financial Data Hardening & Query Efficiency', () => {
    it('F-1: filterRecordsForOrganization fails closed on missing, null, invalid, non-object, and foreign organizationId values', async () => {
      // Throws on invalid requested organizationId
      for (const badOrgId of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.throws(() => filterRecordsForOrganization([{ id: 1, organizationId: 1 }], badOrgId), {
          message: /Invalid organizationId/,
        });
      }

      // Handles empty / null / undefined arrays gracefully
      assert.deepEqual(filterRecordsForOrganization([], 101), []);
      assert.deepEqual(filterRecordsForOrganization(null, 101), []);
      assert.deepEqual(filterRecordsForOrganization(undefined, 101), []);

      const mixedRecords: any[] = [
        { id: 1, organizationId: 101, label: 'valid-number' },
        { id: 2, organizationId: '101', label: 'valid-numeric-string' },
        { id: 3, organizationId: 202, label: 'foreign-org' },
        { id: 4, label: 'missing-orgId' },
        { id: 5, organizationId: null, label: 'null-orgId' },
        { id: 6, organizationId: undefined, label: 'undefined-orgId' },
        { id: 7, organizationId: '', label: 'empty-string-orgId' },
        { id: 8, organizationId: '   ', label: 'blank-string-orgId' },
        { id: 9, organizationId: 0, label: 'zero-orgId' },
        { id: 10, organizationId: -101, label: 'negative-orgId' },
        { id: 11, organizationId: 101.5, label: 'float-orgId' },
        { id: 12, organizationId: 'abc', label: 'nan-string-orgId' },
        { id: 13, organizationId: true, label: 'boolean-orgId' },
        { id: 14, organizationId: Number.NaN, label: 'nan-orgId' },
        { id: 15, organizationId: Number.POSITIVE_INFINITY, label: 'inf-orgId' },
        null,
        undefined,
        'not-an-object',
      ];

      const filtered101 = filterRecordsForOrganization(mixedRecords, 101);
      assert.deepEqual(
        filtered101.map((r) => r.id),
        [1, 2]
      );

      const filtered202 = filterRecordsForOrganization(mixedRecords, 202);
      assert.deepEqual(
        filtered202.map((r) => r.id),
        [3]
      );

      // End-to-end verification in AI financial tools: untagged / null / foreign records MUST NOT leak into Org 101
      const contaminatedDataset = {
        organization: { id: 101, timezone: 'UTC' },
        invoices: [
          {
            id: 1,
            organizationId: 101,
            invoiceNumber: 'INV-101-SAFE',
            status: 'paid',
            totalAmount: '500.00',
            amountPaid: '500.00',
            balanceDue: '0.00',
            createdAt: '2026-11-10T10:00:00.000Z',
          },
          {
            id: 2,
            // missing organizationId -> MUST be rejected
            invoiceNumber: 'INV-MISSING-ORG',
            status: 'paid',
            totalAmount: '9000.00',
            amountPaid: '9000.00',
            balanceDue: '0.00',
            createdAt: '2026-11-10T10:00:00.000Z',
          },
          {
            id: 3,
            organizationId: null,
            invoiceNumber: 'INV-NULL-ORG',
            status: 'sent',
            totalAmount: '7000.00',
            amountPaid: '0.00',
            balanceDue: '7000.00',
            dueDate: '2026-11-01',
            createdAt: '2026-11-10T10:00:00.000Z',
          },
          {
            id: 4,
            organizationId: 202,
            invoiceNumber: 'INV-202-FOREIGN',
            status: 'paid',
            totalAmount: '8000.00',
            amountPaid: '8000.00',
            balanceDue: '0.00',
            createdAt: '2026-11-10T10:00:00.000Z',
          },
        ],
        payments: [
          {
            id: 11,
            // missing organizationId -> MUST be rejected
            invoiceId: 1,
            amount: '9999.00',
            status: 'paid',
            paidAt: '2026-11-10T10:00:00.000Z',
          },
        ],
        incomes: [
          {
            id: 21,
            organizationId: null,
            incomeNumber: 'INC-NULL',
            status: 'paid',
            amount: '4444.00',
            incomeDate: '2026-11-10',
          },
        ],
        expenses: [
          {
            id: 31,
            // missing organizationId -> MUST be rejected
            amount: '3333.00',
            status: 'approved',
            incurredAt: '2026-11-10T10:00:00.000Z',
          },
        ],
        leads: [{ id: 41 }, { id: 42, organizationId: 101 }],
        tasks: [{ id: 51, status: 'todo' }, { id: 52, organizationId: 101, status: 'todo' }],
        products: [
          { id: 61, stockQuantity: 0, reorderLevel: 5 },
          { id: 62, organizationId: 101, stockQuantity: 1, reorderLevel: 5 },
        ],
      };

      const bundle = await getOrganizationAnalyticsSummaryBundle(101, {
        dataset: contaminatedDataset,
        nowMs: FIXED_NOW,
      });
      assert.equal(bundle.revenue.totalRevenue, 500);
      assert.equal(bundle.revenue.pendingReceivables, 0);
      assert.equal(bundle.profitLoss.income, 500);
      assert.equal(bundle.profitLoss.expenses, 0);
      assert.equal(bundle.profitLoss.netProfit, 500);
      assert.equal(bundle.summary.activeLeads, 1);
      assert.equal(bundle.summary.pendingTasks, 1);
      assert.equal(bundle.summary.lowStockAlerts, 1);

      const unpaid = await getUnpaidInvoices(101, {
        dataset: contaminatedDataset,
        nowMs: FIXED_NOW,
      });
      assert.equal(unpaid.length, 0);
    });

    it('F-2: selective table loading minimizes queries and getOrganizationAnalyticsSummaryBundle loads once per request without cross-org interference', async () => {
      const recentIso = '2026-11-10T10:00:00.000Z';

      const makeLoaders = (
        counts: Record<string, number>,
        delayByOrg: Record<number, number> = {}
      ) => {
        const bump = (key: string) => {
          counts[key] = (counts[key] ?? 0) + 1;
        };
        const waitOrg = async (orgId: number) => {
          const ms = delayByOrg[orgId] ?? 0;
          if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
        };

        return {
          loadOrganization: async (orgId: number) => {
            await waitOrg(orgId);
            return { id: orgId, timezone: orgId === 101 ? 'UTC' : 'America/New_York' };
          },
          loadInvoices: async (orgId: number) => {
            await waitOrg(orgId);
            if (orgId === 101) {
              return [
                {
                  id: 1,
                  organizationId: 101,
                  invoiceNumber: 'INV-101',
                  status: 'paid',
                  totalAmount: '1200.00',
                  amountPaid: '1200.00',
                  balanceDue: '0.00',
                  createdAt: recentIso,
                },
                {
                  id: 2,
                  organizationId: 101,
                  invoiceNumber: 'INV-101-OPEN',
                  status: 'sent',
                  totalAmount: '300.00',
                  amountPaid: '0.00',
                  balanceDue: '300.00',
                  dueDate: '2026-11-01',
                  createdAt: recentIso,
                },
                // Inject foreign row from simulated loader to verify defense-in-depth
                {
                  id: 999,
                  organizationId: 202,
                  invoiceNumber: 'INV-LEAK',
                  status: 'paid',
                  totalAmount: '88000.00',
                  amountPaid: '88000.00',
                  balanceDue: '0.00',
                  createdAt: recentIso,
                },
              ];
            }
            return [
              {
                id: 10,
                organizationId: 202,
                invoiceNumber: 'INV-202',
                status: 'paid',
                totalAmount: '5000.00',
                amountPaid: '5000.00',
                balanceDue: '0.00',
                createdAt: recentIso,
              },
            ];
          },
          loadPayments: async (orgId: number) => {
            await waitOrg(orgId);
            if (orgId === 101) {
              return [
                {
                  id: 11,
                  organizationId: 101,
                  invoiceId: 1,
                  amount: '1200.00',
                  status: 'paid',
                  referenceNumber: 'PAY-101',
                  paidAt: recentIso,
                },
              ];
            }
            return [];
          },
          loadIncomes: async (orgId: number) => {
            await waitOrg(orgId);
            if (orgId === 101) {
              return [
                {
                  id: 21,
                  organizationId: 101,
                  incomeNumber: 'INC-101',
                  status: 'paid',
                  amount: '250.00',
                  incomeDate: '2026-11-10',
                  createdAt: recentIso,
                },
              ];
            }
            return [
              {
                id: 22,
                organizationId: 202,
                incomeNumber: 'INC-202',
                status: 'paid',
                amount: '400.00',
                incomeDate: '2026-11-10',
                createdAt: recentIso,
              },
            ];
          },
          loadExpenses: async (orgId: number) => {
            await waitOrg(orgId);
            if (orgId === 101) {
              return [
                {
                  id: 31,
                  organizationId: 101,
                  amount: '350.00',
                  status: 'approved',
                  incurredAt: recentIso,
                },
              ];
            }
            return [
              {
                id: 32,
                organizationId: 202,
                amount: '1000.00',
                status: 'paid',
                incurredAt: recentIso,
              },
            ];
          },
          loadLeadsCount: async (orgId: number) => {
            await waitOrg(orgId);
            return orgId === 101 ? 4 : 9;
          },
          loadPendingTasksCount: async (orgId: number) => {
            await waitOrg(orgId);
            return orgId === 101 ? 2 : 7;
          },
          loadLowStockProducts: async (orgId: number) => {
            await waitOrg(orgId);
            return orgId === 101
              ? [{ id: 1, organizationId: 101, stockQuantity: 1, reorderLevel: 5 }]
              : [
                  { id: 2, organizationId: 202, stockQuantity: 0, reorderLevel: 5 },
                  { id: 3, organizationId: 202, stockQuantity: 1, reorderLevel: 5 },
                ];
          },
          onQuery: (table: string) => bump(table),
        };
      };

      // 1. getUnpaidInvoices loads ONLY organizations + invoices
      const unpaidCounts: Record<string, number> = {};
      const unpaidSpy = makeLoaders(unpaidCounts);
      const unpaidRes = await getUnpaidInvoices(101, {
        loaders: unpaidSpy,
        onQuery: unpaidSpy.onQuery,
        nowMs: FIXED_NOW,
      });
      assert.equal(unpaidRes.length, 1);
      assert.equal(unpaidRes[0].outstandingBalance, 300);
      assert.deepEqual(unpaidCounts, { organizations: 1, invoices: 1 });

      // 2. getRevenueStats loads ONLY organizations, invoices, payments, incomes (skips expenses)
      const revCounts: Record<string, number> = {};
      const revSpy = makeLoaders(revCounts);
      const revRes = await getRevenueStats(101, undefined, undefined, {
        loaders: revSpy,
        onQuery: revSpy.onQuery,
        nowMs: FIXED_NOW,
      });
      assert.equal(revRes.totalRevenue, 1450);
      assert.equal(revRes.pendingReceivables, 300);
      assert.deepEqual(revCounts, {
        organizations: 1,
        invoices: 1,
        payments: 1,
        incomes: 1,
      });

      // 3. getBusinessPerformanceSummary skips expenses and loads each needed table once
      const perfCounts: Record<string, number> = {};
      const perfSpy = makeLoaders(perfCounts);
      const perfRes = await getBusinessPerformanceSummary(101, {
        loaders: perfSpy,
        onQuery: perfSpy.onQuery,
        nowMs: FIXED_NOW,
      });
      assert.equal(perfRes.totalRevenue, 1450);
      assert.deepEqual(perfCounts, {
        organizations: 1,
        invoices: 1,
        payments: 1,
        incomes: 1,
        leads: 1,
        tasks: 1,
        products: 1,
      });

      // 4. getProfitLoss loads each financial table once
      const pnlCounts: Record<string, number> = {};
      const pnlSpy = makeLoaders(pnlCounts);
      const pnlRes = await getProfitLoss(101, undefined, undefined, {
        loaders: pnlSpy,
        onQuery: pnlSpy.onQuery,
        nowMs: FIXED_NOW,
      });
      assert.equal(pnlRes.income, 1450);
      assert.equal(pnlRes.expenses, 350);
      assert.equal(pnlRes.netProfit, 1100);
      assert.deepEqual(pnlCounts, {
        organizations: 1,
        invoices: 1,
        payments: 1,
        incomes: 1,
        expenses: 1,
      });

      // 5. getOrganizationAnalyticsSummaryBundle loads every required table EXACTLY ONCE (not 3x)
      const bundleCounts: Record<string, number> = {};
      const bundleSpy = makeLoaders(bundleCounts);
      const bundleRes = await getOrganizationAnalyticsSummaryBundle(101, {
        loaders: bundleSpy,
        onQuery: bundleSpy.onQuery,
        nowMs: FIXED_NOW,
      });
      assert.deepEqual(bundleCounts, {
        organizations: 1,
        invoices: 1,
        payments: 1,
        incomes: 1,
        expenses: 1,
        leads: 1,
        tasks: 1,
        products: 1,
      });
      assert.deepEqual(Object.keys(bundleRes).sort(), ['profitLoss', 'revenue', 'summary']);
      assert.deepEqual(bundleRes.summary, perfRes);
      assert.deepEqual(bundleRes.revenue, revRes);
      assert.deepEqual(bundleRes.profitLoss, pnlRes);

      // 6. Concurrent staggered multi-tenant bundle requests remain strictly isolated
      const counts101: Record<string, number> = {};
      const counts202: Record<string, number> = {};
      const spy101 = makeLoaders(counts101, { 101: 15 });
      const spy202 = makeLoaders(counts202, { 202: 2 });

      const [res101, res202] = await Promise.all([
        getOrganizationAnalyticsSummaryBundle(101, {
          loaders: spy101,
          onQuery: spy101.onQuery,
          nowMs: FIXED_NOW,
        }),
        getOrganizationAnalyticsSummaryBundle(202, {
          loaders: spy202,
          onQuery: spy202.onQuery,
          nowMs: FIXED_NOW,
        }),
      ]);

      assert.equal(res101.revenue.totalRevenue, 1450);
      assert.equal(res101.profitLoss.expenses, 350);
      assert.equal(res101.summary.activeLeads, 4);
      assert.equal(res202.revenue.totalRevenue, 5400);
      assert.equal(res202.profitLoss.expenses, 1000);
      assert.equal(res202.summary.activeLeads, 9);
      assert.equal(counts101.invoices, 1);
      assert.equal(counts202.invoices, 1);

      // 7. server.ts `/analytics/summary` route delegates to getOrganizationAnalyticsSummaryBundle
      const serverPath = path.resolve(process.cwd(), 'server.ts');
      const serverSrc = fs.readFileSync(serverPath, 'utf8');
      assert.match(serverSrc, /getOrganizationAnalyticsSummaryBundle\(orgId\)/);
    });

    it('F-3: DASHBOARD_VERIFICATION.md accurately documents timestamp fallbacks, trend net formula, CSV export scope, and large-org limitations', () => {
      const verificationDocPath = path.resolve(process.cwd(), 'DASHBOARD_VERIFICATION.md');
      const doc = fs.readFileSync(verificationDocPath, 'utf8');

      // Accurate timestamp fallback documentation (paidAt ?? issueDate ?? createdAt, never updatedAt fallback)
      assert.match(doc, /paidAt \?\? issueDate \?\? createdAt/);
      assert.match(doc, /\(never `updatedAt`\)/);

      // Accurate payment timestamp fallback & 'all'-window placement at window.endMs
      assert.match(doc, /paidAt \?\? createdAt/);
      assert.match(doc, /window\.endMs/);

      // Accurate trend net formula (b.revenue - b.expenses) rather than non-existent b.net
      assert.match(doc, /b\.revenue - b\.expenses/);
      assert.doesNotMatch(doc, /\bb\.net\b/);

      // Accurate CSV export attribution (AnalyticsDashboardView.tsx only; OverviewDashboard.tsx has none)
      assert.match(doc, /AnalyticsDashboardView\.tsx/);
      assert.match(doc, /OverviewDashboard\.tsx` does not implement a CSV export button/);

      // Documents large-organization in-memory aggregation limitation
      assert.match(doc, /Large-Organization In-Memory Aggregation/);
    });
  });

  describe('Phase UI-5B.2 F-11: Reservation-Aware Available Stock KPI & Operational Alerts', () => {
    it('evaluates lowStockSkuCount and outOfStockSkuCount using available stock (stockQuantity - reservedQuantity)', () => {
      const kpis = computeDashboardKpiMetrics(
        {
          products: [
            // 20 on hand, 20 reserved -> 0 available => OUT OF STOCK
            {
              id: 1,
              unitPrice: '100.00',
              purchasePrice: '50.00',
              stockQuantity: 20,
              reservedQuantity: 20,
              reorderLevel: 5,
              isArchived: false,
            },
            // 25 on hand, 18 reserved -> 7 available (<= reorderLevel 10) => LOW STOCK
            {
              id: 2,
              unitPrice: '40.00',
              purchasePrice: '20.00',
              stockQuantity: 25,
              reservedQuantity: 18,
              reorderLevel: 10,
              isArchived: false,
            },
            // 30 on hand, 5 reserved -> 25 available (> reorderLevel 10) => HEALTHY
            {
              id: 3,
              unitPrice: '50.00',
              purchasePrice: '25.00',
              stockQuantity: 30,
              reservedQuantity: 5,
              reorderLevel: 10,
              isArchived: false,
            },
            // Archived item excluded
            {
              id: 4,
              unitPrice: '10.00',
              purchasePrice: '5.00',
              stockQuantity: 0,
              reservedQuantity: 0,
              reorderLevel: 10,
              isArchived: true,
            },
          ],
        },
        'all',
        FIXED_NOW
      );

      assert.equal(kpis.outOfStockSkuCount, 1);
      assert.equal(kpis.lowStockSkuCount, 1);
    });

    it('evaluates lowStockAlerts in getBusinessPerformanceSummary using available stock (stockQuantity - reservedQuantity)', async () => {
      const perf = await getBusinessPerformanceSummary(901, {
        nowMs: FIXED_NOW,
        allowedModules: {
          'quotations-invoices': true,
          'income-expenses': true,
          leads: true,
          'projects-tasks': true,
          'products-inventory': true,
        },
        dataset: {
          organization: { timezone: 'UTC' },
          invoices: [],
          payments: [],
          incomes: [],
          expenses: [],
          leads: [],
          tasks: [],
          products: [
            // 20 on hand - 15 reserved = 5 available <= 10 reorderLevel -> counts as low stock alert
            {
              id: 1,
              organizationId: 901,
              stockQuantity: 20,
              reservedQuantity: 15,
              reorderLevel: 10,
              isArchived: false,
            },
            // 20 on hand - 5 reserved = 15 available > 10 reorderLevel -> healthy
            {
              id: 2,
              organizationId: 901,
              stockQuantity: 20,
              reservedQuantity: 5,
              reorderLevel: 10,
              isArchived: false,
            },
          ],
        },
      });

      assert.equal(perf.lowStockAlerts, 1);
    });
  });

  describe('Phase 3B-4: Executive Overview Dashboard Extended Date Filters & Operational Summary', () => {
    it('resolves today, this_month, last_month, this_year, and custom date windows accurately', () => {
      const todayWin = resolveDateWindow('today', FIXED_NOW);
      assert.equal(todayWin.range, 'today');
      assert.ok(todayWin.startMs !== null && todayWin.startMs <= FIXED_NOW);
      assert.ok(todayWin.prevStartMs !== null && todayWin.prevEndMs !== null);

      const thisMonthWin = resolveDateWindow('this_month', FIXED_NOW);
      assert.equal(thisMonthWin.range, 'this_month');
      assert.ok(thisMonthWin.startMs !== null && thisMonthWin.startMs <= FIXED_NOW);

      const lastMonthWin = resolveDateWindow('last_month', FIXED_NOW);
      assert.equal(lastMonthWin.range, 'last_month');
      assert.ok(lastMonthWin.startMs !== null && lastMonthWin.endMs < (thisMonthWin.startMs ?? 0));

      const thisYearWin = resolveDateWindow('this_year', FIXED_NOW);
      assert.equal(thisYearWin.range, 'this_year');
      assert.ok(thisYearWin.startMs !== null && thisYearWin.startMs <= (thisMonthWin.startMs ?? 0));

      const customWin = resolveDateWindow('custom', FIXED_NOW, {
        startDate: '2026-11-01',
        endDate: '2026-11-10',
        timezone: 'UTC',
      });
      assert.equal(customWin.range, 'custom');
      assert.equal(customWin.label, '2026-11-01 to 2026-11-10');
      assert.ok(customWin.startMs !== null && customWin.endMs > customWin.startMs);
    });

    it('computes comparisons.netProfit and builds operational overview summary from real workspace data', () => {
      const sampleBundle: any = {
        organization: { timezone: 'UTC' },
        invoices: [
          {
            id: 101,
            invoiceNumber: 'INV-101',
            clientName: 'Acme Corp',
            status: 'paid',
            totalAmount: '5000.00',
            issueDate: '2026-11-10T10:00:00.000Z',
          },
          {
            id: 102,
            invoiceNumber: 'INV-102',
            clientName: 'Beta LLC',
            status: 'overdue',
            totalAmount: '1200.00',
            dueDate: '2026-11-01',
            issueDate: '2026-10-15T10:00:00.000Z',
          },
        ],
        expenses: [
          {
            id: 201,
            category: 'Cloud Hosting',
            amount: '1500.00',
            status: 'approved',
            expenseDate: '2026-11-11T10:00:00.000Z',
          },
        ],
        products: [
          {
            id: 301,
            name: 'Enterprise Router',
            sku: 'RTR-01',
            stockQuantity: 2,
            reservedQuantity: 0,
            reorderLevel: 5,
            isArchived: false,
          },
        ],
        orders: [
          {
            id: 401,
            orderNumber: 'ORD-401',
            customerName: 'Acme Corp',
            totalAmount: '2400.00',
            status: 'processing',
            createdAt: '2026-11-12T10:00:00.000Z',
          },
        ],
        tasks: [
          {
            id: 501,
            title: 'Deploy Q4 Release',
            priority: 'high',
            status: 'in_progress',
            dueDate: '2026-11-20',
          },
        ],
        employees: [{ id: 1, status: 'active' }],
        attendance: [{ id: 1, status: 'present' }],
        leaveApplications: [{ id: 1, status: 'pending' }],
        notifications: [
          {
            id: 601,
            title: 'Low Stock Alert',
            message: 'Enterprise Router below reorder level',
            type: 'warning',
            isRead: false,
            createdAt: '2026-11-14T09:00:00.000Z',
          },
        ],
      };

      const kpis = computeDashboardKpiMetrics(sampleBundle, '30d', FIXED_NOW, 'UTC');
      assert.equal(kpis.totalRevenue, 5000);
      assert.equal(kpis.totalExpenses, 1500);
      assert.equal(kpis.netMargin, 3500);
      assert.ok(kpis.comparisons.netProfit);

      const opSummary = buildOperationalOverviewSummary(sampleBundle, {
        nowMs: FIXED_NOW,
        timezone: 'UTC',
      });
      assert.equal(opSummary.lowStockProducts.length, 1);
      assert.equal(opSummary.lowStockProducts[0].sku, 'RTR-01');
      assert.equal(opSummary.pendingOrders.length, 1);
      assert.equal(opSummary.pendingOrders[0].orderNumber, 'ORD-401');
      assert.equal(opSummary.outstandingInvoices.length, 1);
      assert.equal(opSummary.outstandingInvoices[0].invoiceNumber, 'INV-102');
      assert.equal(opSummary.upcomingTasks.length, 1);
      assert.equal(opSummary.attendanceSummary.totalRecords, 1);
      assert.equal(opSummary.attendanceSummary.presentCount, 1);
      assert.equal(opSummary.attendanceSummary.pendingLeaveRequests, 1);
      assert.equal(opSummary.recentNotifications.length, 1);
    });
  });
});




