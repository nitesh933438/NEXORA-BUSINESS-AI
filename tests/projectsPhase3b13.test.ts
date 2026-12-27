import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildProjectsCsv,
  buildTasksCsv,
  canTransitionTaskStatus,
  computeProjectsOverviewMetrics,
  enrichProjects,
  enrichTasks,
  filterAndSortProjects,
  filterAndSortTasks,
  resolveProjectsPermissions,
  scopeProjectsData,
  validateProjectDraft,
  validateTaskDraft,
} from '../src/lib/projectsModule.ts';
import { getTodayIsoDate } from '../src/lib/crmModule.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { ProjectManagementModuleView } from '../src/components/modules/ProjectManagementModuleView.tsx';

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'projects-tasks',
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
const LAST_WEEK_ISO = shiftIsoDate(TODAY_ISO, -7);

const SAMPLE_EMPLOYEES = [
  {
    id: 101,
    organizationId: 10,
    userId: 501,
    employeeCode: 'EMP-101',
    fullName: 'Ananya Sharma',
    email: 'ananya@acme.io',
    departmentId: 1,
    designation: 'Staff Engineer',
    status: 'active',
    salary: '14000.00',
    emergencyContactJson: '{"name":"Rohan Sharma"}',
  },
  {
    id: 102,
    organizationId: 10,
    userId: 502,
    employeeCode: 'EMP-102',
    fullName: 'Marcus Vance',
    email: 'marcus@acme.io',
    departmentId: 2,
    designation: 'Delivery Lead',
    status: 'active',
    salary: '11500.00',
  },
  {
    id: 999,
    organizationId: 99,
    userId: 999,
    employeeCode: 'EMP-FOREIGN',
    fullName: 'Foreign Org Spy',
    email: 'spy@foreign.io',
    status: 'active',
    salary: '99999.00',
  },
];

