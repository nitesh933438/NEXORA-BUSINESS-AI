import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceContext, WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { AutomationModuleView } from '../src/components/modules/AutomationModuleView.tsx';
import {
  analyzeAiWorkflowDraft,
  AUTO_EMITTED_TRIGGER_KEYS,
  buildExecutionsCsv,
  buildWorkflowHumanPreview,
  buildWorkflowsCsv,
  computeAutomationOverviewMetrics,
  filterAndSortExecutions,
  filterAndSortWorkflows,
  filterApprovals,
  filterDeadLetterJobs,
  getTriggerMeta,
  resolveAutomationPermissions,
  scopeAutomationDataByOrg,
  validateWorkflowDraftClient,
} from '../src/lib/automationModule.ts';
import { RoleType, WorkspaceBundle } from '../src/types/nexora.ts';
import { WorkflowEdge, WorkflowNode } from '../src/types/automation.ts';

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
    customers: [],
    leads: [],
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
    campaigns: [],
    automationWorkflows: [
      {
        id: 501,
        organizationId: 10,
        name: 'Customer Welcome Notification',
        description: 'Greet newly registered customers.',
        triggerEvent: 'customer.created',
        actionSummary: 'Create in-app notification',
        status: 'active',
        isActive: true,
        currentVersion: 2,
        nodesJson: JSON.stringify([
          {
            id: 't1',
            type: 'trigger',
            label: 'Customer Created',
            position: { x: 80, y: 120 },
            config: { triggerEvent: 'customer.created', triggerType: 'event' },
          },
          {
            id: 'a1',
            type: 'action',
            label: 'Welcome Notification',
            position: { x: 320, y: 120 },
            config: { actionType: 'create_notification', messageTemplate: 'Welcome {{name}}' },
          },
          {
            id: 'c1',
            type: 'completion',
            label: 'Complete',
            position: { x: 560, y: 120 },
            config: { completionStatus: 'completed' },
          },
        ]),
        edgesJson: JSON.stringify([
          { id: 'e1', source: 't1', target: 'a1', branch: 'default' },
          { id: 'e2', source: 'a1', target: 'c1', branch: 'default' },
        ]),
        maxExecutionsPerHour: 120,
        timeoutSeconds: 45,
        retryLimit: 3,
        updatedAt: '2026-11-27T10:00:00.000Z',
      },
      {
        id: 502,
        organizationId: 10,
        name: 'Overdue Invoice Escalation',
        description: 'Notify finance and send reminder when amountDue > 500.',
        triggerEvent: 'invoice.overdue',
        actionSummary: 'Check balance -> Notify finance',
        status: 'paused',
        isActive: false,
        currentVersion: 1,
        nodesJson: JSON.stringify([
          {
            id: 't1',
            type: 'trigger',
            label: 'Invoice Overdue',
            position: { x: 80, y: 120 },
            config: { triggerEvent: 'invoice.overdue' },
          },
          {
            id: 'cond1',
            type: 'condition',
            label: 'Amount > 500',
            position: { x: 300, y: 120 },
            config: {
              logic: 'AND',
              conditions: [{ field: 'amountDue', operator: 'greater_than', value: 500 }],
            },
          },
          {
            id: 'a1',
            type: 'action',
            label: 'Notify Finance Team',
            position: { x: 520, y: 120 },
            config: { actionType: 'notify_finance_team', messageTemplate: 'Invoice {{invoiceNumber}} overdue' },
          },
        ]),
        edgesJson: JSON.stringify([
          { id: 'e1', source: 't1', target: 'cond1', branch: 'default' },
          { id: 'e2', source: 'cond1', target: 'a1', branch: 'true' },
        ]),
        maxExecutionsPerHour: 60,
        timeoutSeconds: 60,
        retryLimit: 2,
        updatedAt: '2026-11-26T09:00:00.000Z',
      },
      {
        id: 999,
        organizationId: 99,
        name: 'Foreign Org Secret Workflow',
        triggerEvent: 'payment.received',
        actionSummary: 'Leak across tenant',
        status: 'active',
        isActive: true,
        currentVersion: 1,
        nodesJson: '[]',
        edgesJson: '[]',
      },
    ],
    notifications: [],
    subscriptions: [],
    auditLogs: [],
    members: [],
    invitations: [],
    permissions: [
      { role: 'owner', moduleKey: 'automation', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'owner', moduleKey: 'crm', canView: true, canCreate: true, canEdit: true, canDelete: true },
      { role: 'manager', moduleKey: 'automation', canView: true, canCreate: false, canEdit: false, canDelete: false },
      { role: 'manager', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
      { role: 'employee', moduleKey: 'automation', canView: false, canCreate: false, canEdit: false, canDelete: false },
    ],
  };
}

