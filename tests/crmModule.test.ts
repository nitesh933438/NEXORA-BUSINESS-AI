import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  campaigns,
  contactConsents,
  conversationMessages,
  conversations,
  customers,
  expenses,
  incomes,
  invoices,
  leads,
  orders,
  organizationMemberships,
  products,
  projects,
  quotations,
  rolesPermissions,
  tasks,
  users,
} from '../src/db/schema.ts';
import {
  getCustomerProfile360,
  importCustomersBatchWorkflow,
} from '../src/db/workflows.ts';
import * as aiTools from '../src/db/aiTools.ts';
import { executeAuthorizedAiToolCall } from '../src/db/aiWorkflow.ts';
import {
  buildCsvDocument,
  getUtf8ByteLength,
  MAX_CSV_BYTES,
  sanitizeCsvCell,
} from '../src/lib/csv.ts';
import {
  addDaysToIsoDate,
  buildCrmContactsDirectory,
  buildCustomerArchivePayload,
  buildCustomersCsvContent,
  canConvertLeadToCustomer,
  classifyCustomerCategory,
  classifyFollowUpStatus,
  computeCustomer360Summary,
  computeCustomerOverviewMetrics,
  computeLeadPipelineMetrics,
  detectLeadEmailConflict,
  extractCustomerTags,
  extractLeadSources,
  filterAndSortCustomers,
  filterAndSortLeads,
  filterBundleByRolePermissions,
  filterContactsDirectory,
  getFutureIsoDate,
  getTodayIsoDate,
  groupLeadsByPipelineStage,
  parseCustomersCsvText,
  parseLeadTimeline,
  resolveCrmPermissions,
  sanitizeCustomerNotesForLeadAccess,
  toggleCustomerNoteTag,
  validateCustomerForm,
  validateLeadForm,
} from '../src/lib/crmModule.ts';
import {
  getVisibleCategoriesForRole,
  getVisibleModulesForRole,
  isModuleVisibleInNav,
  lockBodyScroll,
} from '../src/lib/appShell.ts';
import {
  dispatchOverlayEscape,
  getOverlayStackIds,
  getOverlayZIndexClass,
  isTopmostOverlay,
  registerOverlay,
  resetOverlayManagerForTesting,
} from '../src/lib/overlayManager.ts';
import { NEXORA_MODULES } from '../src/config/modules.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { ToastNotification } from '../src/components/ui/Feedback.tsx';
import { CrmModuleView } from '../src/components/modules/CrmModuleView.tsx';
import { LeadsModuleView } from '../src/components/modules/LeadsModuleView.tsx';

