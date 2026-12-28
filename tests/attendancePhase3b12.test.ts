import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildAttendanceRegisterCsv,
  buildDailyRoster,
  buildDepartmentSummaryCsv,
  buildEmployeeAttendanceSummary,
  buildEmployeeSummaryCsv,
  buildLeaveApplicationsCsv,
  buildMonthlyCalendarGrid,
  calculateInclusiveLeaveDays,
  canDecideLeaveApplication,
  computeAttendanceOverviewMetrics,
  computeLeaveTypeEntitlements,
  deriveWeeklyOffDays,
  detectOverlappingLeaves,
  enrichAttendanceRecords,
  enrichLeaveApplications,
  filterAndSortAttendanceRecords,
  filterLeaveApplications,
  parseShiftSummaries,
  resolveAttendancePermissions,
  scopeAttendanceData,
  validateHolidayDraft,
  validateLeaveApplicationDraft,
  validateLeaveTypeDraft,
  validateShiftDraft,
} from '../src/lib/attendanceModule.ts';
import { getTodayIsoDate } from '../src/lib/crmModule.ts';
import {
  WorkspaceContext,
  WorkspaceContextValue,
} from '../src/context/WorkspaceContext.tsx';
import { AttendanceModuleView } from '../src/components/modules/AttendanceModuleView.tsx';

