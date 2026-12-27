import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildExpensesCsv,
  buildIncomesCsv,
  buildTransactionsCsv,
  buildUnifiedTransactionsLedger,
  computeCategoryAnalytics,
  computeFinanceOverviewMetrics,
  filterAndSortTransactions,
  fromFinanceCents,
  resolveFinancialsPermissions,
  toFinanceCents,
  validateExpenseDraft,
  validateIncomeDraft,
} from '../src/lib/financialsModule.ts';
import { computeDashboardKpiMetrics } from '../src/lib/dashboardAnalytics.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { FinancialsModuleView } from '../src/components/modules/FinancialsModuleView.tsx';

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'income-expenses',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: null,
    userProfile: {
      id: 1,
      uid: 'uid-1',
      email: 'owner@acme.io',
      fullName: 'Owner Admin',
      isSuperAdmin: false,
    },
    workspaces: [],
    activeOrg: {
      id: 10,
      name: 'Acme Commercial Ltd',
      slug: 'acme-commercial',
      industry: 'Enterprise Software',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'enterprise',
      businessAddress: '100 Market St, San Francisco',
      taxId: 'US-TAX-9988',
      logoUrl: null,
      defaultTaxRate: '18.00',
      allowNegativeStock: false,
      costingMethod: 'weighted_average',
      createdAt: '2026-01-01T00:00:00Z',
    },
    switchOrganization: () => {},
    actualRole: 'owner',
    effectiveRole: 'owner',
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle: null,
    loading: false,
    error: null,
    sampleMode: false,
    setSampleMode: () => {},
    refreshWorkspace: async () => {},
    signInWithGoogle: async () => {},
    signInWithEmail: async () => {},
    registerWithEmail: async () => {},
    sendPasswordReset: async () => {},
    enterWorkspaceSandbox: async () => {},
    logoutWorkspace: async () => {},
    createOrganization: async () => {},
    createRecord: async () => {},
    updateOrgSettings: async () => {},
    apiRequest: async <T = any>() => ({} as T),
    joinWorkspaceWithToken: async () => {},
    formatCurrency: (val: number | string) => `$${Number(val || 0).toFixed(2)}`,
    ...overrides,
  };
}

