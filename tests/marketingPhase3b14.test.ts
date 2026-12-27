import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildCampaignCalendarMonth,
  buildCampaignsCsv,
  buildChannelAnalytics,
  buildCrmLeadSourceSummary,
  buildSegmentsCsv,
  computeMarketingOverviewMetrics,
  enrichCampaigns,
  enrichSegments,
  filterAndSortCampaigns,
  filterSegments,
  resolveMarketingPermissions,
  scopeMarketingData,
  shiftCalendarMonth,
  validateCampaignDraft,
  validateSegmentDraft,
} from '../src/lib/marketingModule.ts';
import { getTodayIsoDate } from '../src/lib/crmModule.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { MarketingModuleView } from '../src/components/modules/MarketingModuleView.tsx';

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'marketing-campaigns',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: null,
    userProfile: {
      id: 900,
      uid: 'uid-owner',
      email: 'owner@acme.io',
      fullName: 'Workspace Owner',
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

const TODAY_ISO = getTodayIsoDate();

function shiftIsoDate(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const YESTERDAY_ISO = shiftIsoDate(TODAY_ISO, -1);
const NEXT_WEEK_ISO = shiftIsoDate(TODAY_ISO, 7);
const CURRENT_YM = TODAY_ISO.slice(0, 7);

const SAMPLE_BUNDLE: any = {
  organization: { id: 10, name: 'Acme Commercial Ltd', currency: 'USD' },
  permissions: [
    { role: 'owner', moduleKey: 'marketing-campaigns', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'leads', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'crm', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'team', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'whatsapp', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'notifications', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'manager', moduleKey: 'marketing-campaigns', canView: true, canCreate: false, canEdit: false, canDelete: false },
    { role: 'manager', moduleKey: 'leads', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'manager', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'manager', moduleKey: 'team', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'employee', moduleKey: 'marketing-campaigns', canView: false, canCreate: false, canEdit: false, canDelete: false },
  ],
  employees: [
    {
      id: 101,
      organizationId: 10,
      userId: 501,
      employeeCode: 'EMP-101',
      fullName: 'Ananya Sharma',
      salary: '14000.00',
    },
  ],
  members: [
    { id: 1, organizationId: 10, userId: 501, role: 'manager', fullName: 'Ananya Sharma', email: 'ananya@acme.io' },
    { id: 2, organizationId: 10, userId: 900, role: 'owner', fullName: 'Workspace Owner', email: 'owner@acme.io' },
    { id: 3, organizationId: 99, userId: 999, role: 'owner', fullName: 'Foreign Owner', email: 'spy@foreign.io' },
  ],
  marketingSegments: [
    {
      id: 1,
      organizationId: 10,
      name: 'Enterprise Renewal Accounts',
      description: 'Active customers with LTV >= 10000',
      filtersJson: '{"status":"active","minLtv":10000}',
      estimatedSize: 145,
      createdAt: '2026-11-01T10:00:00Z',
    },
    {
      id: 2,
      organizationId: 10,
      name: '=CMD|calc',
      description: '+Malicious formula probe',
      filtersJson: '{}',
      estimatedSize: 30,
      createdAt: '2026-11-02T10:00:00Z',
    },
    {
      id: 99,
      organizationId: 99,
      name: 'Foreign Org VIP Segment',
      estimatedSize: 999,
      filtersJson: '{}',
    },
  ],
  campaigns: [
    {
      id: 1,
      organizationId: 10,
      name: 'Q4 WhatsApp Renewal Push',
      description: 'Proactive renewal messaging for enterprise cohorts.',
      channel: 'whatsapp',
      objective: 'retention',
      status: 'running',
      budget: '2500.00',
      scheduledAt: `${TODAY_ISO}T10:00:00Z`,
      assignedToId: 501,
      conversions: 18,
      metadataJson: '{"segmentId":1}',
      createdAt: '2026-11-10T09:00:00Z',
      updatedAt: '2026-11-15T09:00:00Z',
    },
    {
      id: 2,
      organizationId: 10,
      name: 'Year-End Product Digest',
      description: '=SUM(1,2) formula test',
      channel: 'email',
      objective: 'awareness',
      status: 'scheduled',
      budget: '1200.00',
      scheduledAt: `${NEXT_WEEK_ISO}T08:00:00Z`,
      assignedToId: 900,
      conversions: 0,
      metadataJson: '{}',
      createdAt: '2026-11-12T09:00:00Z',
      updatedAt: '2026-11-12T09:00:00Z',
    },
    {
      id: 3,
      organizationId: 10,
      name: 'SMS Flash Offer Draft',
      description: 'Draft SMS flash promo.',
      channel: 'sms',
      objective: 'conversion',
      status: 'draft',
      budget: '400.00',
      scheduledAt: null,
      assignedToId: null,
      conversions: 0,
      metadataJson: '{}',
      createdAt: '2026-11-14T09:00:00Z',
      updatedAt: '2026-11-14T09:00:00Z',
    },
    {
      id: 4,
      organizationId: 10,
      name: 'Autumn Onboarding Drip',
      channel: 'email',
      objective: 'conversion',
      status: 'completed',
      budget: '900.00',
      scheduledAt: `${YESTERDAY_ISO}T12:00:00Z`,
      assignedToId: 501,
      conversions: 12,
      metadataJson: '{}',
      createdAt: '2026-10-01T09:00:00Z',
      updatedAt: '2026-10-15T09:00:00Z',
    },
    {
      id: 99,
      organizationId: 99,
      name: 'Foreign Secret Campaign',
      channel: 'email',
      status: 'running',
      budget: '99999.00',
      conversions: 500,
    },
  ],
  leads: [
    {
      id: 301,
      organizationId: 10,
      title: 'Northwind WhatsApp Inquiry',
      contactName: 'Liam Chen',
      email: 'liam@northwind.io',
      source: 'WhatsApp Campaign',
      stage: 'won',
      estimatedValue: '12000.00',
      convertedCustomerId: 401,
      createdAt: '2026-11-12T10:00:00Z',
    },
    {
      id: 302,
      organizationId: 10,
      title: 'Email Newsletter Demo',
      contactName: 'Sofia Patel',
      email: 'sofia@horizon.io',
      source: 'Email Newsletter',
      stage: 'qualified',
      estimatedValue: '6500.00',
      convertedCustomerId: null,
      createdAt: '2026-11-13T10:00:00Z',
    },
    {
      id: 999,
      organizationId: 99,
      title: 'Foreign Lead',
      contactName: 'Spy',
      email: 'spy@foreign.io',
      source: 'WhatsApp',
      stage: 'won',
      estimatedValue: '50000.00',
    },
  ],
  customers: [
    { id: 401, organizationId: 10, name: 'Northwind Corp', status: 'active', lifetimeValue: '24000.00' },
    { id: 999, organizationId: 99, name: 'Foreign Customer', status: 'active', lifetimeValue: '99000.00' },
  ],
  emailTemplates: [
    { id: 1, organizationId: 10, name: 'Q4 Digest Template', subject: 'Q4 Release Highlights', category: 'campaign' },
    { id: 2, organizationId: 99, name: 'Foreign Template', subject: 'Secret', category: 'campaign' },
  ],
  auditLogs: [
    {
      id: 801,
      organizationId: 10,
      entityType: 'campaign',
      entityId: '1',
      action: 'CAMPAIGN_CREATED',
      actorEmail: 'owner@acme.io',
      metadataJson: '{"name":"Q4 WhatsApp Renewal Push"}',
      createdAt: '2026-11-15T10:00:00Z',
    },
    {
      id: 802,
      organizationId: 10,
      entityType: 'invoice',
      entityId: '55',
      action: 'INVOICE_PAID',
      actorEmail: 'finance@acme.io',
      createdAt: '2026-11-16T10:00:00Z',
    },
    {
      id: 803,
      organizationId: 99,
      entityType: 'campaign',
      entityId: '99',
      action: 'CAMPAIGN_CREATED',
      actorEmail: 'spy@foreign.io',
      createdAt: '2026-11-17T10:00:00Z',
    },
  ],
};

describe('Phase 3B-14: Marketing Management Logic, RBAC, Calendar, Channels, CRM & Hygiene', () => {
  it('enforces fail-closed RBAC when permissions are empty or marketing view is denied', () => {
    const emptyManager = resolveMarketingPermissions({ permissions: [] }, 'manager');
    assert.equal(emptyManager.canView, false);
    assert.equal(emptyManager.canCreate, false);
    assert.equal(emptyManager.canEdit, false);

    const emptyOwner = resolveMarketingPermissions({ permissions: [] }, 'owner');
    assert.equal(emptyOwner.canView, true);
    assert.equal(emptyOwner.canCreate, true);

    const managerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'manager');
    assert.equal(managerPerms.canView, true);
    assert.equal(managerPerms.canCreate, false);
    assert.equal(managerPerms.canViewLeads, false);
    assert.equal(managerPerms.canViewCrm, false);
    assert.equal(managerPerms.canViewTeam, false);

    const employeePerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'employee');
    assert.equal(employeePerms.canView, false);
    const blocked = scopeMarketingData(SAMPLE_BUNDLE, employeePerms, 10);
    assert.equal(blocked.campaigns.length, 0);
    assert.equal(blocked.segments.length, 0);
    assert.equal(blocked.leads.length, 0);
  });

  it('enforces tenant isolation and permission-gated cross-module CRM/Team access', () => {
    const managerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'manager');
    const managerScope = scopeMarketingData(SAMPLE_BUNDLE, managerPerms, 10);

    assert.equal(managerScope.campaigns.length, 4);
    assert.equal(managerScope.campaigns.some((c) => c.id === 99), false);
    assert.equal(managerScope.segments.length, 2);
    assert.equal(managerScope.segments.some((s) => s.id === 99), false);
    assert.equal(managerScope.emailTemplates.length, 1);
    assert.equal(managerScope.auditLogs.length, 1);
    // Restricted cross-module collections must be empty for manager
    assert.equal(managerScope.leads.length, 0);
    assert.equal(managerScope.customers.length, 0);
    assert.equal(managerScope.members.length, 0);

    const ownerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'owner');
    const ownerScope = scopeMarketingData(SAMPLE_BUNDLE, ownerPerms, 10);
    assert.equal(ownerScope.leads.length, 2);
    assert.equal(ownerScope.customers.length, 1);
    assert.equal(ownerScope.members.length, 2);
  });

  it('validates campaign and segment drafts cleanly', () => {
    const badCamp = validateCampaignDraft({
      name: 'A',
      channel: 'tiktok',
      status: 'unknown',
      budget: -10,
      scheduledAt: '2026-02-31',
    });
    assert.equal(badCamp.valid, false);
    assert.ok(badCamp.errors.name);
    assert.ok(badCamp.errors.channel);
    assert.ok(badCamp.errors.status);
    assert.ok(badCamp.errors.budget);
    assert.ok(badCamp.errors.scheduledAt);

    const goodCamp = validateCampaignDraft({
      name: 'Spring Renewal Push',
      channel: 'whatsapp',
      status: 'scheduled',
      objective: 'retention',
      budget: 1500,
      scheduledAt: NEXT_WEEK_ISO,
    });
    assert.equal(goodCamp.valid, true);

    const badSeg = validateSegmentDraft({
      name: 'X',
      estimatedSize: -3,
      filtersJson: '{not-json',
    });
    assert.equal(badSeg.valid, false);
    assert.ok(badSeg.errors.name);
    assert.ok(badSeg.errors.estimatedSize);
    assert.ok(badSeg.errors.filtersJson);

    const goodSeg = validateSegmentDraft({
      name: 'High LTV West',
      estimatedSize: 120,
      filtersJson: '{"status":"active"}',
    });
    assert.equal(goodSeg.valid, true);
  });

  it('computes real-data KPIs and refuses to fabricate spend or direct attribution', () => {
    const ownerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeMarketingData(SAMPLE_BUNDLE, ownerPerms, 10);
    const campaigns = enrichCampaigns(scoped, TODAY_ISO);
    const segments = enrichSegments(scoped);

    const metrics = computeMarketingOverviewMetrics({
      campaigns,
      segments,
      emailTemplates: scoped.emailTemplates,
      leads: scoped.leads,
      canViewLeads: ownerPerms.canViewLeads,
      auditLogs: scoped.auditLogs,
      todayIso: TODAY_ISO,
    });

    assert.equal(metrics.totalCampaigns, 4);
    assert.equal(metrics.activeCampaigns, 1);
    assert.equal(metrics.draftCampaigns, 1);
    assert.equal(metrics.scheduledCampaigns, 1);
    assert.equal(metrics.completedCampaigns, 1);
    assert.equal(metrics.upcomingCampaigns, 2); // TODAY_ISO running + NEXT_WEEK_ISO scheduled
    assert.equal(metrics.totalBudget, 5000);
    assert.equal(metrics.totalConversions, 30);
    assert.equal(metrics.totalSegments, 2);
    assert.equal(metrics.totalSegmentEstimatedReach, 175);
    assert.equal(metrics.campaignEmailTemplatesCount, 1);
    assert.equal(metrics.actualSpendSupported, false);
    assert.equal(metrics.directLeadAttributionSupported, false);
    assert.equal(metrics.conversionRateSupported, false);
    assert.equal(metrics.upcomingDeadlines[0].id, 1);
  });

  it('filters and sorts campaigns and segments accurately', () => {
    const ownerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeMarketingData(SAMPLE_BUNDLE, ownerPerms, 10);
    const campaigns = enrichCampaigns(scoped, TODAY_ISO);
    const segments = enrichSegments(scoped);

    const activeOnly = filterAndSortCampaigns(campaigns, {
      search: '',
      status: 'all',
      channel: 'all',
      ownerId: 'all',
      quickFilter: 'active',
      sortKey: 'created_desc',
    });
    assert.equal(activeOnly.length, 1);
    assert.equal(activeOnly[0].id, 1);
    assert.equal(activeOnly[0].segmentName, 'Enterprise Renewal Accounts');

    const emailBudgetSorted = filterAndSortCampaigns(campaigns, {
      search: '',
      status: 'all',
      channel: 'email',
      ownerId: 'all',
      quickFilter: 'all',
      sortKey: 'budget_desc',
    });
    assert.deepEqual(
      emailBudgetSorted.map((c) => c.id),
      [2, 4]
    );

    const searchBySegment = filterAndSortCampaigns(campaigns, {
      search: 'Enterprise Renewal',
      status: 'all',
      channel: 'all',
      ownerId: 'all',
      quickFilter: 'all',
      sortKey: 'name_asc',
    });
    assert.equal(searchBySegment.length, 1);

    const segMatch = filterSegments(segments, 'minLtv');
    assert.equal(segMatch.length, 1);
    assert.equal(segMatch[0].id, 1);
  });

  it('builds UTC monthly calendar grids and isolates unscheduled campaigns', () => {
    assert.equal(shiftCalendarMonth('2026-12', 1), '2027-01');
    assert.equal(shiftCalendarMonth('2026-01', -1), '2025-12');

    const ownerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeMarketingData(SAMPLE_BUNDLE, ownerPerms, 10);
    const campaigns = enrichCampaigns(scoped, TODAY_ISO);

    const cal = buildCampaignCalendarMonth(campaigns, CURRENT_YM, TODAY_ISO);
    assert.equal(cal.cells.length, 42);
    const todayCell = cal.cells.find((cell) => cell.isoDate === TODAY_ISO)!;
    assert.ok(todayCell);
    assert.equal(todayCell.isToday, true);
    assert.equal(todayCell.campaigns.length, 1);
    assert.equal(todayCell.campaigns[0].id, 1);
    assert.equal(cal.unscheduledCampaigns.length, 1);
    assert.equal(cal.unscheduledCampaigns[0].id, 3);
  });

  it('aggregates channel analytics and gates CRM lead source counts by permission', () => {
    const ownerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'owner');
    const managerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'manager');
    const scopedOwner = scopeMarketingData(SAMPLE_BUNDLE, ownerPerms, 10);
    const campaigns = enrichCampaigns(scopedOwner, TODAY_ISO);

    const ownerChannels = buildChannelAnalytics(campaigns, scopedOwner.leads, true);
    const emailRow = ownerChannels.find((r) => r.channel === 'email')!;
    const waRow = ownerChannels.find((r) => r.channel === 'whatsapp')!;
    assert.equal(emailRow.campaignCount, 2);
    assert.equal(emailRow.totalBudget, 2100);
    assert.equal(emailRow.crmLeadCount, 1);
    assert.equal(waRow.crmLeadCount, 1);
    assert.equal(waRow.totalConversions, 18);

    const managerChannels = buildChannelAnalytics(campaigns, [], managerPerms.canViewLeads);
    for (const ch of managerChannels) {
      assert.equal(ch.crmLeadCount, null);
    }

    const leadSources = buildCrmLeadSourceSummary(scopedOwner.leads);
    assert.equal(leadSources.length, 2);
    assert.equal(leadSources[0].totalEstimatedValue > 0, true);
  });

  it('neutralizes spreadsheet formula injection in campaign and segment CSV exports', () => {
    const ownerPerms = resolveMarketingPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeMarketingData(SAMPLE_BUNDLE, ownerPerms, 10);
    const campCsv = buildCampaignsCsv(enrichCampaigns(scoped, TODAY_ISO));
    const segCsv = buildSegmentsCsv(enrichSegments(scoped));

    assert.ok(campCsv.includes('Q4 WhatsApp Renewal Push'));
    assert.ok(campCsv.includes("'=SUM(1,2) formula test"));
    assert.ok(!campCsv.includes('14000'));
    assert.ok(segCsv.includes("'=CMD|calc"));
    assert.ok(segCsv.includes("'+Malicious formula probe"));
  });

  it('renders Marketing UI safely across restricted, read-only, and owner roles via SSR', () => {
    const deniedCtx = createMockWorkspaceContext({
      effectiveRole: 'employee',
      actualRole: 'employee',
      bundle: SAMPLE_BUNDLE,
    });
    const deniedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: deniedCtx },
        React.createElement(MarketingModuleView)
      )
    );
    assert.ok(deniedHtml.includes('Marketing Access Restricted'));
    assert.ok(!deniedHtml.includes('Q4 WhatsApp Renewal Push'));
    assert.ok(!deniedHtml.includes('14000'));

    const readOnlyCtx = createMockWorkspaceContext({
      effectiveRole: 'manager',
      actualRole: 'manager',
      bundle: SAMPLE_BUNDLE,
    });
    const readOnlyHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: readOnlyCtx },
        React.createElement(MarketingModuleView)
      )
    );
    assert.ok(readOnlyHtml.includes('Marketing Management'));
    assert.ok(readOnlyHtml.includes('Q4 WhatsApp Renewal Push'));
    assert.ok(!readOnlyHtml.includes('New Campaign'));
    assert.ok(!readOnlyHtml.includes('New Segment'));
    assert.ok(!readOnlyHtml.includes('Foreign Secret Campaign'));

    const ownerCtx = createMockWorkspaceContext({
      effectiveRole: 'owner',
      actualRole: 'owner',
      bundle: SAMPLE_BUNDLE,
    });
    const ownerHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: ownerCtx },
        React.createElement(MarketingModuleView)
      )
    );
    assert.ok(ownerHtml.includes('New Campaign'));
    assert.ok(ownerHtml.includes('New Segment'));
    assert.ok(ownerHtml.includes('Total Campaign Budget'));
    assert.ok(ownerHtml.includes('Campaign Status Distribution'));
  });

  it('enforces UI hygiene standards across Marketing views and subcomponents', () => {
    const filesToCheck = [
      path.resolve('src/components/modules/MarketingModuleView.tsx'),
      path.resolve('src/components/modules/marketing/MarketingStatusBadges.tsx'),
      path.resolve('src/components/modules/marketing/CreateCampaignModal.tsx'),
      path.resolve('src/components/modules/marketing/CreateSegmentModal.tsx'),
      path.resolve('src/components/modules/marketing/CampaignDetailDrawer.tsx'),
    ];
    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(content.includes('window.alert('), false, `${filePath} must not call window.alert`);
      assert.equal(content.includes('window.open('), false, `${filePath} must not call window.open`);
      assert.equal(content.includes('window.location.reload('), false, `${filePath} must not call reload`);
      assert.equal(content.includes('border-l-4'), false, `${filePath} must not use border-l-4`);
      assert.equal(content.includes('Sparkles'), false, `${filePath} must not use Sparkles`);
    }
  });
});