function createMockWorkspaceContext(
  overrides: Partial<WorkspaceContextValue> = {}
): WorkspaceContextValue {
  return {
    viewMode: 'app',
    setViewMode: () => {},
    activeModule: 'attendance',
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

const SAMPLE_DEPARTMENTS = [
  { id: 1, name: 'Engineering' },
  { id: 2, name: 'Revenue Operations' },
];

const SAMPLE_EMPLOYEES = [
  {
    id: 101,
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
    userId: 502,
    employeeCode: 'EMP-102',
    fullName: 'Marcus Vance',
    email: 'marcus@acme.io',
    departmentId: 2,
    designation: 'Account Executive',
    status: 'active',
    salary: '11500.00',
  },
  {
    id: 103,
    userId: 503,
    employeeCode: 'EMP-103',
    fullName: 'Elena Rostova',
    email: 'elena@acme.io',
    departmentId: 1,
    designation: 'Engineering Manager',
    status: 'active',
    salary: '15000.00',
  },
  {
    id: 104,
    userId: null,
    employeeCode: 'EMP-104',
    fullName: 'Devon Brooks',
    email: 'devon@acme.io',
    departmentId: 2,
    designation: 'Operations Intern',
    status: 'terminated',
    salary: '2500.00',
  },
];

const SAMPLE_SHIFTS = [
  {
    id: 1,
    name: 'General Day Shift',
    startTime: '09:00',
    endTime: '18:00',
    gracePeriodMinutes: 15,
    workDaysJson: '["Mon","Tue","Wed","Thu","Fri"]',
    createdAt: '2026-01-05T00:00:00Z',
  },
];

const SAMPLE_LEAVE_TYPES = [
  {
    id: 1,
    name: 'Annual Leave',
    description: 'Paid annual vacation entitlement',
    annualLimit: 18,
    isPaid: true,
  },
  {
    id: 2,
    name: 'Sick Leave',
    description: 'Medical recovery days',
    annualLimit: 10,
    isPaid: true,
  },
];

const SAMPLE_HOLIDAYS = [
  { id: 1, name: 'Founders Day', date: '2026-12-25', isOptional: false },
];

const SAMPLE_BUNDLE: any = {
  organization: { id: 10, name: 'Acme Commercial Ltd', currency: 'USD' },
  permissions: [
    { role: 'owner', moduleKey: 'attendance', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'owner', moduleKey: 'employees-hr', canView: true, canCreate: true, canEdit: true, canDelete: true },
    { role: 'manager', moduleKey: 'attendance', canView: true, canCreate: true, canEdit: true, canDelete: false },
    { role: 'manager', moduleKey: 'employees-hr', canView: true, canCreate: true, canEdit: true, canDelete: false },
    { role: 'employee', moduleKey: 'attendance', canView: true, canCreate: true, canEdit: false, canDelete: false },
    { role: 'employee', moduleKey: 'employees-hr', canView: false, canCreate: false, canEdit: false, canDelete: false },
  ],
  employees: SAMPLE_EMPLOYEES,
  departments: SAMPLE_DEPARTMENTS,
  shifts: SAMPLE_SHIFTS,
  leaveTypes: SAMPLE_LEAVE_TYPES,
  holidays: SAMPLE_HOLIDAYS,
  attendance: [
    {
      id: 1,
      employeeId: 101,
      shiftId: 1,
      date: TODAY_ISO,
      status: 'present',
      checkIn: `${TODAY_ISO}T09:05:00.000Z`,
      checkOut: `${TODAY_ISO}T17:45:00.000Z`,
      checkInLoc: 'San Francisco HQ',
      checkOutLoc: 'San Francisco HQ',
      totalWorkingMinutes: 500,
      lateMinutes: 0,
      earlyExitMinutes: 0,
      isCorrection: false,
    },
    {
      id: 2,
      employeeId: 103,
      shiftId: 1,
      date: TODAY_ISO,
      status: 'remote',
      checkIn: `${TODAY_ISO}T09:30:00.000Z`,
      checkOut: null,
      checkInLoc: 'Home Office',
      totalWorkingMinutes: 0,
      lateMinutes: 15,
      earlyExitMinutes: 0,
      isCorrection: false,
    },
  ],
  attendanceBreaks: [{ id: 1, attendanceId: 1, durationMinutes: 20 }],
  leaveApplications: [
    {
      id: 201,
      employeeId: 102,
      leaveTypeId: 1,
      startDate: TODAY_ISO,
      endDate: TODAY_ISO,
      totalDays: 1,
      reason: 'Scheduled family appointment',
      status: 'approved',
      approvedByEmail: 'owner@acme.io',
      appliedAt: '2026-11-25T10:00:00Z',
    },
    {
      id: 202,
      employeeId: 101,
      leaveTypeId: 1,
      startDate: '2026-12-10',
      endDate: '2026-12-12',
      totalDays: 3,
      reason: 'Year-end family trip',
      status: 'pending',
      appliedAt: '2026-11-27T09:00:00Z',
    },
    {
      id: 203,
      employeeId: 103,
      leaveTypeId: 2,
      startDate: '2026-12-14',
      endDate: '2026-12-15',
      totalDays: 2,
      reason: 'Dental surgery recovery',
      status: 'pending',
      appliedAt: '2026-11-27T11:00:00Z',
    },
  ],
  auditLogs: [
    {
      id: 801,
      action: 'ATTENDANCE_CHECK_IN',
      entityType: 'attendance',
      entityId: '1',
      actorEmail: 'ananya@acme.io',
      createdAt: '2026-11-28T09:05:00Z',
      metadataJson: JSON.stringify({ employeeId: 101 }),
    },
    {
      id: 802,
      action: 'LEAVE_APPLICATION_SUBMITTED',
      entityType: 'leave_application',
      entityId: '203',
      actorEmail: 'elena@acme.io',
      createdAt: '2026-11-27T11:00:00Z',
      metadataJson: JSON.stringify({ employeeId: 103 }),
    },
  ],
};

describe('Phase 3B-12 — Attendance & Leave Management Logic, RBAC, Guardrails & SSR', () => {
  it('enforces fail-closed RBAC, self-scoping for employees, and blocks self-approval of leave', () => {
    // Missing permissions fails closed for non-owner roles
    const noPermsEmployee = resolveAttendancePermissions(
      { permissions: [], employees: SAMPLE_EMPLOYEES },
      'employee',
      { id: 501, email: 'ananya@acme.io' }
    );
    assert.equal(noPermsEmployee.canView, false);
    assert.equal(noPermsEmployee.canRecordAttendance, false);
    assert.equal(noPermsEmployee.canApplyLeave, false);
    assert.equal(noPermsEmployee.canDecideLeave, false);
    assert.equal(noPermsEmployee.canConfigureAttendance, false);

    // Employee with attendance:view + create and employees-hr:view=false gets strict self scope
    const selfEmpPerms = resolveAttendancePermissions(
      SAMPLE_BUNDLE,
      'employee',
      { id: 501, email: 'ananya@acme.io' }
    );
    assert.equal(selfEmpPerms.canView, true);
    assert.equal(selfEmpPerms.canRecordAttendance, true);
    assert.equal(selfEmpPerms.canApplyLeave, true);
    assert.equal(selfEmpPerms.canDecideLeave, false);
    assert.equal(selfEmpPerms.canConfigureAttendance, false);
    assert.equal(selfEmpPerms.scope, 'self');
    assert.equal(selfEmpPerms.linkedEmployeeId, 101);

    const selfData = scopeAttendanceData(SAMPLE_BUNDLE, selfEmpPerms);
    assert.deepEqual(selfData.employees.map((e) => e.id), [101]);
    assert.deepEqual(selfData.attendance.map((a) => a.employeeId), [101]);
    assert.deepEqual(selfData.leaveApplications.map((l) => l.employeeId), [101]);
    assert.deepEqual(selfData.auditLogs.map((a) => a.id), [801]);
    // Shifts/holidays/leaveTypes remain accessible
    assert.equal(selfData.shifts.length, 1);
    assert.equal(selfData.holidays.length, 1);

    // Unlinked self employee sees zero employee/attendance/leave records
    const unlinkedEmpPerms = resolveAttendancePermissions(
      SAMPLE_BUNDLE,
      'employee',
      { id: 999, email: 'stranger@acme.io' }
    );
    const unlinkedData = scopeAttendanceData(SAMPLE_BUNDLE, unlinkedEmpPerms);
    assert.equal(unlinkedData.employees.length, 0);
    assert.equal(unlinkedData.attendance.length, 0);
    assert.equal(unlinkedData.leaveApplications.length, 0);

    // Manager gets organization scope & canDecideLeave, EXCEPT for their own leave request
    const mgrPerms = resolveAttendancePermissions(
      SAMPLE_BUNDLE,
      'manager',
      { id: 503, email: 'elena@acme.io' }
    );
    assert.equal(mgrPerms.scope, 'organization');
    assert.equal(mgrPerms.canDecideLeave, true);
    assert.equal(mgrPerms.linkedEmployeeId, 103);

    const selfLeaveCheck = canDecideLeaveApplication(
      SAMPLE_BUNDLE.leaveApplications[2], // Elena's own pending leave (#203)
      SAMPLE_EMPLOYEES,
      mgrPerms
    );
    assert.equal(selfLeaveCheck.allowed, false);
    assert.ok(selfLeaveCheck.reason?.includes('Self-approval is disabled'));

    const otherLeaveCheck = canDecideLeaveApplication(
      SAMPLE_BUNDLE.leaveApplications[1], // Ananya's pending leave (#202)
      SAMPLE_EMPLOYEES,
      mgrPerms
    );
    assert.equal(otherLeaveCheck.allowed, true);

    // Already approved leave cannot be decided again
    const approvedCheck = canDecideLeaveApplication(
      SAMPLE_BUNDLE.leaveApplications[0],
      SAMPLE_EMPLOYEES,
      mgrPerms
    );
    assert.equal(approvedCheck.allowed, false);
  });

  it('builds daily roster with duplicate check-in and invalid check-out guardrails', () => {
    const ownerPerms = resolveAttendancePermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeAttendanceData(SAMPLE_BUNDLE, ownerPerms);
    const enriched = enrichAttendanceRecords(scoped);
    const roster = buildDailyRoster({
      data: scoped,
      enrichedRecords: enriched,
      dateIso: TODAY_ISO,
    });

    // Terminated employee (104) excluded from daily check-in roster
    assert.equal(roster.length, 3);

    const ananya = roster.find((r) => r.employee.id === 101)!;
    assert.equal(ananya.hasCheckedIn, true);
    assert.equal(ananya.hasCheckedOut, true);
    assert.equal(ananya.canCheckIn, false);
    assert.equal(ananya.canCheckOut, false);
    assert.equal(ananya.stateLabel, 'Shift Completed');

    const elena = roster.find((r) => r.employee.id === 103)!;
    assert.equal(elena.hasCheckedIn, true);
    assert.equal(elena.hasCheckedOut, false);
    assert.equal(elena.canCheckIn, false); // prevents duplicate check-in
    assert.equal(elena.canCheckOut, true);
    assert.equal(elena.stateLabel, 'Checked In');

    const marcus = roster.find((r) => r.employee.id === 102)!;
    assert.equal(marcus.hasCheckedIn, false);
    assert.equal(marcus.effectiveStatus, 'on_leave');
    assert.equal(marcus.stateLabel, 'On Approved Leave');
    assert.equal(marcus.canCheckOut, false); // prevents check-out without check-in
  });

  it('computes overview KPIs, working hours, trend, department comparison, and holiday exclusion accurately', () => {
    const fixedBundle: any = {
      ...SAMPLE_BUNDLE,
      // Use a fixed Wednesday 2026-11-25 for deterministic weekday/absent checks
      attendance: [
        {
          id: 1,
          employeeId: 101,
          shiftId: 1,
          date: '2026-11-25',
          status: 'present',
          checkIn: '2026-11-25T09:00:00Z',
          checkOut: '2026-11-25T17:00:00Z',
          totalWorkingMinutes: 480,
          lateMinutes: 0,
        },
        {
          id: 2,
          employeeId: 103,
          shiftId: 1,
          date: '2026-11-25',
          status: 'remote',
          checkIn: '2026-11-25T09:25:00Z',
          checkOut: null,
          totalWorkingMinutes: 0,
          lateMinutes: 10,
        },
      ],
      leaveApplications: [
        {
          id: 201,
          employeeId: 102,
          leaveTypeId: 1,
          startDate: '2026-11-25',
          endDate: '2026-11-25',
          totalDays: 1,
          reason: 'Scheduled off',
          status: 'approved',
        },
        ...SAMPLE_BUNDLE.leaveApplications.slice(1),
      ],
    };

    const ownerPerms = resolveAttendancePermissions(fixedBundle, 'owner');
    const scoped = scopeAttendanceData(fixedBundle, ownerPerms);
    const enriched = enrichAttendanceRecords(scoped);

    const metrics = computeAttendanceOverviewMetrics({
      data: scoped,
      enrichedRecords: enriched,
      selectedDate: '2026-11-25',
      period: 'today',
      todayIso: '2026-11-25',
    });

    assert.equal(metrics.totalWorkforce, 3); // excludes terminated EMP-104
    assert.equal(metrics.presentToday, 2); // 101 present + 103 remote
    assert.equal(metrics.remoteToday, 1);
    assert.equal(metrics.lateArrivalsToday, 1); // 103 lateMinutes=10
    assert.equal(metrics.onLeaveToday, 1); // 102 approved leave
    assert.equal(metrics.absentToday, 0);
    assert.equal(metrics.attendanceRate, 66.7);
    assert.equal(metrics.averageWorkingMinutes, 480);
    assert.equal(metrics.pendingLeaveRequests, 2);
    assert.equal(metrics.dailyTrend.length, 7);
    assert.equal(metrics.departmentComparison.length, 2);

    // Month period emits 14-day trend and null averageWorkingMinutes when zero timed records
    const noTimedMetrics = computeAttendanceOverviewMetrics({
      data: { ...scoped, attendance: [{ id: 2, employeeId: 103, date: '2026-11-25', status: 'present', totalWorkingMinutes: 0 }] },
      enrichedRecords: enrichAttendanceRecords({
        ...scoped,
        attendance: [{ id: 2, employeeId: 103, date: '2026-11-25', status: 'present', totalWorkingMinutes: 0 }],
      }),
      selectedDate: '2026-11-25',
      period: 'month',
      todayIso: '2026-11-25',
    });
    assert.equal(noTimedMetrics.dailyTrend.length, 14);
    assert.equal(noTimedMetrics.averageWorkingMinutes, null);

    // On a Holiday (2026-12-25 Founders Day), unmarked employees must NOT be counted as absent
    const holidayMetrics = computeAttendanceOverviewMetrics({
      data: scoped,
      enrichedRecords: enriched,
      selectedDate: '2026-12-25',
      period: 'today',
      todayIso: '2026-12-26',
    });
    assert.equal(holidayMetrics.isSelectedDateHoliday, true);
    assert.equal(holidayMetrics.unmarkedToday, 0);
    assert.equal(holidayMetrics.absentToday, 0);
  });

  it('filters & sorts attendance register and constructs 42-cell monthly calendar grid', () => {
    const ownerPerms = resolveAttendancePermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeAttendanceData(SAMPLE_BUNDLE, ownerPerms);
    const enriched = enrichAttendanceRecords(scoped);

    const lateOnly = filterAndSortAttendanceRecords(enriched, {
      search: 'home office',
      startDate: TODAY_ISO,
      endDate: TODAY_ISO,
      departmentId: '1',
      status: 'late',
      employeeId: 'all',
      sortKey: 'late_desc',
    });
    assert.equal(lateOnly.length, 1);
    assert.equal(lateOnly[0].employeeId, 103);

    const hoursSorted = filterAndSortAttendanceRecords(enriched, {
      search: '',
      startDate: '',
      endDate: '',
      departmentId: 'all',
      status: 'all',
      employeeId: 'all',
      sortKey: 'hours_desc',
    });
    assert.equal(hoursSorted[0].employeeId, 101);
    assert.equal(hoursSorted[0].totalWorkingMinutes, 500);

    const calGrid = buildMonthlyCalendarGrid({
      monthIso: '2026-12',
      data: scoped,
      enrichedRecords: enriched,
      employeeId: 'all',
      todayIso: '2026-12-01',
    });
    assert.equal(calGrid.length, 42);
    const xmas = calGrid.find((c) => c.date === '2026-12-25')!;
    assert.equal(xmas.primaryStatus, 'holiday');
    assert.equal(xmas.holidays[0].name, 'Founders Day');
    const dec12 = calGrid.find((c) => c.date === '2026-12-12')!;
    assert.equal(dec12.isWeeklyOff, true); // Saturday
    const dec10 = calGrid.find((c) => c.date === '2026-12-10')!;
    assert.equal(dec10.pendingLeaves.length, 1);
  });

  it('validates leave applications, detects overlaps, calculates balances per employee, and validates config drafts', () => {
    assert.equal(calculateInclusiveLeaveDays('2026-12-01', '2026-12-03'), 3);
    assert.equal(calculateInclusiveLeaveDays('2026-12-05', '2026-12-03'), 0);

    const badLeave = validateLeaveApplicationDraft({
      employeeId: '',
      startDate: '2026-12-10',
      endDate: '2026-12-08',
      totalDays: 0,
      reason: 'Hi',
    });
    assert.equal(badLeave.valid, false);
    assert.ok(badLeave.errors.employeeId);
    assert.ok(badLeave.errors.endDate);
    assert.ok(badLeave.errors.totalDays);
    assert.ok(badLeave.errors.reason);

    // Overlapping pending/approved leaves detected; rejected/cancelled ignored
    const overlaps = detectOverlappingLeaves(
      [
        ...SAMPLE_BUNDLE.leaveApplications,
        {
          id: 299,
          employeeId: 101,
          startDate: '2026-12-10',
          endDate: '2026-12-11',
          status: 'rejected',
        },
      ],
      101,
      '2026-12-11',
      '2026-12-13'
    );
    assert.deepEqual(overlaps.map((o) => o.id), [202]);

    // Entitlement remainingDays only populated when employeeId is scoped
    const orgWideEnt = computeLeaveTypeEntitlements({
      leaveTypes: SAMPLE_LEAVE_TYPES,
      leaveApplications: SAMPLE_BUNDLE.leaveApplications,
      employeeId: null,
    });
    assert.equal(orgWideEnt[0].remainingDays, null);

    const marcusEnt = computeLeaveTypeEntitlements({
      leaveTypes: SAMPLE_LEAVE_TYPES,
      leaveApplications: SAMPLE_BUNDLE.leaveApplications,
      employeeId: 102,
    });
    assert.equal(marcusEnt[0].approvedDaysUsed, 1);
    assert.equal(marcusEnt[0].remainingDays, 17);

    // Filter leaves
    const ownerPerms = resolveAttendancePermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeAttendanceData(SAMPLE_BUNDLE, ownerPerms);
    const enrichedLeaves = enrichLeaveApplications(scoped);
    const pendingLeaves = filterLeaveApplications(enrichedLeaves, {
      search: 'dental',
      status: 'pending',
      leaveTypeId: '2',
      employeeId: 'all',
    });
    assert.equal(pendingLeaves.length, 1);
    assert.equal(pendingLeaves[0].employeeId, 103);

    // Shift / Holiday / LeaveType validation
    assert.deepEqual(deriveWeeklyOffDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']), ['Sun', 'Sat']);
    const shiftSummaries = parseShiftSummaries(SAMPLE_SHIFTS, SAMPLE_BUNDLE.attendance);
    assert.equal(shiftSummaries[0].assignedAttendanceLogs, 2);

    assert.equal(
      validateShiftDraft({
        name: 'A',
        startTime: '9:00',
        endTime: '25:00',
        gracePeriodMinutes: -5,
        workDays: [],
      }).valid,
      false
    );
    assert.equal(validateHolidayDraft({ name: 'X', date: 'bad', isOptional: false }).valid, false);
    assert.equal(validateLeaveTypeDraft({ name: 'X', annualLimit: 500, isPaid: true }).valid, false);
  });

  it('neutralizes CSV formula injection across all exports and never exposes salary data', () => {
    const ownerPerms = resolveAttendancePermissions(SAMPLE_BUNDLE, 'owner');
    const scoped = scopeAttendanceData(SAMPLE_BUNDLE, ownerPerms);
    const enriched = enrichAttendanceRecords(scoped).map((r, idx) =>
      idx === 0 ? { ...r, employeeName: '=CMD("calc")', notes: '+SUM(A1:A2)' } : r
    );

    const regCsv = buildAttendanceRegisterCsv(enriched);
    assert.ok(regCsv.includes("'=CMD("));
    assert.ok(regCsv.includes("'+SUM("));
    assert.ok(!regCsv.includes('14000'));

    const mutatedScoped = {
      ...scoped,
      employees: scoped.employees.map((e, idx) =>
        idx === 0 ? { ...e, fullName: '=CMD("calc")' } : e
      ),
    };
    const empSummary = buildEmployeeAttendanceSummary({
      data: mutatedScoped,
      records: enriched,
    });
    const empCsv = buildEmployeeSummaryCsv(empSummary);
    assert.ok(empCsv.includes("'=CMD("));
    assert.ok(!empCsv.includes('14000'));

    const metrics = computeAttendanceOverviewMetrics({
      data: scoped,
      enrichedRecords: enriched,
      selectedDate: TODAY_ISO,
    });
    const deptCsv = buildDepartmentSummaryCsv(metrics.departmentComparison);
    assert.ok(deptCsv.includes('Engineering'));

    const enrichedLeaves = enrichLeaveApplications(scoped).map((l, idx) =>
      idx === 0 ? { ...l, reason: '-1+1' } : l
    );
    const leaveCsv = buildLeaveApplicationsCsv(enrichedLeaves);
    assert.ok(leaveCsv.includes("'-1+1"));
    assert.ok(!leaveCsv.includes('14000'));
  });

  it('renders restricted boundary cleanly via SSR when attendance:view is false', () => {
    const restrictedBundle = {
      ...SAMPLE_BUNDLE,
      permissions: [
        { role: 'employee', moduleKey: 'attendance', canView: false, canCreate: false, canEdit: false, canDelete: false },
        { role: 'employee', moduleKey: 'employees-hr', canView: false, canCreate: false, canEdit: false, canDelete: false },
      ],
    };
    const ctx = createMockWorkspaceContext({
      effectiveRole: 'employee',
      actualRole: 'employee',
      userProfile: { id: 501, uid: 'u-501', email: 'ananya@acme.io', fullName: 'Ananya Sharma', isSuperAdmin: false },
      bundle: restrictedBundle,
    });
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceContext.Provider, { value: ctx }, React.createElement(AttendanceModuleView))
    );
    assert.ok(html.includes('Attendance &amp; Leave Access Restricted'));
    assert.ok(!html.includes('Ananya Sharma'));
    assert.ok(!html.includes('Marcus Vance'));
    assert.ok(!html.includes('14000'));
  });

  it('renders self-scoped Attendance view for employee role without leaking peer records, salaries, or approval actions', () => {
    const ctx = createMockWorkspaceContext({
      effectiveRole: 'employee',
      actualRole: 'employee',
      userProfile: { id: 501, uid: 'u-501', email: 'ananya@acme.io', fullName: 'Ananya Sharma', isSuperAdmin: false },
      bundle: SAMPLE_BUNDLE,
    });
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceContext.Provider, { value: ctx }, React.createElement(AttendanceModuleView))
    );
    assert.ok(html.includes('Attendance &amp; Leave Management'));
    assert.ok(html.includes('Personal self-service scope'));
    assert.ok(html.includes('Ananya Sharma'));
    // Must not leak other employees' records or leave requests or salary
    assert.ok(!html.includes('Marcus Vance'));
    assert.ok(!html.includes('Elena Rostova'));
    assert.ok(!html.includes('Dental surgery recovery'));
    assert.ok(!html.includes('14000'));
    assert.ok(!html.includes('>Approve<'));
    assert.ok(!html.includes('>Reject<'));
  });

  it('renders full Attendance Overview dashboard, live Check-In/Out controls, and Leave Queue for Owner', () => {
    const ctx = createMockWorkspaceContext({
      effectiveRole: 'owner',
      actualRole: 'owner',
      bundle: SAMPLE_BUNDLE,
    });
    const realDateNow = Date.now;
    let html = '';
    try {
      Date.now = () => Date.parse('2026-12-20T12:00:00.000Z');
      html = renderToStaticMarkup(
        React.createElement(WorkspaceContext.Provider, { value: ctx }, React.createElement(AttendanceModuleView))
      );
    } finally {
      Date.now = realDateNow;
    }
    assert.ok(html.includes('Attendance &amp; Leave Management'));
    assert.ok(html.includes('Check In'));
    assert.ok(html.includes('Check Out'));
    assert.ok(html.includes('Apply for Leave'));
    assert.ok(html.includes('Pending Leave Approval Queue'));
    assert.ok(html.includes('Department Attendance Comparison'));
    assert.ok(html.includes('Upcoming Holidays'));
    assert.ok(html.includes('Founders Day'));
    assert.ok(!html.includes('14000'));
  });

  it('contains zero prohibited browser dialogs or banned UI patterns across Attendance module files', () => {
    const attDir = path.resolve(process.cwd(), 'src/components/modules/attendance');
    const files = [
      path.resolve(process.cwd(), 'src/components/modules/AttendanceModuleView.tsx'),
      ...fs.readdirSync(attDir).map((f) => path.join(attDir, f)),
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