const SAMPLE_BUNDLE: any = {
  organization: { id: 10, name: 'Acme Commercial Ltd', currency: 'USD' },
  permissions: [
    { role: 'owner', moduleKey: 'projects-tasks', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'employees-hr', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'team', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'crm', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'notifications', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'employee', moduleKey: 'projects-tasks', canView: true, canCreate: false, canEdit: false, canDelete: false },
    { role: 'employee', moduleKey: 'employees-hr', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'employee', moduleKey: 'team', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'employee', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'admin', moduleKey: 'projects-tasks', canView: false, canCreate: false, canEdit: false, canDelete: false },
  ],
  employees: SAMPLE_EMPLOYEES,
  members: [
    { id: 1, organizationId: 10, userId: 501, role: 'manager', fullName: 'Ananya Sharma' },
    { id: 2, organizationId: 99, userId: 999, role: 'owner', fullName: 'Foreign Owner' },
  ],
  customers: [
    { id: 201, organizationId: 10, name: 'Northwind Logistics', company: 'Northwind Corp' },
    { id: 202, organizationId: 99, name: 'Foreign Client', company: 'Foreign Corp' },
  ],
  projects: [
    {
      id: 1,
      organizationId: 10,
      name: 'Enterprise Billing Rollout',
      description: 'Migrate enterprise invoicing to NEXORA.',
      clientName: 'Northwind Corp',
      ownerId: 101,
      status: 'active',
      priority: 'high',
      budget: '45000.00',
      progress: 10,
      startDate: LAST_WEEK_ISO,
      dueDate: YESTERDAY_ISO, // overdue open project
      tagsJson: '["billing","enterprise"]',
      createdAt: '2026-10-01T10:00:00Z',
      updatedAt: '2026-11-20T10:00:00Z',
    },
    {
      id: 2,
      organizationId: 10,
      name: 'Customer Portal Refresh',
      description: 'Self-service portal milestones.',
      clientName: 'Internal',
      ownerId: 102,
      status: 'completed',
      priority: 'medium',
      budget: '15000.00',
      progress: 100,
      startDate: LAST_WEEK_ISO,
      dueDate: NEXT_WEEK_ISO,
      tagsJson: '["portal"]',
      createdAt: '2026-09-10T10:00:00Z',
      updatedAt: '2026-11-15T10:00:00Z',
    },
    {
      id: 3,
      organizationId: 10,
      name: 'Warehouse Scanner Setup',
      description: 'Hardware rollout with zero tasks yet.',
      clientName: 'Northwind Corp',
      ownerId: null,
      status: 'planning',
      priority: 'low',
      budget: '8000.00',
      progress: 25,
      startDate: TODAY_ISO,
      dueDate: NEXT_WEEK_ISO,
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-10T10:00:00Z',
    },
    {
      id: 99,
      organizationId: 99,
      name: 'Foreign Org Secret Project',
      ownerId: 999,
      status: 'active',
      priority: 'urgent',
      budget: '999999.00',
    },
  ],
  projectMembers: [
    { id: 1, projectId: 1, employeeId: 102, role: 'member' },
    { id: 2, projectId: 1, employeeId: 101, role: 'manager' }, // duplicate with ownerId should deduplicate
    { id: 3, projectId: 99, employeeId: 999, role: 'manager' },
  ],
  tasks: [
    {
      id: 11,
      organizationId: 10,
      projectId: 1,
      title: 'Audit ledger export schema',
      description: 'Verify multi-currency rounding',
      assigneeId: 101,
      assigneeName: 'Ananya Sharma',
      priority: 'urgent',
      status: 'done',
      dueDate: LAST_WEEK_ISO,
      estimatedMinutes: 120,
      actualMinutes: 90,
      sequence: 1,
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-05T10:00:00Z',
    },
    {
      id: 12,
      organizationId: 10,
      projectId: 1,
      title: 'Configure webhook retries',
      description: '=CMD|calc', // spreadsheet injection probe
      assigneeId: 102,
      assigneeName: 'Marcus Vance',
      priority: 'high',
      status: 'in_progress',
      dueDate: YESTERDAY_ISO, // overdue
      estimatedMinutes: 180,
      actualMinutes: 60,
      sequence: 2,
      createdAt: '2026-11-02T10:00:00Z',
      updatedAt: '2026-11-18T10:00:00Z',
    },
    {
      id: 13,
      organizationId: 10,
      projectId: 1,
      title: 'Signoff UAT checklist',
      assigneeId: null,
      priority: 'medium',
      status: 'todo',
      dueDate: TODAY_ISO, // due today
      estimatedMinutes: 60,
      sequence: 3,
      parentTaskId: 12,
      createdAt: '2026-11-03T10:00:00Z',
      updatedAt: '2026-11-19T10:00:00Z',
    },
    {
      id: 14,
      organizationId: 10,
      projectId: 2,
      title: 'Publish release notes',
      assigneeId: 102,
      priority: 'low',
      status: 'done',
      dueDate: NEXT_WEEK_ISO,
      estimatedMinutes: 30,
      sequence: 4,
      createdAt: '2026-11-04T10:00:00Z',
      updatedAt: '2026-11-14T10:00:00Z',
    },
    {
      id: 991,
      organizationId: 99,
      projectId: 99,
      title: 'Foreign Secret Task',
      status: 'todo',
      priority: 'urgent',
    },
  ],
  taskComments: [
    { id: 1, taskId: 12, employeeId: 101, comment: 'Retry backoff verified.', createdAt: '2026-11-18T12:00:00Z' },
    { id: 2, taskId: 991, employeeId: 999, comment: 'Foreign secret comment', createdAt: '2026-11-18T12:00:00Z' },
  ],
  taskAttachments: [
    { id: 1, taskId: 12, name: 'retry-spec.pdf', fileUrl: 'https://example.com/retry-spec.pdf' },
    { id: 2, taskId: 991, name: 'foreign.pdf', fileUrl: 'https://example.com/foreign.pdf' },
  ],
  taskDependencies: [
    { id: 1, taskId: 13, dependsOnTaskId: 12, type: 'finish_to_start' },
    { id: 2, taskId: 991, dependsOnTaskId: 11, type: 'finish_to_start' },
  ],
  auditLogs: [
    {
      id: 301,
      organizationId: 10,
      entityType: 'task',
      entityId: 12,
      action: 'TASK_KANBAN_MOVE',
      actorEmail: 'marcus@acme.io',
      metadataJson: '{"oldStatus":"todo","newStatus":"in_progress"}',
      createdAt: '2026-11-18T15:00:00Z',
    },
    {
      id: 302,
      organizationId: 10,
      entityType: 'invoice',
      entityId: 88,
      action: 'INVOICE_PAID',
      actorEmail: 'finance@acme.io',
      createdAt: '2026-11-19T15:00:00Z',
    },
    {
      id: 303,
      organizationId: 99,
      entityType: 'project',
      entityId: 99,
      action: 'PROJECT_CREATED',
      actorEmail: 'spy@foreign.io',
      createdAt: '2026-11-20T15:00:00Z',
    },
  ],
};

