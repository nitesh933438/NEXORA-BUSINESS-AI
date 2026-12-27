import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceContext, WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { WhatsAppModuleView } from '../src/components/modules/WhatsAppModuleView.tsx';
import {
  buildConversationsCsv,
  buildTemplatesCsv,
  computeWhatsAppDashboardMetrics,
  enrichConversations,
  enrichMessages,
  enrichWhatsAppTemplates,
  filterAndSortConversations,
  filterWhatsAppTemplates,
  getConversationSendReadiness,
  resolveWhatsAppPermissions,
  scopeWhatsAppData,
  validateWhatsAppConfigDraft,
  validateWhatsAppReply,
} from '../src/lib/whatsappModule.ts';
import { RoleType, WorkspaceBundle } from '../src/types/nexora.ts';

function buildFixtureBundle(): WorkspaceBundle {
  return {
    organization: {
      id: 10,
      name: 'Nexora Commerce',
      slug: 'nexora-commerce',
      industry: 'Retail',
      currency: 'USD',
      timezone: 'UTC',
      tier: 'pro',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    effectiveRole: 'owner',
    customers: [
      {
        id: 101,
        organizationId: 10,
        name: 'Aarav Mehta',
        email: 'aarav@solaris.io',
        phone: '+91 98201 44110',
        company: 'Solaris Tech',
        status: 'active',
      },
      {
        id: 102,
        organizationId: 10,
        name: 'Elena Rostova',
        email: 'elena@nordic.io',
        phone: null,
        company: 'Nordic Cloud',
        status: 'active',
      },
      {
        id: 999,
        organizationId: 99,
        name: 'Foreign Org Customer',
        email: 'leak@other.io',
        phone: '+1 555 0100',
        company: 'Other Org',
        status: 'active',
      },
    ],
    leads: [
      {
        id: 201,
        organizationId: 10,
        title: 'Enterprise WhatsApp Rollout',
        contactName: 'Kiran Nair',
        email: 'kiran@acme.in',
        phone: '+91 99999 00000',
        company: 'Acme Retail',
        stage: 'qualified',
        source: 'WhatsApp Inbound',
      },
      {
        id: 202,
        organizationId: 10,
        title: 'Solaris Renewal Lead',
        contactName: 'Riya Sharma',
        email: 'riya@solaris.io',
        phone: '+91 98201 44110',
        company: 'Solaris Tech',
        stage: 'new',
        source: 'WhatsApp',
      },
      {
        id: 998,
        organizationId: 99,
        title: 'Foreign Lead',
        contactName: 'Foreign Contact',
        email: 'f@other.io',
        phone: '+1 555 9999',
        company: 'Other',
        stage: 'new',
        source: 'WhatsApp',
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
    campaigns: [
      {
        id: 501,
        organizationId: 10,
        name: 'Festive WhatsApp Broadcast',
        channel: 'whatsapp',
        status: 'running',
        budget: '1500.00',
        conversions: 12,
        scheduledAt: '2026-11-20T09:00:00.000Z',
      },
      {
        id: 502,
        organizationId: 10,
        name: 'Email Newsletter',
        channel: 'email',
        status: 'completed',
        budget: '500.00',
        conversions: 3,
      },
    ],
    automationWorkflows: [],
    notifications: [],
    subscriptions: [],
    auditLogs: [
      {
        id: 801,
        organizationId: 10,
        entityType: 'conversation',
        entityId: 301,
        action: 'WHATSAPP_INBOUND_RECEIVED',
        actorEmail: 'webhook@nexora.io',
        createdAt: '2026-11-27T10:00:00.000Z',
      },
      {
        id: 802,
        organizationId: 99,
        entityType: 'conversation',
        entityId: 399,
        action: 'CROSS_TENANT_LOG',
        actorEmail: 'other@tenant.io',
        createdAt: '2026-11-27T10:00:00.000Z',
      },
    ],
    permissions: [
      { role: 'owner', moduleKey: 'whatsapp', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'owner', moduleKey: 'crm', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'owner', moduleKey: 'leads', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'owner', moduleKey: 'marketing-campaigns', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'owner', moduleKey: 'team', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'owner', moduleKey: 'notifications', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'manager', moduleKey: 'whatsapp', canView: true, canCreate: false, canEdit: false, canDelete: false },
      { role: 'manager', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
      { role: 'manager', moduleKey: 'leads', canView: false, canCreate: false, canEdit: false, canDelete: false },
      { role: 'manager', moduleKey: 'marketing-campaigns', canView: false, canCreate: false, canEdit: false, canDelete: false },
      { role: 'employee', moduleKey: 'whatsapp', canView: false, canCreate: false, canEdit: false, canDelete: false },
    ],
    members: [
      { userId: 1, fullName: 'Nitesh Admin', email: 'nitesh@nexora.io', role: 'owner' },
    ],
    invitations: [],
    whatsappAccounts: [
      {
        id: 11,
        organizationId: 10,
        phoneNumberId: '1092837465',
        wabaId: '9876543210',
        accessTokenEncrypted: 'SECRET_ENCRYPTED_TOKEN_NEVER_RENDER',
        webhookVerificationToken: 'SECRET_VERIFY_TOKEN_NEVER_RENDER',
        status: 'connected',
        healthStatus: 'healthy',
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-20T00:00:00.000Z',
      },
      {
        id: 99,
        organizationId: 99,
        phoneNumberId: '999999999',
        wabaId: '888888888',
        accessTokenEncrypted: 'FOREIGN_SECRET',
        webhookVerificationToken: 'FOREIGN_VERIFY',
        status: 'connected',
        healthStatus: 'healthy',
      },
    ],
    whatsappTemplates: [
      // Drizzle innerJoin shape as returned by repository.ts
      {
        whatsapp_templates: {
          id: 701,
          whatsappAccountId: 11,
          templateName: 'order_dispatch_alert',
          category: 'UTILITY',
          language: 'en_US',
          status: 'approved',
          componentsJson: JSON.stringify([
            { type: 'HEADER', text: 'Order Shipped' },
            { type: 'BODY', text: 'Hi {{1}}, your order {{2}} is out for delivery.' },
            { type: 'FOOTER', text: 'Reply STOP to opt out' },
          ]),
          createdAt: '2026-11-10T08:00:00.000Z',
        },
        whatsapp_accounts: {
          id: 11,
          organizationId: 10,
          status: 'connected',
          accessTokenEncrypted: 'SHOULD_BE_STRIPPED',
        },
      },
      {
        whatsapp_templates: {
          id: 702,
          whatsappAccountId: 99,
          templateName: 'foreign_org_template',
          category: 'MARKETING',
          language: 'en_US',
          status: 'approved',
          componentsJson: '[]',
          createdAt: '2026-11-10T08:00:00.000Z',
        },
        whatsapp_accounts: {
          id: 99,
          organizationId: 99,
          status: 'connected',
        },
      },
    ],
    conversations: [
      {
        id: 301,
        organizationId: 10,
        customerId: 101,
        leadId: null,
        channel: 'whatsapp',
        status: 'open',
        assignedToId: 1,
        lastMessageAt: '2026-11-27T11:30:00.000Z',
        createdAt: '2026-11-26T09:00:00.000Z',
        updatedAt: '2026-11-27T11:30:00.000Z',
      },
      {
        id: 302,
        organizationId: 10,
        customerId: 102,
        leadId: 201,
        channel: 'whatsapp',
        status: 'pending',
        assignedToId: null,
        lastMessageAt: '2026-11-25T14:00:00.000Z',
        createdAt: '2026-11-25T10:00:00.000Z',
        updatedAt: '2026-11-25T14:00:00.000Z',
      },
      {
        id: 303,
        organizationId: 10,
        customerId: null,
        leadId: null,
        channel: 'email',
        status: 'resolved',
        lastMessageAt: '2026-11-24T12:00:00.000Z',
      },
      {
        id: 399,
        organizationId: 99,
        customerId: 999,
        leadId: null,
        channel: 'whatsapp',
        status: 'open',
        lastMessageAt: '2026-11-27T12:00:00.000Z',
      },
    ],
    messages: [
      // Drizzle innerJoin shape
      {
        conversation_messages: {
          id: 401,
          conversationId: 301,
          senderRole: 'customer',
          content: '=HYPERLINK("http://evil.com","Click") Can you confirm shipment?',
          messageType: 'text',
          providerMessageId: 'wamid.inbound1',
          metadataJson: '{}',
          createdAt: '2026-11-27T11:30:00.000Z',
        },
        conversations: {
          id: 301,
          organizationId: 10,
        },
      },
      {
        conversation_messages: {
          id: 402,
          conversationId: 302,
          senderRole: 'agent',
          senderId: 1,
          content: 'We are reviewing your Enterprise quote.',
          messageType: 'text',
          providerMessageId: 'wamid.outbound1',
          metadataJson: '{}',
          createdAt: '2026-11-25T14:00:00.000Z',
        },
        conversations: {
          id: 302,
          organizationId: 10,
        },
      },
      {
        conversation_messages: {
          id: 499,
          conversationId: 399,
          senderRole: 'customer',
          content: 'Cross-tenant secret message',
          messageType: 'text',
          createdAt: '2026-11-27T12:00:00.000Z',
        },
        conversations: {
          id: 399,
          organizationId: 99,
        },
      },
    ],
    contactConsents: [
      {
        id: 601,
        organizationId: 10,
        customerId: 101,
        leadId: null,
        channel: 'whatsapp',
        status: 'opt_in',
      },
    ],
  };
}

function makeWorkspaceCtx(role: RoleType, bundle: WorkspaceBundle): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'whatsapp',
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
      email: 'nitesh@nexora.io',
      fullName: 'Nitesh Admin',
      isSuperAdmin: false,
    },
    workspaces: [],
    activeOrg: bundle.organization,
    switchOrganization: () => {},
    actualRole: role,
    effectiveRole: role,
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle,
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
    formatCurrency: (val) => `$${Number(val || 0).toFixed(2)}`,
  };
}

test('Phase 3B-15: WhatsApp Management RBAC, Tenant Isolation, Inbox, Composer, Templates & Hygiene', async (t) => {
  const bundle = buildFixtureBundle();

  await t.test('enforces fail-closed RBAC when permissions are empty or whatsapp:view is denied', () => {
    const emptyEmployee = resolveWhatsAppPermissions('employee', []);
    assert.equal(emptyEmployee.canView, false);
    assert.equal(emptyEmployee.canEdit, false);

    const deniedEmployee = resolveWhatsAppPermissions('employee', bundle.permissions);
    assert.equal(deniedEmployee.canView, false);

    const managerReadOnly = resolveWhatsAppPermissions('manager', bundle.permissions);
    assert.equal(managerReadOnly.canView, true);
    assert.equal(managerReadOnly.canEdit, false);
    assert.equal(managerReadOnly.canViewCrm, false);
    assert.equal(managerReadOnly.canViewLeads, false);
    assert.equal(managerReadOnly.canViewMarketing, false);

    const ownerFull = resolveWhatsAppPermissions('owner', []);
    assert.equal(ownerFull.canView, true);
    assert.equal(ownerFull.canEdit, true);
  });

  await t.test('enforces tenant isolation, unwraps Drizzle joins, and strips secrets', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);

    assert.equal(scoped.accounts.length, 1);
    assert.equal(scoped.accounts[0].id, 11);
    assert.equal('accessTokenEncrypted' in scoped.accounts[0], false);
    assert.equal('webhookVerificationToken' in scoped.accounts[0], false);

    assert.equal(scoped.conversations.length, 2); // Excludes foreign org 99 and channel=email
    assert.equal(scoped.messages.length, 2); // Excludes foreign org message 499
    assert.equal(scoped.templates.length, 1); // Excludes foreign org template 702
    assert.equal(scoped.customers.length, 2);
    assert.equal(scoped.leads.length, 2);
    assert.equal(scoped.campaigns.length, 1); // Only WhatsApp channel campaign
    assert.equal(scoped.auditLogs.length, 1);
  });

  await t.test('masks CRM, Leads, and Marketing data when cross-module permissions are denied', () => {
    const managerPerms = resolveWhatsAppPermissions('manager', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, managerPerms);

    assert.equal(scoped.customers.length, 0);
    assert.equal(scoped.leads.length, 0);
    assert.equal(scoped.campaigns.length, 0);
    assert.equal(scoped.consents.length, 0);
    assert.equal(scoped.conversations[0].customerId, null);
    assert.equal(scoped.conversations[1].leadId, null);
  });

  await t.test('enriches conversations, detects awaiting-reply, and normalizes outbound agent messages', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);
    const conversations = enrichConversations(scoped);
    const messages = enrichMessages(scoped.messages, null, scoped.members);

    assert.equal(conversations[0].id, 301);
    assert.equal(conversations[0].contactName, 'Aarav Mehta');
    assert.equal(conversations[0].contactPhone, '+91 98201 44110');
    assert.equal(conversations[0].consentStatus, 'opt_in');
    assert.equal(conversations[0].awaitingReply, true);
    assert.equal(conversations[0].phoneLookupLeads.length, 1); // Matches Kiran Nair via normalized digits

    assert.equal(conversations[1].id, 302);
    assert.equal(conversations[1].awaitingReply, false);
    assert.equal(conversations[1].outboundCount, 1);

    const inboundMsg = messages.find((m) => m.id === 401)!;
    const outboundAgentMsg = messages.find((m) => m.id === 402)!;
    assert.equal(inboundMsg.direction, 'inbound');
    assert.equal(outboundAgentMsg.direction, 'outbound');
    assert.equal(outboundAgentMsg.senderLabel, 'Nitesh Admin');
  });

  await t.test('filters and searches conversations across contact name, phone digits, and message content', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);
    const conversations = enrichConversations(scoped);
    const messages = enrichMessages(scoped.messages, null, scoped.members);

    const byPhoneDigits = filterAndSortConversations(conversations, messages, {
      search: '9820144110',
    });
    assert.deepEqual(byPhoneDigits.map((c) => c.id), [301]);

    const byMessageContent = filterAndSortConversations(conversations, messages, {
      search: 'Enterprise quote',
    });
    assert.deepEqual(byMessageContent.map((c) => c.id), [302]);

    const awaitingOnly = filterAndSortConversations(conversations, messages, {
      awaitingReplyOnly: true,
    });
    assert.deepEqual(awaitingOnly.map((c) => c.id), [301]);
  });

  await t.test('computes real-data dashboard metrics and omits fabricated telemetry', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);
    const conversations = enrichConversations(scoped);
    const messages = enrichMessages(scoped.messages, null, scoped.members);
    const templates = enrichWhatsAppTemplates(scoped);

    const metrics = computeWhatsAppDashboardMetrics(
      conversations,
      messages,
      templates,
      scoped.campaigns.length
    );

    assert.equal(metrics.totalConversations, 2);
    assert.equal(metrics.openConversations, 1);
    assert.equal(metrics.pendingConversations, 1);
    assert.equal(metrics.resolvedConversations, 0);
    assert.equal(metrics.awaitingReplyConversations, 1);
    assert.equal(metrics.totalMessages, 2);
    assert.equal(metrics.sentMessages, 1);
    assert.equal(metrics.receivedMessages, 1);
    assert.equal(metrics.totalTemplates, 1);
    assert.equal(metrics.approvedTemplates, 1);
    assert.equal(metrics.messageActivityTrend.length, 2);
    assert.equal(metrics.templateUsageSupported, false);
    assert.equal(metrics.readReceiptBooleanSupported, false);
  });

  await t.test('validates message composer readiness, reply limits, and config form', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const managerPerms = resolveWhatsAppPermissions('manager', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);
    const conversations = enrichConversations(scoped);
    const account = scoped.accounts[0];

    const readyConv = conversations[0]; // Customer 101 has phone +91...
    const noPhoneConv = conversations[1]; // Customer 102 has phone: null

    assert.equal(getConversationSendReadiness(readyConv, account, managerPerms).reasonCode, 'PERMISSION_DENIED');
    assert.equal(getConversationSendReadiness(noPhoneConv, account, ownerPerms).reasonCode, 'MISSING_CUSTOMER_PHONE');
    assert.equal(getConversationSendReadiness(readyConv, null, ownerPerms).reasonCode, 'ACCOUNT_NOT_CONFIGURED');

    const readyState = getConversationSendReadiness(readyConv, account, ownerPerms);
    assert.equal(readyState.ready, true);
    assert.equal(validateWhatsAppReply('   ', readyState).valid, false);
    assert.equal(validateWhatsAppReply('a'.repeat(4097), readyState).valid, false);
    assert.equal(validateWhatsAppReply('Hello Aarav!', readyState).valid, true);

    assert.equal(
      validateWhatsAppConfigDraft({
        phoneNumberId: '',
        wabaId: '1',
        accessToken: 'tok',
        webhookVerificationToken: '123',
      }).valid,
      false
    );
  });

  await t.test('parses WhatsApp template components, extracts variables, and filters cleanly', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);
    const templates = enrichWhatsAppTemplates(scoped);

    assert.equal(templates.length, 1);
    assert.deepEqual(templates[0].variables, ['{{1}}', '{{2}}']);
    assert.match(templates[0].previewText, /Order Shipped/);

    const filtered = filterWhatsAppTemplates(templates, {
      search: 'dispatch',
      status: 'approved',
      category: 'UTILITY',
    });
    assert.equal(filtered.length, 1);
  });

  await t.test('neutralizes spreadsheet formula injection in conversation and template CSV exports', () => {
    const ownerPerms = resolveWhatsAppPermissions('owner', bundle.permissions);
    const scoped = scopeWhatsAppData(bundle, 10, ownerPerms);
    const conversations = enrichConversations(scoped);
    const templates = enrichWhatsAppTemplates(scoped);

    const maliciousConv = {
      ...conversations[0],
      contactName: '=CMD("calc")',
    };
    const convCsv = buildConversationsCsv([maliciousConv], ownerPerms);
    assert.match(convCsv, /'=CMD/);

    const maliciousTpl = {
      ...templates[0],
      previewText: '+SUM(1,2)',
    };
    const tplCsv = buildTemplatesCsv([maliciousTpl], ownerPerms);
    assert.match(tplCsv, /'\+SUM/);
  });

  await t.test('renders WhatsAppModuleView across restricted, read-only, and owner roles without leaking secrets or UI violations', () => {
    const deniedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: makeWorkspaceCtx('employee', bundle) },
        React.createElement(WhatsAppModuleView)
      )
    );
    assert.match(deniedHtml, /WhatsApp Hub Access Restricted/);
    assert.doesNotMatch(deniedHtml, /Aarav Mehta/);

    const ownerHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: makeWorkspaceCtx('owner', bundle) },
        React.createElement(WhatsAppModuleView)
      )
    );
    assert.match(ownerHtml, /WhatsApp Business Hub/);
    assert.match(ownerHtml, /Aarav Mehta/);
    assert.doesNotMatch(ownerHtml, /SECRET_ENCRYPTED_TOKEN_NEVER_RENDER/);
    assert.doesNotMatch(ownerHtml, /SECRET_VERIFY_TOKEN_NEVER_RENDER/);
    assert.doesNotMatch(ownerHtml, /Foreign Org Customer/);

    // UI hygiene scan on all Phase 3B-15 view files
    const viewFiles = [
      'src/components/modules/WhatsAppModuleView.tsx',
      'src/components/modules/whatsapp/WhatsAppStatusBadges.tsx',
      'src/components/modules/whatsapp/WhatsAppTemplateDetailModal.tsx',
      'src/components/modules/whatsapp/WhatsAppConversationDetailsPanel.tsx',
    ];
    for (const rel of viewFiles) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      assert.doesNotMatch(src, /border-l-4/);
      assert.doesNotMatch(src, /Sparkles/);
      assert.doesNotMatch(src, /window\.alert\(/);
      assert.doesNotMatch(src, /window\.open\(/);
      assert.doesNotMatch(src, /window\.location\.reload\(/);
    }
  });
});
