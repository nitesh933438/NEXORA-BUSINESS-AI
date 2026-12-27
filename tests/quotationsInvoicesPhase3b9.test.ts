import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildInvoicesCsv,
  buildQuotationsCsv,
  computeCommercialDraftTotals,
  computeInvoiceFinancialState,
  computeQuotationsInvoicesOverview,
  extractDocumentCreatorEmail,
  filterAndSortInvoices,
  filterAndSortPayments,
  filterAndSortQuotations,
  filterDocumentAuditLogs,
  getInvoiceAllowedStatusUpdates,
  getQuotationAllowedStatusTransitions,
  getQuotationDisplayStatus,
  isQuotationExpired,
  resolveQuotationsInvoicesPermissions,
  validateCommercialDraft,
  validatePaymentPayload,
} from '../src/lib/quotationsInvoicesModule.ts';
import { filterBundleByRolePermissions } from '../src/lib/crmModule.ts';
import { buildCommercialDocumentHtml } from '../src/utils/pdfDocument.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { QuotationsInvoicesModuleView } from '../src/components/modules/QuotationsInvoicesModuleView.tsx';

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'quotations-invoices',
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

describe('Phase 3B-9 — Quotations & Invoices Unit, RBAC & SSR Verification', () => {
  it('resolves strict fail-closed RBAC permissions including cross-module navigation flags', () => {
    const ownerPerms = resolveQuotationsInvoicesPermissions({ permissions: [] }, 'owner');
    assert.equal(ownerPerms.canView, true);
    assert.equal(ownerPerms.canCreate, true);
    assert.equal(ownerPerms.canEdit, true);
    assert.equal(ownerPerms.canViewCrm, true);
    assert.equal(ownerPerms.canViewSalesOrders, true);

    const missingEmployee = resolveQuotationsInvoicesPermissions({ permissions: [] }, 'employee');
    assert.equal(missingEmployee.canView, false);
    assert.equal(missingEmployee.canCreate, false);
    assert.equal(missingEmployee.canEdit, false);

    // Ensure manager does NOT bypass explicit false flags
    const restrictedManager = resolveQuotationsInvoicesPermissions(
      {
        permissions: [
          {
            role: 'manager',
            moduleKey: 'quotations-invoices',
            canView: true,
            canCreate: false,
            canEdit: false,
            canDelete: false,
          },
          { role: 'manager', moduleKey: 'crm', canView: true, canCreate: false, canEdit: false, canDelete: false },
          { role: 'manager', moduleKey: 'sales-orders', canView: false, canCreate: false, canEdit: false, canDelete: false },
        ],
      },
      'manager'
    );
    assert.equal(restrictedManager.canView, true);
    assert.equal(restrictedManager.canCreate, false);
    assert.equal(restrictedManager.canEdit, false);
    assert.equal(restrictedManager.canViewCrm, true);
    assert.equal(restrictedManager.canViewSalesOrders, false);

    const superAdminPerms = resolveQuotationsInvoicesPermissions({ permissions: [] }, 'employee', {
      isSuperAdmin: true,
    });
    assert.equal(superAdminPerms.canView, true);
    assert.equal(superAdminPerms.canEdit, true);
  });

  it('computes commercial draft totals with exact integer-cent parity and validates invalid payloads', () => {
    const totals = computeCommercialDraftTotals(
      [
        {
          productId: 5,
          sku: 'SKU-1',
          description: 'Annual Enterprise Seat',
          quantity: 3,
          unitPrice: '199.99',
          discountAmount: '49.97',
          taxRate: '18',
        },
        {
          productId: null,
          sku: 'SVC-1',
          description: 'Onboarding Setup',
          quantity: 1,
          unitPrice: '250.00',
          discountAmount: '0',
          taxRate: '5',
        },
      ],
      18
    );

    // Line 1: 3 * 199.99 = 599.97 -> - 49.97 = 550.00 -> 18% = 99.00 -> total 649.00
    // Line 2: 250.00 -> 5% = 12.50 -> total 262.50
    assert.equal(totals.subtotal, 849.97);
    assert.equal(totals.discount, 49.97);
    assert.equal(totals.tax, 111.5);
    assert.equal(totals.total, 911.5);
    assert.equal(totals.items[0].productId, 5);
    assert.equal(totals.items[1].productId, null);

    const validDraft = validateCommercialDraft({
      mode: 'quotation',
      clientName: 'Apex Holdings',
      dueDateOrValidUntil: '2026-12-31',
      lines: [
        {
          description: 'Consulting',
          quantity: 2,
          unitPrice: 500,
          discountAmount: 50,
          taxRate: 18,
        },
      ],
    });
    assert.equal(validDraft.valid, true);

    const invalidDraft = validateCommercialDraft({
      mode: 'invoice',
      clientName: 'A',
      dueDateOrValidUntil: 'bad-date',
      lines: [
        {
          description: '',
          quantity: 0,
          unitPrice: -10,
          discountAmount: 100,
          taxRate: 120,
        },
      ],
    });
    assert.equal(invalidDraft.valid, false);
    assert.ok(invalidDraft.errors.length >= 4);
  });

  it('tracks quotation expiry, conversion locks, and allowed status transitions', () => {
    const expiredQuote = {
      id: 1,
      quotationNumber: 'QTN-101',
      status: 'sent',
      validUntil: '2026-05-01',
    };
    assert.equal(isQuotationExpired(expiredQuote, '2026-06-15'), true);
    const expiredDisplay = getQuotationDisplayStatus(expiredQuote, '2026-06-15');
    assert.equal(expiredDisplay.displayStatus, 'expired');
    assert.deepEqual(getQuotationAllowedStatusTransitions(expiredQuote), [
      'accepted',
      'rejected',
      'draft',
    ]);

    const convertedQuote = {
      id: 2,
      quotationNumber: 'QTN-102',
      status: 'converted',
      validUntil: '2026-05-01',
      convertedInvoiceId: 88,
    };
    assert.equal(isQuotationExpired(convertedQuote, '2026-06-15'), false);
    const convDisplay = getQuotationDisplayStatus(convertedQuote, '2026-06-15');
    assert.equal(convDisplay.isConverted, true);
    assert.equal(convDisplay.displayStatus, 'converted');
    assert.deepEqual(getQuotationAllowedStatusTransitions(convertedQuote), []);
  });

  it('computes invoice financial state, overdue days, and strictly validates payments', () => {
    const overdueInv = {
      id: 21,
      invoiceNumber: 'INV-2026-01',
      status: 'partially_paid',
      dueDate: '2026-06-05',
      totalAmount: '1000.00',
      amountPaid: '400.00',
      balanceDue: '600.00',
    };
    const fin = computeInvoiceFinancialState(overdueInv, '2026-06-15');
    assert.equal(fin.isOverdue, true);
    assert.equal(fin.overdueDays, 10);
    assert.equal(fin.paymentStatus, 'overdue');
    assert.equal(fin.balanceDue, 600);
    // Partially paid invoice should not allow voiding or reverting to draft
    assert.deepEqual(getInvoiceAllowedStatusUpdates(overdueInv, '2026-06-15'), [
      'sent',
      'overdue',
    ]);

    const cancelledInv = {
      id: 22,
      invoiceNumber: 'INV-2026-02',
      status: 'cancelled',
      dueDate: '2026-06-01',
      totalAmount: '500.00',
      amountPaid: '0.00',
      balanceDue: '0.00',
    };
    const cancelledFin = computeInvoiceFinancialState(cancelledInv, '2026-06-15');
    assert.equal(cancelledFin.isCancelled, true);
    assert.equal(cancelledFin.isOverdue, false);
    assert.deepEqual(getInvoiceAllowedStatusUpdates(cancelledInv, '2026-06-15'), []);

    assert.equal(
      validatePaymentPayload({ amount: 0, balanceDue: 600, invoiceStatus: 'issued' }).valid,
      false
    );
    assert.equal(
      validatePaymentPayload({ amount: 650, balanceDue: 600, invoiceStatus: 'partially_paid' }).valid,
      false
    );
    assert.equal(
      validatePaymentPayload({ amount: 100, balanceDue: 0, invoiceStatus: 'paid' }).valid,
      false
    );
    assert.equal(
      validatePaymentPayload({ amount: 100, balanceDue: 500, invoiceStatus: 'cancelled' }).valid,
      false
    );
    const okPay = validatePaymentPayload({
      amount: '600.00',
      balanceDue: 600,
      invoiceStatus: 'partially_paid',
    });
    assert.equal(okPay.valid, true);
    assert.equal(okPay.parsedAmount, 600);
  });

  it('computes all 12 overview KPIs, filters, sorting, audit log attribution, and CSV exports accurately', () => {
    const quotations = [
      { id: 1, quotationNumber: 'QTN-01', customerId: 10, clientName: 'Acme Corp', status: 'draft', validUntil: '2026-06-25', totalAmount: '100.00', createdAt: '2026-06-15T10:00:00Z' },
      { id: 2, quotationNumber: 'QTN-02', customerId: 10, clientName: 'Acme Corp', status: 'sent', validUntil: '2026-06-30', totalAmount: '200.00', createdAt: '2026-06-14T10:00:00Z' },
      { id: 3, quotationNumber: 'QTN-03', customerId: 11, clientName: 'Beta Ltd', status: 'accepted', validUntil: '2026-06-30', totalAmount: '300.00', createdAt: '2026-06-13T10:00:00Z' },
      { id: 4, quotationNumber: 'QTN-04', customerId: 12, clientName: 'Gamma Co', status: 'rejected', validUntil: '2026-06-30', totalAmount: '400.00', createdAt: '2026-06-12T10:00:00Z' },
      { id: 5, quotationNumber: 'QTN-05', customerId: 12, clientName: 'Gamma Co', status: 'sent', validUntil: '2026-06-01', totalAmount: '500.00', createdAt: '2026-05-20T10:00:00Z' },
    ];
    const invoices = [
      { id: 101, invoiceNumber: 'INV-01', customerId: 10, orderId: 50, clientName: 'Acme Corp', status: 'paid', dueDate: '2026-06-10', totalAmount: '1000.00', amountPaid: '1000.00', balanceDue: '0.00', createdAt: '2026-06-01T08:00:00Z' },
      { id: 102, invoiceNumber: 'INV-02', customerId: 11, quotationId: 3, clientName: 'Beta Ltd', status: 'partially_paid', dueDate: '2026-06-10', totalAmount: '500.00', amountPaid: '200.00', balanceDue: '300.00', createdAt: '2026-06-02T08:00:00Z' },
      { id: 103, invoiceNumber: 'INV-03', customerId: 12, clientName: 'Gamma Co', status: 'issued', dueDate: '2026-06-25', totalAmount: '500.00', amountPaid: '0.00', balanceDue: '500.00', createdAt: '2026-06-15T08:00:00Z' },
      { id: 104, invoiceNumber: 'INV-04', customerId: 12, clientName: 'Gamma Co', status: 'cancelled', dueDate: '2026-06-25', totalAmount: '900.00', amountPaid: '0.00', balanceDue: '0.00', createdAt: '2026-06-11T08:00:00Z' },
    ];
    const payments = [
      { id: 201, invoiceId: 101, amount: '1000.00', method: 'Bank Transfer / NEFT', referenceNumber: 'TXN-1', paidAt: '2026-06-05T12:00:00Z' },
      { id: 202, invoiceId: 102, amount: '200.00', method: 'Corporate Card', referenceNumber: 'TXN-2', paidAt: '2026-06-06T12:00:00Z' },
    ];
    const auditLogs = [
      {
        id: 500,
        entityType: 'quotation',
        entityId: '1',
        action: 'QUOTATION_CREATED',
        actorEmail: 'sales.lead@acme.io',
        createdAt: '2026-06-15T10:00:00Z',
        metadataJson: '{"quotationNumber":"QTN-01"}',
      },
    ];

    const nowMs = Date.UTC(2026, 5, 15, 12, 0, 0);
    const overview = computeQuotationsInvoicesOverview(quotations, invoices, payments, nowMs, 'UTC');

    assert.equal(overview.totalQuotations, 5);
    assert.equal(overview.draftQuotations, 1);
    assert.equal(overview.sentQuotations, 1);
    assert.equal(overview.acceptedQuotations, 1);
    assert.equal(overview.rejectedQuotations, 1);
    assert.equal(overview.expiredQuotations, 1);
    assert.equal(overview.rejectedOrExpiredQuotations, 2);
    assert.equal(overview.totalInvoices, 4);
    assert.equal(overview.paidInvoices, 1);
    assert.equal(overview.unpaidInvoices, 2);
    assert.equal(overview.overdueInvoices, 1);
    assert.equal(overview.totalInvoicedAmount, 2000);
    assert.equal(overview.totalCollectedAmount, 1200);
    assert.equal(overview.outstandingAmount, 800);
    assert.equal(overview.collectionRatePct, 60);

    assert.equal(extractDocumentCreatorEmail('quotation', 1, auditLogs), 'sales.lead@acme.io');
    assert.equal(filterDocumentAuditLogs('quotation', 1, auditLogs).length, 1);

    const expiredOnly = filterAndSortQuotations({
      quotations,
      searchQuery: '',
      statusFilter: 'expired',
      todayIso: '2026-06-15',
    });
    assert.deepEqual(
      expiredOnly.map((q) => q.quotationNumber),
      ['QTN-05']
    );

    const overdueInvoicesOnly = filterAndSortInvoices({
      invoices,
      searchQuery: 'Beta',
      statusFilter: 'overdue',
      todayIso: '2026-06-15',
    });
    assert.deepEqual(
      overdueInvoicesOnly.map((i) => i.invoiceNumber),
      ['INV-02']
    );

    const cardPayments = filterAndSortPayments({
      payments,
      invoices,
      searchQuery: 'TXN-2',
      methodFilter: 'Corporate Card',
    });
    assert.equal(cardPayments.length, 1);

    const qCsv = buildQuotationsCsv(quotations, auditLogs, '2026-06-15');
    assert.ok(qCsv.includes('sales.lead@acme.io'));
    assert.ok(qCsv.includes('EXPIRED'));

    const iCsv = buildInvoicesCsv(invoices, [{ id: 50, orderNumber: 'ORD-50' }], quotations, '2026-06-15');
    assert.ok(iCsv.includes('ORD-50'));
    assert.ok(iCsv.includes('QTN-03'));
  });

  it('builds XSS-safe printable HTML with logo filtering, linked references, and signature footer', () => {
    const html = buildCommercialDocumentHtml({
      type: 'INVOICE',
      documentNumber: 'INV-2026-77',
      status: 'partially_paid',
      paymentStatusLabel: 'partially_paid',
      issueDate: '2026-06-15',
      dueDateOrValidUntil: '2026-06-30',
      linkedOrderNumber: 'ORD-770',
      linkedQuotationNumber: 'QTN-310',
      organization: {
        id: 1,
        name: 'Acme <Corp>',
        slug: 'acme',
        industry: 'Tech',
        currency: 'USD',
        timezone: 'UTC',
        tier: 'pro',
        logoUrl: 'https://cdn.example.com/logo.png',
        createdAt: '2026-01-01',
      },
      clientName: '<script>alert(1)</script>Client',
      subtotalAmount: 1000,
      discountAmount: 0,
      taxRate: 18,
      taxAmount: 180,
      totalAmount: 1180,
      amountPaid: 500,
      balanceDue: 680,
      items: [
        {
          sku: 'PRO-1',
          description: 'Cloud Suite',
          quantity: 1,
          unitPrice: 1000,
          discountAmount: 0,
          taxRate: 18,
          taxAmount: 180,
          lineTotal: 1180,
        },
      ],
      payments: [
        {
          id: 9,
          amount: 500,
          method: 'Wire',
          referenceNumber: 'WIRE-01',
          paidAt: '2026-06-15T10:00:00Z',
        },
      ],
      formatCurrency: (v) => `$${Number(v).toFixed(2)}`,
    });

    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;Client'));
    assert.ok(html.includes('https://cdn.example.com/logo.png'));
    assert.ok(html.includes('ORD-770'));
    assert.ok(html.includes('QTN-310'));
    assert.ok(html.includes('Prepared / Authorized By'));

    // Blocks javascript: protocol in logoUrl
    const unsafeLogoHtml = buildCommercialDocumentHtml({
      type: 'QUOTATION',
      documentNumber: 'QTN-1',
      status: 'sent',
      issueDate: '2026-06-15',
      dueDateOrValidUntil: '2026-06-30',
      organization: {
        id: 1,
        name: 'Acme',
        slug: 'acme',
        industry: 'Tech',
        currency: 'USD',
        timezone: 'UTC',
        tier: 'pro',
        logoUrl: 'javascript:alert(1)',
        createdAt: '2026-01-01',
      },
      clientName: 'Client',
      subtotalAmount: 100,
      discountAmount: 0,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 100,
      items: [],
      formatCurrency: (v) => `$${Number(v).toFixed(2)}`,
    });
    assert.ok(!unsafeLogoHtml.includes('javascript:alert(1)'));
  });

  it('enforces multi-tenant RBAC bundle scoping for quotations-invoices permissions', () => {
    const rawBundle = {
      quotations: [{ id: 1, quotationNumber: 'QTN-1', clientName: 'Secret Client', totalAmount: '500.00' }],
      quotationItems: [{ id: 1, quotationId: 1, description: 'Item', lineTotal: '500.00' }],
      invoices: [{ id: 2, invoiceNumber: 'INV-2', clientName: 'Secret Client', status: 'issued', totalAmount: '500.00' }],
      invoiceItems: [{ id: 2, invoiceId: 2, description: 'Item', lineTotal: '500.00' }],
      payments: [{ id: 3, invoiceId: 2, amount: '200.00', method: 'Card' }],
      permissions: [
        { role: 'employee', moduleKey: 'quotations-invoices', canView: false, canCreate: false, canEdit: false, canDelete: false },
      ],
    };

    const denied = filterBundleByRolePermissions(rawBundle, 'employee');
    assert.equal(denied.quotations.length, 0);
    assert.equal(denied.quotationItems.length, 0);
    assert.equal(denied.invoices.length, 0);
    assert.equal(denied.invoiceItems.length, 0);

    const allowed = filterBundleByRolePermissions(
      {
        ...rawBundle,
        permissions: [
          { role: 'employee', moduleKey: 'quotations-invoices', canView: true, canCreate: false, canEdit: false, canDelete: false },
        ],
      },
      'employee'
    );
    assert.equal(allowed.quotations.length, 1);
    assert.equal(allowed.invoices.length, 1);
    assert.equal(allowed.payments.length, 1);
  });

  it('renders QuotationsInvoicesModuleView SSR states cleanly and passes anti-slop guardrails', () => {
    // 1. Restricted state
    const restrictedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: createMockWorkspaceContext({
            effectiveRole: 'employee',
            bundle: { permissions: [] } as any,
          }),
        },
        React.createElement(QuotationsInvoicesModuleView)
      )
    );
    assert.ok(restrictedHtml.includes('Access Restricted'));

    // 2. Populated owner state
    const populatedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: createMockWorkspaceContext({
            bundle: {
              organization: null,
              effectiveRole: 'owner',
              customers: [{ id: 1, name: 'Zenith Labs', email: 'ap@zenith.io' }],
              leads: [],
              products: [{ id: 2, sku: 'Z-10', name: 'Core License', unitPrice: '500.00' }],
              inventoryTransactions: [],
              orders: [{ id: 8, orderNumber: 'ORD-88', customerName: 'Zenith Labs', totalAmount: '590.00' }],
              orderItems: [],
              quotations: [
                {
                  id: 3,
                  quotationNumber: 'QTN-2026-03',
                  customerId: 1,
                  clientName: 'Zenith Labs',
                  status: 'sent',
                  validUntil: '2026-12-20',
                  totalAmount: '590.00',
                  createdAt: '2026-06-15T10:00:00Z',
                },
              ],
              quotationItems: [],
              invoices: [
                {
                  id: 4,
                  invoiceNumber: 'INV-2026-04',
                  customerId: 1,
                  orderId: 8,
                  clientName: 'Zenith Labs',
                  status: 'partially_paid',
                  dueDate: '2026-06-25',
                  totalAmount: '590.00',
                  amountPaid: '290.00',
                  balanceDue: '300.00',
                  createdAt: '2026-06-15T11:00:00Z',
                },
              ],
              invoiceItems: [],
              payments: [
                {
                  id: 5,
                  invoiceId: 4,
                  amount: '290.00',
                  method: 'Bank Transfer / NEFT',
                  referenceNumber: 'UTR-991',
                  paidAt: '2026-06-15T12:00:00Z',
                },
              ],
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
            },
          }),
        },
        React.createElement(QuotationsInvoicesModuleView)
      )
    );

    assert.ok(populatedHtml.includes('Quotations &amp; Invoices'));
    assert.ok(populatedHtml.includes('New Quotation'));
    assert.ok(populatedHtml.includes('Create Invoice'));
    assert.ok(populatedHtml.includes('Total Quotations'));
    assert.ok(populatedHtml.includes('Total Invoiced Amount'));
    assert.ok(populatedHtml.includes('Outstanding Amount'));
    assert.ok(populatedHtml.includes('Payments &amp; Receivables'));
    assert.ok(populatedHtml.includes('INV-2026-04'));

    // Anti-slop source checks across new/updated UI files
    const uiFiles = [
      'src/components/modules/QuotationsInvoicesModuleView.tsx',
      'src/components/modules/quotationsInvoices/CommercialBadges.tsx',
      'src/components/modules/quotationsInvoices/CommercialBuilderModal.tsx',
      'src/components/modules/quotationsInvoices/QuotationDetailDrawer.tsx',
      'src/components/modules/quotationsInvoices/InvoiceDetailDrawer.tsx',
      'src/components/modules/quotationsInvoices/RecordPaymentModal.tsx',
    ];
    for (const relPath of uiFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.equal(content.includes('border-l-4'), false, `${relPath} must not contain border-l-4`);
      assert.equal(content.includes('Sparkles'), false, `${relPath} must not contain Sparkles`);
      assert.equal(content.includes('window.alert'), false, `${relPath} must not call window.alert`);
      assert.equal(content.includes('window.open'), false, `${relPath} must not call window.open`);
      assert.equal(content.includes('Module 07'), false, `${relPath} must not include fake Module 07 kicker`);
    }
  });
});
