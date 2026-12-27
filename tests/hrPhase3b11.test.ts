import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  aggregateDepartments,
  aggregateDesignations,
  buildEmployee360Profile,
  buildEmployeeDocumentsList,
  buildEmployeesCsv,
  computeHrOverviewMetrics,
  extractEmployeeFilterOptions,
  extractHrStorageFileId,
  filterAndSortEmployees,
  filterHrAuditLogs,
  generateSuggestedEmployeeCode,
  resolveHrPermissions,
  validateDepartmentDraft,
  validateEmployeeDraft,
} from '../src/lib/hrModule.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { HrModuleView } from '../src/components/modules/HrModuleView.tsx';

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'employees-hr',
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

const SAMPLE_DEPARTMENTS = [
  {
    id: 1,
    name: 'Engineering',
    description: 'Platform and infrastructure engineering',
    managerId: 101,
    createdAt: '2026-01-10T00:00:00Z',
  },
  {
    id: 2,
    name: 'Revenue Operations',
    description: 'Enterprise sales & customer growth',
    managerId: 102,
    createdAt: '2026-01-12T00:00:00Z',
  },
];

const SAMPLE_EMPLOYEES = [
  {
    id: 101,
    userId: 501,
    employeeCode: 'EMP-101',
    fullName: 'Ananya Sharma',
    email: 'ananya@acme.io',
    phone: '+1 555 111 2222',
    departmentId: 1,
    designation: 'VP Engineering',
    reportingManagerId: null,
    employmentType: 'full_time',
    workLocation: 'San Francisco HQ',
    joiningDate: '2025-03-01',
    status: 'active',
    salary: '14000.00',
    emergencyContactJson: '{"name":"Rohan Sharma","relationship":"Spouse","phone":"+15559990000"}',
  },
  {
    id: 102,
    userId: 502,
    employeeCode: 'EMP-102',
    fullName: 'Marcus Vance',
    email: 'marcus@acme.io',
    phone: '+1 555 222 3333',
    departmentId: 2,
    designation: 'Head of Sales',
    reportingManagerId: 101,
    employmentType: 'full_time',
    workLocation: 'New York',
    joiningDate: '2026-11-15',
    status: 'on_leave',
    salary: '11500.00',
    emergencyContactJson: null,
  },
  {
    id: 103,
    userId: null,
    employeeCode: 'EMP-103',
    fullName: 'Elena Rostova',
    email: 'elena@acme.io',
    phone: '+1 555 333 4444',
    departmentId: 1,
    designation: 'Staff Engineer',
    reportingManagerId: 101,
    employmentType: 'contract',
    workLocation: 'Remote',
    joiningDate: '2026-06-10',
    status: 'active',
    salary: '9500.00',
    emergencyContactJson: null,
  },
  {
    id: 104,
    userId: null,
    employeeCode: 'EMP-104',
    fullName: 'Devon Brooks',
    email: 'devon@acme.io',
    phone: '+1 555 444 5555',
    departmentId: null,
    designation: 'Operations Intern',
    reportingManagerId: 102,
    employmentType: 'intern',
    workLocation: 'Austin',
    joiningDate: '2026-08-01',
    status: 'terminated',
    salary: '2500.00',
    emergencyContactJson: null,
  },
];

const SAMPLE_DOCS = [
  {
    id: 11,
    employeeId: 101,
    title: 'Employment Agreement',
    fileUrl: '/api/organizations/10/storage/download/88',
    fileType: 'application/pdf',
    expiryDate: '2026-12-15',
    createdAt: '2026-01-20T00:00:00Z',
  },
  {
    id: 12,
    employeeId: 102,
    title: 'Work Authorization Permit',
    fileUrl: '/api/organizations/10/storage/download/89',
    fileType: 'application/pdf',
    expiryDate: '2026-10-01',
    createdAt: '2026-01-21T00:00:00Z',
  },
  {
    id: 13,
    employeeId: 103,
    title: 'Foreign Tenant Attempt',
    fileUrl: '/api/organizations/99/storage/download/777',
    fileType: 'application/pdf',
    expiryDate: null,
    createdAt: '2026-01-22T00:00:00Z',
  },
];