function renderWithRole(role: RoleType, bundleOverride?: Partial<WorkspaceBundle>): string {
  const baseBundle = buildFixtureBundle();
  const mergedBundle: WorkspaceBundle = {
    ...baseBundle,
    ...bundleOverride,
    effectiveRole: role,
  };
  const ctxValue: WorkspaceContextValue = {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'automation',
    setActiveModule: () => {},
    theme: 'light',
    resolvedTheme: 'light',
    setTheme: () => {},
    toggleTheme: () => {},
    authInitializing: false,
    firebaseUser: null,
    userProfile: {
      id: 1,
      uid: 'u-1',
      email: 'test@nexora.io',
      fullName: 'Test User',
      isSuperAdmin: false,
    },
    workspaces: [],
    activeOrg: mergedBundle.organization,
    switchOrganization: () => {},
    actualRole: role,
    effectiveRole: role,
    devRoleSimulationEnabled: false,
    setSimulatedRole: () => {},
    bundle: mergedBundle,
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

  return renderToStaticMarkup(
    React.createElement(
      WorkspaceContext.Provider,
      { value: ctxValue },
      React.createElement(AutomationModuleView)
    )
  );
}

test('1. RBAC fail-closed permissions match server automation:view & automation:edit rules', () => {
  const permsList = buildFixtureBundle().permissions;

  const ownerPerms = resolveAutomationPermissions('owner', permsList);
  assert.equal(ownerPerms.canView, true);
  assert.equal(ownerPerms.canCreate, true);
  assert.equal(ownerPerms.canEdit, true);

  const managerReadOnly = resolveAutomationPermissions('manager', permsList);
  assert.equal(managerReadOnly.canView, true);
  assert.equal(managerReadOnly.canCreate, false);
  assert.equal(managerReadOnly.canEdit, false);

  const employeeDenied = resolveAutomationPermissions('employee', permsList);
  assert.equal(employeeDenied.canView, false);
  assert.equal(employeeDenied.canEdit, false);

  // Missing permission rows must fail closed for non-owners
  const missingNonOwner = resolveAutomationPermissions('admin', []);
  assert.equal(missingNonOwner.canView, false);
  assert.equal(missingNonOwner.canEdit, false);

  // If canCreate=true but canEdit=false, server mutation routes check edit -> canCreate must remain false
  const editRequiredPerms = resolveAutomationPermissions('manager', [
    { role: 'manager', moduleKey: 'automation', canView: true, canCreate: true, canEdit: false, canDelete: false },
  ]);
  assert.equal(editRequiredPerms.canView, true);
  assert.equal(editRequiredPerms.canCreate, false);
});

test('2. Strict tenant isolation scopes workflows, executions, approvals, and DLQ to active organizationId', () => {
  const bundle = buildFixtureBundle();
  const serverBundle = {
    workflows: bundle.automationWorkflows,
    executions: [
      {
        id: 101,
        organizationId: 10,
        workflowId: 501,
        workflowName: 'Customer Welcome Notification',
        triggerEvent: 'customer.created',
        status: 'completed',
        durationMs: 42,
        retryCount: 0,
        startedAt: '2026-11-27T11:00:00.000Z',
        steps: [],
        logs: [],
      },
      {
        id: 901,
        organizationId: 99,
        workflowId: 999,
        workflowName: 'Foreign Execution',
        triggerEvent: 'payment.received',
        status: 'failed',
        durationMs: 120,
        startedAt: '2026-11-27T11:05:00.000Z',
        steps: [],
        logs: [],
      },
    ],
    approvals: [
      {
        id: 201,
        organizationId: 10,
        executionId: 101,
        workflowId: 501,
        stepNodeId: 'appr1',
        actionType: 'create_finance_approval_request',
        actionSummary: 'Approve payout',
        status: 'pending',
        createdAt: '2026-11-27T11:00:00.000Z',
      },
      {
        id: 902,
        organizationId: 99,
        executionId: 901,
        workflowId: 999,
        stepNodeId: 'appr2',
        actionType: 'create_approval_request',
        actionSummary: 'Foreign approval',
        status: 'pending',
        createdAt: '2026-11-27T11:00:00.000Z',
      },
    ],
    deadLetterJobs: [
      {
        id: 301,
        organizationId: 10,
        executionId: 101,
        workflowId: 502,
        failureReason: 'Template error',
        attempts: 3,
        status: 'dead_letter',
        failedAt: '2026-11-27T11:10:00.000Z',
      },
      {
        id: 903,
        organizationId: 99,
        executionId: 901,
        workflowId: 999,
        failureReason: 'Foreign DLQ error',
        attempts: 3,
        status: 'dead_letter',
        failedAt: '2026-11-27T11:10:00.000Z',
      },
    ],
  };

  const scoped = scopeAutomationDataByOrg(serverBundle, bundle, 10);
  assert.equal(scoped.workflows.length, 2);
  assert.equal(scoped.workflows.some((w) => w.id === 999), false);
  assert.equal(scoped.executions.length, 1);
  assert.equal(scoped.executions[0].id, 101);
  assert.equal(scoped.approvals.length, 1);
  assert.equal(scoped.approvals[0].id, 201);
  assert.equal(scoped.deadLetterJobs.length, 1);
  assert.equal(scoped.deadLetterJobs[0].id, 301);
});

test('3. Trigger audit accuracy distinguishes auto-emitted hooks vs manual/queue-only triggers', () => {
  assert.deepEqual(Array.from(AUTO_EMITTED_TRIGGER_KEYS).sort(), [
    'customer.created',
    'leave.decided',
    'leave.submitted',
  ]);
  assert.equal(getTriggerMeta('customer.created').autoEmittedByBackend, true);
  assert.equal(getTriggerMeta('leave.submitted').autoEmittedByBackend, true);
  assert.equal(getTriggerMeta('invoice.overdue').autoEmittedByBackend, false);
  assert.equal(getTriggerMeta('schedule.daily').category, 'schedule');
  assert.equal(getTriggerMeta('schedule.daily').autoEmittedByBackend, false);
});

test('4. Workflow validator detects missing names, cycles, invalid condition rules, and external messaging warnings', () => {
  const cyclicNodes: WorkflowNode[] = [
    { id: 't1', type: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: { triggerEvent: 'customer.created' } },
    { id: 'a1', type: 'action', label: 'Send Email', position: { x: 100, y: 0 }, config: { actionType: 'send_email' } },
    { id: 'a2', type: 'action', label: 'Notify', position: { x: 200, y: 0 }, config: { actionType: 'create_notification' } },
  ];
  const cyclicEdges: WorkflowEdge[] = [
    { id: 'e1', source: 't1', target: 'a1' },
    { id: 'e2', source: 'a1', target: 'a2' },
    { id: 'e3', source: 'a2', target: 'a1' },
  ];

  const badResult = validateWorkflowDraftClient({
    name: '',
    triggerEvent: 'customer.created',
    nodes: cyclicNodes,
    edges: cyclicEdges,
  });
  assert.equal(badResult.valid, false);
  assert.ok(badResult.errors.some((e) => e.includes('name is required')));
  assert.ok(badResult.errors.some((e) => e.includes('cycle')));

  const emptyCondNodes: WorkflowNode[] = [
    { id: 't1', type: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: { triggerEvent: 'customer.created' } },
    { id: 'c1', type: 'condition', label: 'Bad Cond', position: { x: 100, y: 0 }, config: { logic: 'AND', conditions: [] } },
  ];
  const emptyCondRes = validateWorkflowDraftClient({
    name: 'Condition Test',
    triggerEvent: 'customer.created',
    nodes: emptyCondNodes,
    edges: [{ id: 'e1', source: 't1', target: 'c1' }],
  });
  assert.equal(emptyCondRes.valid, false);
  assert.ok(emptyCondRes.errors.some((e) => e.includes('at least one condition rule')));

  const validWithExternal = validateWorkflowDraftClient({
    name: 'Valid External Email',
    triggerEvent: 'customer.created',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: { triggerEvent: 'customer.created' } },
      { id: 'a1', type: 'action', label: 'Email', position: { x: 100, y: 0 }, config: { actionType: 'send_email', messageTemplate: 'Hi' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  });
  assert.equal(validWithExternal.valid, true);
  assert.ok(validWithExternal.warnings.some((w) => w.includes('EMAIL_SENT')));
});

test('5. Human-readable workflow preview traces branching steps and safety flags', () => {
  const preview = buildWorkflowHumanPreview({
    triggerEvent: 'lead.created',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Lead Created', position: { x: 0, y: 0 }, config: { triggerEvent: 'lead.created' } },
      {
        id: 'c1',
        type: 'condition',
        label: 'Value Check',
        position: { x: 100, y: 0 },
        config: {
          logic: 'OR',
          conditions: [
            { field: 'estimatedValue', operator: 'greater_than', value: 5000 },
            { field: 'source', operator: 'equals', value: 'Enterprise' },
          ],
        },
      },
      { id: 'a1', type: 'action', label: 'WhatsApp Ping', position: { x: 200, y: 0 }, config: { actionType: 'send_whatsapp_message', messageTemplate: 'Hello {{name}}' } },
      { id: 'g1', type: 'approval', label: 'Manager Signoff', position: { x: 300, y: 0 }, config: { approverRole: 'manager' } },
    ],
    edges: [
      { id: 'e1', source: 't1', target: 'c1', branch: 'default' },
      { id: 'e2', source: 'c1', target: 'a1', branch: 'true' },
      { id: 'e3', source: 'a1', target: 'g1', branch: 'default' },
    ],
  });

  assert.equal(preview.steps.length, 4);
  assert.equal(preview.hasExternalActions, true);
  assert.equal(preview.hasApprovalGate, true);
  assert.ok(preview.steps[1].detail.includes(' OR '));
  assert.equal(preview.steps[2].branchLabel, 'TRUE');
});

test('6. AI draft safety report detects conflicting active rules, duplicate names, and draft-only enforcement', () => {
  const scoped = scopeAutomationDataByOrg(null, buildFixtureBundle(), 10);
  const draft = {
    name: 'Customer Welcome Notification',
    triggerEvent: 'customer.created',
    status: 'draft',
    isActive: false,
    nodes: [
      { id: 't1', type: 'trigger', label: 'Customer Created', position: { x: 0, y: 0 }, config: { triggerEvent: 'customer.created' } },
      { id: 'a1', type: 'action', label: 'WhatsApp', position: { x: 100, y: 0 }, config: { actionType: 'send_whatsapp_message' } },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'a1' }],
  };

  const report = analyzeAiWorkflowDraft(draft, scoped.workflows);
  assert.equal(report.enforcedDraftOnly, true);
  assert.equal(report.duplicateNameMatch, true);
  assert.equal(report.conflictingWorkflows.length, 1);
  assert.equal(report.hasExternalActions, true);
  assert.equal(report.validation.valid, true);
});