describe('Phase 3B-10 — Income & Expenses Logic, Accounting, RBAC & SSR Verification', () => {
  it('computes exact integer-cent rounding without floating-point drift', () => {
    assert.equal(toFinanceCents('19.99'), 1999);
    assert.equal(toFinanceCents(0.1 + 0.2), 30);
    assert.equal(fromFinanceCents(1999), 19.99);
    assert.equal(fromFinanceCents(toFinanceCents('100.55') + toFinanceCents('49.45')), 150);
  });

  it('validates income and expense drafts including dates, negative tax, and duplicate references', () => {
    const existingIncomes = [{ id: 1, referenceNumber: 'UTR-1001' }];
    const badInc = validateIncomeDraft(
      {
        category: 'A',
        sourceName: 'X',
        amount: -50,
        taxAmount: -2,
        incomeDate: '2026-02-30',
        dueDate: '2026-02-01',
        referenceNumber: 'utr-1001',
      },
      existingIncomes
    );
    assert.equal(badInc.valid, false);
    assert.ok(badInc.errors.length >= 5);

    const goodInc = validateIncomeDraft(
      {
        category: 'Consulting & Services',
        sourceName: 'Zenith Labs',
        amount: '1250.50',
        taxAmount: '125.05',
        status: 'paid',
        incomeDate: '2026-06-15',
        dueDate: '2026-06-30',
        referenceNumber: 'UTR-2002',
      },
      existingIncomes
    );
    assert.equal(goodInc.valid, true);
    assert.equal(goodInc.errors.length, 0);

    const existingExpenses = [{ id: 2, referenceNumber: 'BILL-88' }];
    const badExp = validateExpenseDraft(
      {
        category: '',
        vendor: 'A',
        amount: 0,
        taxAmount: -1,
        expenseDate: '2026-06-20',
        dueDate: '2026-06-10',
        referenceNumber: 'bill-88',
      },
      existingExpenses
    );
    assert.equal(badExp.valid, false);
    assert.ok(badExp.errors.some((e) => e.includes('already exists')));
    assert.ok(badExp.errors.some((e) => e.includes('Due date cannot be earlier')));

    const goodExp = validateExpenseDraft(
      {
        category: 'Operations & Cloud',
        vendor: 'Amazon Web Services',
        amount: 420.75,
        taxAmount: 42.08,
        status: 'pending',
        expenseDate: '2026-06-15',
      },
      existingExpenses
    );
    assert.equal(goodExp.valid, true);
  });

  it('enforces strict fail-closed RBAC and restricts expense approvals to owner/admin/manager', () => {
    const ownerPerms = resolveFinancialsPermissions({ permissions: [] }, 'owner');
    assert.equal(ownerPerms.canView, true);
    assert.equal(ownerPerms.canCreate, true);
    assert.equal(ownerPerms.canEdit, true);
    assert.equal(ownerPerms.canApproveExpenses, true);

    const missingEmp = resolveFinancialsPermissions({ permissions: [] }, 'employee');
    assert.equal(missingEmp.canView, false);
    assert.equal(missingEmp.canCreate, false);
    assert.equal(missingEmp.canEdit, false);
    assert.equal(missingEmp.canApproveExpenses, false);

    // Employee with canEdit=true still cannot approve/reject/settle expenses (mirrors server 403)
    const empWithEdit = resolveFinancialsPermissions(
      {
        permissions: [
          {
            role: 'employee',
            moduleKey: 'income-expenses',
            canView: true,
            canCreate: true,
            canEdit: true,
            canDelete: false,
          },
          {
            role: 'employee',
            moduleKey: 'products-inventory',
            canView: false,
            canCreate: false,
            canEdit: false,
            canDelete: false,
          },
        ],
      },
      'employee'
    );
    assert.equal(empWithEdit.canView, true);
    assert.equal(empWithEdit.canCreate, true);
    assert.equal(empWithEdit.canEdit, true);
    assert.equal(empWithEdit.canApproveExpenses, false);
    assert.equal(empWithEdit.canViewInventory, false);

    const managerWithEdit = resolveFinancialsPermissions(
      {
        permissions: [
          {
            role: 'manager',
            moduleKey: 'income-expenses',
            canView: true,
            canCreate: true,
            canEdit: true,
            canDelete: false,
          },
        ],
      },
      'manager'
    );
    assert.equal(managerWithEdit.canApproveExpenses, true);
  });

  it('reconciles P&L, cashflow, receivables/payables, and non-duplication with dashboardAnalytics', () => {
    const nowMs = Date.UTC(2026, 5, 20, 12, 0, 0); // 2026-06-20
    const sampleBundle = {
      organization: { timezone: 'UTC' } as any,
      invoices: [
        // Partially paid invoice: $600 total, $250 paid in ledger, $350 outstanding
        {
          id: 1,
          invoiceNumber: 'INV-101',
          customerId: 50,
          clientName: 'Alpha Corp',
          status: 'partially_paid',
          totalAmount: '600.00',
          amountPaid: '250.00',
          balanceDue: '350.00',
          issueDate: '2026-06-05',
          dueDate: '2026-06-28',
        },
        // Unpaid overdue invoice: $400 outstanding
        {
          id: 2,
          invoiceNumber: 'INV-102',
          customerId: 51,
          clientName: 'Beta Retail',
          status: 'sent',
          totalAmount: '400.00',
          amountPaid: '0.00',
          balanceDue: '400.00',
          issueDate: '2026-05-01',
          dueDate: '2026-05-15',
        },
      ],
      payments: [
        {
          id: 10,
          invoiceId: 1,
          paymentNumber: 'PAY-10',
          amount: '250.00',
          method: 'Bank Transfer',
          referenceNumber: 'UTR-INV101',
          paidAt: '2026-06-06T10:00:00Z',
        },
      ],
      incomes: [
        // Paid direct income: $500
        {
          id: 20,
          incomeNumber: 'INC-20',
          category: 'Consulting & Services',
          sourceName: 'Gamma Advisory',
          amount: '500.00',
          taxAmount: '50.00',
          status: 'paid',
          incomeDate: '2026-06-10',
          paymentMethod: 'Bank Transfer',
          referenceNumber: 'UTR-INC20',
        },
        // Duplicate direct income referencing settled payment UTR-INV101 -> deduplicated from recognized revenue!
        {
          id: 21,
          incomeNumber: 'INC-21',
          category: 'Operating Revenue',
          sourceName: 'Alpha Corp',
          amount: '250.00',
          taxAmount: '0.00',
          status: 'paid',
          incomeDate: '2026-06-06',
          paymentMethod: 'Bank Transfer',
          referenceNumber: 'UTR-INV101',
        },
        // Pending direct income: $300 (excluded from Cash In & P&L, included in Pending Receivables)
        {
          id: 22,
          incomeNumber: 'INC-22',
          category: 'Subscription & Retainer',
          sourceName: 'Delta Labs',
          amount: '300.00',
          taxAmount: '0.00',
          status: 'pending',
          incomeDate: '2026-06-12',
          dueDate: '2026-06-30',
        },
      ],
      expenses: [
        // Paid expense in June: $200 -> recognized in P&L AND disbursed in Cash Out
        {
          id: 30,
          category: 'Operations & Cloud',
          vendor: 'AWS',
          amount: '200.00',
          taxAmount: '20.00',
          status: 'paid',
          expenseDate: '2026-06-08',
          incurredAt: '2026-06-08T09:00:00Z',
        },
        // Approved (not yet paid) expense in June: $150 -> recognized in P&L + Pending Payables, NOT in Cash Out
        {
          id: 31,
          category: 'Software & SaaS',
          vendor: 'Figma',
          amount: '150.00',
          taxAmount: '0.00',
          status: 'approved',
          expenseDate: '2026-06-11',
          dueDate: '2026-06-25',
          incurredAt: '2026-06-11T09:00:00Z',
        },
        // Pending approval expense: $100 -> NOT in P&L, NOT in Cash Out, included in Pending Payables
        {
          id: 32,
          category: 'Travel & Meals',
          vendor: 'Delta Airlines',
          amount: '100.00',
          taxAmount: '0.00',
          status: 'pending',
          expenseDate: '2026-06-14',
          dueDate: '2026-06-18', // overdue pending!
          incurredAt: '2026-06-14T09:00:00Z',
        },
        // Rejected expense: $900 -> excluded from P&L, Cash Out, and Payables
        {
          id: 33,
          category: 'Office & Supplies',
          vendor: 'Rejected Vendor',
          amount: '900.00',
          taxAmount: '0.00',
          status: 'rejected',
          expenseDate: '2026-06-15',
          incurredAt: '2026-06-15T09:00:00Z',
        },
      ],
      purchaseOrders: [
        { id: 40, poNumber: 'PO-40', status: 'received', balanceDue: '120.00' },
      ],
      supplierPayments: [
        {
          id: 41,
          supplierId: 7,
          purchaseOrderId: 40,
          paymentNumber: 'SPAY-41',
          amount: '80.00',
          paidAt: '2026-06-09T12:00:00Z',
        },
      ],
      suppliers: [{ id: 7, name: 'Global Hardware Supply' }],
      permissions: [],
    };

    const fullPerms = resolveFinancialsPermissions({ permissions: [] }, 'owner');
    const overview = computeFinanceOverviewMetrics(
      sampleBundle as any,
      fullPerms,
      'all',
      nowMs,
      'UTC'
    );
    const dashKpis = computeDashboardKpiMetrics(sampleBundle as any, 'all', nowMs, 'UTC');

    // Recognized Income must match dashboardAnalytics (250 invoice + 500 direct = 750)
    assert.equal(overview.totalIncome, dashKpis.totalRevenue);
    assert.equal(overview.totalIncome, 750);
    assert.equal(overview.settledInvoiceRevenue, 250);
    assert.equal(overview.settledDirectIncome, 500);

    // Recognized Operating Expenses must match dashboardAnalytics (200 paid + 150 approved = 350)
    assert.equal(overview.totalExpenses, dashKpis.totalExpenses);
    assert.equal(overview.totalExpenses, 350);
    assert.equal(overview.netProfit, 400);

    // Cashflow: Cash In = 750; Cash Out = 200 (paid expense) + 80 (supplier payment) = 280; Net Cashflow = 470
    assert.equal(overview.cashIn, 750);
    assert.equal(overview.disbursedExpenseCash, 200);
    assert.equal(overview.supplierPaymentsOut, 80);
    assert.equal(overview.cashOut, 280);
    assert.equal(overview.netCashflow, 470);

    // Receivables: 350 (INV-101) + 400 (INV-102) + 300 (INC-22) = 1050
    assert.equal(overview.unpaidInvoicesReceivable, 750);
    assert.equal(overview.pendingDirectIncome, 300);
    assert.equal(overview.pendingReceivables, 1050);

    // Payables: 100 (pending) + 150 (approved unpaid) + 120 (PO balance due) = 370
    assert.equal(overview.awaitingApprovalExpenses, 100);
    assert.equal(overview.approvedUnpaidExpenses, 150);
    assert.equal(overview.unpaidPurchaseOrders, 120);
    assert.equal(overview.pendingPayables, 370);

    // This-month totals in June 2026
    assert.equal(overview.thisMonthIncome, 750);
    assert.equal(overview.thisMonthExpenses, 350);

    // When inventory permission is denied, supplierPayments and unpaidPOs are strictly excluded
    const noInvPerms = { ...fullPerms, canViewInventory: false };
    const scopedOverview = computeFinanceOverviewMetrics(
      sampleBundle as any,
      noInvPerms,
      'all',
      nowMs,
      'UTC'
    );
    assert.equal(scopedOverview.supplierPaymentsOut, 0);
    assert.equal(scopedOverview.cashOut, 200);
    assert.equal(scopedOverview.unpaidPurchaseOrders, 0);
    assert.equal(scopedOverview.pendingPayables, 250);
  });

  it('builds unified transaction ledger, filters/sorts accurately, aggregates categories, and exports safe CSV', () => {
    const perms = resolveFinancialsPermissions({ permissions: [] }, 'owner');
    const bundle = {
      invoices: [
        { id: 1, invoiceNumber: 'INV-900', customerId: 5, clientName: 'Acme Buyer', status: 'paid' },
      ],
      payments: [
        {
          id: 2,
          invoiceId: 1,
          paymentNumber: 'PAY-900',
          amount: '1000.00',
          method: 'Bank Transfer',
          paidAt: '2026-06-10T10:00:00Z',
        },
      ],
      incomes: [
        {
          id: 3,
          incomeNumber: 'INC-901',
          category: 'Advisory',
          sourceName: '=CMD() Evil Payer',
          amount: '400.00',
          taxAmount: '40.00',
          status: 'paid',
          incomeDate: '2026-06-12',
          paymentMethod: 'UPI / Instant',
        },
      ],
      expenses: [
        {
          id: 4,
          category: 'Cloud Hosting',
          vendor: 'Cloudflare',
          amount: '200.00',
          taxAmount: '20.00',
          status: 'paid',
          expenseDate: '2026-06-11',
          paymentMethod: 'Corporate Card',
        },
        {
          id: 5,
          category: 'Cloud Hosting',
          vendor: 'Vercel',
          amount: '100.00',
          taxAmount: '10.00',
          status: 'pending',
          expenseDate: '2026-06-13',
          paymentMethod: 'Corporate Card',
        },
      ],
      supplierPayments: [],
      suppliers: [],
      purchaseOrders: [],
    };

    const ledger = buildUnifiedTransactionsLedger(bundle as any, perms);
    assert.equal(ledger.length, 4);

    const outflows = filterAndSortTransactions(ledger, {
      direction: 'outflow',
      sortKey: 'amount_desc',
    });
    assert.equal(outflows.length, 2);
    assert.equal(outflows[0].partyName, 'Cloudflare');
    assert.equal(outflows[1].partyName, 'Vercel');

    const cloudSearch = filterAndSortTransactions(ledger, { search: 'vercel' });
    assert.equal(cloudSearch.length, 1);
    assert.equal(cloudSearch[0].status, 'pending');

    const cats = computeCategoryAnalytics(bundle as any, perms);
    assert.equal(cats.expenseCategories.length, 1);
    assert.equal(cats.expenseCategories[0].category, 'Cloud Hosting');
    assert.equal(cats.expenseCategories[0].recognizedTotal, 200);
    assert.equal(cats.expenseCategories[0].pendingTotal, 100);
    assert.equal(cats.expenseCategories[0].taxTotal, 30);
    assert.equal(cats.expenseCategories[0].sharePercent, 100);

    const incCsv = buildIncomesCsv(ledger.filter((x) => x.direction === 'inflow'));
    assert.ok(incCsv.includes('INC-901'));
    assert.ok(incCsv.includes("'=CMD() Evil Payer")); // CSV formula neutralization preserved

    const expCsv = buildExpensesCsv(outflows);
    assert.ok(expCsv.includes('Cloudflare'));

    const allCsv = buildTransactionsCsv(ledger);
    assert.ok(allCsv.includes('PAY-900'));
  });

  it('renders FinancialsModuleView safely in restricted and populated states with zero UI anti-patterns', () => {
    const restrictedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: createMockWorkspaceContext({
            effectiveRole: 'employee',
            bundle: { permissions: [] } as any,
          }),
        },
        React.createElement(FinancialsModuleView)
      )
    );
    assert.ok(restrictedHtml.includes('Access Restricted'));

    const populatedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: createMockWorkspaceContext({
            bundle: {
              organization: null,
              effectiveRole: 'owner',
              customers: [{ id: 1, name: 'Zenith Labs' }],
              leads: [],
              products: [],
              inventoryTransactions: [],
              orders: [],
              orderItems: [],
              quotations: [],
              quotationItems: [],
              invoices: [
                {
                  id: 11,
                  invoiceNumber: 'INV-2026-11',
                  customerId: 1,
                  clientName: 'Zenith Labs',
                  status: 'paid',
                  totalAmount: '1200.00',
                  amountPaid: '1200.00',
                  balanceDue: '0.00',
                  issueDate: '2026-06-05',
                },
              ],
              invoiceItems: [],
              payments: [
                {
                  id: 12,
                  invoiceId: 11,
                  paymentNumber: 'PAY-12',
                  amount: '1200.00',
                  method: 'Bank Transfer',
                  paidAt: '2026-06-06T10:00:00Z',
                },
              ],
              incomes: [
                {
                  id: 13,
                  incomeNumber: 'INC-13',
                  category: 'Consulting & Services',
                  sourceName: 'Northstar Co',
                  amount: '800.00',
                  taxAmount: '80.00',
                  status: 'paid',
                  incomeDate: '2026-06-08',
                  paymentMethod: 'Bank Transfer',
                },
              ],
              expenses: [
                {
                  id: 14,
                  category: 'Operations & Cloud',
                  vendor: 'Cloudflare',
                  amount: '300.00',
                  taxAmount: '30.00',
                  status: 'paid',
                  expenseDate: '2026-06-09',
                  incurredAt: '2026-06-09T10:00:00Z',
                },
              ],
              employees: [],
              departments: [],
              employeeDocuments: [],
              shifts: [],
              attendance: [],
              attendanceBreaks: [],
              leaveTypes: [],
              leaveApplications: [],
              holidays: [],
              projects: [],
              projectMembers: [],
              tasks: [],
              taskComments: [],
              taskAttachments: [],
              taskDependencies: [],
              campaigns: [],
              automationWorkflows: [],
              notifications: [],
              subscriptions: [],
              auditLogs: [],
              permissions: [],
              members: [],
              invitations: [],
            } as any,
          }),
        },
        React.createElement(FinancialsModuleView)
      )
    );

    assert.ok(populatedHtml.includes('Income &amp; Expenses'));
    assert.ok(populatedHtml.includes('Add Income'));
    assert.ok(populatedHtml.includes('Add Expense'));
    assert.ok(populatedHtml.includes('Overview'));
    assert.ok(populatedHtml.includes('Transactions'));
    assert.ok(populatedHtml.includes('Categories'));
    assert.ok(populatedHtml.includes('Cashflow'));
    assert.ok(populatedHtml.includes('$2000.00')); // Total Income = 1200 + 800
    assert.ok(populatedHtml.includes('$300.00')); // Total Expenses = 300
    assert.ok(populatedHtml.includes('$1700.00')); // Net Profit = 1700

    const uiFiles = [
      'src/components/modules/FinancialsModuleView.tsx',
      'src/components/modules/financials/FinanceStatusBadges.tsx',
      'src/components/modules/financials/FinanceRecordModal.tsx',
      'src/components/modules/financials/FinanceDetailDrawer.tsx',
    ];
    for (const relPath of uiFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.equal(content.includes('border-l-4'), false, `${relPath} must not contain border-l-4`);
      assert.equal(content.includes('Sparkles'), false, `${relPath} must not contain Sparkles`);
      assert.equal(content.includes('window.alert'), false, `${relPath} must not call window.alert`);
      assert.equal(content.includes('window.open'), false, `${relPath} must not call window.open`);
      assert.equal(
        content.includes('window.location.reload'),
        false,
        `${relPath} must not call window.location.reload`
      );
      assert.equal(
        content.includes('Allocated budget cap'),
        false,
        `${relPath} must not contain fabricated budget caps`
      );
      assert.equal(
        content.includes('Phase 3 ·'),
        false,
        `${relPath} must not contain Phase 3 monospace header kicker`
      );
    }
  });
});
