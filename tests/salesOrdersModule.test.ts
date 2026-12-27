import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  canTransitionOrderStatus,
  computeOrderDraftTotals,
  computeOrderPaymentSummary,
  computeSalesOrderOverviewMetrics,
  filterAndSortOrders,
  parseOrderStatusHistory,
  resolveSalesOrdersPermissions,
  validateSalesOrderDraft,
} from '../src/lib/salesOrdersModule.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { SalesOrdersModuleView } from '../src/components/modules/SalesOrdersModuleView.tsx';

describe('Phase 3B-7 — Sales & Orders Unit & UI Verification', () => {
  it('resolves Sales & Orders and cross-module RBAC permissions cleanly and fails closed for missing non-owner rows', () => {
    const ownerPerms = resolveSalesOrdersPermissions({ permissions: [] }, 'owner');
    assert.equal(ownerPerms.canView, true);
    assert.equal(ownerPerms.canCreate, true);
    assert.equal(ownerPerms.canEdit, true);
    assert.equal(ownerPerms.canCreateInvoice, true);

    const missingEmp = resolveSalesOrdersPermissions({ permissions: [] }, 'employee');
    assert.equal(missingEmp.canView, false);
    assert.equal(missingEmp.canCreate, false);
    assert.equal(missingEmp.canEdit, false);

    const customMgr = resolveSalesOrdersPermissions(
      {
        permissions: [
          { role: 'manager', moduleKey: 'sales-orders', canView: true, canCreate: true, canEdit: true, canDelete: false },
          { role: 'manager', moduleKey: 'crm', canView: true, canCreate: false, canEdit: false, canDelete: false },
          { role: 'manager', moduleKey: 'quotations-invoices', canView: true, canCreate: false, canEdit: false, canDelete: false },
          { role: 'manager', moduleKey: 'products-inventory', canView: false, canCreate: false, canEdit: false, canDelete: false },
        ],
      },
      'manager'
    );
    assert.equal(customMgr.canView, true);
    assert.equal(customMgr.canCreate, true);
    assert.equal(customMgr.canEdit, true);
    assert.equal(customMgr.canViewCrm, true);
    assert.equal(customMgr.canViewBilling, true);
    assert.equal(customMgr.canCreateInvoice, false);
    assert.equal(customMgr.canViewInventory, false);

    const superAdminPerms = resolveSalesOrdersPermissions({ permissions: [] }, 'employee', {
      isSuperAdmin: true,
    });
    assert.equal(superAdminPerms.canView, true);
    assert.equal(superAdminPerms.canCreateInvoice, true);
  });

  it('reconciles order payment status and overview KPIs with integer-cent accuracy', () => {
    const orders = [
      {
        id: 1,
        orderNumber: 'ORD-1001',
        customerName: 'Apex Industries',
        status: 'completed',
        stockDeducted: true,
        totalAmount: '1180.00',
        createdAt: '2026-06-15T09:30:00Z',
      },
      {
        id: 2,
        orderNumber: 'ORD-1002',
        customerName: 'Beta Retail',
        status: 'confirmed',
        stockDeducted: true,
        totalAmount: '590.00',
        createdAt: '2026-06-14T11:00:00Z',
      },
      {
        id: 3,
        orderNumber: 'ORD-1003',
        customerName: 'Gamma Logistics',
        status: 'draft',
        stockDeducted: false,
        totalAmount: '400.00',
        createdAt: '2026-06-05T11:00:00Z',
      },
      {
        id: 4,
        orderNumber: 'ORD-1004',
        customerName: 'Delta Cancelled',
        status: 'cancelled',
        stockDeducted: false,
        totalAmount: '999.00',
        createdAt: '2026-06-15T08:00:00Z',
      },
    ];

    const invoices = [
      {
        id: 11,
        orderId: 1,
        invoiceNumber: 'INV-11',
        status: 'paid',
        totalAmount: '1180.00',
        amountPaid: '1180.00',
        balanceDue: '0.00',
        dueDate: '2026-06-20',
      },
      {
        id: 12,
        orderId: 2,
        invoiceNumber: 'INV-12',
        status: 'partially_paid',
        totalAmount: '590.00',
        amountPaid: '200.00',
        balanceDue: '390.00',
        dueDate: '2026-06-10',
      },
    ];

    const pay1 = computeOrderPaymentSummary(orders[0], invoices, '2026-06-15');
    assert.equal(pay1.paymentStatus, 'paid');
    assert.equal(pay1.outstandingAmount, 0);

    const pay2 = computeOrderPaymentSummary(orders[1], invoices, '2026-06-15');
    assert.equal(pay2.paymentStatus, 'overdue');
    assert.equal(pay2.paidAmount, 200);
    assert.equal(pay2.outstandingAmount, 390);

    const pay3 = computeOrderPaymentSummary(orders[2], invoices, '2026-06-15');
    assert.equal(pay3.paymentStatus, 'unbilled');
    assert.equal(pay3.outstandingAmount, 400);

    const pay4 = computeOrderPaymentSummary(orders[3], invoices, '2026-06-15');
    assert.equal(pay4.paymentStatus, 'cancelled');
    assert.equal(pay4.outstandingAmount, 0);

    const nowMs = Date.parse('2026-06-15T12:00:00Z');
    const metrics = computeSalesOrderOverviewMetrics(orders, invoices, nowMs, 'UTC');
    assert.equal(metrics.totalCount, 4);
    assert.equal(metrics.ordersTodayCount, 2);
    assert.equal(metrics.draftCount, 1);
    assert.equal(metrics.confirmedCount, 1);
    assert.equal(metrics.completedCount, 1);
    assert.equal(metrics.cancelledCount, 1);
    assert.equal(metrics.stockDeductedCount, 2);
    assert.equal(metrics.totalOrderValue, 2170);
    assert.equal(metrics.completedOrderValue, 1180);
    assert.equal(metrics.outstandingOrderAmount, 790);
    assert.equal(metrics.unbilledCount, 1);
    assert.equal(metrics.unpaidInvoiceOrdersCount, 1);
    assert.equal(metrics.overdueInvoiceOrdersCount, 1);
  });

  it('filters and sorts orders by status, payment status, date range, SKU/invoice search, and total', () => {
    const orders = [
      { id: 1, orderNumber: 'ORD-01', customerName: 'Zebra Co', status: 'completed', totalAmount: '500.00', createdAt: '2026-06-01T10:00:00Z' },
      { id: 2, orderNumber: 'ORD-02', customerName: 'Alpha Co', status: 'confirmed', totalAmount: '1200.00', createdAt: '2026-06-14T10:00:00Z' },
      { id: 3, orderNumber: 'ORD-03', customerName: 'Mid Co', status: 'draft', totalAmount: '300.00', createdAt: '2026-06-15T10:00:00Z' },
    ];
    const orderItems = [
      { id: 1, orderId: 1, productName: 'Precision Valve', sku: 'VALVE-99' },
      { id: 2, orderId: 2, productName: 'Hydraulic Pump', sku: 'PUMP-10' },
    ];
    const invoices = [
      { id: 10, orderId: 1, invoiceNumber: 'INV-900', status: 'paid', totalAmount: '500.00', amountPaid: '500.00', balanceDue: '0.00', dueDate: '2026-06-20' },
    ];

    const bySku = filterAndSortOrders(orders, {
      statusFilter: 'all',
      searchQuery: 'VALVE-99',
      orderItems,
      invoices,
      todayIso: '2026-06-15',
    });
    assert.deepEqual(bySku.map((o) => o.id), [1]);

    const byInv = filterAndSortOrders(orders, {
      statusFilter: 'all',
      searchQuery: 'INV-900',
      orderItems,
      invoices,
      todayIso: '2026-06-15',
    });
    assert.deepEqual(byInv.map((o) => o.id), [1]);

    const outstandingSorted = filterAndSortOrders(orders, {
      statusFilter: 'all',
      paymentFilter: 'outstanding',
      sortBy: 'total_desc',
      orderItems,
      invoices,
      todayIso: '2026-06-15',
    });
    assert.deepEqual(outstandingSorted.map((o) => o.id), [2, 3]);

    const todayOnly = filterAndSortOrders(orders, {
      statusFilter: 'all',
      dateRangeFilter: 'today',
      todayIso: '2026-06-15',
      timeZone: 'UTC',
      orderItems,
      invoices,
    });
    assert.deepEqual(todayOnly.map((o) => o.id), [3]);
  });

  it('computes accurate draft order totals, validates line items, and enforces backend status transitions', () => {
    const totals = computeOrderDraftTotals([
      { productId: '1', sku: 'A1', productName: 'Widget A', quantity: 2, unitPrice: '100.50', discountAmount: '11.00', taxRate: '18' },
      { productId: '', sku: '', productName: 'Setup Fee', quantity: 1, unitPrice: '50.00', discountAmount: '0', taxRate: '10' },
    ]);
    // Line 1: gross 201.00 - 11.00 = 190.00, tax 18% = 34.20 -> 224.20
    // Line 2: gross 50.00, tax 10% = 5.00 -> 55.00
    assert.equal(totals.subtotal, 251);
    assert.equal(totals.discount, 11);
    assert.equal(totals.tax, 39.2);
    assert.equal(totals.total, 279.2);
    assert.deepEqual(totals.lineTotals, [224.2, 55]);

    assert.equal(
      validateSalesOrderDraft({
        customerName: 'A',
        lines: [{ productId: '', sku: '', productName: 'Item', quantity: 1, unitPrice: '10', discountAmount: '0', taxRate: '0' }],
      }).isValid,
      false
    );
    assert.equal(
      validateSalesOrderDraft({
        customerName: 'Acme Corp',
        lines: [{ productId: '', sku: '', productName: 'Item', quantity: 1, unitPrice: '10', discountAmount: '15', taxRate: '0' }],
      }).isValid,
      false
    );
    assert.equal(
      validateSalesOrderDraft({
        customerName: 'Acme Corp',
        lines: [{ productId: '', sku: '', productName: 'Item', quantity: 2, unitPrice: '10', discountAmount: '5', taxRate: '18' }],
      }).isValid,
      true
    );

    assert.equal(canTransitionOrderStatus('draft', 'confirmed'), true);
    assert.equal(canTransitionOrderStatus('draft', 'completed'), false);
    assert.equal(canTransitionOrderStatus('confirmed', 'processing'), true);
    assert.equal(canTransitionOrderStatus('confirmed', 'completed'), true);
    assert.equal(canTransitionOrderStatus('completed', 'cancelled'), false);
    assert.equal(canTransitionOrderStatus('cancelled', 'confirmed'), false);

    const history = parseOrderStatusHistory({
      statusHistoryJson: JSON.stringify([
        { timestamp: '2026-06-01T10:00:00Z', status: 'draft', note: 'Created', actorEmail: 'a@b.com' },
        { timestamp: '2026-06-02T12:00:00Z', status: 'confirmed', note: 'Approved', actorEmail: 'c@b.com' },
      ]),
    });
    assert.equal(history[0].status, 'confirmed');
    assert.equal(history[1].status, 'draft');
  });

  it('renders SalesOrdersModuleView cleanly without technical kickers and enforces RBAC visibility', () => {
    const salesCode = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/modules/SalesOrdersModuleView.tsx'),
      'utf-8'
    );
    for (const forbidden of ['Module 05', 'border-l-4', 'Sparkles', 'window.alert']) {
      assert.equal(
        salesCode.includes(forbidden),
        false,
        `SalesOrdersModuleView must not contain '${forbidden}'`
      );
    }

    const baseOrg = {
      id: 1,
      name: 'Nexora Demo Org',
      slug: 'nexora-demo',
      industry: 'Technology',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'Growth OS',
      defaultTaxRate: '18',
      createdAt: '2026-01-01T00:00:00Z',
    };

    const makeCtx = (overrides: Partial<WorkspaceContextValue>): WorkspaceContextValue =>
      ({
        viewMode: 'app',
        setViewMode: () => {},
        activeModule: 'sales-orders',
        setActiveModule: () => {},
        theme: 'light',
        resolvedTheme: 'light',
        setTheme: () => {},
        toggleTheme: () => {},
        authInitializing: false,
        firebaseUser: null,
        userProfile: { id: 1, uid: 'u1', email: 'owner@nexora.io', fullName: 'Owner', isSuperAdmin: false },
        workspaces: [],
        activeOrg: baseOrg as any,
        switchOrganization: () => {},
        actualRole: 'owner',
        effectiveRole: 'owner',
        devRoleSimulationEnabled: false,
        setSimulatedRole: () => {},
        bundle: {
          organization: baseOrg as any,
          effectiveRole: 'owner',
          customers: [{ id: 10, name: 'Confidential Buyer Corp', email: 'buyer@secret.test', isArchived: false }],
          leads: [],
          products: [],
          warehouses: [],
          warehouseStock: [],
          inventoryTransactions: [],
          orders: [
            {
              id: 501,
              customerId: 10,
              orderNumber: 'ORD-SECRET-501',
              customerName: 'Confidential Buyer Corp',
              status: 'confirmed',
              stockDeducted: false,
              subtotalAmount: '1000.00',
              discountAmount: '0.00',
              taxAmount: '180.00',
              totalAmount: '1180.00',
              createdAt: '2026-06-15T10:00:00Z',
              updatedAt: '2026-06-15T10:00:00Z',
              statusHistoryJson: '[]',
            },
          ],
          orderItems: [
            {
              id: 1,
              orderId: 501,
              productName: 'Enterprise Suite',
              sku: 'ENT-01',
              quantity: 2,
              unitPrice: '500.00',
              discountAmount: '0.00',
              taxRate: '18',
              taxAmount: '180.00',
              lineTotal: '1180.00',
            },
          ],
          quotations: [],
          quotationItems: [],
          invoices: [],
          invoiceItems: [],
          payments: [],
          expenses: [],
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
          contactConsents: [],
        } as any,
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
        apiRequest: async () => ({} as any),
        joinWorkspaceWithToken: async () => {},
        formatCurrency: (v: string | number | null | undefined) => `$${Number(v || 0).toFixed(2)}`,
        ...overrides,
      }) as unknown as WorkspaceContextValue;

    const ownerHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: makeCtx({ effectiveRole: 'owner' }) },
        React.createElement(SalesOrdersModuleView)
      )
    );
    assert.ok(ownerHtml.includes('ORD-SECRET-501'));
    assert.ok(ownerHtml.includes('Confidential Buyer Corp'));
    assert.ok(ownerHtml.includes('New Sales Order'));
    assert.ok(ownerHtml.includes('Outstanding Order Amount'));
    assert.ok(ownerHtml.includes('Unbilled'));

    const baseCtx = makeCtx({});
    const restrictedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: {
            ...baseCtx,
            effectiveRole: 'employee',
            bundle: {
              ...baseCtx.bundle!,
              permissions: [
                { role: 'employee', moduleKey: 'sales-orders', canView: false, canCreate: false, canEdit: false, canDelete: false },
              ],
            },
          },
        },
        React.createElement(SalesOrdersModuleView)
      )
    );
    assert.ok(restrictedHtml.includes('Sales &amp; Orders Access Restricted'));
    assert.equal(restrictedHtml.includes('ORD-SECRET-501'), false);
    assert.equal(restrictedHtml.includes('Confidential Buyer Corp'), false);
  });
});