describe('Phase 3B-13: Projects & Tasks Logic, RBAC, Tenant Isolation & UI Hygiene', () => {
  it('enforces fail-closed RBAC when permissions array is empty or module is denied', () => {
    const emptyPermsManager = resolveProjectsPermissions(
      { permissions: [], employees: SAMPLE_EMPLOYEES },
      'manager',
      { id: 501, email: 'ananya@acme.io' }
    );
    assert.equal(emptyPermsManager.canView, false);
    assert.equal(emptyPermsManager.canCreate, false);
    assert.equal(emptyPermsManager.canEdit, false);
    assert.equal(emptyPermsManager.linkedEmployeeId, 101);

    const emptyPermsOwner = resolveProjectsPermissions(
      { permissions: [], employees: SAMPLE_EMPLOYEES },
      'owner',
      { id: 900, email: 'owner@acme.io' }
    );
    assert.equal(emptyPermsOwner.canView, true);
    assert.equal(emptyPermsOwner.canCreate, true);
    assert.equal(emptyPermsOwner.canEdit, true);

    const employeePerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'employee', {
      id: 700,
      email: 'employee@acme.io',
    });
    assert.equal(employeePerms.canView, true);
    assert.equal(employeePerms.canCreate, false);
    assert.equal(employeePerms.canEdit, false);
    assert.equal(employeePerms.canViewCrm, false);
    assert.equal(employeePerms.canViewTeam, false);

    const deniedAdminPerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'admin', {
      id: 701,
      email: 'restricted-admin@acme.io',
    });
    assert.equal(deniedAdminPerms.canView, false);
    const blockedScope = scopeProjectsData(SAMPLE_BUNDLE, deniedAdminPerms, 10);
    assert.equal(blockedScope.projects.length, 0);
    assert.equal(blockedScope.tasks.length, 0);
    assert.equal(blockedScope.employees.length, 0);
  });

  it('isolates tenant data, strips sensitive employee salary fields, and scopes cross-module links', () => {
    const employeePerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'employee', {
      id: 700,
      email: 'employee@acme.io',
    });
    const viewerScope = scopeProjectsData(SAMPLE_BUNDLE, employeePerms, 10);

    assert.equal(viewerScope.projects.length, 3);
    assert.equal(viewerScope.projects.some((p) => p.id === 99), false);
    assert.equal(viewerScope.tasks.length, 4);
    assert.equal(viewerScope.tasks.some((t) => t.id === 991), false);
    assert.equal(viewerScope.projectMembers.length, 2);
    assert.equal(viewerScope.taskComments.length, 1);
    assert.equal(viewerScope.taskAttachments.length, 1);
    assert.equal(viewerScope.taskDependencies.length, 1);
    assert.equal(viewerScope.auditLogs.length, 1);
    assert.equal(viewerScope.customers.length, 0);
    assert.equal(viewerScope.members.length, 0);
    assert.equal(viewerScope.employees.length, 2);
    for (const emp of viewerScope.employees) {
      assert.equal('salary' in emp, false);
      assert.equal('emergencyContactJson' in emp, false);
    }

    const ownerPerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'owner', {
      id: 900,
      email: 'owner@acme.io',
    });
    const ownerScope = scopeProjectsData(SAMPLE_BUNDLE, ownerPerms, 10);
    assert.equal(ownerScope.customers.length, 1);
    assert.equal(ownerScope.members.length, 1);
  });

  it('computes dynamic task-driven project progress, overdue flags, and deduplicated team members', () => {
    const ownerPerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeProjectsData(SAMPLE_BUNDLE, ownerPerms, 10);
    const enrichedProjs = enrichProjects(scoped, TODAY_ISO);
    const enrichedTks = enrichTasks(scoped, TODAY_ISO);

    const p1 = enrichedProjs.find((p) => p.id === 1)!;
    assert.equal(p1.totalTasks, 3);
    assert.equal(p1.completedTasks, 1);
    assert.equal(p1.progressPct, 33);
    assert.equal(p1.progressSource, 'tasks');
    assert.equal(p1.overdueTasks, 1);
    assert.equal(p1.isOverdue, true);
    assert.equal(p1.totalEstimatedMinutes, 360);
    assert.equal(p1.teamMembers.length, 2);
    assert.deepEqual(
      p1.teamMembers.map((m) => m.employeeId),
      [101, 102]
    );

    const p3 = enrichedProjs.find((p) => p.id === 3)!;
    assert.equal(p3.totalTasks, 0);
    assert.equal(p3.progressSource, 'stored');
    assert.equal(p3.progressPct, 25);
    assert.equal(p3.isUpcoming, true);
    assert.equal(p3.ownerName, 'Unassigned');

    const t12 = enrichedTks.find((t) => t.id === 12)!;
    assert.equal(t12.isOverdue, true);
    assert.equal(t12.subtasksCount, 1);
    assert.equal(t12.comments.length, 1);
    assert.equal(t12.attachments.length, 1);

    const t13 = enrichedTks.find((t) => t.id === 13)!;
    assert.equal(t13.isDueToday, true);
    assert.equal(t13.dependencies.length, 1);
    assert.equal(t13.dependencies[0].dependsOnTitle, 'Configure webhook retries');
  });

  it('calculates real-data overview KPIs, distributions, deadlines, and recent activity', () => {
    const ownerPerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeProjectsData(SAMPLE_BUNDLE, ownerPerms, 10);
    const enrichedProjs = enrichProjects(scoped, TODAY_ISO);
    const enrichedTks = enrichTasks(scoped, TODAY_ISO);

    const metrics = computeProjectsOverviewMetrics({
      projects: enrichedProjs,
      tasks: enrichedTks,
      auditLogs: scoped.auditLogs,
      todayIso: TODAY_ISO,
    });

    assert.equal(metrics.totalProjects, 3);
    assert.equal(metrics.activeProjects, 1);
    assert.equal(metrics.completedProjects, 1);
    assert.equal(metrics.planningProjects, 1);
    assert.equal(metrics.overdueProjects, 1);
    assert.equal(metrics.totalBudget, 68000);
    assert.equal(metrics.totalTasks, 4);
    assert.equal(metrics.completedTasks, 2);
    assert.equal(metrics.pendingTasks, 2);
    assert.equal(metrics.overdueTasks, 1);
    assert.equal(metrics.tasksDueToday, 1);
    assert.equal(metrics.completionPercentage, 50);
    assert.equal(metrics.upcomingDeadlines[0].dueDate, YESTERDAY_ISO);
    assert.ok(metrics.recentActivity.some((a) => a.title.includes('TASK KANBAN MOVE')));

    const zeroMetrics = computeProjectsOverviewMetrics({
      projects: [],
      tasks: [],
      auditLogs: [],
      todayIso: TODAY_ISO,
    });
    assert.equal(zeroMetrics.completionPercentage, null);
  });

  it('filters, sorts, and validates task status transitions cleanly', () => {
    const ownerPerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'owner');
    const employeePerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'employee');
    const scoped = scopeProjectsData(SAMPLE_BUNDLE, ownerPerms, 10);
    const enrichedProjs = enrichProjects(scoped, TODAY_ISO);
    const enrichedTks = enrichTasks(scoped, TODAY_ISO);

    const overdueProjects = filterAndSortProjects(enrichedProjs, {
      search: '',
      status: 'overdue',
      priority: 'all',
      ownerId: 'all',
      sortKey: 'due_asc',
    });
    assert.equal(overdueProjects.length, 1);
    assert.equal(overdueProjects[0].id, 1);

    const dueTodayTasks = filterAndSortTasks(enrichedTks, {
      search: '',
      projectId: 'all',
      status: 'all',
      priority: 'all',
      assigneeId: 'all',
      dueFilter: 'due_today',
      sortKey: 'priority_desc',
    });
    assert.equal(dueTodayTasks.length, 1);
    assert.equal(dueTodayTasks[0].id, 13);

    const prioritySorted = filterAndSortTasks(enrichedTks, {
      search: '',
      projectId: '1',
      status: 'pending',
      priority: 'all',
      assigneeId: 'all',
      dueFilter: 'all',
      sortKey: 'priority_desc',
    });
    assert.deepEqual(
      prioritySorted.map((t) => t.id),
      [12, 13]
    );

    assert.equal(canTransitionTaskStatus('todo', 'done', ownerPerms).allowed, true);
    assert.equal(canTransitionTaskStatus('todo', 'todo', ownerPerms).allowed, false);
    assert.equal(canTransitionTaskStatus('todo', 'unknown_stage', ownerPerms).allowed, false);
    assert.equal(canTransitionTaskStatus('todo', 'done', employeePerms).allowed, false);
  });

  it('validates project and task drafts and neutralizes CSV formula injection', () => {
    const badProj = validateProjectDraft({
      name: 'A',
      budget: -100,
      startDate: '2026-12-10',
      dueDate: '2026-12-01',
    });
    assert.equal(badProj.valid, false);
    assert.ok(badProj.errors.name);
    assert.ok(badProj.errors.budget);
    assert.ok(badProj.errors.dueDate);

    const goodProj = validateProjectDraft({
      name: 'Q4 Security Audit',
      budget: 5000,
      startDate: '2026-12-01',
      dueDate: '2026-12-15',
      status: 'active',
      priority: 'high',
    });
    assert.equal(goodProj.valid, true);

    const validIds = new Set([1, 2, 3]);
    const badTask = validateTaskDraft(
      {
        title: 'X',
        projectId: 99,
        dueDate: '2026-02-31',
        estimatedMinutes: -5,
        status: 'blocked',
      },
      validIds
    );
    assert.equal(badTask.valid, false);
    assert.ok(badTask.errors.title);
    assert.ok(badTask.errors.projectId);
    assert.ok(badTask.errors.dueDate);
    assert.ok(badTask.errors.estimatedMinutes);
    assert.ok(badTask.errors.status);

    const goodTask = validateTaskDraft(
      {
        title: 'Prepare board deck',
        projectId: 1,
        dueDate: '2026-12-20',
        estimatedMinutes: 90,
        status: 'todo',
        priority: 'medium',
      },
      validIds
    );
    assert.equal(goodTask.valid, true);

    const ownerPerms = resolveProjectsPermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeProjectsData(SAMPLE_BUNDLE, ownerPerms, 10);
    const projCsv = buildProjectsCsv(enrichProjects(scoped, TODAY_ISO));
    const taskCsv = buildTasksCsv(enrichTasks(scoped, TODAY_ISO));
    assert.ok(projCsv.includes('Enterprise Billing Rollout'));
    assert.ok(!projCsv.includes('14000'));
    assert.ok(taskCsv.includes("'=CMD|calc"));
  });

  it('renders Projects & Tasks UI safely across restricted, read-only, and owner roles via SSR', () => {
    const restrictedCtx = createMockWorkspaceContext({
      effectiveRole: 'admin',
      actualRole: 'admin',
      bundle: SAMPLE_BUNDLE,
    });
    const restrictedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: restrictedCtx },
        React.createElement(ProjectManagementModuleView)
      )
    );
    assert.ok(restrictedHtml.includes('Projects &amp; Tasks Access Restricted'));
    assert.ok(!restrictedHtml.includes('Enterprise Billing Rollout'));
    assert.ok(!restrictedHtml.includes('14000'));

    const viewerCtx = createMockWorkspaceContext({
      effectiveRole: 'employee',
      actualRole: 'employee',
      bundle: SAMPLE_BUNDLE,
    });
    const viewerHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: viewerCtx },
        React.createElement(ProjectManagementModuleView)
      )
    );
    assert.ok(viewerHtml.includes('Projects &amp; Tasks Management'));
    assert.ok(viewerHtml.includes('Enterprise Billing Rollout'));
    assert.ok(!viewerHtml.includes('New Project'));
    assert.ok(!viewerHtml.includes('New Task'));
    assert.ok(!viewerHtml.includes('Foreign Org Secret Project'));
    assert.ok(!viewerHtml.includes('14000'));

    const ownerCtx = createMockWorkspaceContext({
      effectiveRole: 'owner',
      actualRole: 'owner',
      bundle: SAMPLE_BUNDLE,
    });
    const ownerHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: ownerCtx },
        React.createElement(ProjectManagementModuleView)
      )
    );
    assert.ok(ownerHtml.includes('New Project'));
    assert.ok(ownerHtml.includes('New Task'));
    assert.ok(ownerHtml.includes('Completion Rate'));
    assert.ok(ownerHtml.includes('Upcoming &amp; Overdue Deadlines'));
  });

  it('maintains UI hygiene standards across Projects & Tasks view and subcomponents', () => {
    const filesToCheck = [
      path.resolve('src/components/modules/ProjectManagementModuleView.tsx'),
      path.resolve('src/components/modules/projects/ProjectStatusBadges.tsx'),
      path.resolve('src/components/modules/projects/CreateProjectModal.tsx'),
      path.resolve('src/components/modules/projects/CreateTaskModal.tsx'),
      path.resolve('src/components/modules/projects/ProjectDetailDrawer.tsx'),
      path.resolve('src/components/modules/projects/TaskDetailDrawer.tsx'),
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