const SAMPLE_BUNDLE: any = {
  organization: { id: 10, name: 'Acme Commercial Ltd', currency: 'USD' },
  permissions: [
    { role: 'owner', moduleKey: 'employees-hr', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'attendance', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'projects-tasks', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'team', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'employee', moduleKey: 'employees-hr', canView: false, canCreate: false, canEdit: false, canDelete: false },
    { role: 'employee', moduleKey: 'attendance', canView: true, canCreate: true, canEdit: false, canDelete: false },
  ],
  employees: SAMPLE_EMPLOYEES,
  departments: SAMPLE_DEPARTMENTS,
  employeeDocuments: SAMPLE_DOCS,
  attendance: [
    { id: 1, employeeId: 101, date: '2026-11-28', status: 'present', totalWorkingMinutes: 480, lateMinutes: 0 },
    { id: 2, employeeId: 103, date: '2026-11-28', status: 'remote', totalWorkingMinutes: 450, lateMinutes: 15 },
  ],
  leaveTypes: [{ id: 1, name: 'Annual Leave' }],
  leaveApplications: [
    {
      id: 201,
      employeeId: 102,
      leaveTypeId: 1,
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      totalDays: 3,
      reason: 'Family travel',
      status: 'pending',
    },
    {
      id: 202,
      employeeId: 101,
      leaveTypeId: 1,
      startDate: '2026-10-05',
      endDate: '2026-10-06',
      totalDays: 2,
      reason: 'Personal',
      status: 'approved',
    },
  ],
  projects: [{ id: 301, name: 'Nexora Core v2', ownerId: 101 }],
  projectMembers: [{ id: 1, projectId: 301, employeeId: 103 }],
  tasks: [{ id: 401, projectId: 301, title: 'Ship RBAC Audit', assigneeId: 101, status: 'in_progress' }],
  members: [{ id: 1, userId: 501, email: 'ananya@acme.io', role: 'admin' }],
  auditLogs: [
    {
      id: 901,
      action: 'RECORD_CREATED',
      entityType: 'employee',
      entityId: '101',
      actorEmail: 'owner@acme.io',
      createdAt: '2026-11-28T08:00:00Z',
      metadataJson: JSON.stringify({ fullName: 'Ananya Sharma', designation: 'VP Engineering', salary: 14000 }),
    },
    {
      id: 902,
      action: 'LEAVE_APPLICATION_DECIDED',
      entityType: 'leave_application',
      entityId: '202',
      actorEmail: 'owner@acme.io',
      createdAt: '2026-11-27T12:00:00Z',
      metadataJson: JSON.stringify({ employeeId: 101, startDate: '2026-10-05', endDate: '2026-10-06' }),
    },
    {
      id: 903,
      action: 'INVOICE_CREATED',
      entityType: 'invoice',
      entityId: '55',
      actorEmail: 'finance@acme.io',
      createdAt: '2026-11-27T10:00:00Z',
      metadataJson: '{}',
    },
  ],
};