test('7. Metrics calculation and search/filter/sort helpers return exact counts', () => {
  const bundle = buildFixtureBundle();
  const scoped = scopeAutomationDataByOrg(
    {
      workflows: bundle.automationWorkflows,
      executions: [
        { id: 1, organizationId: 10, workflowId: 501, workflowName: 'A', triggerEvent: 'customer.created', status: 'completed', durationMs: 100, retryCount: 0, startedAt: '2026-11-27T10:00:00.000Z', steps: [], logs: [] },
        { id: 2, organizationId: 10, workflowId: 502, workflowName: 'B', triggerEvent: 'invoice.overdue', status: 'failed', durationMs: 250, retryCount: 2, errorMessage: 'SMTP missing', startedAt: '2026-11-27T12:00:00.000Z', steps: [], logs: [] },
      ],
      approvals: [
        { id: 11, organizationId: 10, executionId: 1, workflowId: 501, stepNodeId: 's1', actionType: 'create_approval_request', actionSummary: 'Approve', status: 'pending', createdAt: '2026-11-27T10:00:00.000Z' },
      ],
      deadLetterJobs: [
        { id: 21, organizationId: 10, executionId: 2, workflowId: 502, failureReason: 'Max retries', attempts: 3, status: 'dead_letter', failedAt: '2026-11-27T12:05:00.000Z' },
      ],
      metrics: { pendingOrRunningJobs: 1, averageExecutionDurationMs: 100, totalRetries: 2 },
    },
    bundle,
    10
  );

  const metrics = computeAutomationOverviewMetrics(scoped);
  assert.equal(metrics.totalWorkflows, 2);
  assert.equal(metrics.activeWorkflows, 1);
  assert.equal(metrics.pausedWorkflows, 1);
  assert.equal(metrics.successfulExecutions, 1);
  assert.equal(metrics.failedExecutions, 1);
  assert.equal(metrics.successRatePct, 50);
  assert.equal(metrics.pendingApprovalsCount, 1);
  assert.equal(metrics.deadLetterCount, 1);

  assert.equal(filterAndSortWorkflows(scoped.workflows, { status: 'active' }).length, 1);
  assert.equal(filterAndSortWorkflows(scoped.workflows, { search: 'invoice' })[0].id, 502);
  assert.equal(filterAndSortExecutions(scoped.executions, { status: 'failed' })[0].id, 2);
  assert.equal(filterApprovals(scoped.approvals, { status: 'pending' }).length, 1);
  assert.equal(filterDeadLetterJobs(scoped.deadLetterJobs, { status: 'dead_letter' }).length, 1);
});