describe('Phase UI-5A — CRM, Leads, Customers & Contacts Unit & Integration Suite', () => {
  describe('1. Pure Business Logic, Metrics & Permissions', () => {
    it('resolves role permissions from bundle.permissions, enforces custom overrides, and fails closed for missing/empty/malformed non-owner permissions', () => {
      // Non-owners fail closed when bundle or permissions are missing, empty, or malformed
      for (const role of ['employee', 'manager', 'admin'] as const) {
        const missingBundle = resolveCrmPermissions(null, role);
        assert.equal(missingBundle.crm.canView, false);
        assert.equal(missingBundle.crm.canCreate, false);
        assert.equal(missingBundle.leads.canView, false);
        assert.equal(missingBundle.leads.canEdit, false);

        const emptyBundle = resolveCrmPermissions({ permissions: [] }, role);
        assert.equal(emptyBundle.crm.canView, false);
        assert.equal(emptyBundle.leads.canView, false);
      }

      // Malformed non-boolean permission entries fail closed for non-owners
      const malformedPerms = resolveCrmPermissions(
        {
          permissions: [
            { role: 'employee', moduleKey: 'crm', canView: 'true', canCreate: 1, canEdit: {}, canDelete: false } as any,
            { role: 'employee', moduleKey: 'leads', canView: null, canCreate: true, canEdit: true, canDelete: false } as any,
          ],
        },
        'employee'
      );
      assert.equal(malformedPerms.crm.canView, false);
      assert.equal(malformedPerms.crm.canCreate, false);
      assert.equal(malformedPerms.leads.canView, false);
      assert.equal(malformedPerms.leads.canCreate, false);

      // Legitimate owner & Super Admin retain access cleanly
      const ownerDefault = resolveCrmPermissions(null, 'owner');
      assert.equal(ownerDefault.crm.canView, true);
      assert.equal(ownerDefault.crm.canCreate, true);
      assert.equal(ownerDefault.leads.canView, true);

      const superAdminEmp = resolveCrmPermissions({ permissions: [] }, 'employee', {
        isSuperAdmin: true,
      });
      assert.equal(superAdminEmp.crm.canView, true);
      assert.equal(superAdminEmp.leads.canEdit, true);

      const customBundle = {
        permissions: [
          {
            role: 'employee',
            moduleKey: 'crm',
            canView: true,
            canCreate: true,
            canEdit: false,
            canDelete: false,
          },
          {
            role: 'employee',
            moduleKey: 'leads',
            canView: true,
            canCreate: false,
            canEdit: false,
            canDelete: false,
          },
        ],
      };
      const overridden = resolveCrmPermissions(customBundle, 'employee');
      assert.equal(overridden.crm.canCreate, true);
      assert.equal(overridden.crm.canEdit, false);
      assert.equal(overridden.leads.canCreate, false);
      assert.equal(overridden.leads.canEdit, false);
    });

    it('computes accurate customer overview metrics using integer-cent sums and overdue date detection', () => {
      const nowMs = Date.parse('2026-06-15T12:00:00Z');
      const customers = [
        {
          id: 1,
          status: 'active',
          isArchived: false,
          lifetimeValue: '1000.15',
          followUpDate: '2026-06-10', // overdue
          taxId: '27AAACN1234F1Z5',
        },
        {
          id: 2,
          status: 'onboarding',
          isArchived: false,
          lifetimeValue: '250.25',
          followUpDate: '2026-06-20', // upcoming
          taxId: '',
        },
        {
          id: 3,
          status: 'churn_risk',
          isArchived: false,
          lifetimeValue: '100.00',
          followUpDate: null,
          taxId: null,
        },
        {
          id: 4,
          status: 'archived',
          isArchived: true,
          lifetimeValue: '9999.00',
          followUpDate: '2026-06-01',
          taxId: 'ARCHIVED_TAX',
        },
      ];

      const metrics = computeCustomerOverviewMetrics(customers, nowMs);
      assert.equal(metrics.activeCount, 3);
      assert.equal(metrics.archivedCount, 1);
      assert.equal(metrics.onboardingCount, 1);
      assert.equal(metrics.churnRiskCount, 1);
      assert.equal(metrics.totalLifetimeValue, 1350.4);
      assert.equal(metrics.followUpsDueCount, 2);
      assert.equal(metrics.overdueFollowUpsCount, 1);
      assert.equal(metrics.taxVerifiedCount, 1);
    });

    it('computes accurate lead pipeline metrics and conversion rate', () => {
      const nowMs = Date.parse('2026-06-15T12:00:00Z');
      const leads = [
        { id: 1, stage: 'qualified', estimatedValue: '10000.50', followUpDate: '2026-06-01' },
        { id: 2, stage: 'proposal', estimatedValue: '5000.25', followUpDate: '2026-06-25' },
        { id: 3, stage: 'won', estimatedValue: '20000.00', convertedCustomerId: 11, followUpDate: '2026-05-01' },
        { id: 4, stage: 'lost', estimatedValue: '4000.00', followUpDate: '2026-05-01' },
      ];

      const stats = computeLeadPipelineMetrics(leads, nowMs);
      assert.equal(stats.totalCount, 4);
      assert.equal(stats.openCount, 2);
      assert.equal(stats.wonCount, 1);
      assert.equal(stats.lostCount, 1);
      assert.equal(stats.openPipelineValue, 15000.75);
      assert.equal(stats.wonValue, 20000);
      assert.equal(stats.totalPipelineValue, 39000.75);
      assert.equal(stats.conversionRate, 25);
      // Only open leads count as overdue follow-ups (lead 1)
      assert.equal(stats.overdueFollowUpsCount, 1);
    });

    it('filters and sorts customers, leads, and unified contacts directory deterministically', () => {
      const customers = [
        { id: 1, name: 'Zed Corp', email: 'zed@co.io', company: 'Zed', status: 'active', isArchived: false, lifetimeValue: '500' },
        { id: 2, name: 'Alpha Inc', email: 'alpha@co.io', company: 'Alpha', status: 'churn_risk', isArchived: false, lifetimeValue: '3000' },
        { id: 3, name: 'Old Co', email: 'old@co.io', company: 'Old', status: 'archived', isArchived: true, lifetimeValue: '900' },
      ];
      const byLtv = filterAndSortCustomers(customers, {
        archiveTab: 'active',
        statusFilter: 'all',
        searchQuery: '',
        sortBy: 'ltv',
      });
      assert.deepEqual(
        byLtv.map((c) => c.id),
        [2, 1]
      );

      const leads = [
        { id: 10, title: 'Small Deal', contactName: 'Ben', email: 'ben@x.io', stage: 'new', priority: 'low', estimatedValue: '500', assignedEmployeeId: 7 },
        { id: 11, title: 'Enterprise Deal', contactName: 'Cara', email: 'cara@x.io', stage: 'proposal', priority: 'urgent', estimatedValue: '50000', assignedEmployeeId: null },
      ];
      const filteredLeads = filterAndSortLeads(leads, {
        stageFilter: 'all',
        priorityFilter: 'all',
        assigneeFilter: 'unassigned',
        searchQuery: '',
        sortBy: 'priority',
      });
      assert.deepEqual(
        filteredLeads.map((l) => l.id),
        [11]
      );

      const contacts = buildCrmContactsDirectory(customers, leads, [
        { customerId: 2, channel: 'whatsapp', status: 'opt_in' },
      ]);
      assert.equal(contacts.length, 5);
      const alphaContact = contacts.find((c) => c.key === 'customer-2');
      assert.equal(alphaContact?.whatsappConsent, 'opt_in');

      const leadOnlyContacts = filterContactsDirectory(contacts, {
        sourceFilter: 'lead',
        searchQuery: 'cara',
      });
      assert.equal(leadOnlyContacts.length, 1);
      assert.equal(leadOnlyContacts[0].sourceId, 11);
    });

    it('fixes customer restore payload so status="archived" resets cleanly to "active"', () => {
      const archivedCustomer = {
        id: 12,
        name: 'Restored Account',
        email: 'restored@example.com',
        status: 'archived',
        isArchived: true,
        lifetimeValue: '1200.00',
      };
      const restorePayload = buildCustomerArchivePayload(archivedCustomer, false);
      assert.equal(restorePayload.isArchived, false);
      assert.equal(restorePayload.status, 'active');

      const archivePayload = buildCustomerArchivePayload(
        { ...archivedCustomer, status: 'active', isArchived: false },
        true
      );
      assert.equal(archivePayload.isArchived, true);
      assert.equal(archivePayload.status, 'archived');
    });

    it('normalizes Lead activity timeline JSON from backend {event, detail, actorEmail} and sorts newest-first', () => {
      const rawJson = JSON.stringify([
        {
          timestamp: '2026-06-01T10:00:00.000Z',
          actorEmail: 'rep@nexora.io',
          event: 'LEAD_CREATED',
          detail: 'Lead created in stage QUALIFIED',
        },
        {
          timestamp: '2026-06-02T14:30:00.000Z',
          actorEmail: 'manager@nexora.io',
          event: 'FOLLOW_UP_NOTE',
          detail: 'Sent enterprise SLA draft',
        },
      ]);
      const entries = parseLeadTimeline(rawJson);
      assert.equal(entries.length, 2);
      assert.equal(entries[0].event, 'FOLLOW_UP_NOTE');
      assert.equal(entries[0].detail, 'Sent enterprise SLA draft');
      assert.equal(entries[0].actorEmail, 'manager@nexora.io');
      assert.equal(entries[1].event, 'LEAD_CREATED');

      assert.deepEqual(parseLeadTimeline('invalid-json{'), []);
    });

    it('parses quoted CSV values properly and validates customer & lead forms', () => {
      const csv =
        'name,email,company,address,lifetimeValue\n' +
        '"Priya Nair","priya@acme.in","Acme, Inc.","Suite 400, Mumbai","12500"';
      const parsed = parseCustomersCsvText(csv);
      assert.equal(parsed.error, undefined);
      assert.equal(parsed.rows.length, 1);
      assert.equal(parsed.rows[0].company, 'Acme, Inc.');
      assert.equal(parsed.rows[0].address, 'Suite 400, Mumbai');

      const exported = buildCustomersCsvContent([
        {
          id: 1,
          name: 'Priya',
          email: 'priya@acme.in',
          company: 'Acme "Global"',
          status: 'active',
          lifetimeValue: '12500',
        },
      ]);
      assert.ok(exported.includes('"Acme ""Global"""'));

      const badCust = validateCustomerForm({ name: 'A', email: 'bad', lifetimeValue: '-5' });
      assert.equal(badCust.isValid, false);
      assert.ok(badCust.errors.name);
      assert.ok(badCust.errors.email);
      assert.ok(badCust.errors.lifetimeValue);

      const badLead = validateLeadForm({
        title: 'X',
        contactName: 'Y',
        email: 'nope',
        estimatedValue: '-1',
      });
      assert.equal(badLead.isValid, false);
      assert.ok(badLead.errors.title);
      assert.ok(badLead.errors.contactName);
      assert.ok(badLead.errors.email);
      assert.ok(badLead.errors.estimatedValue);

      assert.equal(classifyFollowUpStatus('2026-06-09', '2026-06-10'), 'overdue');
      assert.equal(classifyFollowUpStatus('2026-06-10', '2026-06-10'), 'today');
      assert.equal(classifyFollowUpStatus('2026-06-15', '2026-06-10'), 'upcoming');
      assert.equal(classifyFollowUpStatus('', '2026-06-10'), 'none');
    });

    it('HIGH-1: manages nested overlay stack z-index classes, topmost-only Escape dispatch, and reference-counted scroll lock', () => {
      resetOverlayManagerForTesting();
      let drawerClosed = 0;
      let modalClosed = 0;
      let confirmClosed = 0;

      const unregisterDrawer = registerOverlay('drawer-360', () => {
        drawerClosed++;
      });
      assert.deepEqual(getOverlayStackIds(), ['drawer-360']);
      assert.equal(getOverlayZIndexClass('drawer-360'), 'z-50');
      assert.equal(isTopmostOverlay('drawer-360'), true);

      const unregisterModal = registerOverlay('modal-edit', () => {
        modalClosed++;
      });
      assert.deepEqual(getOverlayStackIds(), ['drawer-360', 'modal-edit']);
      assert.equal(getOverlayZIndexClass('drawer-360'), 'z-50');
      assert.equal(getOverlayZIndexClass('modal-edit'), 'z-[60]');
      assert.equal(isTopmostOverlay('drawer-360'), false);
      assert.equal(isTopmostOverlay('modal-edit'), true);

      const unregisterConfirm = registerOverlay('confirm-convert', () => {
        confirmClosed++;
      });
      assert.equal(getOverlayZIndexClass('confirm-convert'), 'z-[70]');

      // First Escape closes only the topmost overlay ('confirm-convert')
      const closedFirst = dispatchOverlayEscape({
        key: 'Escape',
        preventDefault: () => {},
      });
      assert.equal(closedFirst, 'confirm-convert');
      assert.equal(confirmClosed, 1);
      assert.equal(modalClosed, 0);
      assert.equal(drawerClosed, 0);
      unregisterConfirm();

      // Second Escape closes 'modal-edit' while parent drawer remains open
      const closedSecond = dispatchOverlayEscape({
        key: 'Escape',
        preventDefault: () => {},
      });
      assert.equal(closedSecond, 'modal-edit');
      assert.equal(modalClosed, 1);
      assert.equal(drawerClosed, 0);
      unregisterModal();

      // Final Escape closes the parent drawer
      const closedThird = dispatchOverlayEscape({
        key: 'Escape',
        preventDefault: () => {},
      });
      assert.equal(closedThird, 'drawer-360');
      assert.equal(drawerClosed, 1);
      unregisterDrawer();
      resetOverlayManagerForTesting();
    });

    it('MEDIUM-1 & MEDIUM-2: enforces dual lead conversion permission, bundle redaction, and nav visibility rules', () => {
      assert.equal(
        canConvertLeadToCustomer({
          leads: { canView: true, canCreate: true, canEdit: true, canDelete: false },
          crm: { canView: true, canCreate: false, canEdit: false, canDelete: false },
        }),
        false
      );
      assert.equal(
        canConvertLeadToCustomer({
          leads: { canView: true, canCreate: false, canEdit: false, canDelete: false },
          crm: { canView: true, canCreate: true, canEdit: true, canDelete: false },
        }),
        false
      );
      assert.equal(
        canConvertLeadToCustomer({
          leads: { canView: true, canCreate: true, canEdit: true, canDelete: false },
          crm: { canView: true, canCreate: true, canEdit: false, canDelete: false },
        }),
        true
      );

      const sampleBundle = {
        customers: [{ id: 1, name: 'Acme', email: 'acme@test.io' }],
        leads: [{ id: 2, title: 'Deal', email: 'deal@test.io' }],
        contactConsents: [
          { id: 10, customerId: 1, leadId: null, channel: 'whatsapp', status: 'opt_in' },
          { id: 11, customerId: null, leadId: 2, channel: 'email', status: 'opt_in' },
        ],
        permissions: [
          { role: 'employee', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
          { role: 'employee', moduleKey: 'leads', canView: true, canCreate: true, canEdit: true, canDelete: false },
        ],
      };

      const redactedCrm = filterBundleByRolePermissions(sampleBundle, 'employee');
      assert.equal(redactedCrm.customers.length, 0);
      assert.equal(redactedCrm.leads.length, 1);
      assert.equal(redactedCrm.contactConsents.length, 1);
      assert.equal(redactedCrm.contactConsents[0].id, 11);

      const crmMod = NEXORA_MODULES.find((m) => m.id === 'crm')!;
      const leadsMod = NEXORA_MODULES.find((m) => m.id === 'leads')!;
      assert.equal(isModuleVisibleInNav(crmMod, 'employee', false, sampleBundle.permissions), false);
      assert.equal(isModuleVisibleInNav(leadsMod, 'employee', false, sampleBundle.permissions), true);
      assert.equal(
        getVisibleModulesForRole('employee', false, NEXORA_MODULES, sampleBundle.permissions).some(
          (m) => m.id === 'crm'
        ),
        false
      );
      assert.equal(
        getVisibleCategoriesForRole('employee', false, NEXORA_MODULES, sampleBundle.permissions)
          .flatMap((c) => c.modules)
          .some((m) => m.id === 'crm'),
        false
      );
    });

    it('LOW-1: evaluates organization IANA timezone dates accurately across UTC midnight & invalid timezone fallback', () => {
      // 2026-06-15T20:30:00Z -> already 2026-06-16 in Asia/Kolkata (UTC+5:30), still 2026-06-15 in UTC & America/New_York
      const lateUtcMs = Date.parse('2026-06-15T20:30:00Z');
      assert.equal(getTodayIsoDate(lateUtcMs, 'UTC'), '2026-06-15');
      assert.equal(getTodayIsoDate(lateUtcMs, 'Asia/Kolkata'), '2026-06-16');
      assert.equal(getTodayIsoDate(lateUtcMs, 'Invalid/Timezone'), '2026-06-15');
      assert.equal(getFutureIsoDate(3, lateUtcMs, 'Asia/Kolkata'), '2026-06-19');

      // 2026-06-15T03:30:00Z -> still 2026-06-14 in America/New_York (EDT UTC-4)
      const earlyUtcMs = Date.parse('2026-06-15T03:30:00Z');
      assert.equal(getTodayIsoDate(earlyUtcMs, 'America/New_York'), '2026-06-14');

      const custMetricsIst = computeCustomerOverviewMetrics(
        [{ id: 1, status: 'active', isArchived: false, lifetimeValue: '100', followUpDate: '2026-06-15' }],
        lateUtcMs,
        'Asia/Kolkata'
      );
      const custMetricsUtc = computeCustomerOverviewMetrics(
        [{ id: 1, status: 'active', isArchived: false, lifetimeValue: '100', followUpDate: '2026-06-15' }],
        lateUtcMs,
        'UTC'
      );
      assert.equal(custMetricsIst.overdueFollowUpsCount, 1);
      assert.equal(custMetricsUtc.overdueFollowUpsCount, 0);

      const leadMetricsIst = computeLeadPipelineMetrics(
        [{ id: 1, stage: 'qualified', estimatedValue: '1000', followUpDate: '2026-06-15' }],
        lateUtcMs,
        'Asia/Kolkata'
      );
      assert.equal(leadMetricsIst.overdueFollowUpsCount, 1);
    });

    it('LOW-2: handles RFC-4180 multiline fields, UTF-8 BOM, header normalization, Unicode, and malformed CSV errors', () => {
      const bomMultilineCsv =
        '\uFEFF"Name","E-mail",Company,"Phone Number",GSTIN,"Billing Address",LTV\r\n' +
        '"Anjali — Patel","anjali@solaris.in","Solaris ""North"" Ltd","+91 98201 11223","27AABCS1429B1Z","Plot 14, Sector 18\nGurugram, Haryana",42500.50\r\n' +
        '"Liam O\'Connor",liam@dublin.ie,,"+353 1 555 0100",,,0';

      const parsed = parseCustomersCsvText(bomMultilineCsv);
      assert.equal(parsed.error, undefined);
      assert.equal(parsed.rows.length, 2);
      assert.equal(parsed.rows[0].name, 'Anjali — Patel');
      assert.equal(parsed.rows[0].email, 'anjali@solaris.in');
      assert.equal(parsed.rows[0].company, 'Solaris "North" Ltd');
      assert.equal(parsed.rows[0].taxId, '27AABCS1429B1Z');
      assert.equal(parsed.rows[0].address, 'Plot 14, Sector 18\nGurugram, Haryana');
      assert.equal(parsed.rows[0].lifetimeValue, '42500.50');
      assert.equal(parsed.rows[1].company, '');
      assert.equal(parsed.rows[1].taxId, '');

      const unclosed = parseCustomersCsvText('name,email\n"Broken User,broken@test.io');
      assert.ok(unclosed.error && unclosed.error.includes('unclosed quote'));

      const badTrailing = parseCustomersCsvText('name,email\n"Foo"bar,foo@test.io');
      assert.ok(badTrailing.error && badTrailing.error.includes('unexpected character'));

      const missingHeader = parseCustomersCsvText('name,phone\nAlice,+12345');
      assert.ok(missingHeader.error && missingHeader.error.includes('"name" and "email"'));

      const hugeRows = Array.from({ length: 505 }, (_, i) => `User ${i},u${i}@test.io`).join('\n');
      const capped = parseCustomersCsvText(`name,email\n${hugeRows}`);
      assert.ok(capped.error && capped.error.includes('500 customer rows'));
    });

    it('MEDIUM-2A: redacts CRM & Lead auditLogs and cross-module metadata without mutating original bundle', () => {
      const originalMetaCust = JSON.stringify({
        name: 'Alice Sensitive',
        email: 'alice@secret.io',
        company: 'Secret Corp',
        taxId: 'TAX-999',
      });
      const originalMetaLead = JSON.stringify({
        title: 'Big Secret Lead',
        stage: 'proposal',
        priority: 'urgent',
        estimatedValue: '99000',
        assignedToName: 'Rep Secret',
      });
      const originalMetaConvert = JSON.stringify({
        leadId: 2,
        customerId: 1,
        customerName: 'Alice Sensitive',
      });
      const baseAuditLogs = [
        { id: 1, entityType: 'customer', action: 'CUSTOMER_CREATED', entityId: '1', metadataJson: originalMetaCust },
        { id: 2, entityType: 'lead', action: 'LEAD_UPDATED', entityId: '2', metadataJson: originalMetaLead },
        { id: 3, entityType: 'lead', action: 'LEAD_CONVERTED_TO_CUSTOMER', entityId: '2', metadataJson: originalMetaConvert },
        { id: 4, entityType: 'invoice', action: 'INVOICE_ISSUED', entityId: '10', metadataJson: JSON.stringify({ invoiceNumber: 'INV-10' }) },
        { id: 5, entityType: 'order', action: 'ORDER_CREATED', entityId: '11', metadataJson: '{malformed-json' },
      ];
      const baseBundle = {
        customers: [{ id: 1, name: 'Alice Sensitive', email: 'alice@secret.io' }],
        leads: [{ id: 2, title: 'Big Secret Lead', email: 'lead@secret.io' }],
        contactConsents: [],
        auditLogs: baseAuditLogs,
        permissions: [
          { role: 'employee', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
          { role: 'employee', moduleKey: 'leads', canView: true, canCreate: false, canEdit: false, canDelete: false },
        ],
      };

      // CRM-only denial: drops customer audit log & scrubs customerName from LEAD_CONVERTED_TO_CUSTOMER, keeps invoice & malformed order intact
      const crmDenied = filterBundleByRolePermissions(baseBundle, 'employee');
      assert.equal(crmDenied.auditLogs.some((l: any) => l.id === 1), false);
      assert.equal(crmDenied.auditLogs.some((l: any) => l.id === 2), true);
      const convertLog = crmDenied.auditLogs.find((l: any) => l.id === 3);
      assert.ok(convertLog);
      assert.equal(convertLog.metadataJson.includes('Alice Sensitive'), false);
      assert.equal(convertLog.metadataJson.includes('customerId'), false);
      assert.equal(crmDenied.auditLogs.some((l: any) => l.id === 4), true);
      assert.equal(crmDenied.auditLogs.some((l: any) => l.id === 5), true);
      // Original bundle remains untouched
      assert.equal(baseBundle.auditLogs.length, 5);
      assert.ok(baseBundle.auditLogs[2].metadataJson.includes('Alice Sensitive'));

      // Leads-only denial: drops lead audit logs (id 2, 3), preserves customer log (id 1) & unrelated (id 4, 5)
      const leadsDenied = filterBundleByRolePermissions(
        {
          ...baseBundle,
          permissions: [
            { role: 'employee', moduleKey: 'crm', canView: true, canCreate: false, canEdit: false, canDelete: false },
            { role: 'employee', moduleKey: 'leads', canView: false, canCreate: false, canEdit: false, canDelete: false },
          ],
        },
        'employee'
      );
      assert.deepEqual(
        leadsDenied.auditLogs.map((l: any) => l.id),
        [1, 4, 5]
      );

      // Both denied (or missing permissions): keeps only unrelated auditLogs (4, 5)
      const bothDenied = filterBundleByRolePermissions(
        { ...baseBundle, permissions: [] },
        'employee'
      );
      assert.deepEqual(
        bothDenied.auditLogs.map((l: any) => l.id),
        [4, 5]
      );

      // Both allowed: preserves all 5 logs and original metadata
      const bothAllowed = filterBundleByRolePermissions(
        {
          ...baseBundle,
          permissions: [
            { role: 'employee', moduleKey: 'crm', canView: true, canCreate: false, canEdit: false, canDelete: false },
            { role: 'employee', moduleKey: 'leads', canView: true, canCreate: false, canEdit: false, canDelete: false },
          ],
        },
        'employee'
      );
      assert.equal(bothAllowed.auditLogs.length, 5);
      assert.ok(bothAllowed.auditLogs[2].metadataJson.includes('Alice Sensitive'));

      // Malformed conversion metadata when CRM denied is scrubbed safely without throwing
      const malformedConvertBundle = {
        ...baseBundle,
        auditLogs: [
          { id: 99, entityType: 'lead', action: 'LEAD_CONVERTED_TO_CUSTOMER', entityId: '2', metadataJson: '{corrupted:Alice Sensitive' },
        ],
      };
      const malformedRes = filterBundleByRolePermissions(malformedConvertBundle, 'employee');
      assert.equal(malformedRes.auditLogs.length, 1);
      assert.equal(malformedRes.auditLogs[0].metadataJson, '{}');
    });

    it('LOW-1 DST: computes DST-safe organization calendar dates across fall-back, spring-forward, month-end, year-end, invalid tz, and negative/invalid days', () => {
      // America/New_York Fall-Back DST (2026-11-01T04:30:00.000Z = 2026-11-01 00:30 EDT)
      const fallBackUtcMs = Date.parse('2026-11-01T04:30:00.000Z');
      assert.equal(getTodayIsoDate(fallBackUtcMs, 'America/New_York'), '2026-11-01');
      assert.equal(getFutureIsoDate(0, fallBackUtcMs, 'America/New_York'), '2026-11-01');
      assert.equal(getFutureIsoDate(1, fallBackUtcMs, 'America/New_York'), '2026-11-02');
      assert.equal(getFutureIsoDate(3, fallBackUtcMs, 'America/New_York'), '2026-11-04');
      assert.equal(getFutureIsoDate(-1, fallBackUtcMs, 'America/New_York'), '2026-10-31');

      // America/New_York Spring-Forward DST (2026-03-08T05:30:00.000Z = 2026-03-08 00:30 EST)
      const springFwdUtcMs = Date.parse('2026-03-08T05:30:00.000Z');
      assert.equal(getTodayIsoDate(springFwdUtcMs, 'America/New_York'), '2026-03-08');
      assert.equal(getFutureIsoDate(1, springFwdUtcMs, 'America/New_York'), '2026-03-09');
      assert.equal(getFutureIsoDate(3, springFwdUtcMs, 'America/New_York'), '2026-03-11');

      // Month-end, leap year, and year-end rollovers
      assert.equal(getFutureIsoDate(1, Date.parse('2026-01-31T12:00:00Z'), 'UTC'), '2026-02-01');
      assert.equal(getFutureIsoDate(1, Date.parse('2024-02-28T12:00:00Z'), 'UTC'), '2024-02-29');
      assert.equal(getFutureIsoDate(1, Date.parse('2026-12-31T12:00:00Z'), 'UTC'), '2027-01-01');
      assert.equal(getFutureIsoDate(-1, Date.parse('2026-01-01T12:00:00Z'), 'UTC'), '2025-12-31');

      // Asia/Kolkata, invalid timezone fallback to UTC, and NaN/Infinity handling
      assert.equal(getFutureIsoDate(1, Date.parse('2026-06-15T20:30:00Z'), 'Asia/Kolkata'), '2026-06-17');
      assert.equal(getFutureIsoDate(1, Date.parse('2026-06-15T20:30:00Z'), 'Invalid/Zone'), '2026-06-16');
      assert.equal(getFutureIsoDate(Number.NaN, fallBackUtcMs, 'America/New_York'), '2026-11-01');
      assert.equal(getFutureIsoDate(Number.POSITIVE_INFINITY, fallBackUtcMs, 'UTC'), '2026-11-01');
    });

    it('LOW-2A: enforces actual UTF-8 byte limit on CSV imports including multibyte Unicode boundaries', () => {
      const header = 'name,email\n';
      const row = 'A,a@b.co\n';
      const headerBytes = getUtf8ByteLength(header);

      // ASCII exact-at-limit (524,288 bytes) -> passes byte limit check (header + ASCII padding)
      const exactAsciiLen = MAX_CSV_BYTES - headerBytes;
      const exactAsciiCsv = header + 'A'.repeat(exactAsciiLen - 8) + ',a@b.co\n';
      // Adjust exact byte count to MAX_CSV_BYTES
      const padExact = MAX_CSV_BYTES - getUtf8ByteLength(`${header},a@b.co`);
      const exactLimitAscii = `${header}${'A'.repeat(padExact)},a@b.co`;
      assert.equal(getUtf8ByteLength(exactLimitAscii), MAX_CSV_BYTES);
      const parsedExactAscii = parseCustomersCsvText(exactLimitAscii);
      assert.equal(parsedExactAscii.error, undefined);
      assert.equal(parsedExactAscii.rows.length, 1);

      // 1 byte over limit (524,289 bytes) -> rejected cleanly
      const oneOverAscii = `${exactLimitAscii}x`;
      assert.equal(getUtf8ByteLength(oneOverAscii), MAX_CSV_BYTES + 1);
      const rejectedOverAscii = parseCustomersCsvText(oneOverAscii);
      assert.ok(rejectedOverAscii.error?.includes('512 KB maximum size limit'));

      // Multibyte '₹' (3 UTF-8 bytes each): string length ~174,767 < 524,288, but UTF-8 bytes > 524,288 -> MUST reject
      const rupeeCountOver = Math.ceil((MAX_CSV_BYTES - headerBytes) / 3) + 1;
      const multibyteOverCsv = `${header}${'₹'.repeat(rupeeCountOver)},a@b.co`;
      assert.ok(multibyteOverCsv.length < MAX_CSV_BYTES);
      assert.ok(getUtf8ByteLength(multibyteOverCsv) > MAX_CSV_BYTES);
      const rejectedMultibyte = parseCustomersCsvText(multibyteOverCsv);
      assert.ok(rejectedMultibyte.error?.includes('512 KB maximum size limit'));

      // Multibyte '₹' just under/at limit -> accepted cleanly
      const rupeeFitCount = Math.floor((MAX_CSV_BYTES - headerBytes - 7) / 3);
      const multibyteFitCsv = `${header}${'₹'.repeat(rupeeFitCount)},a@b.co`;
      assert.ok(getUtf8ByteLength(multibyteFitCsv) <= MAX_CSV_BYTES);
      const acceptedMultibyte = parseCustomersCsvText(multibyteFitCsv);
      assert.equal(acceptedMultibyte.error, undefined);
      assert.equal(acceptedMultibyte.rows.length, 1);
      assert.ok(row.length > 0);
    });

    it('LOW-2B: neutralizes all 6 CSV formula-injection triggers while preserving negative numbers, quotes, commas, multiline text, and Unicode without double-sanitizing', () => {
      assert.equal(sanitizeCsvCell('=CMD()'), "'=CMD()");
      assert.equal(sanitizeCsvCell('+SUM(1,1)'), "'+SUM(1,1)");
      assert.equal(sanitizeCsvCell('-1+1'), "'-1+1");
      assert.equal(sanitizeCsvCell('@evil'), "'@evil");
      assert.equal(sanitizeCsvCell('\t=1+1'), "'\t=1+1");
      assert.equal(sanitizeCsvCell('\r=1+1'), "'\r=1+1");

      // Idempotency: repeat pass must NOT double-prefix
      assert.equal(sanitizeCsvCell(sanitizeCsvCell('=CMD()')), "'=CMD()");
      assert.equal(sanitizeCsvCell("'-1+1"), "'-1+1");

      // Legitimate negative decimal numbers & ordinary text preserved cleanly
      assert.equal(sanitizeCsvCell(-42.5), '-42.5');
      assert.equal(sanitizeCsvCell('-120.50'), '-120.50');
      assert.equal(sanitizeCsvCell('Normal ₹ Text'), 'Normal ₹ Text');

      const doc = buildCsvDocument(
        ['Name', 'Formula', 'NegativeNum', 'Multi'],
        [['Alice "A", Co', '=1+1', '-450.25', 'Line 1\nLine 2']]
      );
      const lines = doc.split('\n');
      assert.equal(lines[0], 'Name,Formula,NegativeNum,Multi');
      assert.ok(doc.includes('"Alice ""A"", Co"'));
      assert.ok(doc.includes('"\'=1+1"'));
      assert.ok(doc.includes('"-450.25"'));
      assert.ok(doc.includes('"Line 1\nLine 2"'));

      // Customer CSV export neutralizes formulas without altering source object
      const custSource = {
        id: 1,
        name: '=HYPERLINK("http://evil")',
        email: 'user@example.com',
        company: '+SUM(A1:A2)',
        phone: '-1+1',
        taxId: '@IMPORTXML()',
        address: '\tLine1\nLine2',
        status: 'active',
        lifetimeValue: '-25.00',
        followUpDate: '2026-11-02',
      };
      const exported = buildCustomersCsvContent([custSource]);
      assert.ok(exported.startsWith('id,name,email,company,phone,taxId,address,status,lifetimeValue,followUpDate\n'));
      assert.ok(exported.includes('"\'=HYPERLINK(""http://evil"")"'));
      assert.ok(exported.includes('"\'+SUM(A1:A2)"'));
      assert.ok(exported.includes('"\'-1+1"'));
      assert.ok(exported.includes('"\'@IMPORTXML()"'));
      assert.ok(exported.includes('"\'\tLine1\nLine2"'));
      assert.ok(exported.includes('"-25.00"'));
      assert.equal(custSource.name, '=HYPERLINK("http://evil")');
    });

    it('Phase UI-5A.6 LOW: neutralizes leading whitespace/zero-width CSV triggers, dynamic headers, and rejects impossible ISO dates', () => {
      // Whitespace / NBSP / zero-width / BOM before formula triggers must be neutralized
      assert.equal(sanitizeCsvCell(' =1+1'), "' =1+1");
      assert.equal(sanitizeCsvCell('\u00A0=cmd()'), "'\u00A0=cmd()");
      assert.equal(sanitizeCsvCell('\u200B+SUM(1,2)'), "'\u200B+SUM(1,2)");
      assert.equal(sanitizeCsvCell('\uFEFF-1+1'), "'\uFEFF-1+1");
      assert.equal(sanitizeCsvCell('\n@SUM(A1)'), "'\n@SUM(A1)");

      // Ordinary leading-space prose & exact bare negative decimals remain untouched
      assert.equal(sanitizeCsvCell('  hello'), '  hello');
      assert.equal(sanitizeCsvCell('-42.50'), '-42.50');

      // Dynamic headers in buildCsvDocument are sanitized
      const headerDoc = buildCsvDocument(['=evilHeader', ' +Plus', 'Normal'], [['a', 'b', 'c']]);
      const firstLine = headerDoc.split('\n')[0];
      assert.equal(firstLine, "'=evilHeader,' +Plus,Normal");

      // Strict calendar date validation in addDaysToIsoDate
      assert.equal(addDaysToIsoDate('2026-02-28', 1), '2026-03-01');
      assert.equal(addDaysToIsoDate('2024-02-29', 1), '2024-03-01');
      for (const badDate of ['2026-02-30', '2025-02-29', '2026-13-01', 'invalid-date']) {
        assert.throws(() => addDaysToIsoDate(badDate, 1), /(?:Invalid|Impossible) ISO calendar date/i);
      }
    });

    it('Phase UI-5A.6 MEDIUM-3: enforces field-level related-entity PII & lead conversion provenance filtering in filterBundleByRolePermissions', () => {
      const sampleBundle = {
        customers: [
          {
            id: 101,
            name: 'Priya Converted',
            email: 'priya@converted.test',
            notes: 'Enterprise tier\nConverted from Lead #77 (Mega RFP Deal) via Lead Pipeline',
          },
          {
            id: 102,
            name: 'Converted Only',
            email: 'only@converted.test',
            notes: 'Converted from Lead #88 (Solo Deal) via Lead Pipeline',
          },
        ],
        leads: [{ id: 77, title: 'Mega RFP Deal', email: 'lead@converted.test' }],
        contactConsents: [],
        orders: [
          { id: 1, customerId: 101, customerName: 'Priya Converted', notes: 'Private CRM discount note', totalAmount: '500.00' },
        ],
        orderItems: [{ id: 1, orderId: 1, productName: 'Widget', quantity: 1 }],
        quotations: [
          {
            id: 2,
            customerId: 101,
            clientName: 'Priya Converted',
            clientEmail: 'priya@converted.test',
            clientAddress: '10 MG Road',
            clientTaxId: '27ABCDE1234F1Z5',
            notes: 'Private quote note',
            totalAmount: '500.00',
          },
        ],
        quotationItems: [{ id: 1, quotationId: 2, description: 'Widget', quantity: 1 }],
        invoices: [
          {
            id: 3,
            customerId: 101,
            clientName: 'Priya Converted',
            clientEmail: 'priya@converted.test',
            clientAddress: '10 MG Road',
            clientTaxId: '27ABCDE1234F1Z5',
            notes: 'Private invoice note',
            totalAmount: '500.00',
            amountPaid: '100.00',
            balanceDue: '400.00',
            status: 'partially_paid',
          },
        ],
        invoiceItems: [{ id: 1, invoiceId: 3, description: 'Widget', quantity: 1 }],
        projects: [{ id: 4, name: 'ERP Rollout', clientName: 'Priya Converted', status: 'active' }],
        conversations: [{ id: 5, customerId: 101, leadId: 77, channel: 'whatsapp', status: 'open' }],
        messages: [{ id: 6, conversationId: 5, content: 'Hello from WhatsApp' }],
        auditLogs: [],
      };

      // 1. Operational modules allowed (sales-orders, quotations-invoices, projects-tasks, whatsapp), CRM & Leads denied:
      //    preserves operational names, clears customerId/leadId/private notes, strips customers & leads lists
      const opsAllowedNoCrm = filterBundleByRolePermissions(
        {
          ...sampleBundle,
          permissions: [
            { role: 'employee', moduleKey: 'sales-orders', canView: true },
            { role: 'employee', moduleKey: 'quotations-invoices', canView: true },
            { role: 'employee', moduleKey: 'projects-tasks', canView: true },
            { role: 'employee', moduleKey: 'whatsapp', canView: true },
            { role: 'employee', moduleKey: 'crm', canView: false },
            { role: 'employee', moduleKey: 'leads', canView: false },
          ],
        },
        'employee'
      );
      assert.equal(opsAllowedNoCrm.customers.length, 0);
      assert.equal(opsAllowedNoCrm.leads.length, 0);
      assert.equal(opsAllowedNoCrm.orders[0].customerName, 'Priya Converted');
      assert.equal(opsAllowedNoCrm.orders[0].customerId, null);
      assert.equal(opsAllowedNoCrm.orders[0].notes, 'Private CRM discount note');
      assert.equal(opsAllowedNoCrm.invoices[0].clientName, 'Priya Converted');
      assert.equal(opsAllowedNoCrm.invoices[0].customerId, null);
      assert.equal(opsAllowedNoCrm.quotations[0].customerId, null);
      assert.equal(opsAllowedNoCrm.projects[0].clientName, 'Priya Converted');
      assert.equal(opsAllowedNoCrm.conversations[0].customerId, null);
      assert.equal(opsAllowedNoCrm.conversations[0].leadId, null);
      assert.equal(opsAllowedNoCrm.messages.length, 1);

      // 2. CRM allowed, Leads denied: customers visible, but Lead conversion provenance stripped from notes
      assert.equal(
        sanitizeCustomerNotesForLeadAccess('VIP\nConverted from Lead #77 (Mega RFP Deal) via Lead Pipeline', false),
        'VIP'
      );
      const crmAllowedNoLeads = filterBundleByRolePermissions(
        {
          ...sampleBundle,
          permissions: [
            { role: 'employee', moduleKey: 'crm', canView: true },
            { role: 'employee', moduleKey: 'leads', canView: false },
          ],
        },
        'employee'
      );
      assert.equal(crmAllowedNoLeads.customers.length, 2);
      assert.equal(crmAllowedNoLeads.customers[0].notes, 'Enterprise tier');
      assert.equal(crmAllowedNoLeads.customers[1].notes, null);
      assert.equal(crmAllowedNoLeads.conversations.length, 0);
      assert.equal(crmAllowedNoLeads.messages.length, 0);

      // 3. Overview allowed, quotations-invoices denied: invoice financials preserved for KPIs, client PII scrubbed
      const overviewOnly = filterBundleByRolePermissions(
        {
          ...sampleBundle,
          permissions: [
            { role: 'employee', moduleKey: 'overview', canView: true },
            { role: 'employee', moduleKey: 'quotations-invoices', canView: false },
          ],
        },
        'employee'
      );
      assert.equal(overviewOnly.invoices.length, 1);
      assert.equal(overviewOnly.invoices[0].totalAmount, '500.00');
      assert.equal(overviewOnly.invoices[0].clientName, 'Restricted Client');
      assert.equal(overviewOnly.invoices[0].clientEmail, null);
      assert.equal(overviewOnly.invoices[0].clientAddress, null);
      assert.equal(overviewOnly.invoices[0].clientTaxId, null);
      assert.equal(overviewOnly.invoices[0].customerId, null);
      assert.equal(overviewOnly.invoices[0].notes, null);
      assert.equal(overviewOnly.orders[0].customerName, 'Restricted Client');
      assert.equal(overviewOnly.orders[0].customerId, null);
      assert.equal(overviewOnly.orders[0].notes, null);
      assert.equal(overviewOnly.quotations.length, 0);
    });

    it('Phase 3B-5: classifies customer categories, extracts/toggles note tags, filters by category/tag/follow-up, and computes 360 commercial summary', () => {
      const custs = [
        {
          id: 1,
          name: 'Apex Industrial',
          company: 'Apex Corp',
          email: 'billing@apex.io',
          taxId: '27AAACN1234F1Z5',
          status: 'active',
          lifetimeValue: '40000.00',
          followUpDate: '2026-06-10',
          notes: 'Net-30 terms #VIP #Enterprise',
          isArchived: false,
        },
        {
          id: 2,
          name: 'Rohan Individual',
          company: '',
          email: 'rohan@gmail.com',
          taxId: '',
          status: 'onboarding',
          lifetimeValue: '1500.00',
          followUpDate: '2026-06-20',
          notes: 'Direct consumer #Priority',
          isArchived: false,
        },
      ];

      assert.equal(classifyCustomerCategory(custs[0]), 'business');
      assert.equal(classifyCustomerCategory(custs[1]), 'individual');

      const tags1 = extractCustomerTags(custs[0], '2026-06-15');
      assert.ok(tags1.includes('Business'));
      assert.ok(tags1.includes('GST Verified'));
      assert.ok(tags1.includes('High LTV'));
      assert.ok(tags1.includes('Overdue Follow-Up'));
      assert.ok(tags1.includes('#VIP'));
      assert.ok(tags1.includes('#Enterprise'));

      const toggledOff = toggleCustomerNoteTag('Net-30 terms #VIP #Enterprise', '#VIP');
      assert.equal(toggledOff.includes('#VIP'), false);
      assert.equal(toggledOff.includes('#Enterprise'), true);
      const toggledOn = toggleCustomerNoteTag(toggledOff, '#VIP');
      assert.equal(toggledOn.includes('#VIP'), true);

      const bizOnly = filterAndSortCustomers(custs, {
        archiveTab: 'active',
        statusFilter: 'all',
        categoryFilter: 'business',
        searchQuery: '',
        sortBy: 'newest',
      });
      assert.equal(bizOnly.length, 1);
      assert.equal(bizOnly[0].id, 1);

      const vipOnly = filterAndSortCustomers(custs, {
        archiveTab: 'active',
        statusFilter: 'all',
        tagFilter: '#VIP',
        todayIso: '2026-06-15',
        searchQuery: '',
        sortBy: 'newest',
      });
      assert.equal(vipOnly.length, 1);
      assert.equal(vipOnly[0].id, 1);

      const overdueOnly = filterAndSortCustomers(custs, {
        archiveTab: 'active',
        statusFilter: 'all',
        followUpFilter: 'overdue',
        todayIso: '2026-06-15',
        searchQuery: '',
        sortBy: 'follow_up',
      });
      assert.equal(overdueOnly.length, 1);
      assert.equal(overdueOnly[0].id, 1);

      const summary = computeCustomer360Summary(
        {
          customer: custs[0],
          orders: [{ id: 10, totalAmount: '12000.00', status: 'confirmed' }],
          quotations: [{ id: 20, totalAmount: '15000.00', status: 'sent' }],
          invoices: [
            { id: 30, totalAmount: '10000.00', amountPaid: '10000.00', status: 'paid', dueDate: '2026-06-01' },
            { id: 31, totalAmount: '5000.00', amountPaid: '1000.00', status: 'overdue', dueDate: '2026-06-05' },
          ],
          payments: [{ id: 40, amount: '11000.00' }],
          convertedLeads: [{ id: 50, assignedToName: 'Ananya Verma', source: 'Enterprise RFP' }],
          activities: [],
        },
        '2026-06-15'
      );
      assert.equal(summary.totalOrdersCount, 1);
      assert.equal(summary.totalOrdersValue, 12000);
      assert.equal(summary.totalQuotationsCount, 1);
      assert.equal(summary.openQuotationsCount, 1);
      assert.equal(summary.totalBilledAmount, 15000);
      assert.equal(summary.outstandingBalance, 4000);
      assert.equal(summary.overdueInvoicesCount, 1);
      assert.equal(summary.assignedOwnerName, 'Ananya Verma');
      assert.equal(summary.leadOriginSource, 'Enterprise RFP');
    });

    it('Phase 3B-6: computes lead pipeline metrics, extracts sources, groups Kanban columns, filters by source/follow-up/date range, and detects email conflicts', () => {
      const sampleLeads = [
        {
          id: 1,
          title: 'POS Rollout',
          contactName: 'Rohan',
          email: 'rohan@retail.test',
          source: 'LinkedIn',
          stage: 'new',
          priority: 'high',
          estimatedValue: '10000.00',
          followUpDate: '2026-06-10',
          createdAt: '2026-06-01T10:00:00Z',
        },
        {
          id: 2,
          title: 'Cloud ERP',
          contactName: 'Maya',
          email: 'maya@cloud.test',
          source: 'Inbound Web',
          stage: 'qualified',
          priority: 'urgent',
          estimatedValue: '25000.00',
          followUpDate: '2026-06-15',
          createdAt: '2026-06-12T10:00:00Z',
        },
        {
          id: 3,
          title: 'Fleet Suite',
          contactName: 'Arjun',
          email: 'arjun@fleet.test',
          source: 'Inbound Web',
          stage: 'won',
          priority: 'medium',
          estimatedValue: '15000.00',
          convertedCustomerId: 90,
          followUpDate: '2026-06-05',
          createdAt: '2026-03-01T10:00:00Z',
        },
        {
          id: 4,
          title: 'Retail Audit',
          contactName: 'Neha',
          email: 'neha@audit.test',
          source: 'Partner Referral',
          stage: 'lost',
          priority: 'low',
          estimatedValue: '5000.00',
          followUpDate: '2026-06-08',
          createdAt: '2026-06-14T10:00:00Z',
        },
      ];
      const nowMs = Date.parse('2026-06-15T12:00:00Z');
      const metrics = computeLeadPipelineMetrics(sampleLeads, nowMs, 'UTC');
      assert.equal(metrics.totalCount, 4);
      assert.equal(metrics.openCount, 2);
      assert.equal(metrics.wonCount, 1);
      assert.equal(metrics.convertedCount, 1);
      assert.equal(metrics.lostCount, 1);
      assert.equal(metrics.stageCounts.new, 1);
      assert.equal(metrics.stageCounts.qualified, 1);
      assert.equal(metrics.overdueFollowUpsCount, 1);
      assert.equal(metrics.dueTodayFollowUpsCount, 1);
      assert.equal(metrics.followUpsDueCount, 2);
      assert.equal(metrics.openPipelineValue, 35000);
      assert.equal(metrics.wonValue, 15000);

      const sources = extractLeadSources(sampleLeads);
      assert.deepEqual(sources, ['Inbound Web', 'LinkedIn', 'Partner Referral']);

      const columns = groupLeadsByPipelineStage(sampleLeads);
      assert.equal(columns.length, 6);
      assert.equal(columns[0].id, 'new');
      assert.equal(columns[0].count, 1);
      assert.equal(columns[0].totalValue, 10000);
      assert.equal(columns[1].id, 'qualified');
      assert.equal(columns[1].totalValue, 25000);

      const bySource = filterAndSortLeads(sampleLeads, {
        stageFilter: 'all',
        priorityFilter: 'all',
        sourceFilter: 'Inbound Web',
        searchQuery: '',
        sortBy: 'value_asc',
        todayIso: '2026-06-15',
      });
      assert.deepEqual(bySource.map((l) => l.id), [3, 2]);

      const dueNow = filterAndSortLeads(sampleLeads, {
        stageFilter: 'all',
        priorityFilter: 'all',
        followUpFilter: 'due_now',
        todayIso: '2026-06-15',
        searchQuery: '',
      });
      assert.deepEqual(dueNow.map((l) => l.id), [2, 1]);

      const recent7d = filterAndSortLeads(sampleLeads, {
        stageFilter: 'all',
        priorityFilter: 'all',
        dateRangeFilter: '7d',
        todayIso: '2026-06-15',
        searchQuery: '',
      });
      assert.deepEqual(recent7d.map((l) => l.id), [4, 2]);

      const conflict = detectLeadEmailConflict(
        'ROHAN@retail.test',
        sampleLeads,
        [{ id: 500, name: 'Retail Co', email: 'rohan@retail.test' }],
        null
      );
      assert.equal(conflict.duplicateLead?.id, 1);
      assert.equal(conflict.existingCustomer?.id, 500);

      const selfExcluded = detectLeadEmailConflict('rohan@retail.test', sampleLeads, [], 1);
      assert.equal(selfExcluded.duplicateLead, null);
    });
  });

  describe('2. UI Component & Code Integrity Verification', () => {
    it('ensures CrmModuleView & LeadsModuleView remove technical kickers, dead controls, and unconfirmed archive mutations', () => {
      const crmCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/CrmModuleView.tsx'),
        'utf-8'
      );
      const leadsCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/LeadsModuleView.tsx'),
        'utf-8'
      );

      const feedbackCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ui/Feedback.tsx'),
        'utf-8'
      );

      for (const forbidden of [
        'Module 03',
        'Module 04',
        'MODULE 03',
        'MODULE 04',
        'QUERYING CUSTOMER ORDERS',
        'window.alert',
        'border-l-4',
        'Sparkles',
      ]) {
        assert.equal(
          crmCode.includes(forbidden),
          false,
          `CrmModuleView must not contain '${forbidden}'`
        );
        assert.equal(
          leadsCode.includes(forbidden),
          false,
          `LeadsModuleView must not contain '${forbidden}'`
        );
      }

      const modalCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ui/Modal.tsx'),
        'utf-8'
      );
      const overviewCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/OverviewDashboard.tsx'),
        'utf-8'
      );
      const analyticsCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/AnalyticsDashboardView.tsx'),
        'utf-8'
      );
      const inventoryCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/InventoryPurchaseModuleView.tsx'),
        'utf-8'
      );
      const superAdminCode = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/SuperAdminControlCenterView.tsx'),
        'utf-8'
      );

      assert.ok(crmCode.includes('ConfirmDialog'), 'CrmModuleView must confirm archive/restore actions');
      assert.ok(crmCode.includes('ToastNotification'), 'CrmModuleView must emit toast feedback');
      assert.ok(crmCode.includes('<Drawer'), 'CrmModuleView must use shared portaled Drawer primitive');
      assert.ok(crmCode.includes("input.value = ''"), 'CrmModuleView CSV upload must reset file input value');
      assert.ok(crmCode.includes('buildCustomerArchivePayload'), 'CrmModuleView must use safe restore payload');
      assert.ok(leadsCode.includes('<Drawer'), 'LeadsModuleView must use shared portaled Drawer primitive');
      assert.ok(leadsCode.includes('canConvertLeadToCustomer'), 'LeadsModuleView must check dual conversion permission');
      assert.ok(leadsCode.includes('parseLeadTimeline'), 'LeadsModuleView must normalize backend timeline entries');
      assert.ok(leadsCode.includes('requestCrmCustomerFocus'), 'LeadsModuleView must support navigating to converted customer');
      assert.ok(feedbackCode.includes('z-[100]'), 'ToastNotification must render above nested overlay stacks');
      assert.ok(
        feedbackCode.includes('createPortal(toastNode, document.body)'),
        'ToastNotification must portal directly into document.body outside .module-enter transforms'
      );
      assert.ok(
        modalCode.includes('!isTopmostOverlay(overlayId)'),
        'Modal delayed autofocus must verify modal is still topmost overlay'
      );
      assert.ok(
        overviewCode.includes('bundle?.permissions'),
        'OverviewDashboard module grid must pass bundle?.permissions into isModuleVisibleInNav'
      );
      assert.ok(
        analyticsCode.includes('buildCsvDocument'),
        'AnalyticsDashboardView CSV export must use centralized spreadsheet-safe CSV builder'
      );
      assert.ok(
        inventoryCode.includes('buildCsvDocument'),
        'InventoryPurchaseModuleView CSV export must use centralized spreadsheet-safe CSV builder'
      );
      assert.ok(
        superAdminCode.includes('buildCsvDocument'),
        'SuperAdminControlCenterView CSV export must use centralized spreadsheet-safe CSV builder'
      );
    });

    it('HIGH-1 Toast Portal & MEDIUM-2 Overview badge: ToastNotification targets document.body above overlays and Overview matrix hides Permitted badge when canView=false', () => {
      const fakeBody = { nodeType: 1, tagName: 'BODY' };
      const prevDoc = (globalThis as any).document;
      (globalThis as any).document = { body: fakeBody };
      try {
        const portalEl = ToastNotification({
          tone: 'error',
          message: 'Conversion failed while modal open',
          onClose: () => {},
        }) as any;
        assert.equal(portalEl?.containerInfo, fakeBody);
        const wrapperProps = portalEl?.children?.props;
        assert.ok(String(wrapperProps?.className || '').includes('z-[100]'));
        assert.equal(wrapperProps?.['data-toast-portal'], 'true');
        assert.equal(wrapperProps?.children?.props?.tone, 'error');
      } finally {
        if (prevDoc === undefined) {
          delete (globalThis as any).document;
        } else {
          (globalThis as any).document = prevDoc;
        }
      }

      // Overview module matrix permission check respects bundle.permissions
      const crmMod = NEXORA_MODULES.find((m) => m.id === 'crm')!;
      const leadsMod = NEXORA_MODULES.find((m) => m.id === 'leads')!;
      const revokedPerms = [
        { role: 'employee', moduleKey: 'crm', canView: false },
        { role: 'employee', moduleKey: 'leads', canView: false },
      ];
      assert.equal(isModuleVisibleInNav(crmMod, 'employee', false, revokedPerms), false);
      assert.equal(isModuleVisibleInNav(leadsMod, 'employee', false, revokedPerms), false);
      // Malformed non-boolean canView fails closed
      assert.equal(
        isModuleVisibleInNav(crmMod, 'employee', false, [{ role: 'employee', moduleKey: 'crm', canView: 'false' as any }]),
        false
      );
    });

    it('MEDIUM-3: renders real CrmModuleView & LeadsModuleView React trees across RBAC & canView states', () => {
      const baseOrg = {
        id: 1,
        name: 'Test Org',
        slug: 'test-org',
        industry: 'Technology',
        currency: 'USD',
        timezone: 'Asia/Kolkata',
        tier: 'Growth OS',
        createdAt: '2026-01-01T00:00:00Z',
      };

      const makeCtx = (overrides: Partial<WorkspaceContextValue>): WorkspaceContextValue => ({
        viewMode: 'app',
        setViewMode: () => {},
        activeModule: 'crm',
        setActiveModule: () => {},
        theme: 'light',
        resolvedTheme: 'light',
        setTheme: () => {},
        toggleTheme: () => {},
        authInitializing: false,
        firebaseUser: null,
        userProfile: { id: 1, uid: 'u1', email: 'test@nexora.io', fullName: 'Test User', isSuperAdmin: false },
        workspaces: [],
        activeOrg: baseOrg,
        switchOrganization: () => {},
        actualRole: 'owner',
        effectiveRole: 'owner',
        devRoleSimulationEnabled: false,
        setSimulatedRole: () => {},
        bundle: {
          organization: baseOrg,
          effectiveRole: 'owner',
          customers: [
            {
              id: 101,
              name: 'Secret Customer Corp',
              email: 'secret-cust@acme.test',
              company: 'Acme Secret',
              phone: '+1 555 0101',
              status: 'active',
              isArchived: false,
              lifetimeValue: '14000.00',
              followUpDate: '2026-07-01',
            },
          ],
          leads: [
            {
              id: 201,
              title: 'Confidential Pipeline Deal',
              contactName: 'Riya Kapoor',
              email: 'riya@confidential.test',
              stage: 'proposal',
              priority: 'high',
              estimatedValue: '28000.00',
              followUpDate: '2026-07-02',
              activityTimelineJson: '[]',
            },
          ],
          products: [],
          inventoryTransactions: [],
          orders: [],
          orderItems: [],
          quotations: [],
          quotationItems: [],
          invoices: [],
          invoiceItems: [],
          payments: [],
          expenses: [],
          employees: [{ id: 1, fullName: 'Rep One', designation: 'AE' }],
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
        },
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
        formatCurrency: (val) => `$${Number(val || 0).toFixed(2)}`,
        ...overrides,
      });

      // Owner sees Add Customer, customer row & desktop/mobile responsive markup
      const ownerCrmHtml = renderToStaticMarkup(
        React.createElement(
          WorkspaceContext.Provider,
          { value: makeCtx({ effectiveRole: 'owner' }) },
          React.createElement(CrmModuleView)
        )
      );
      assert.ok(ownerCrmHtml.includes('Secret Customer Corp'));
      assert.ok(ownerCrmHtml.includes('Add Customer'));
      assert.ok(ownerCrmHtml.includes('Lead Pipeline'));

      // crm.canView = false renders access restriction and hides customer records & Lead link if denied
      const baseCtx = makeCtx({});
      const restrictedCrmHtml = renderToStaticMarkup(
        React.createElement(
          WorkspaceContext.Provider,
          {
            value: {
              ...baseCtx,
              effectiveRole: 'employee',
              bundle: {
                ...baseCtx.bundle!,
                permissions: [
                  { role: 'employee', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
                  { role: 'employee', moduleKey: 'leads', canView: true, canCreate: true, canEdit: true, canDelete: false },
                ],
              },
            },
          },
          React.createElement(CrmModuleView)
        )
      );
      assert.ok(restrictedCrmHtml.includes('CRM Access Restricted'));
      assert.equal(restrictedCrmHtml.includes('secret-cust@acme.test'), false);

      // Employee with leads.canEdit=true & crm.canCreate=false renders Edit/Timeline but NOT Convert
      const empLeadsHtml = renderToStaticMarkup(
        React.createElement(
          WorkspaceContext.Provider,
          {
            value: {
              ...baseCtx,
              effectiveRole: 'employee',
              bundle: {
                ...baseCtx.bundle!,
                permissions: [
                  { role: 'employee', moduleKey: 'crm', canView: true, canCreate: false, canEdit: false, canDelete: false },
                  { role: 'employee', moduleKey: 'leads', canView: true, canCreate: true, canEdit: true, canDelete: false },
                ],
              },
            },
          },
          React.createElement(LeadsModuleView)
        )
      );
      assert.ok(empLeadsHtml.includes('Confidential Pipeline Deal'));
      assert.ok(empLeadsHtml.includes('Edit Confidential Pipeline Deal'));
      assert.equal(empLeadsHtml.includes('>Convert<'), false);

      // Owner with leads.canEdit=true & crm.canCreate=true renders Convert CTA
      const ownerLeadsHtml = renderToStaticMarkup(
        React.createElement(
          WorkspaceContext.Provider,
          { value: makeCtx({ effectiveRole: 'owner' }) },
          React.createElement(LeadsModuleView)
        )
      );
      assert.ok(ownerLeadsHtml.includes('>Convert<'));
      assert.ok(ownerLeadsHtml.includes('Pipeline Board'));
      assert.ok(ownerLeadsHtml.includes('All Sources'));
      assert.ok(ownerLeadsHtml.includes('Total Pipeline Leads'));
      assert.ok(ownerLeadsHtml.includes('Sync Leads'));

      // leads.canView = false renders Lead Pipeline Access Restricted and leaks zero leads
      const restrictedLeadsHtml = renderToStaticMarkup(
        React.createElement(
          WorkspaceContext.Provider,
          {
            value: {
              ...baseCtx,
              effectiveRole: 'employee',
              bundle: {
                ...baseCtx.bundle!,
                permissions: [
                  { role: 'employee', moduleKey: 'crm', canView: true, canCreate: false, canEdit: false, canDelete: false },
                  { role: 'employee', moduleKey: 'leads', canView: false, canCreate: false, canEdit: false, canDelete: false },
                ],
              },
            },
          },
          React.createElement(LeadsModuleView)
        )
      );
      assert.ok(restrictedLeadsHtml.includes('Lead Pipeline Access Restricted'));
      assert.equal(restrictedLeadsHtml.includes('Confidential Pipeline Deal'), false);
    });
  });

  describe('3. API & Multi-Tenant PostgreSQL End-to-End Integration', () => {
    let server: Server;
    let baseUrl = '';
    let orgAId = 0;
    let orgBId = 0;

    const TOKENS: Record<string, { uid: string; email: string; name: string }> = {
      'crm-owner-a': {
        uid: 'crm-ui5a-owner-a',
        email: 'crm.owner.a@nexora.test',
        name: 'CRM Owner A',
      },
      'crm-emp-a': {
        uid: 'crm-ui5a-emp-a',
        email: 'crm.emp.a@nexora.test',
        name: 'CRM Employee A',
      },
      'crm-owner-b': {
        uid: 'crm-ui5a-owner-b',
        email: 'crm.owner.b@nexora.test',
        name: 'CRM Owner B',
      },
    };

    before(async () => {
      process.env.NODE_ENV = 'test';
      setTokenVerifierForTesting(async (token: string) => {
        const mapped = TOKENS[token];
        if (!mapped) throw new Error('Invalid test token');
        return mapped as any;
      });

      const app = await createApp();
      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') {
            baseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });

      const meA = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: 'Bearer crm-owner-a' },
      });
      const meAData = (await meA.json()) as any;
      orgAId = meAData.workspaces[0].organization.id;

      const meEmp = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: 'Bearer crm-emp-a' },
      });
      assert.equal(meEmp.status, 200);
      const [empUser] = await db
        .select()
        .from(users)
        .where(eq(users.uid, TOKENS['crm-emp-a'].uid));

      await db
        .insert(organizationMemberships)
        .values({
          organizationId: orgAId,
          userId: empUser.id,
          role: 'employee',
          status: 'active',
        })
        .onConflictDoNothing();

      const meB = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: 'Bearer crm-owner-b' },
      });
      const meBData = (await meB.json()) as any;
      orgBId = meBData.workspaces[0].organization.id;
    });

    after(async () => {
      setTokenVerifierForTesting(null);
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('creates, updates, archives, and cleanly restores a customer via real API endpoints', async () => {
      const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-owner-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Kiran Patel',
          email: 'kiran.patel@vanguard-test.io',
          company: 'Vanguard Logistics',
          phone: '+91 98201 00001',
          taxId: '27AAACV1234F1Z2',
          status: 'active',
          lifetimeValue: '2500.00',
          followUpDate: '2026-07-01',
        }),
      });
      assert.equal(createRes.status, 201);
      const { customer } = (await createRes.json()) as any;
      assert.equal(customer.name, 'Kiran Patel');
      assert.equal(customer.isArchived, false);

      // Duplicate email must be blocked with 409
      const dupRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-owner-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Kiran Duplicate',
          email: 'kiran.patel@vanguard-test.io',
        }),
      });
      assert.equal(dupRes.status, 409);

      // Archive using buildCustomerArchivePayload
      const archiveRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${customer.id}`,
        {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer crm-owner-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(buildCustomerArchivePayload(customer, true)),
        }
      );
      assert.equal(archiveRes.status, 200);
      const archivedBody = (await archiveRes.json()) as any;
      assert.equal(archivedBody.customer.isArchived, true);
      assert.equal(archivedBody.customer.status, 'archived');

      // Restore using buildCustomerArchivePayload — must reset status to active & isArchived false
      const restoreRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${customer.id}`,
        {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer crm-owner-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(buildCustomerArchivePayload(archivedBody.customer, false)),
        }
      );
      assert.equal(restoreRes.status, 200);
      const restoredBody = (await restoreRes.json()) as any;
      assert.equal(restoredBody.customer.isArchived, false);
      assert.equal(restoredBody.customer.status, 'active');

      // Customer 360 endpoint returns audit trail
      const profileRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${customer.id}/profile`,
        {
          headers: { Authorization: 'Bearer crm-owner-a' },
        }
      );
      assert.equal(profileRes.status, 200);
      const profile = (await profileRes.json()) as any;
      assert.equal(profile.customer.id, customer.id);
      assert.ok(Array.isArray(profile.activities) && profile.activities.length >= 2);
    });

    it('creates a lead, logs timeline activity, converts to CRM customer, and enforces RBAC & tenant isolation', async () => {
      // Employee cannot create CRM customers directly
      const empCustRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-emp-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Blocked Customer',
          email: 'blocked@test.io',
        }),
      });
      assert.equal(empCustRes.status, 403);

      // Employee CAN create and update leads
      const leadCreateRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-emp-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Multi-Warehouse ERP License',
          contactName: 'Ananya Verma',
          email: 'ananya.verma@northstar-retail.test',
          company: 'Northstar Retail',
          stage: 'qualified',
          priority: 'high',
          estimatedValue: '18500',
        }),
      });
      assert.equal(leadCreateRes.status, 201);
      const { lead } = (await leadCreateRes.json()) as any;

      // Update stage & log activity note
      const leadUpdateRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads/${lead.id}`, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer crm-emp-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: lead.title,
          contactName: lead.contactName,
          email: lead.email,
          stage: 'proposal',
          priority: 'urgent',
          estimatedValue: lead.estimatedValue,
          activityNote: 'Delivered commercial proposal deck',
        }),
      });
      assert.equal(leadUpdateRes.status, 200);
      const updatedLead = ((await leadUpdateRes.json()) as any).lead;
      const timeline = parseLeadTimeline(updatedLead.activityTimelineJson);
      assert.ok(timeline.some((e) => e.detail.includes('Delivered commercial proposal deck')));

      // Convert lead to customer atomically
      const convertRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/leads/${lead.id}/convert`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer crm-owner-a' },
        }
      );
      assert.equal(convertRes.status, 200);
      const converted = (await convertRes.json()) as any;
      assert.equal(converted.lead.stage, 'won');
      assert.ok(converted.customer.id > 0);
      assert.equal(converted.lead.convertedCustomerId, converted.customer.id);

      // Re-converting an already-converted lead returns 409 without duplicating customer
      const reconvertRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/leads/${lead.id}/convert`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer crm-owner-a' },
        }
      );
      assert.equal(reconvertRes.status, 409);

      // Org B owner cannot read Org A's customer 360 or convert Org A leads
      const crossTenantCustRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${converted.customer.id}/profile`,
        {
          headers: { Authorization: 'Bearer crm-owner-b' },
        }
      );
      assert.equal(crossTenantCustRes.status, 403);

      const crossTenantLeadRes = await fetch(
        `${baseUrl}/api/organizations/${orgBId}/leads/${lead.id}/convert`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer crm-owner-b' },
        }
      );
      assert.equal(crossTenantLeadRes.status, 404);
    });

    it('MEDIUM-1 & LOW-1: blocks employee lead conversion (403) without crm.create & clears optional Lead phone/company explicitly', async () => {
      const createLeadRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/leads`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-emp-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Optional Clearing & RBAC Conversion Lead',
          contactName: 'Karan Mehta',
          email: 'karan.mehta@conversion-rbac.test',
          phone: '+91 98111 22334',
          company: 'Mehta Infra',
          stage: 'qualified',
          priority: 'high',
          estimatedValue: '9200',
        }),
      });
      assert.equal(createLeadRes.status, 201);
      const createdLead = ((await createLeadRes.json()) as any).lead;
      assert.equal(createdLead.phone, '+91 98111 22334');
      assert.equal(createdLead.company, 'Mehta Infra');

      // Omitting phone/company keeps existing values; explicit "" clears them to null
      const partialUpdateRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/leads/${createdLead.id}`,
        {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer crm-emp-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: createdLead.title,
            contactName: createdLead.contactName,
            email: createdLead.email,
            stage: 'negotiation',
          }),
        }
      );
      assert.equal(partialUpdateRes.status, 200);
      const preservedLead = ((await partialUpdateRes.json()) as any).lead;
      assert.equal(preservedLead.phone, '+91 98111 22334');
      assert.equal(preservedLead.company, 'Mehta Infra');

      const clearFieldsRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/leads/${createdLead.id}`,
        {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer crm-emp-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: createdLead.title,
            contactName: createdLead.contactName,
            email: createdLead.email,
            phone: '',
            company: '',
            stage: 'negotiation',
          }),
        }
      );
      assert.equal(clearFieldsRes.status, 200);
      const clearedLead = ((await clearFieldsRes.json()) as any).lead;
      assert.equal(clearedLead.phone, null);
      assert.equal(clearedLead.company, null);

      // Employee has leads.edit=true but crm.create=false -> conversion MUST fail 403 and leave DB clean
      const empConvertRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/leads/${createdLead.id}/convert`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer crm-emp-a' },
        }
      );
      assert.equal(empConvertRes.status, 403);

      const matchedCustomers = await db
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, orgAId),
            eq(customers.email, 'karan.mehta@conversion-rbac.test')
          )
        );
      assert.equal(matchedCustomers.length, 0);

      // Granting crm.create temporarily lets employee convert, then restore default false
      await db
        .update(rolesPermissions)
        .set({ canCreate: true })
        .where(
          and(
            eq(rolesPermissions.organizationId, orgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'crm')
          )
        );

      const allowedConvertRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/leads/${createdLead.id}/convert`,
        {
          method: 'POST',
          headers: { Authorization: 'Bearer crm-emp-a' },
        }
      );
      assert.equal(allowedConvertRes.status, 200);
      const allowedConverted = (await allowedConvertRes.json()) as any;
      assert.ok(allowedConverted.customer.id > 0);
      assert.equal(allowedConverted.lead.convertedCustomerId, allowedConverted.customer.id);

      await db
        .update(rolesPermissions)
        .set({ canCreate: false })
        .where(
          and(
            eq(rolesPermissions.organizationId, orgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'crm')
          )
        );
    });

    it('MEDIUM-2: enforces crm.canView & leads.canView across /bundle, ?module=crm|leads, /profile, and contactConsents', async () => {
      // Seed isolated customer & lead consent records to verify scoped redaction
      const [cust] = await db
        .insert(customers)
        .values({
          organizationId: orgAId,
          name: 'Redacted Cust',
          email: 'redacted-cust@org.test',
        })
        .returning();

      await db.insert(contactConsents).values({
        organizationId: orgAId,
        customerId: cust.id,
        channel: 'whatsapp',
        status: 'opt_in',
      });

      // Disable crm.canView for employee -> /bundle must redact customers & customer consents; ?module=crm & /profile -> 403
      await db
        .update(rolesPermissions)
        .set({ canView: false })
        .where(
          and(
            eq(rolesPermissions.organizationId, orgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'crm')
          )
        );

      const noCrmBundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
        headers: { Authorization: 'Bearer crm-emp-a' },
      });
      assert.equal(noCrmBundleRes.status, 200);
      const noCrmBundle = (await noCrmBundleRes.json()) as any;
      assert.equal(noCrmBundle.customers.length, 0);
      assert.ok(Array.isArray(noCrmBundle.leads) && noCrmBundle.leads.length > 0);
      assert.equal(
        noCrmBundle.contactConsents.some((c: any) => c.customerId === cust.id),
        false
      );

      const crmModuleRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/bundle?module=crm`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(crmModuleRes.status, 403);

      const profileBlockedRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${cust.id}/profile`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(profileBlockedRes.status, 403);

      // Disable leads.canView as well -> both customers & leads redacted; ?module=leads -> 403
      await db
        .update(rolesPermissions)
        .set({ canView: false })
        .where(
          and(
            eq(rolesPermissions.organizationId, orgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'leads')
          )
        );

      const neitherBundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
        headers: { Authorization: 'Bearer crm-emp-a' },
      });
      assert.equal(neitherBundleRes.status, 200);
      const neitherBundle = (await neitherBundleRes.json()) as any;
      assert.equal(neitherBundle.customers.length, 0);
      assert.equal(neitherBundle.leads.length, 0);
      assert.equal(neitherBundle.contactConsents.length, 0);

      const leadsModuleRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/bundle?module=leads`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(leadsModuleRes.status, 403);

      // Re-enable both -> data restored cleanly
      await db
        .update(rolesPermissions)
        .set({ canView: true })
        .where(
          and(
            eq(rolesPermissions.organizationId, orgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'crm')
          )
        );
      await db
        .update(rolesPermissions)
        .set({ canView: true })
        .where(
          and(
            eq(rolesPermissions.organizationId, orgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'leads')
          )
        );

      const restoredBundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
        headers: { Authorization: 'Bearer crm-emp-a' },
      });
      assert.equal(restoredBundleRes.status, 200);
      const restoredBundle = (await restoredBundleRes.json()) as any;
      assert.ok(restoredBundle.customers.length > 0);
      assert.ok(restoredBundle.leads.length > 0);
    });

    it('MEDIUM-2A & 2B: enforces auditLogs redaction in /bundle and convertedLeads leads.canView authorization in /customers/:id/profile', async () => {
      // Ensure Org A has a converted lead linked to a customer
      const [cust] = await db
        .insert(customers)
        .values({
          organizationId: orgAId,
          name: 'Profile Auth Customer',
          email: 'profile.auth.cust@org.test',
          company: 'Profile Auth Corp',
        })
        .returning();

      await db.insert(leads).values({
        organizationId: orgAId,
        title: 'Converted Secret Lead Deal',
        contactName: 'Profile Auth Customer',
        email: 'profile.auth.cust@org.test',
        stage: 'won',
        priority: 'high',
        estimatedValue: '75000.00',
        convertedCustomerId: cust.id,
      });

      // Helper to set employee view flags
      const setEmpView = async (crmView: boolean, leadsView: boolean) => {
        await db
          .update(rolesPermissions)
          .set({ canView: crmView })
          .where(
            and(
              eq(rolesPermissions.organizationId, orgAId),
              eq(rolesPermissions.role, 'employee'),
              eq(rolesPermissions.moduleKey, 'crm')
            )
          );
        await db
          .update(rolesPermissions)
          .set({ canView: leadsView })
          .where(
            and(
              eq(rolesPermissions.organizationId, orgAId),
              eq(rolesPermissions.role, 'employee'),
              eq(rolesPermissions.moduleKey, 'leads')
            )
          );
      };

      // 1. crm=true, leads=false -> profile succeeds (200) but MUST NOT expose convertedLeads; /bundle redacts lead auditLogs
      await setEmpView(true, false);
      const profileNoLeadsRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${cust.id}/profile`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(profileNoLeadsRes.status, 200);
      const profileNoLeads = (await profileNoLeadsRes.json()) as any;
      assert.equal(profileNoLeads.customer.id, cust.id);
      assert.deepEqual(profileNoLeads.convertedLeads, []);

      const bundleNoLeadsRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
        headers: { Authorization: 'Bearer crm-emp-a' },
      });
      assert.equal(bundleNoLeadsRes.status, 200);
      const bundleNoLeads = (await bundleNoLeadsRes.json()) as any;
      assert.equal(
        bundleNoLeads.auditLogs.some((l: any) => l.entityType === 'lead' || String(l.action || '').startsWith('LEAD_')),
        false
      );

      // Direct workflow call defaults fail-closed without explicit includeConvertedLeads: true
      const directDefaultProfile = await getCustomerProfile360(orgAId, cust.id);
      assert.deepEqual(directDefaultProfile.convertedLeads, []);

      // 2. crm=true, leads=true -> profile returns convertedLeads cleanly
      await setEmpView(true, true);
      const profileWithLeadsRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${cust.id}/profile`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(profileWithLeadsRes.status, 200);
      const profileWithLeads = (await profileWithLeadsRes.json()) as any;
      assert.equal(profileWithLeads.convertedLeads.length, 1);
      assert.equal(profileWithLeads.convertedLeads[0].title, 'Converted Secret Lead Deal');

      // 3. crm=false, leads=true -> profile blocked (403); /bundle redacts customer auditLogs & LEAD_CONVERTED_TO_CUSTOMER customer PII
      await setEmpView(false, true);
      const profileNoCrmRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${cust.id}/profile`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(profileNoCrmRes.status, 403);

      const bundleNoCrmRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
        headers: { Authorization: 'Bearer crm-emp-a' },
      });
      assert.equal(bundleNoCrmRes.status, 200);
      const bundleNoCrm = (await bundleNoCrmRes.json()) as any;
      assert.equal(
        bundleNoCrm.auditLogs.some((l: any) => l.entityType === 'customer' || String(l.action || '').startsWith('CUSTOMER')),
        false
      );
      const convertAuditRows = bundleNoCrm.auditLogs.filter(
        (l: any) => l.action === 'LEAD_CONVERTED_TO_CUSTOMER'
      );
      for (const row of convertAuditRows) {
        assert.equal(String(row.metadataJson || '').includes('customerName'), false);
      }

      // 4. crm=false, leads=false -> profile blocked (403)
      await setEmpView(false, false);
      const profileNeitherRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${cust.id}/profile`,
        { headers: { Authorization: 'Bearer crm-emp-a' } }
      );
      assert.equal(profileNeitherRes.status, 403);

      // 5. Cross-tenant Org B owner blocked (403)
      const crossTenantRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/${cust.id}/profile`,
        { headers: { Authorization: 'Bearer crm-owner-b' } }
      );
      assert.equal(crossTenantRes.status, 403);

      // Restore defaults cleanly
      await setEmpView(true, true);
    });

    it('Phase UI-5A.6 MEDIUM-1 & LOW: enforces >256KB scoped CSV import, auth-before-parse RBAC, atomic batch rollback, and Quick Record duplicate check', async () => {
      // 1. Global 256 KB limit stays strict and returns structured JSON 413 on unrelated endpoints
      const oversizedCustomerRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/customers`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-owner-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Oversized General Payload',
          email: 'oversized-general@test.io',
          notes: 'X'.repeat(280 * 1024),
        }),
      });
      assert.equal(oversizedCustomerRes.status, 413);
      const oversizedBody = (await oversizedCustomerRes.json()) as any;
      assert.equal(oversizedBody.code, 'PAYLOAD_TOO_LARGE');

      // 2. Employee without crm:create sending a >300 KB CSV import gets 403 BEFORE CSV parsing/execution
      const empLargeCsv = `name,email,address\nInvalidBadEmail,not-an-email,${'Z'.repeat(300 * 1024)}`;
      const empDeniedLargeRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/import-csv`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer crm-emp-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ csvText: empLargeCsv }),
        }
      );
      assert.equal(empDeniedLargeRes.status, 403);

      // 3. Valid ~420 KB CSV (<= 512 KB, <= 500 rows) via { csvText } succeeds with 201
      const padAddr = 'A'.repeat(4000);
      const bigValidLines = ['name,email,address,lifetimeValue'];
      for (let i = 0; i < 100; i += 1) {
        bigValidLines.push(`Batch Cust ${i},batch5a6.${i}@import.test,${padAddr},150.00`);
      }
      const bigValidCsvText = bigValidLines.join('\n');
      assert.ok(getUtf8ByteLength(bigValidCsvText) > 350 * 1024);
      assert.ok(getUtf8ByteLength(bigValidCsvText) <= MAX_CSV_BYTES);

      const largeJsonImportRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/import-csv`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer crm-owner-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ csvText: bigValidCsvText }),
        }
      );
      assert.equal(largeJsonImportRes.status, 201);
      const largeJsonResult = (await largeJsonImportRes.json()) as any;
      assert.equal(largeJsonResult.importedCount, 100);

      // 4. Raw text/csv endpoint also accepts scoped CSV and skips existing duplicates cleanly
      const rawCsvRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/import-csv`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer crm-owner-a',
            'Content-Type': 'text/csv',
          },
          body: 'name,email,lifetimeValue\nBatch Cust 0,batch5a6.0@import.test,150.00\nRaw Csv Cust,raw5a6@import.test,250.00',
        }
      );
      assert.equal(rawCsvRes.status, 201);
      const rawCsvResult = (await rawCsvRes.json()) as any;
      assert.equal(rawCsvResult.importedCount, 1);
      assert.equal(rawCsvResult.skippedDuplicates.length, 1);

      // 5. >512 KB CSV text is rejected cleanly with structured JSON 413
      const overLimitCsv = `name,email,address\nToo Big,toobig@import.test,${'B'.repeat(530 * 1024)}`;
      const overLimitRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/import-csv`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer crm-owner-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ csvText: overLimitCsv }),
        }
      );
      assert.equal(overLimitRes.status, 413);
      const overLimitBody = (await overLimitRes.json()) as any;
      assert.equal(overLimitBody.code, 'CSV_PAYLOAD_TOO_LARGE');

      // 6. Atomic batch rejection: valid row + invalid row (bad email OR impossible date) persists ZERO rows
      const atomicBadCsv = [
        'name,email,followUpDate,lifetimeValue',
        'Should Rollback Valid,atomic.valid@import.test,2026-08-15,100.00',
        'Atomic Bad Date,atomic.invalid@import.test,2026-02-30,100.00',
      ].join('\n');
      const atomicRejectRes = await fetch(
        `${baseUrl}/api/organizations/${orgAId}/customers/import-csv`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer crm-owner-a',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ csvText: atomicBadCsv }),
        }
      );
      assert.equal(atomicRejectRes.status, 400);
      const atomicRejectBody = (await atomicRejectRes.json()) as any;
      assert.equal(atomicRejectBody.code, 'CSV_VALIDATION_FAILED');

      const partialCheck = await db
        .select()
        .from(customers)
        .where(and(eq(customers.organizationId, orgAId), eq(customers.email, 'atomic.valid@import.test')));
      assert.equal(partialCheck.length, 0);

      // 7. Mid-transaction DB failure rolls back earlier row inside db.transaction
      await assert.rejects(
        () =>
          importCustomersBatchWorkflow(
            orgAId,
            1,
            'crm.owner.a@nexora.test',
            [
              { name: 'Tx Row 1', email: 'tx.rollback.1@import.test' },
              { name: 'Tx Row 2', email: 'tx.rollback.2@import.test' },
            ],
            {
              onBeforeInsertRow: async (rowIndex) => {
                if (rowIndex === 1) {
                  throw new Error('Simulated mid-transaction failure');
                }
              },
            }
          ),
        /Simulated mid-transaction failure/
      );
      const txCheck = await db
        .select()
        .from(customers)
        .where(and(eq(customers.organizationId, orgAId), eq(customers.email, 'tx.rollback.1@import.test')));
      assert.equal(txCheck.length, 0);

      // 8. Quick Record duplicate email check returns 409 DUPLICATE_CUSTOMER consistently
      const quickFirst = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-owner-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entityType: 'customer',
          moduleKey: 'crm',
          payload: { name: 'Quick One', email: 'quick.dup@import.test' },
        }),
      });
      assert.equal(quickFirst.status, 201);

      const quickDup = await fetch(`${baseUrl}/api/organizations/${orgAId}/records`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer crm-owner-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entityType: 'customer',
          moduleKey: 'crm',
          payload: { name: 'Quick Two', email: 'quick.dup@import.test' },
        }),
      });
      assert.equal(quickDup.status, 409);
      const quickDupBody = (await quickDup.json()) as any;
      assert.equal(quickDupBody.code, 'DUPLICATE_CUSTOMER');
    });

    it('Phase UI-5A.6 MEDIUM-2 & MEDIUM-3: enforces AI tools RBAC, /analytics/summary omission without fabricated zeros, and cross-module /bundle + /conversations + /profile PII scrubbing', async () => {
      const [empUser] = await db
        .select()
        .from(users)
        .where(eq(users.uid, TOKENS['crm-emp-a'].uid));

      // Seed representative multi-module records with customer/lead PII
      const [secretCust] = await db
        .insert(customers)
        .values({
          organizationId: orgAId,
          name: 'Confidential Acme Buyer',
          email: 'buyer@secret-acme.test',
          notes: 'VIP SLA\nConverted from Lead #501 (Confidential Pipeline) via Lead Pipeline',
        })
        .returning();

      const [secretLead] = await db
        .insert(leads)
        .values({
          organizationId: orgAId,
          title: 'Confidential Analytics Lead',
          contactName: 'Lead Contact',
          email: 'lead-contact@secret-acme.test',
          stage: 'qualified',
          priority: 'high',
          estimatedValue: '12000.00',
        })
        .returning();

      await db.insert(invoices).values({
        organizationId: orgAId,
        customerId: secretCust.id,
        invoiceNumber: 'INV-5A6-001',
        clientName: 'Confidential Acme Buyer',
        clientEmail: 'buyer@secret-acme.test',
        clientAddress: '99 Secret Plaza',
        clientTaxId: '27SECRET1234F1Z9',
        status: 'issued',
        dueDate: '2026-12-31',
        totalAmount: '1500.00',
        amountPaid: '0.00',
        balanceDue: '1500.00',
        notes: 'Internal invoice CRM remark',
      });

      await db.insert(quotations).values({
        organizationId: orgAId,
        customerId: secretCust.id,
        quotationNumber: 'QT-5A6-001',
        clientName: 'Confidential Acme Buyer',
        clientEmail: 'buyer@secret-acme.test',
        clientAddress: '99 Secret Plaza',
        clientTaxId: '27SECRET1234F1Z9',
        status: 'sent',
        validUntil: '2026-12-31',
        totalAmount: '2500.00',
        notes: 'Confidential quote remark',
      });

      await db.insert(orders).values({
        organizationId: orgAId,
        customerId: secretCust.id,
        orderNumber: 'ORD-5A6-001',
        customerName: 'Confidential Acme Buyer',
        status: 'confirmed',
        totalAmount: '1500.00',
        notes: 'Private CRM discount note',
      });

      await db.insert(projects).values({
        organizationId: orgAId,
        name: 'Confidential Implementation',
        clientName: 'Confidential Acme Buyer',
        status: 'active',
      });

      await db.insert(tasks).values({
        organizationId: orgAId,
        title: 'Pending Architecture Review',
        status: 'todo',
        priority: 'high',
        dueDate: '2026-12-01',
      });

      await db.insert(products).values({
        organizationId: orgAId,
        sku: 'SKU-5A6-LOW',
        name: 'Low Stock Sensor',
        unitPrice: '50.00',
        stockQuantity: 2,
        reorderLevel: 10,
      });

      await db.insert(incomes).values({
        organizationId: orgAId,
        incomeNumber: 'INC-5A6-001',
        category: 'Services',
        sourceName: 'Consulting',
        amount: '800.00',
        status: 'paid',
        incomeDate: '2026-11-01',
      });

      await db.insert(expenses).values({
        organizationId: orgAId,
        category: 'Operations',
        vendor: 'Cloud Host',
        amount: '300.00',
        status: 'paid',
        expenseDate: '2026-11-01',
      });

      await db.insert(campaigns).values({
        organizationId: orgAId,
        name: 'Q4 Secret Campaign',
        channel: 'email',
        status: 'running',
      });

      const [conv] = await db
        .insert(conversations)
        .values({
          organizationId: orgAId,
          customerId: secretCust.id,
          leadId: secretLead.id,
          channel: 'whatsapp',
          status: 'open',
        })
        .returning();

      await db.insert(conversationMessages).values({
        conversationId: conv.id,
        senderRole: 'customer',
        content: 'Confidential chat message body',
      });

      const setEmpPerms = async (overrides: Record<string, boolean>) => {
        for (const [moduleKey, canView] of Object.entries(overrides)) {
          await db
            .insert(rolesPermissions)
            .values({
              organizationId: orgAId,
              role: 'employee',
              moduleKey,
              canView,
              canCreate: false,
              canEdit: false,
              canDelete: false,
            })
            .onConflictDoUpdate({
              target: [
                rolesPermissions.organizationId,
                rolesPermissions.role,
                rolesPermissions.moduleKey,
              ],
              set: { canView },
            });
        }
      };

      try {
        // Case A: Restricted employee -> quotations-invoices=true, crm=false, leads=false,
        // income-expenses=false, marketing-campaigns=false, whatsapp=true, analytics-reports=true,
        // sales-orders=true, projects-tasks=true, products-inventory=true
        await setEmpPerms({
          'ai-assistant': true,
          'analytics-reports': true,
          'quotations-invoices': true,
          crm: false,
          leads: false,
          'income-expenses': false,
          'marketing-campaigns': false,
          whatsapp: true,
          'sales-orders': true,
          'projects-tasks': true,
          'products-inventory': true,
        });

        // MEDIUM-2: Denied AI tools must return explicit PERMISSION_DENIED, never 'Internal tool error'
        const plDenied = await executeAuthorizedAiToolCall(orgAId, 'getProfitLoss', {}, {
          actorUserId: empUser.id,
        });
        assert.equal(plDenied.code, 'PERMISSION_DENIED');
        assert.notEqual(plDenied.error, 'Internal tool error');

        const campaignDenied = await executeAuthorizedAiToolCall(orgAId, 'getCampaignStats', {}, {
          actorUserId: empUser.id,
        });
        assert.equal(campaignDenied.code, 'PERMISSION_DENIED');

        // MEDIUM-2: getUnpaidInvoices never exposes clientEmail and strips clientName/customerId when crm=false
        const unpaidCrmDenied = await aiTools.getUnpaidInvoices(orgAId, {
          actorUserId: empUser.id,
        });
        assert.ok(unpaidCrmDenied.length >= 1);
        for (const inv of unpaidCrmDenied) {
          assert.equal('clientEmail' in inv, false);
          assert.equal('clientAddress' in inv, false);
          assert.equal('clientTaxId' in inv, false);
          assert.equal('notes' in inv, false);
          assert.equal(inv.clientName, 'Restricted Customer');
          assert.equal(inv.customerId, null);
          assert.equal((inv as any).crmPiiRedacted, true);
        }

        // MEDIUM-2: getBusinessPerformanceSummary omits unauthorized leads metric rather than fabricating 0
        const perfRestricted = await aiTools.getBusinessPerformanceSummary(orgAId, {
          actorUserId: empUser.id,
        });
        assert.equal('activeLeads' in perfRestricted, false);
        assert.ok(Array.isArray(perfRestricted.restrictedMetrics));
        assert.ok(perfRestricted.restrictedMetrics.includes('activeLeads'));
        assert.ok(perfRestricted.restrictedMetrics.includes('settledDirectIncome'));
        assert.equal(typeof perfRestricted.totalRevenue, 'number');

        // MEDIUM-2: GET /analytics/summary omits profitLoss & activeLeads (no fabricated 0) and lists restrictedSections
        const analyticsRes = await fetch(
          `${baseUrl}/api/organizations/${orgAId}/analytics/summary`,
          { headers: { Authorization: 'Bearer crm-emp-a' } }
        );
        assert.equal(analyticsRes.status, 200);
        const analyticsBody = (await analyticsRes.json()) as any;
        assert.equal(analyticsBody.profitLoss, null);
        assert.equal('activeLeads' in analyticsBody.summary, false);
        assert.ok(analyticsBody.restrictedSections.includes('profitLoss'));
        assert.ok(analyticsBody.restrictedSections.includes('leads'));

        // MEDIUM-3: GET /bundle preserves permitted ops names while stripping customerId/leadId/notes
        const bundleRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
          headers: { Authorization: 'Bearer crm-emp-a' },
        });
        assert.equal(bundleRes.status, 200);
        const bundleBody = (await bundleRes.json()) as any;
        assert.equal(bundleBody.customers.length, 0);
        assert.equal(bundleBody.leads.length, 0);
        const ord = bundleBody.orders.find((o: any) => o.orderNumber === 'ORD-5A6-001');
        assert.equal(ord.customerName, 'Confidential Acme Buyer');
        assert.equal(ord.customerId, null);
        assert.equal(ord.notes, 'Private CRM discount note');
        const inv = bundleBody.invoices.find((i: any) => i.invoiceNumber === 'INV-5A6-001');
        assert.equal(inv.clientName, 'Confidential Acme Buyer');
        assert.equal(inv.customerId, null);
        const proj = bundleBody.projects.find((p: any) => p.name === 'Confidential Implementation');
        assert.equal(proj.clientName, 'Confidential Acme Buyer');
        const convRow = bundleBody.conversations.find((c: any) => c.id === conv.id);
        assert.equal(convRow.customerId, null);
        assert.equal(convRow.leadId, null);

        // MEDIUM-3: GET /conversations scrubs customerId & leadId when crm=false & leads=false
        const convsRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/conversations`, {
          headers: { Authorization: 'Bearer crm-emp-a' },
        });
        assert.equal(convsRes.status, 200);
        const convsBody = (await convsRes.json()) as any;
        const apiConv = convsBody.conversations.find((c: any) => c.id === conv.id);
        assert.equal(apiConv.customerId, null);
        assert.equal(apiConv.leadId, null);

        // Case B: crm=true, leads=false -> /bundle & /profile strip Lead provenance from customer notes; whatsapp=false -> 403 /conversations; analytics-reports=false -> 403
        await setEmpPerms({
          crm: true,
          leads: false,
          whatsapp: false,
          'analytics-reports': false,
        });

        const analyticsDeniedRes = await fetch(
          `${baseUrl}/api/organizations/${orgAId}/analytics/summary`,
          { headers: { Authorization: 'Bearer crm-emp-a' } }
        );
        assert.equal(analyticsDeniedRes.status, 403);

        const convsDeniedRes = await fetch(
          `${baseUrl}/api/organizations/${orgAId}/conversations`,
          { headers: { Authorization: 'Bearer crm-emp-a' } }
        );
        assert.equal(convsDeniedRes.status, 403);

        const commToolDenied = await executeAuthorizedAiToolCall(
          orgAId,
          'getCommunicationSummary',
          {},
          { actorUserId: empUser.id }
        );
        assert.equal(commToolDenied.code, 'PERMISSION_DENIED');

        // getUnpaidInvoices with crm=true restores clientName & customerId, still omits clientEmail forever
        const unpaidCrmAllowed = await aiTools.getUnpaidInvoices(orgAId, {
          actorUserId: empUser.id,
        });
        const targetUnpaid = unpaidCrmAllowed.find((i: any) => i.invoiceNumber === 'INV-5A6-001');
        assert.ok(targetUnpaid);
        assert.equal(targetUnpaid.clientName, 'Confidential Acme Buyer');
        assert.equal(targetUnpaid.customerId, secretCust.id);
        assert.equal('clientEmail' in targetUnpaid, false);

        const bundleCrmOnlyRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/bundle`, {
          headers: { Authorization: 'Bearer crm-emp-a' },
        });
        assert.equal(bundleCrmOnlyRes.status, 200);
        const bundleCrmOnly = (await bundleCrmOnlyRes.json()) as any;
        const bundledCust = bundleCrmOnly.customers.find((c: any) => c.id === secretCust.id);
        assert.equal(bundledCust.notes, 'VIP SLA');
        assert.equal(bundleCrmOnly.conversations.length, 0);
        assert.equal(bundleCrmOnly.messages.length, 0);

        const profileCrmOnlyRes = await fetch(
          `${baseUrl}/api/organizations/${orgAId}/customers/${secretCust.id}/profile`,
          { headers: { Authorization: 'Bearer crm-emp-a' } }
        );
        assert.equal(profileCrmOnlyRes.status, 200);
        const profileCrmOnly = (await profileCrmOnlyRes.json()) as any;
        assert.equal(profileCrmOnly.customer.notes, 'VIP SLA');
        assert.deepEqual(profileCrmOnly.convertedLeads, []);
      } finally {
        await setEmpPerms({
          crm: true,
          leads: true,
          whatsapp: true,
          'analytics-reports': true,
        });
      }
    });
  });
});