describe('Phase 3B-11 — Employees & HR Logic, RBAC, Integration & SSR Verification', () => {
  it('enforces fail-closed HR & compensation RBAC across roles', () => {
    const ownerPerms = resolveHrPermissions({ permissions: [] }, 'owner');
    assert.equal(ownerPerms.canView, true);
    assert.equal(ownerPerms.canCreate, true);
    assert.equal(ownerPerms.canViewCompensation, true);

    // Missing permissions array fails closed for non-owner roles
    const missingEmpPerms = resolveHrPermissions({ permissions: [] }, 'employee');
    assert.equal(missingEmpPerms.canView, false);
    assert.equal(missingEmpPerms.canCreate, false);
    assert.equal(missingEmpPerms.canViewCompensation, false);

    // Custom read-only employee grant still blocks compensation & leave decision unless management
    const customEmpPerms = resolveHrPermissions(
      {
        permissions: [
          {
            role: 'employee',
            moduleKey: 'employees-hr',
            canView: true,
            canCreate: false,
            canEdit: false,
            canDelete: false,
          },
          {
            role: 'employee',
            moduleKey: 'attendance',
            canView: false,
            canCreate: false,
            canEdit: false,
            canDelete: false,
          },
        ],
      },
      'employee'
    );
    assert.equal(customEmpPerms.canView, true);
    assert.equal(customEmpPerms.canViewCompensation, false);
    assert.equal(customEmpPerms.canViewAttendance, false);
    assert.equal(customEmpPerms.canDecideLeave, false);

    // Manager with employees-hr:view + edit + attendance:view gets full management HR access
    const mgrPerms = resolveHrPermissions(
      {
        permissions: [
          { role: 'manager', moduleKey: 'employees-hr', canView: true, canCreate: true, canEdit: true, canDelete: false },
          { role: 'manager', moduleKey: 'attendance', canView: true, canCreate: true, canEdit: true, canDelete: false },
        ],
      },
      'manager'
    );
    assert.equal(mgrPerms.canViewCompensation, true);
    assert.equal(mgrPerms.canManageDepartments, true);
    assert.equal(mgrPerms.canDecideLeave, true);
  });

  it('computes HR overview metrics accurately and redacts compensation/attendance when unpermitted', () => {
    const ownerPerms = resolveHrPermissions(SAMPLE_BUNDLE, 'owner');
    const metrics = computeHrOverviewMetrics({
      employees: SAMPLE_EMPLOYEES,
      departments: SAMPLE_DEPARTMENTS,
      employeeDocuments: SAMPLE_DOCS,
      attendance: SAMPLE_BUNDLE.attendance,
      leaveApplications: SAMPLE_BUNDLE.leaveApplications,
      permissions: ownerPerms,
      todayIso: '2026-11-28',
    });

    assert.equal(metrics.totalEmployees, 4);
    assert.equal(metrics.activeEmployees, 2);
    assert.equal(metrics.onLeaveEmployees, 1);
    assert.equal(metrics.terminatedEmployees, 1);
    assert.equal(metrics.departmentCount, 2);
    assert.equal(metrics.designationCount, 4);
    assert.equal(metrics.newJoinersLast30Days, 1); // Marcus Vance joined 2026-11-15
    // Payroll includes active + on_leave (14000 + 11500 + 9500 = 35000), excludes terminated (2500)
    assert.equal(metrics.monthlyPayrollCommitment, 35000);
    assert.equal(metrics.averageSalary, 11666.67);
    assert.equal(metrics.presentTodayCount, 2);
    assert.equal(metrics.pendingLeaveCount, 1);
    assert.equal(metrics.approvedLeaveCount, 1);
    assert.equal(metrics.expiredDocumentsCount, 1);
    assert.equal(metrics.expiringDocumentsCount, 1);

    // Restricted view hides payroll & attendance metrics
    const restrictedPerms = resolveHrPermissions(
      {
        permissions: [
          { role: 'employee', moduleKey: 'employees-hr', canView: true, canCreate: false, canEdit: false, canDelete: false },
          { role: 'employee', moduleKey: 'attendance', canView: false, canCreate: false, canEdit: false, canDelete: false },
        ],
      },
      'employee'
    );
    const restrictedMetrics = computeHrOverviewMetrics({
      employees: SAMPLE_EMPLOYEES,
      departments: SAMPLE_DEPARTMENTS,
      employeeDocuments: SAMPLE_DOCS,
      attendance: SAMPLE_BUNDLE.attendance,
      leaveApplications: SAMPLE_BUNDLE.leaveApplications,
      permissions: restrictedPerms,
      todayIso: '2026-11-28',
    });

    assert.equal(restrictedMetrics.monthlyPayrollCommitment, null);
    assert.equal(restrictedMetrics.averageSalary, null);
    assert.equal(restrictedMetrics.presentTodayCount, null);
    assert.equal(restrictedMetrics.pendingLeaveCount, null);
    assert.ok(restrictedMetrics.departmentBreakdown.every((d) => d.monthlyPayroll === null));
  });

  it('filters & sorts employee directory safely and blocks salary sort when unpermitted', () => {
    const options = extractEmployeeFilterOptions(SAMPLE_EMPLOYEES, SAMPLE_DEPARTMENTS);
    assert.equal(options.departments.length, 2);
    assert.equal(options.managers.length, 2);

    const byDept = filterAndSortEmployees(SAMPLE_EMPLOYEES, SAMPLE_DEPARTMENTS, {
      search: '',
      departmentId: '1',
      designation: 'all',
      status: 'all',
      employmentType: 'all',
      managerId: 'all',
      sortKey: 'name_asc',
    });
    assert.deepEqual(
      byDept.map((e) => e.employeeCode),
      ['EMP-101', 'EMP-103']
    );

    const unassigned = filterAndSortEmployees(SAMPLE_EMPLOYEES, SAMPLE_DEPARTMENTS, {
      search: 'austin',
      departmentId: 'unassigned',
      designation: 'all',
      status: 'terminated',
      employmentType: 'intern',
      managerId: '102',
      sortKey: 'joining_desc',
    });
    assert.equal(unassigned.length, 1);
    assert.equal(unassigned[0].employeeCode, 'EMP-104');

    // Salary sort allowed when permitted
    const salarySorted = filterAndSortEmployees(
      SAMPLE_EMPLOYEES,
      SAMPLE_DEPARTMENTS,
      {
        search: '',
        departmentId: 'all',
        designation: 'all',
        status: 'all',
        employmentType: 'all',
        managerId: 'all',
        sortKey: 'salary_desc',
      },
      { canSortBySalary: true }
    );
    assert.equal(salarySorted[0].employeeCode, 'EMP-101');
    assert.equal(salarySorted[salarySorted.length - 1].employeeCode, 'EMP-104');

    // Salary sort falls back to joining_desc when blocked
    const blockedSalarySort = filterAndSortEmployees(
      SAMPLE_EMPLOYEES,
      SAMPLE_DEPARTMENTS,
      {
        search: '',
        departmentId: 'all',
        designation: 'all',
        status: 'all',
        employmentType: 'all',
        managerId: 'all',
        sortKey: 'salary_desc',
      },
      { canSortBySalary: false }
    );
    assert.equal(blockedSalarySort[0].employeeCode, 'EMP-102'); // newest joiner 2026-11-15
  });

  it('aggregates departments and designations with compensation gating', () => {
    const ownerPerms = resolveHrPermissions(SAMPLE_BUNDLE, 'owner');
    const empPerms = resolveHrPermissions(
      {
        permissions: [
          { role: 'employee', moduleKey: 'employees-hr', canView: true, canCreate: false, canEdit: false, canDelete: false },
        ],
      },
      'employee'
    );

    const depts = aggregateDepartments(SAMPLE_DEPARTMENTS, SAMPLE_EMPLOYEES, ownerPerms);
    const eng = depts.find((d) => d.id === 1)!;
    assert.equal(eng.totalHeadcount, 2);
    assert.equal(eng.managerName, 'Ananya Sharma');
    assert.equal(eng.monthlyPayroll, 23500);

    const restrictedDepts = aggregateDepartments(SAMPLE_DEPARTMENTS, SAMPLE_EMPLOYEES, empPerms);
    assert.ok(restrictedDepts.every((d) => d.monthlyPayroll === null));

    const designations = aggregateDesignations(SAMPLE_EMPLOYEES, SAMPLE_DEPARTMENTS, ownerPerms);
    assert.equal(designations.length, 4);
    assert.equal(designations.find((d) => d.designation === 'VP Engineering')?.avgSalary, 14000);

    const restrictedDes = aggregateDesignations(SAMPLE_EMPLOYEES, SAMPLE_DEPARTMENTS, empPerms);
    assert.ok(restrictedDes.every((d) => d.minSalary === null && d.avgSalary === null));
  });

  it('builds Employee 360 profile, redacts audit metadata, and blocks cross-tenant storage links', () => {
    // Same-org storage link succeeds; foreign-org link returns null
    assert.equal(extractHrStorageFileId('/api/organizations/10/storage/download/88', 10), 88);
    assert.equal(extractHrStorageFileId('/api/organizations/99/storage/download/777', 10), null);

    const docs = buildEmployeeDocumentsList({
      employeeDocuments: SAMPLE_DOCS,
      employees: SAMPLE_EMPLOYEES,
      activeOrgId: 10,
      todayIso: '2026-11-28',
    });
    assert.equal(docs.find((d) => d.id === 11)?.expiryState, 'expiring_soon');
    assert.equal(docs.find((d) => d.id === 12)?.expiryState, 'expired');
    assert.equal(docs.find((d) => d.id === 13)?.storageFileId, null); // cross-org blocked

    const ownerPerms = resolveHrPermissions(SAMPLE_BUNDLE, 'owner');
    const profile = buildEmployee360Profile({
      employee: SAMPLE_EMPLOYEES[0],
      bundle: SAMPLE_BUNDLE,
      permissions: ownerPerms,
      activeOrgId: 10,
      todayIso: '2026-11-28',
    });

    assert.equal(profile.department?.name, 'Engineering');
    assert.equal(profile.directReports.length, 2);
    assert.equal(profile.emergencyContact?.name, 'Rohan Sharma');
    assert.equal(profile.attendanceSummary.permitted, true);
    assert.equal(profile.attendanceSummary.presentCount, 1);
    assert.equal(profile.leaveSummary.totalApprovedDays, 2);
    assert.equal(profile.projectsSummary.ownedProjects.length, 1);
    assert.equal(profile.projectsSummary.assignedTasks.length, 1);
    assert.equal(profile.teamLink.member?.role, 'admin');
    // Audit trail should include employee & leave logs, exclude invoice log #903
    assert.equal(profile.auditTrail.length, 2);
    assert.equal(profile.auditTrail[0].metadata?.salary, 14000);

    // Non-management role gets redacted salary metadata in audit trail
    const readOnlyPerms = resolveHrPermissions(
      {
        permissions: [
          { role: 'employee', moduleKey: 'employees-hr', canView: true, canCreate: false, canEdit: false, canDelete: false },
          { role: 'employee', moduleKey: 'attendance', canView: false, canCreate: false, canEdit: false, canDelete: false },
        ],
      },
      'employee'
    );
    const redactedAudit = filterHrAuditLogs(SAMPLE_BUNDLE.auditLogs, readOnlyPerms);
    assert.equal(redactedAudit.length, 1); // attendance/leave log #902 excluded when attendance:view is false
    assert.equal(redactedAudit[0].metadata?.salary, '[REDACTED]');
  });

  it('validates onboarding drafts, department drafts, and neutralizes CSV formula injection while gating salary', () => {
    const badEmp = validateEmployeeDraft(
      {
        fullName: 'X',
        employeeCode: 'emp-101',
        email: 'ananya@acme.io',
        phone: '123',
        designation: 'A',
        joiningDate: 'invalid',
        salary: -10,
      },
      SAMPLE_EMPLOYEES
    );
    assert.equal(badEmp.valid, false);
    assert.ok(badEmp.errors.fullName);
    assert.ok(badEmp.errors.employeeCode);
    assert.ok(badEmp.errors.email);
    assert.ok(badEmp.errors.phone);
    assert.ok(badEmp.errors.designation);
    assert.ok(badEmp.errors.joiningDate);
    assert.ok(badEmp.errors.salary);

    const goodEmp = validateEmployeeDraft(
      {
        fullName: 'Priya Nair',
        employeeCode: generateSuggestedEmployeeCode(SAMPLE_EMPLOYEES),
        email: 'priya@acme.io',
        phone: '+1 555 888 7777',
        designation: 'Product Designer',
        joiningDate: '2026-11-28',
        salary: 8500,
      },
      SAMPLE_EMPLOYEES
    );
    assert.equal(goodEmp.valid, true);
    assert.equal(generateSuggestedEmployeeCode(SAMPLE_EMPLOYEES), 'EMP-105');

    const dupDept = validateDepartmentDraft({ name: 'engineering' }, SAMPLE_DEPARTMENTS);
    assert.equal(dupDept.valid, false);
    assert.ok(dupDept.errors.name);

    // CSV formula escaping + compensation omission
    const formulaEmp = [{ ...SAMPLE_EMPLOYEES[0], fullName: '=CMD("calc")' }];
    const safeCsvNoComp = buildEmployeesCsv(formulaEmp, SAMPLE_DEPARTMENTS, {
      includeCompensation: false,
    });
    assert.ok(!safeCsvNoComp.includes('Monthly Salary'));
    assert.ok(!safeCsvNoComp.includes('14000.00'));
    assert.ok(safeCsvNoComp.includes("'=CMD("));

    const csvWithComp = buildEmployeesCsv(formulaEmp, SAMPLE_DEPARTMENTS, {
      includeCompensation: true,
    });
    assert.ok(csvWithComp.includes('Monthly Salary'));
    assert.ok(csvWithComp.includes('14000.00'));
  });

  it('renders restricted access boundary cleanly via SSR when user lacks employees-hr:view', () => {
    const ctx = createMockWorkspaceContext({
      effectiveRole: 'employee',
      actualRole: 'employee',
      bundle: SAMPLE_BUNDLE,
    });
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceContext.Provider, { value: ctx }, React.createElement(HrModuleView))
    );
    assert.ok(html.includes('Employees &amp; HR Access Restricted'));
    assert.ok(!html.includes('Ananya Sharma'));
    assert.ok(!html.includes('14000'));
  });

  it('renders directory without leaking raw compensation for non-management custom employees-hr:view', () => {
    const customBundle = {
      ...SAMPLE_BUNDLE,
      permissions: [
        { role: 'employee', moduleKey: 'employees-hr', canView: true, canCreate: false, canEdit: false, canDelete: false },
        { role: 'employee', moduleKey: 'attendance', canView: false, canCreate: false, canEdit: false, canDelete: false },
      ],
    };
    const ctx = createMockWorkspaceContext({
      effectiveRole: 'employee',
      actualRole: 'employee',
      bundle: customBundle,
    });
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceContext.Provider, { value: ctx }, React.createElement(HrModuleView))
    );
    assert.ok(html.includes('Employees &amp; HR'));
    assert.ok(html.includes('Compensation Access'));
    assert.ok(html.includes('Restricted'));
    assert.ok(!html.includes('Onboard Employee'));
    assert.ok(!html.includes('$35000.00'));
    assert.ok(!html.includes('$14000.00'));
  });

  it('renders full HR Overview dashboard, payroll commitment, and leave queue for Workspace Owner', () => {
    const ctx = createMockWorkspaceContext({
      effectiveRole: 'owner',
      actualRole: 'owner',
      bundle: SAMPLE_BUNDLE,
    });
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceContext.Provider, { value: ctx }, React.createElement(HrModuleView))
    );
    assert.ok(html.includes('Employees &amp; HR'));
    assert.ok(html.includes('Onboard Employee'));
    assert.ok(html.includes('New Department'));
    assert.ok(html.includes('Export CSV'));
    assert.ok(html.includes('Monthly Payroll Commitment'));
    assert.ok(html.includes('$35000.00'));
    assert.ok(html.includes('Pending Leave Approvals'));
    assert.ok(html.includes('Marcus Vance'));
    assert.ok(html.includes('Employee Document Expiry Attention'));
  });

  it('contains zero prohibited browser dialogs or banned UI patterns in HR module files', () => {
    const hrDir = path.resolve(process.cwd(), 'src/components/modules/hr');
    const files = [
      path.resolve(process.cwd(), 'src/components/modules/HrModuleView.tsx'),
      ...fs.readdirSync(hrDir).map((f) => path.join(hrDir, f)),
    ];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.ok(!content.includes('window.alert('), `${file} must not call window.alert`);
      assert.ok(!content.includes('window.open('), `${file} must not call window.open`);
      assert.ok(!content.includes('window.location.reload('), `${file} must not reload window`);
      assert.ok(!content.includes('border-l-4'), `${file} must not use border-l-4 accent bars`);
      assert.ok(!content.includes('Sparkles'), `${file} must not use Sparkles icon`);
    }
  });
});