test('8. CSV export sanitizes spreadsheet formula injection payloads', () => {
  const scoped = scopeAutomationDataByOrg(
    {
      workflows: [
        {
          id: 77,
          organizationId: 10,
          name: '=CMD("calc")',
          triggerEvent: 'customer.created',
          actionSummary: '+SUM(A1:A2)',
          status: 'draft',
          nodesJson: '[]',
          edgesJson: '[]',
        },
      ],
      executions: [
        {
          id: 88,
          organizationId: 10,
          workflowId: 77,
          workflowName: '@evil',
          triggerEvent: 'customer.created',
          status: 'failed',
          errorMessage: '-1+1',
          durationMs: 15,
          retryCount: 1,
          startedAt: '2026-11-27T10:00:00.000Z',
          steps: [],
          logs: [],
        },
      ],
    },
    null,
    10
  );

  const wfCsv = buildWorkflowsCsv(scoped.workflows);
  assert.ok(wfCsv.includes('"\'=CMD(""calc"")"'));
  assert.ok(wfCsv.includes('"\'+SUM(A1:A2)"'));

  const execCsv = buildExecutionsCsv(scoped.executions);
  assert.ok(execCsv.includes('"\'@evil"'));
  assert.ok(execCsv.includes('"\'-1+1"'));
});

test('9. SSR rendering enforces employee denial, manager read-only, and owner controls without crashes', () => {
  const empHtml = renderWithRole('employee');
  assert.ok(empHtml.includes('Access Restricted'));
  assert.equal(empHtml.includes('New Workflow'), false);

  const mgrHtml = renderWithRole('manager');
  assert.ok(mgrHtml.includes('AI Automation'));
  assert.equal(mgrHtml.includes('New Workflow'), false);
  assert.equal(mgrHtml.includes('Simulate Event'), false);

  const ownerHtml = renderWithRole('owner');
  assert.ok(ownerHtml.includes('AI Automation'));
  assert.ok(ownerHtml.includes('New Workflow'));
  assert.ok(ownerHtml.includes('Simulate Event'));
  assert.ok(ownerHtml.includes('Rules &amp; Workflows'));
});

test('10. UI hygiene & design system compliance across AutomationModuleView and subcomponents', () => {
  const files = [
    path.resolve(process.cwd(), 'src/components/modules/AutomationModuleView.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/automation/AutomationHelpers.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/automation/WorkflowDetailDrawer.tsx'),
    path.resolve(process.cwd(), 'src/components/modules/automation/WorkflowBuilderWorkspace.tsx'),
  ];

  for (const filePath of files) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(src.includes('Sparkles'), false, `${path.basename(filePath)} must not use Sparkles`);
    assert.equal(src.includes('border-l-4'), false, `${path.basename(filePath)} must not use border-l-4`);
    assert.equal(src.includes('window.alert'), false, `${path.basename(filePath)} must not use window.alert`);
    assert.equal(src.includes('window.open'), false, `${path.basename(filePath)} must not use window.open`);
    assert.equal(src.includes('window.location.reload'), false, `${path.basename(filePath)} must not use reload`);
  }
});
