import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar as CalendarIcon,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coffee,
  Download,
  Eye,
  LayoutGrid,
  List,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  Timer,
  Users,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  AttendanceRegisterSortKey,
  AttendanceStatusId,
  AttendanceTabId,
  buildAttendanceRegisterCsv,
  buildDailyRoster,
  buildDepartmentSummaryCsv,
  buildEmployeeAttendanceSummary,
  buildEmployeeSummaryCsv,
  buildLeaveApplicationsCsv,
  buildMonthlyCalendarGrid,
  CalendarDayCell,
  canDecideLeaveApplication,
  computeAttendanceOverviewMetrics,
  computeLeaveTypeEntitlements,
  deriveOrgWorkingDays,
  deriveWeeklyOffDays,
  enrichAttendanceRecords,
  enrichLeaveApplications,
  EnrichedLeaveApplication,
  filterAndSortAttendanceRecords,
  filterLeaveApplications,
  formatAttendanceStatusLabel,
  formatMinutesToHours,
  LeaveStatusFilter,
  normalizeAttDateIso,
  OverviewPeriodFilter,
  parseShiftSummaries,
  resolveAttendancePermissions,
  scopeAttendanceData,
  WEEKDAY_NAMES,
} from '../../lib/attendanceModule.ts';
import { getTodayIsoDate } from '../../lib/crmModule.ts';
import { resolveSafeTimezone } from '../../lib/dashboardAnalytics.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
  Tabs,
  ToastNotification,
} from '../ui/index.ts';
import {
  formatAttDate,
  formatAttTime,
  formatAttTimestamp,
  getAttendanceStatusTone,
  getLeaveStatusTone,
} from './attendance/AttendanceStatusBadges.tsx';
import { CheckInActionModal } from './attendance/CheckInActionModal.tsx';
import { LeaveApplicationModal } from './attendance/LeaveApplicationModal.tsx';
import { LeaveDetailDrawer } from './attendance/LeaveDetailDrawer.tsx';
import {
  AttendanceConfigEntity,
  AttendanceConfigModal,
} from './attendance/AttendanceConfigModal.tsx';
import { EmployeeAttendanceQuickDrawer } from './attendance/EmployeeAttendanceQuickDrawer.tsx';

const PAGE_SIZE = 10;

function triggerCsvDownload(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function shiftMonthIso(monthIso: string, deltaMonths: number): string {
  const [y, m] = monthIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 7);
}

function formatMonthHeading(monthIso: string): string {
  const [y, m] = monthIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export const AttendanceModuleView: React.FC = () => {
  const {
    bundle,
    activeOrg,
    effectiveRole,
    userProfile,
    loading,
    error,
    refreshWorkspace,
    setActiveModule,
    apiRequest,
  } = useWorkspace();

  const orgTimezone = resolveSafeTimezone(
    activeOrg?.timezone ?? bundle?.organization?.timezone ?? 'UTC'
  );
  const todayIso = getTodayIsoDate(Date.now(), orgTimezone);
  const [activeTab, setActiveTab] = useState<AttendanceTabId>('overview');

  // Overview state
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [overviewPeriod, setOverviewPeriod] = useState<OverviewPeriodFilter>('today');

  // Register filters, sort, pagination, layout
  const [regSearch, setRegSearch] = useState('');
  const [regStartDate, setRegStartDate] = useState('');
  const [regEndDate, setRegEndDate] = useState('');
  const [regDepartmentId, setRegDepartmentId] = useState('all');
  const [regStatus, setRegStatus] = useState('all');
  const [regEmployeeId, setRegEmployeeId] = useState('all');
  const [regSortKey, setRegSortKey] = useState<AttendanceRegisterSortKey>('date_desc');
  const [regViewMode, setRegViewMode] = useState<'table' | 'grid'>('table');
  const [regPage, setRegPage] = useState(1);

  // Calendar state
  const [calendarMonth, setCalendarMonth] = useState(() => todayIso.slice(0, 7));
  const [calendarEmployeeId, setCalendarEmployeeId] = useState('all');
  const [selectedCalendarCell, setSelectedCalendarCell] = useState<CalendarDayCell | null>(null);

  // Leave tab filters & pagination
  const [leaveSearch, setLeaveSearch] = useState('');
  const [leaveStatusFilter, setLeaveStatusFilter] = useState<LeaveStatusFilter>('all');
  const [leaveTypeFilter, setLeaveTypeFilter] = useState('all');
  const [leaveEmployeeFilter, setLeaveEmployeeFilter] = useState('all');
  const [leaveStartDate, setLeaveStartDate] = useState('');
  const [leaveEndDate, setLeaveEndDate] = useState('');
  const [leavePage, setLeavePage] = useState(1);
  const [entitlementEmpId, setEntitlementEmpId] = useState<string>('all');

  // Reports tab filters
  const [reportStartDate, setReportStartDate] = useState(() => `${todayIso.slice(0, 7)}-01`);
  const [reportEndDate, setReportEndDate] = useState(todayIso);
  const [reportDeptId, setReportDeptId] = useState('all');
  const [reportView, setReportView] = useState<'employees' | 'departments' | 'late' | 'leave'>(
    'employees'
  );

  // Modals, Drawers & Confirmations
  const [checkModalState, setCheckModalState] = useState<{
    open: boolean;
    mode: 'check_in' | 'check_out';
    employeeId: number | null;
  }>({ open: false, mode: 'check_in', employeeId: null });
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [selectedLeaveId, setSelectedLeaveId] = useState<number | null>(null);
  const [configModalEntity, setConfigModalEntity] = useState<AttendanceConfigEntity | null>(null);
  const [quickEmployeeId, setQuickEmployeeId] = useState<number | null>(null);
  const [pendingLeaveDecision, setPendingLeaveDecision] = useState<{
    leaveId: number;
    decision: 'approved' | 'rejected';
    employeeName: string;
  } | null>(null);
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const activeOrgId = activeOrg?.id ?? bundle?.organization?.id ?? null;

  const permissions = useMemo(
    () =>
      resolveAttendancePermissions(bundle, effectiveRole, userProfile, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile]
  );

  const scopedData = useMemo(
    () => scopeAttendanceData(bundle, permissions),
    [bundle, permissions]
  );

  useEffect(() => {
    if (permissions.scope === 'self' && permissions.linkedEmployeeId) {
      setEntitlementEmpId(String(permissions.linkedEmployeeId));
      setCalendarEmployeeId(String(permissions.linkedEmployeeId));
    }
  }, [permissions.scope, permissions.linkedEmployeeId]);

  const enrichedRecords = useMemo(
    () => enrichAttendanceRecords(scopedData),
    [scopedData]
  );

  const enrichedLeaves = useMemo(
    () => enrichLeaveApplications(scopedData),
    [scopedData]
  );

  const todayRoster = useMemo(
    () =>
      buildDailyRoster({
        data: scopedData,
        enrichedRecords,
        dateIso: todayIso,
      }),
    [scopedData, enrichedRecords, todayIso]
  );

  const overviewMetrics = useMemo(
    () =>
      computeAttendanceOverviewMetrics({
        data: scopedData,
        enrichedRecords,
        selectedDate,
        period: overviewPeriod,
        todayIso,
      }),
    [scopedData, enrichedRecords, selectedDate, overviewPeriod, todayIso]
  );

  const filteredRegister = useMemo(
    () =>
      filterAndSortAttendanceRecords(enrichedRecords, {
        search: regSearch,
        startDate: regStartDate,
        endDate: regEndDate,
        departmentId: regDepartmentId,
        status: regStatus,
        employeeId: regEmployeeId,
        sortKey: regSortKey,
      }),
    [
      enrichedRecords,
      regSearch,
      regStartDate,
      regEndDate,
      regDepartmentId,
      regStatus,
      regEmployeeId,
      regSortKey,
    ]
  );

  const regPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredRegister.length,
        currentPage: regPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredRegister.length, regPage]
  );

  const pagedRegister = useMemo(
    () => filteredRegister.slice(regPagination.startIndex, regPagination.endIndex),
    [filteredRegister, regPagination.startIndex, regPagination.endIndex]
  );

  useEffect(() => {
    setRegPage(1);
  }, [regSearch, regStartDate, regEndDate, regDepartmentId, regStatus, regEmployeeId, regSortKey]);

  const calendarCells = useMemo(
    () =>
      buildMonthlyCalendarGrid({
        monthIso: calendarMonth,
        data: scopedData,
        enrichedRecords,
        employeeId: calendarEmployeeId,
        todayIso,
      }),
    [calendarMonth, scopedData, enrichedRecords, calendarEmployeeId, todayIso]
  );

  const filteredLeaves = useMemo(
    () =>
      filterLeaveApplications(enrichedLeaves, {
        search: leaveSearch,
        status: leaveStatusFilter,
        leaveTypeId: leaveTypeFilter,
        employeeId: leaveEmployeeFilter,
        startDate: leaveStartDate || undefined,
        endDate: leaveEndDate || undefined,
      }),
    [
      enrichedLeaves,
      leaveSearch,
      leaveStatusFilter,
      leaveTypeFilter,
      leaveEmployeeFilter,
      leaveStartDate,
      leaveEndDate,
    ]
  );

  const leavePagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredLeaves.length,
        currentPage: leavePage,
        pageSize: PAGE_SIZE,
      }),
    [filteredLeaves.length, leavePage]
  );

  const pagedLeaves = useMemo(
    () => filteredLeaves.slice(leavePagination.startIndex, leavePagination.endIndex),
    [filteredLeaves, leavePagination.startIndex, leavePagination.endIndex]
  );

  useEffect(() => {
    setLeavePage(1);
  }, [leaveSearch, leaveStatusFilter, leaveTypeFilter, leaveEmployeeFilter, leaveStartDate, leaveEndDate]);

  const leaveEntitlements = useMemo(
    () =>
      computeLeaveTypeEntitlements({
        leaveTypes: scopedData.leaveTypes,
        leaveApplications: scopedData.leaveApplications,
        employeeId: entitlementEmpId !== 'all' ? Number(entitlementEmpId) : null,
      }),
    [scopedData.leaveTypes, scopedData.leaveApplications, entitlementEmpId]
  );

  const shiftSummaries = useMemo(
    () => parseShiftSummaries(scopedData.shifts, scopedData.attendance, scopedData.employees),
    [scopedData.shifts, scopedData.attendance, scopedData.employees]
  );

  const orgWorkingDays = useMemo(
    () => Array.from(deriveOrgWorkingDays(scopedData.shifts)),
    [scopedData.shifts]
  );
  const orgWeeklyOffDays = useMemo(
    () => deriveWeeklyOffDays(orgWorkingDays),
    [orgWorkingDays]
  );

  const sortedHolidays = useMemo(
    () =>
      [...scopedData.holidays].sort((a, b) =>
        normalizeAttDateIso(a.date).localeCompare(normalizeAttDateIso(b.date))
      ),
    [scopedData.holidays]
  );

  const pendingLeaveQueue = useMemo(
    () => enrichedLeaves.filter((l) => l.status === 'pending'),
    [enrichedLeaves]
  );

  const selectedLeave: EnrichedLeaveApplication | null = useMemo(
    () => enrichedLeaves.find((l) => l.id === selectedLeaveId) || null,
    [enrichedLeaves, selectedLeaveId]
  );

  const quickEmployee = useMemo(
    () => scopedData.employees.find((e: any) => Number(e?.id) === quickEmployeeId) || null,
    [scopedData.employees, quickEmployeeId]
  );

  const departmentNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of scopedData.departments) {
      if (d?.id) map.set(Number(d.id), String(d.name || ''));
    }
    return map;
  }, [scopedData.departments]);

  // Reports computed dataset
  const reportScopedData = useMemo(() => {
    const deptEmps =
      reportDeptId === 'all'
        ? scopedData.employees
        : reportDeptId === 'unassigned'
          ? scopedData.employees.filter((e: any) => !e.departmentId)
          : scopedData.employees.filter(
              (e: any) => String(e.departmentId ?? '') === String(reportDeptId)
            );
    const deptEmpIds = new Set(deptEmps.map((e: any) => Number(e.id)));
    const periodRecs = enrichedRecords.filter((r) => {
      if (reportStartDate && r.date < reportStartDate) return false;
      if (reportEndDate && r.date > reportEndDate) return false;
      if (reportDeptId !== 'all' && !deptEmpIds.has(r.employeeId)) return false;
      return true;
    });
    const periodLeaves = enrichedLeaves.filter((l) => {
      if (reportStartDate && l.endDate < reportStartDate) return false;
      if (reportEndDate && l.startDate > reportEndDate) return false;
      if (reportDeptId !== 'all' && !deptEmpIds.has(l.employeeId)) return false;
      return true;
    });

    const empSummaries = buildEmployeeAttendanceSummary({
      data: { ...scopedData, employees: deptEmps },
      records: periodRecs,
    });
    const deptMetrics = computeAttendanceOverviewMetrics({
      data: { ...scopedData, employees: deptEmps },
      enrichedRecords: periodRecs,
      selectedDate: reportEndDate || todayIso,
      period: 'month',
      todayIso,
    }).departmentComparison;
    const lateRecords = periodRecs.filter((r) => r.isLate);

    return {
      periodRecs,
      periodLeaves,
      empSummaries,
      deptMetrics,
      lateRecords,
    };
  }, [
    scopedData,
    enrichedRecords,
    enrichedLeaves,
    reportStartDate,
    reportEndDate,
    reportDeptId,
    todayIso,
  ]);

  const handleDecideLeave = useCallback(
    async (leaveId: number, decision: 'approved' | 'rejected', rejectionReason?: string) => {
      if (!activeOrgId || !permissions.canDecideLeave) return;
      setSubmittingDecision(true);
      try {
        await apiRequest(`/organizations/${activeOrgId}/leave-applications/${leaveId}/decision`, {
          method: 'POST',
          body: {
            decision,
            ...(rejectionReason ? { rejectionReason } : {}),
          },
        });
        setToast({
          tone: 'success',
          message: `Leave application #${leaveId} ${decision}.`,
        });
        setPendingLeaveDecision(null);
      } catch (err: any) {
        setToast({
          tone: 'error',
          message: err?.message || `Failed to ${decision} leave request.`,
        });
      } finally {
        setSubmittingDecision(false);
      }
    },
    [activeOrgId, permissions.canDecideLeave, apiRequest]
  );

  const handleCancelLeave = useCallback(
    async (leaveId: number, cancelReason?: string) => {
      if (!activeOrgId || (!permissions.canDecideLeave && !permissions.canApplyLeave)) return;
      setSubmittingDecision(true);
      try {
        await apiRequest(`/organizations/${activeOrgId}/leave-applications/${leaveId}/cancel`, {
          method: 'POST',
          body: {
            ...(cancelReason ? { cancelReason } : {}),
          },
        });
        setToast({
          tone: 'success',
          message: `Leave application #${leaveId} cancelled.`,
        });
      } catch (err: any) {
        setToast({
          tone: 'error',
          message: err?.message || 'Failed to cancel leave request.',
        });
      } finally {
        setSubmittingDecision(false);
      }
    },
    [activeOrgId, permissions.canDecideLeave, permissions.canApplyLeave, apiRequest]
  );

  const handleQuickRosterCheck = async (
    employeeId: number,
    mode: 'check_in' | 'check_out',
    employeeName: string
  ) => {
    if (!activeOrgId || !permissions.canRecordAttendance) return;
    setSubmittingDecision(true);
    try {
      const path =
        mode === 'check_in'
          ? `/organizations/${activeOrgId}/attendance/check-in`
          : `/organizations/${activeOrgId}/attendance/check-out`;
      await apiRequest(path, {
        method: 'POST',
        body: {
          employeeId,
          location: mode === 'check_in' ? 'Office · Main Entrance' : 'Office · Exit',
        },
      });
      setToast({
        tone: 'success',
        message:
          mode === 'check_in'
            ? `Checked in ${employeeName}.`
            : `Checked out ${employeeName}.`,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Attendance action failed.',
      });
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleExportRegisterCsv = () => {
    if (!permissions.canView) return;
    const csv = buildAttendanceRegisterCsv(filteredRegister);
    const slug = (activeOrg?.slug || 'workspace').replace(/[^a-z0-9-_]/gi, '-');
    triggerCsvDownload(`nexora-attendance-register-${slug}.csv`, csv);
    setToast({
      tone: 'success',
      message: `Exported ${filteredRegister.length} attendance record(s).`,
    });
  };

  const handleExportReportCsv = () => {
    if (!permissions.canView) return;
    const slug = (activeOrg?.slug || 'workspace').replace(/[^a-z0-9-_]/gi, '-');
    if (reportView === 'employees') {
      triggerCsvDownload(
        `nexora-attendance-employees-${slug}.csv`,
        buildEmployeeSummaryCsv(reportScopedData.empSummaries)
      );
    } else if (reportView === 'departments') {
      triggerCsvDownload(
        `nexora-attendance-departments-${slug}.csv`,
        buildDepartmentSummaryCsv(reportScopedData.deptMetrics)
      );
    } else if (reportView === 'late') {
      triggerCsvDownload(
        `nexora-attendance-late-${slug}.csv`,
        buildAttendanceRegisterCsv(reportScopedData.lateRecords)
      );
    } else {
      triggerCsvDownload(
        `nexora-leave-report-${slug}.csv`,
        buildLeaveApplicationsCsv(reportScopedData.periodLeaves)
      );
    }
    setToast({ tone: 'success', message: 'Report CSV downloaded.' });
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <SkeletonLoader rows={2} />
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Attendance & Leave workspace"
        message={error}
        onRetry={() => void refreshWorkspace()}
      />
    );
  }

  if (!permissions.canView) {
    return (
      <Card className="max-w-2xl mx-auto my-8 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Attendance & Leave Access Restricted
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your current workspace role ({String(effectiveRole || '').toUpperCase()}) lacks
              view permissions for Attendance & Leave Management. Contact a workspace Owner or
              Admin to review role permissions.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    {
      id: 'register',
      label: 'Attendance Register',
      icon: <Clock className="w-3.5 h-3.5" />,
      badge: enrichedRecords.length,
    },
    { id: 'calendar', label: 'Calendar', icon: <CalendarDays className="w-3.5 h-3.5" /> },
    {
      id: 'leave',
      label: 'Leave Management',
      icon: <Coffee className="w-3.5 h-3.5" />,
      badge: pendingLeaveQueue.length > 0 ? pendingLeaveQueue.length : undefined,
    },
    {
      id: 'shifts-holidays',
      label: 'Shifts & Holidays',
      icon: <CalendarCheck className="w-3.5 h-3.5" />,
    },
    { id: 'reports', label: 'Reports', icon: <BarChart3 className="w-3.5 h-3.5" /> },
  ];

  const hasRegisterFilters =
    Boolean(regSearch.trim()) ||
    Boolean(regStartDate) ||
    Boolean(regEndDate) ||
    regDepartmentId !== 'all' ||
    regStatus !== 'all' ||
    regEmployeeId !== 'all';

  return (
    <div className="space-y-6">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Module Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Attendance & Leave Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Daily check-in tracking, monthly calendar, leave approvals, shifts, and compliance reporting for{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {activeOrg?.name || 'your workspace'}
            </span>
            {permissions.scope === 'self' ? ' · Personal self-service scope' : ''}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void refreshWorkspace()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh
          </Button>
          {permissions.canApplyLeave && scopedData.employees.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setLeaveModalOpen(true)}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              Apply for Leave
            </Button>
          )}
          {permissions.canRecordAttendance && scopedData.employees.length > 0 && (
            <>
              <Button
                variant="primary"
                size="sm"
                onClick={() =>
                  setCheckModalState({
                    open: true,
                    mode: 'check_in',
                    employeeId: permissions.linkedEmployeeId,
                  })
                }
                leftIcon={<LogIn className="w-3.5 h-3.5" />}
              >
                Check In
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setCheckModalState({
                    open: true,
                    mode: 'check_out',
                    employeeId: permissions.linkedEmployeeId,
                  })
                }
                leftIcon={<LogOut className="w-3.5 h-3.5" />}
              >
                Check Out
              </Button>
            </>
          )}
        </div>
      </div>

      {permissions.scope === 'self' && !permissions.linkedEmployeeId && (
        <AlertBanner tone="info" title="No Employee Profile Linked">
          Your user account ({permissions.currentUserEmail}) is not linked to an employee profile in this workspace yet. Ask an Admin or HR Manager to match your work email in Employees & HR.
        </AlertBanner>
      )}

      {/* Navigation Tabs */}
      <Tabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as AttendanceTabId)}
        ariaLabel="Attendance and Leave workspace sections"
      />

      {/* TAB 1: OVERVIEW DASHBOARD */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-44">
                  <Input
                    label="Reference Date"
                    type="date"
                    mono
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value || todayIso)}
                  />
                </div>
                <div className="pt-5 flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  {(['today', 'week', 'month'] as OverviewPeriodFilter[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setOverviewPeriod(p)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                        overviewPeriod === p
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p === 'today' ? 'Today' : p === 'week' ? '7-Day Trend' : 'Month Window'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                {overviewMetrics.isSelectedDateHoliday && (
                  <StatusBadge tone="info">
                    Holiday: {overviewMetrics.selectedDateHolidayNames.join(', ')}
                  </StatusBadge>
                )}
                {!overviewMetrics.isSelectedDateHoliday && overviewMetrics.isSelectedDateWeeklyOff && (
                  <StatusBadge tone="neutral">Scheduled Weekly Off</StatusBadge>
                )}
                {selectedDate !== todayIso && (
                  <Button size="sm" variant="ghost" onClick={() => setSelectedDate(todayIso)}>
                    Jump to Today
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {/* 8 Real-Data KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              label="Total Workforce"
              value={overviewMetrics.totalWorkforce}
              subtext={
                permissions.scope === 'self'
                  ? 'Scoped to your employee profile'
                  : 'Active non-terminated employees'
              }
              icon={<Users className="w-4 h-4" />}
            />
            <KpiCard
              label={`Present (${formatAttDate(selectedDate)})`}
              value={overviewMetrics.presentToday}
              subtext={`${overviewMetrics.remoteToday} remote · ${overviewMetrics.halfDayToday} half day`}
              icon={<CheckCircle2 className="w-4 h-4" />}
            />
            <KpiCard
              label="Absent & Late Arrivals"
              value={`${overviewMetrics.absentToday} / ${overviewMetrics.lateArrivalsToday}`}
              subtext={`${overviewMetrics.explicitAbsentToday} marked absent · ${overviewMetrics.unmarkedToday} unmarked · ${overviewMetrics.lateArrivalsToday} late`}
              icon={<Clock className="w-4 h-4" />}
            />
            <KpiCard
              label="Attendance Rate"
              value={
                overviewMetrics.attendanceRate !== null
                  ? `${overviewMetrics.attendanceRate}%`
                  : 'N/A'
              }
              subtext={`${overviewMetrics.onLeaveToday} on approved leave`}
              icon={<BarChart3 className="w-4 h-4" />}
            />
            <KpiCard
              label="On Leave Today"
              value={overviewMetrics.onLeaveToday}
              subtext={`${overviewMetrics.approvedLeaveRequests} approved total`}
              icon={<Coffee className="w-4 h-4" />}
            />
            <KpiCard
              label="Pending Leave Requests"
              value={overviewMetrics.pendingLeaveRequests}
              subtext="Awaiting manager or HR review"
              icon={<CalendarIcon className="w-4 h-4" />}
            />
            <KpiCard
              label="Avg Working Hours"
              value={
                overviewMetrics.averageWorkingMinutes !== null
                  ? formatMinutesToHours(overviewMetrics.averageWorkingMinutes)
                  : 'No timed logs'
              }
              subtext={
                overviewPeriod === 'today'
                  ? 'Across selected date logs'
                  : `Across ${overviewPeriod} window`
              }
              icon={<Timer className="w-4 h-4" />}
            />
            <KpiCard
              label="Upcoming Holidays"
              value={overviewMetrics.upcomingHolidays.length}
              subtext={
                overviewMetrics.upcomingHolidays[0]
                  ? `Next: ${overviewMetrics.upcomingHolidays[0].name} (${formatAttDate(overviewMetrics.upcomingHolidays[0].date)})`
                  : 'No upcoming holidays listed'
              }
              icon={<CalendarCheck className="w-4 h-4" />}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Weekly / Monthly Attendance Trend */}
            <Card className="lg:col-span-2">
              <CardHeader
                title={
                  overviewPeriod === 'month'
                    ? '14-Day Attendance Trend'
                    : '7-Day Attendance Trend'
                }
                subtitle="Daily present, late, on-leave, and absent breakdown from workspace logs"
              />
              {overviewMetrics.dailyTrend.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No daily attendance data available.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {overviewMetrics.dailyTrend.map((day) => {
                    const rate = day.attendanceRate ?? 0;
                    return (
                      <div key={day.date} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                            <span className="font-mono">{day.label}</span>
                            {day.isHoliday && <StatusBadge tone="info">Holiday</StatusBadge>}
                            {!day.isHoliday && day.isWeeklyOff && (
                              <StatusBadge tone="neutral">Off</StatusBadge>
                            )}
                          </div>
                          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                            {day.present} present · {day.late} late · {day.onLeave} leave ·{' '}
                            {day.absent} absent ({rate}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-violet-600 dark:bg-violet-500 transition-all"
                            style={{ width: `${Math.min(100, Math.max(day.present > 0 ? 4 : 0, rate))}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Status Distribution */}
            <Card>
              <CardHeader
                title="Status Distribution"
                subtitle={`Recorded logs in ${overviewPeriod} window`}
              />
              {overviewMetrics.statusDistribution.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No attendance logs recorded in this window.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {overviewMetrics.statusDistribution.map((item) => (
                    <div
                      key={item.status}
                      className="flex items-center justify-between text-xs"
                    >
                      <StatusBadge tone={getAttendanceStatusTone(item.status)}>
                        {item.label}
                      </StatusBadge>
                      <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                        {item.count} ({item.pct}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Department Attendance Comparison */}
            <Card>
              <CardHeader
                title="Department Attendance Comparison"
                subtitle={`Workforce presence on ${formatAttDate(selectedDate)}`}
              />
              {overviewMetrics.departmentComparison.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No department workforce assigned.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.departmentComparison.map((dept) => (
                    <div key={dept.departmentId ?? dept.departmentName} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 dark:text-white">
                          {dept.departmentName}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          {dept.presentCount}/{dept.workforceCount} present (
                          {dept.attendanceRate ?? 0}%) · {dept.onLeaveCount} leave
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500"
                          style={{ width: `${Math.min(100, dept.attendanceRate ?? 0)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Pending Leave Queue */}
            <Card>
              <CardHeader
                title="Pending Leave Approval Queue"
                subtitle="Review requests or open full Leave Management"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab('leave')}>
                    View All ({pendingLeaveQueue.length})
                  </Button>
                }
              />
              {pendingLeaveQueue.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No pending leave requests right now.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {pendingLeaveQueue.slice(0, 5).map((leave) => {
                    const eligibility = canDecideLeaveApplication(
                      leave,
                      scopedData.employees,
                      permissions
                    );
                    return (
                      <div
                        key={leave.id}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedLeaveId(leave.id)}
                          className="text-left min-w-0 cursor-pointer hover:text-violet-600 dark:hover:text-violet-400"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {leave.employeeName} · {leave.leaveTypeName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {formatAttDate(leave.startDate)} → {formatAttDate(leave.endDate)} (
                            {leave.totalDays}d)
                          </div>
                        </button>
                        {eligibility.allowed ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setPendingLeaveDecision({
                                  leaveId: leave.id,
                                  decision: 'approved',
                                  employeeName: leave.employeeName,
                                })
                              }
                              leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setPendingLeaveDecision({
                                  leaveId: leave.id,
                                  decision: 'rejected',
                                  employeeName: leave.employeeName,
                                })
                              }
                              leftIcon={<XCircle className="w-3.5 h-3.5 text-red-600" />}
                            >
                              Reject
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedLeaveId(leave.id)}
                          >
                            Details
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Upcoming Holidays */}
            <Card>
              <CardHeader
                title="Upcoming Holidays"
                subtitle="Configured workspace holidays"
                actions={
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setActiveTab('shifts-holidays')}
                  >
                    Manage Calendar
                  </Button>
                }
              />
              {overviewMetrics.upcomingHolidays.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No upcoming holidays registered in this organization.
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {overviewMetrics.upcomingHolidays.map((h: any) => (
                    <div
                      key={h.id}
                      className="flex items-center justify-between text-xs py-2 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                    >
                      <div>
                        <div className="font-medium text-slate-900 dark:text-white">{h.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatAttDate(h.date)}
                        </div>
                      </div>
                      <StatusBadge tone={h.isOptional ? 'neutral' : 'info'}>
                        {h.isOptional ? 'Optional' : 'Public'}
                      </StatusBadge>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Recent Activity */}
            <Card>
              <CardHeader
                title="Recent Attendance Activity"
                subtitle="Latest check-ins, check-outs, and leave events"
              />
              {overviewMetrics.recentActivity.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No recent attendance activity logged yet.
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {overviewMetrics.recentActivity.map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 dark:text-white truncate">
                          {item.title}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {formatAttTimestamp(item.timestamp)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.subtitle}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: ATTENDANCE REGISTER & DAILY CHECK-IN DESK */}
      {activeTab === 'register' && (
        <div className="space-y-5">
          {/* Today's Live Check-In / Check-Out Desk */}
          {permissions.canRecordAttendance && todayRoster.length > 0 && (
            <Card>
              <CardHeader
                title={`Today's Live Check-In / Check-Out Roster (${formatAttDate(todayIso)})`}
                subtitle="Server-timestamped check-in and check-out with duplicate prevention"
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setCheckModalState({
                        open: true,
                        mode: 'check_in',
                        employeeId: permissions.linkedEmployeeId,
                      })
                    }
                    leftIcon={<LogIn className="w-3.5 h-3.5" />}
                  >
                    Custom Location Check-In
                  </Button>
                }
              />
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                      <th className="py-2.5 px-3">Employee</th>
                      <th className="py-2.5 px-3">Department</th>
                      <th className="py-2.5 px-3">Today Status</th>
                      <th className="py-2.5 px-3">Check-In</th>
                      <th className="py-2.5 px-3">Check-Out</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {todayRoster.map((row) => (
                      <tr
                        key={row.employee.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => setQuickEmployeeId(Number(row.employee.id))}
                            className="text-left hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
                          >
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {row.employee.fullName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {row.employee.employeeCode}
                            </div>
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {row.departmentName}
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusBadge tone={getAttendanceStatusTone(row.effectiveStatus)}>
                            {row.stateLabel}
                          </StatusBadge>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                          {formatAttTime(row.todayRecord?.checkIn)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                          {formatAttTime(row.todayRecord?.checkOut)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {row.canCheckIn ? (
                            <Button
                              size="sm"
                              variant="primary"
                              loading={submittingDecision}
                              onClick={() =>
                                void handleQuickRosterCheck(
                                  Number(row.employee.id),
                                  'check_in',
                                  row.employee.fullName
                                )
                              }
                              leftIcon={<LogIn className="w-3.5 h-3.5" />}
                            >
                              Check In
                            </Button>
                          ) : row.canCheckOut ? (
                            <Button
                              size="sm"
                              variant="danger"
                              loading={submittingDecision}
                              onClick={() =>
                                void handleQuickRosterCheck(
                                  Number(row.employee.id),
                                  'check_out',
                                  row.employee.fullName
                                )
                              }
                              leftIcon={<LogOut className="w-3.5 h-3.5" />}
                            >
                              Check Out
                            </Button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {row.hasCheckedOut ? 'Completed' : row.stateLabel}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* Register Filter Controls */}
          <Card>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <SearchInput
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  onClear={() => setRegSearch('')}
                  placeholder="Search employee, code, location, notes..."
                  aria-label="Search attendance register"
                />
              </div>
              <Input
                type="date"
                mono
                aria-label="Filter start date"
                value={regStartDate}
                onChange={(e) => setRegStartDate(e.target.value)}
              />
              <Input
                type="date"
                mono
                aria-label="Filter end date"
                value={regEndDate}
                onChange={(e) => setRegEndDate(e.target.value)}
              />
              <Select
                aria-label="Filter by department"
                value={regDepartmentId}
                onChange={(e) => setRegDepartmentId(e.target.value)}
              >
                <option value="all">All Departments</option>
                <option value="unassigned">Unassigned / General</option>
                {scopedData.departments.map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter by status"
                value={regStatus}
                onChange={(e) => setRegStatus(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="present">Present</option>
                <option value="remote">Remote</option>
                <option value="late">Late</option>
                <option value="half_day">Half Day</option>
                <option value="on_leave">On Leave</option>
                <option value="absent">Absent</option>
                <option value="holiday">Holiday</option>
              </Select>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                {permissions.scope === 'organization' && (
                  <div className="w-48">
                    <Select
                      aria-label="Filter by employee"
                      value={regEmployeeId}
                      onChange={(e) => setRegEmployeeId(e.target.value)}
                    >
                      <option value="all">All Employees</option>
                      {scopedData.employees.map((emp: any) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.fullName}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                <div className="w-44">
                  <Select
                    aria-label="Sort attendance records"
                    value={regSortKey}
                    onChange={(e) => setRegSortKey(e.target.value as AttendanceRegisterSortKey)}
                  >
                    <option value="date_desc">Date (Newest)</option>
                    <option value="date_asc">Date (Oldest)</option>
                    <option value="employee_asc">Employee (A–Z)</option>
                    <option value="checkin_desc">Check-In (Latest)</option>
                    <option value="hours_desc">Working Hours (High)</option>
                    <option value="late_desc">Late Minutes (High)</option>
                  </Select>
                </div>

                {hasRegisterFilters && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setRegSearch('');
                      setRegStartDate('');
                      setRegEndDate('');
                      setRegDepartmentId('all');
                      setRegStatus('all');
                      setRegEmployeeId('all');
                    }}
                  >
                    Reset Filters
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {filteredRegister.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleExportRegisterCsv}
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                  >
                    Export CSV
                  </Button>
                )}
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setRegViewMode('table')}
                    aria-label="Table view"
                    className={`p-1.5 rounded-md cursor-pointer ${
                      regViewMode === 'table'
                        ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRegViewMode('grid')}
                    aria-label="Card view"
                    className={`p-1.5 rounded-md cursor-pointer ${
                      regViewMode === 'grid'
                        ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {filteredRegister.length === 0 ? (
            <EmptyState
              icon={<Clock className="w-6 h-6" />}
              title="No attendance records found"
              description={
                enrichedRecords.length === 0
                  ? 'Daily check-in, check-out, and approved leave attendance records appear here.'
                  : 'No records match your current search or date/status filters.'
              }
            />
          ) : regViewMode === 'table' ? (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Department & Role</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Check-In / Out</th>
                    <th className="py-3 px-4">Hours</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Location / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {pagedRegister.map((rec) => (
                    <tr
                      key={rec.id}
                      onClick={() => setQuickEmployeeId(rec.employeeId)}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {rec.employeeName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {rec.employeeCode}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 dark:text-slate-200">
                          {rec.departmentName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {rec.designation}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">
                        {formatAttDate(rec.date)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {formatAttTime(rec.checkIn)} – {formatAttTime(rec.checkOut)}
                      </td>
                      <td className="py-3 px-4 tabular-nums font-medium text-slate-900 dark:text-white">
                        {rec.totalWorkingMinutes > 0
                          ? formatMinutesToHours(rec.totalWorkingMinutes)
                          : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge tone={getAttendanceStatusTone(rec.effectiveStatus)}>
                            {formatAttendanceStatusLabel(rec.effectiveStatus)}
                          </StatusBadge>
                          {rec.isLate && rec.lateMinutes > 0 && (
                            <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                              +{rec.lateMinutes}m late
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 max-w-[220px] truncate">
                        {rec.notes || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination
                currentPage={regPagination.currentPage}
                pageSize={regPagination.pageSize}
                totalItems={regPagination.totalItems}
                onPageChange={setRegPage}
              />
            </TableContainer>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {pagedRegister.map((rec) => (
                  <Card
                    key={rec.id}
                    onClick={() => setQuickEmployeeId(rec.employeeId)}
                    className="cursor-pointer hover:border-violet-500/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div>
                        <div className="font-semibold text-sm text-slate-900 dark:text-white">
                          {rec.employeeName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {rec.employeeCode} · {rec.departmentName}
                        </div>
                      </div>
                      <StatusBadge tone={getAttendanceStatusTone(rec.effectiveStatus)}>
                        {formatAttendanceStatusLabel(rec.effectiveStatus)}
                      </StatusBadge>
                    </div>
                    <div className="text-xs space-y-1 text-slate-600 dark:text-slate-300">
                      <div>Date: {formatAttDate(rec.date)}</div>
                      <div>
                        In/Out: {formatAttTime(rec.checkIn)} – {formatAttTime(rec.checkOut)}
                      </div>
                      <div>
                        Working Hours:{' '}
                        {rec.totalWorkingMinutes > 0
                          ? formatMinutesToHours(rec.totalWorkingMinutes)
                          : '—'}
                      </div>
                      {rec.notes && <div className="truncate text-slate-500">{rec.notes}</div>}
                    </div>
                  </Card>
                ))}
              </div>
              <Card padded={false}>
                <TablePagination
                  currentPage={regPagination.currentPage}
                  pageSize={regPagination.pageSize}
                  totalItems={regPagination.totalItems}
                  onPageChange={setRegPage}
                />
              </Card>
            </div>
          )}

          <AlertBanner tone="info" title="Attendance Recording Scope">
            Live check-in and check-out apply to today&apos;s shift via <code className="font-mono">/attendance/check-in</code> and <code className="font-mono">/attendance/check-out</code>. Backdated manual entries, inline status edits, and custom attendance notes await dedicated backend correction endpoints.
          </AlertBanner>
        </div>
      )}

      {/* TAB 3: MONTHLY ATTENDANCE CALENDAR */}
      {activeTab === 'calendar' && (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Previous month"
                  onClick={() => setCalendarMonth((m) => shiftMonthIso(m, -1))}
                  leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
                >
                  Prev
                </Button>
                <div className="min-w-[160px] text-center font-display text-sm font-bold text-slate-900 dark:text-white">
                  {formatMonthHeading(calendarMonth)}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Next month"
                  onClick={() => setCalendarMonth((m) => shiftMonthIso(m, 1))}
                  rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
                >
                  Next
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCalendarMonth(todayIso.slice(0, 7))}
                >
                  Current Month
                </Button>
              </div>

              {permissions.scope === 'organization' && (
                <div className="w-full sm:w-64">
                  <Select
                    aria-label="Select employee for calendar"
                    value={calendarEmployeeId}
                    onChange={(e) => setCalendarEmployeeId(e.target.value)}
                  >
                    <option value="all">All Employees (Org Summary)</option>
                    {scopedData.employees.map((emp: any) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.fullName} ({emp.employeeCode})
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2 text-[11px]">
              <StatusBadge tone="success">Present</StatusBadge>
              <StatusBadge tone="info">Remote / Holiday</StatusBadge>
              <StatusBadge tone="warning">Late / Half Day</StatusBadge>
              <StatusBadge tone="error">Absent</StatusBadge>
              <StatusBadge tone="neutral">Weekly Off</StatusBadge>
            </div>
          </Card>

          <Card padded={false} className="overflow-hidden">
            <div className="grid grid-cols-7 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
              {WEEKDAY_NAMES.map((day) => (
                <div
                  key={day}
                  className="py-2.5 px-2 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  {day}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-slate-200 dark:divide-slate-800">
              {calendarCells.map((cell) => {
                const totalDayMarks =
                  cell.presentCount +
                  cell.remoteCount +
                  cell.lateCount +
                  cell.halfDayCount +
                  cell.onLeaveCount +
                  cell.absentCount;
                return (
                  <button
                    key={cell.date}
                    type="button"
                    onClick={() => setSelectedCalendarCell(cell)}
                    className={`min-h-[84px] sm:min-h-[96px] p-2 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      cell.inMonth
                        ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        : 'bg-slate-50/60 dark:bg-slate-950/60 opacity-50'
                    } ${cell.isToday ? 'ring-1 ring-inset ring-violet-500' : ''}`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`text-xs font-mono font-semibold ${
                          cell.isToday
                            ? 'text-violet-600 dark:text-violet-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {cell.dayNumber}
                      </span>
                      {cell.holidays.length > 0 ? (
                        <span className="text-[10px] font-semibold text-violet-600 dark:text-violet-400 truncate max-w-[70px]">
                          Holiday
                        </span>
                      ) : cell.isWeeklyOff ? (
                        <span className="text-[10px] text-slate-400">Off</span>
                      ) : null}
                    </div>

                    <div className="space-y-0.5 text-[10px] tabular-nums">
                      {cell.holidays.length > 0 && (
                        <div className="truncate font-medium text-violet-600 dark:text-violet-400">
                          {cell.holidays[0].name}
                        </div>
                      )}
                      {totalDayMarks > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {cell.presentCount + cell.remoteCount > 0 && (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                              P:{cell.presentCount + cell.remoteCount}
                            </span>
                          )}
                          {cell.lateCount > 0 && (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              L:{cell.lateCount}
                            </span>
                          )}
                          {cell.onLeaveCount > 0 && (
                            <span className="text-sky-600 dark:text-sky-400 font-semibold">
                              Lv:{cell.onLeaveCount}
                            </span>
                          )}
                          {cell.absentCount > 0 && (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold">
                              A:{cell.absentCount}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          <Drawer
            isOpen={Boolean(selectedCalendarCell)}
            onClose={() => setSelectedCalendarCell(null)}
            ariaLabel={
              selectedCalendarCell
                ? `Attendance for ${selectedCalendarCell.date}`
                : 'Date details'
            }
            eyebrow="Calendar Date Breakdown"
            title={selectedCalendarCell ? formatAttDate(selectedCalendarCell.date) : ''}
            size="lg"
          >
            {selectedCalendarCell && (
              <div className="space-y-4">
                {selectedCalendarCell.holidays.length > 0 && (
                  <AlertBanner tone="info" title="Organization Holiday">
                    {selectedCalendarCell.holidays.map((h: any) => h.name).join(', ')}
                  </AlertBanner>
                )}
                {selectedCalendarCell.isWeeklyOff && selectedCalendarCell.holidays.length === 0 && (
                  <AlertBanner tone="info" title="Weekly Off Day">
                    Scheduled non-working day based on active organization shifts.
                  </AlertBanner>
                )}

                <Card>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
                    Attendance Logs ({selectedCalendarCell.records.length})
                  </div>
                  {selectedCalendarCell.records.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      No attendance logs recorded on {formatAttDate(selectedCalendarCell.date)}.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {selectedCalendarCell.records.map((rec) => (
                        <div
                          key={rec.id}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {rec.employeeName} ({rec.employeeCode})
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatAttTime(rec.checkIn)} – {formatAttTime(rec.checkOut)}
                              {rec.totalWorkingMinutes > 0
                                ? ` · ${formatMinutesToHours(rec.totalWorkingMinutes)}`
                                : ''}
                            </div>
                          </div>
                          <StatusBadge tone={getAttendanceStatusTone(rec.effectiveStatus)}>
                            {formatAttendanceStatusLabel(rec.effectiveStatus)}
                          </StatusBadge>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
                    Leaves Covering This Date (
                    {selectedCalendarCell.approvedLeaves.length +
                      selectedCalendarCell.pendingLeaves.length}
                    )
                  </div>
                  {selectedCalendarCell.approvedLeaves.length === 0 &&
                  selectedCalendarCell.pendingLeaves.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      No leave requests cover this date.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {[
                        ...selectedCalendarCell.approvedLeaves,
                        ...selectedCalendarCell.pendingLeaves,
                      ].map((l: any) => {
                        const emp = scopedData.employees.find(
                          (e: any) => Number(e?.id) === Number(l.employeeId)
                        );
                        return (
                          <div
                            key={l.id}
                            className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
                          >
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {emp?.fullName || `Employee #${l.employeeId}`}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {l.reason}
                              </div>
                            </div>
                            <StatusBadge tone={getLeaveStatusTone(l.status)}>
                              {l.status}
                            </StatusBadge>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>
              </div>
            )}
          </Drawer>
        </div>
      )}

      {/* TAB 4: LEAVE MANAGEMENT & APPROVALS */}
      {activeTab === 'leave' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 space-y-4">
              <Card>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <SearchInput
                      value={leaveSearch}
                      onChange={(e) => setLeaveSearch(e.target.value)}
                      onClear={() => setLeaveSearch('')}
                      placeholder="Search employee, leave type, reason..."
                      aria-label="Search leave applications"
                    />
                  </div>
                  <Select
                    aria-label="Filter leave by status"
                    value={leaveStatusFilter}
                    onChange={(e) => setLeaveStatusFilter(e.target.value as LeaveStatusFilter)}
                  >
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="cancelled">Cancelled</option>
                  </Select>
                  <Select
                    aria-label="Filter leave by type"
                    value={leaveTypeFilter}
                    onChange={(e) => setLeaveTypeFilter(e.target.value)}
                  >
                    <option value="all">All Leave Types</option>
                    {scopedData.leaveTypes.map((lt: any) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {permissions.scope === 'organization' && (
                      <div className="w-44">
                        <Select
                          aria-label="Filter leave by employee"
                          value={leaveEmployeeFilter}
                          onChange={(e) => setLeaveEmployeeFilter(e.target.value)}
                        >
                          <option value="all">All Employees</option>
                          {scopedData.employees.map((e: any) => (
                            <option key={e.id} value={e.id}>
                              {e.fullName}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                    <div className="w-36">
                      <Input
                        type="date"
                        mono
                        aria-label="Leave from date"
                        value={leaveStartDate}
                        onChange={(e) => setLeaveStartDate(e.target.value)}
                      />
                    </div>
                    <div className="w-36">
                      <Input
                        type="date"
                        mono
                        aria-label="Leave to date"
                        value={leaveEndDate}
                        onChange={(e) => setLeaveEndDate(e.target.value)}
                      />
                    </div>
                  </div>

                  {permissions.canApplyLeave && scopedData.employees.length > 0 && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => setLeaveModalOpen(true)}
                      leftIcon={<Plus className="w-3.5 h-3.5" />}
                    >
                      Apply for Leave
                    </Button>
                  )}
                </div>
              </Card>

              {filteredLeaves.length === 0 ? (
                <EmptyState
                  icon={<Coffee className="w-6 h-6" />}
                  title="No leave applications found"
                  description="Leave requests submitted by employees appear here with approval status and audit history."
                  action={
                    permissions.canApplyLeave && scopedData.employees.length > 0 ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => setLeaveModalOpen(true)}
                        leftIcon={<Plus className="w-3.5 h-3.5" />}
                      >
                        Apply for Leave
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <TableContainer>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                        <th className="py-3 px-4">Employee</th>
                        <th className="py-3 px-4">Type & Dates</th>
                        <th className="py-3 px-4">Days</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {pagedLeaves.map((leave) => {
                        const eligibility = canDecideLeaveApplication(
                          leave,
                          scopedData.employees,
                          permissions
                        );
                        return (
                          <tr
                            key={leave.id}
                            onClick={() => setSelectedLeaveId(leave.id)}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {leave.employeeName}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {leave.employeeCode} · {leave.departmentName}
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {leave.leaveTypeName}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatAttDate(leave.startDate)} → {formatAttDate(leave.endDate)}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-semibold tabular-nums text-slate-900 dark:text-white">
                              {leave.totalDays}d
                            </td>
                            <td className="py-3 px-4">
                              <StatusBadge tone={getLeaveStatusTone(leave.status)}>
                                {leave.status}
                              </StatusBadge>
                            </td>
                            <td
                              className="py-3 px-4 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                {eligibility.allowed && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={() =>
                                        setPendingLeaveDecision({
                                          leaveId: leave.id,
                                          decision: 'approved',
                                          employeeName: leave.employeeName,
                                        })
                                      }
                                    >
                                      Approve
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setSelectedLeaveId(leave.id)}
                                    >
                                      Reject
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setSelectedLeaveId(leave.id)}
                                  leftIcon={<Eye className="w-3.5 h-3.5" />}
                                >
                                  View
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <TablePagination
                    currentPage={leavePagination.currentPage}
                    pageSize={leavePagination.pageSize}
                    totalItems={leavePagination.totalItems}
                    onPageChange={setLeavePage}
                  />
                </TableContainer>
              )}
            </div>

            {/* Leave Types & Annual Allowance Panel */}
            <div className="space-y-4">
              <Card>
                <CardHeader
                  title="Leave Types & Allowances"
                  subtitle={
                    entitlementEmpId === 'all'
                      ? 'Annual limits configured per type; select an employee for personal balance'
                      : 'Individual used and remaining days against annual limit'
                  }
                />
                {permissions.scope === 'organization' && scopedData.employees.length > 0 && (
                  <div className="mt-3">
                    <Select
                      aria-label="Inspect leave balance for employee"
                      value={entitlementEmpId}
                      onChange={(e) => setEntitlementEmpId(e.target.value)}
                    >
                      <option value="all">Organization Overview (Select employee for balance)</option>
                      {scopedData.employees.map((e: any) => (
                        <option key={e.id} value={e.id}>
                          {e.fullName} ({e.employeeCode})
                        </option>
                      ))}
                    </Select>
                  </div>
                )}

                {leaveEntitlements.length === 0 ? (
                  <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                    No leave types configured yet.
                  </div>
                ) : (
                  <div className="mt-4 space-y-3">
                    {leaveEntitlements.map((item) => (
                      <div
                        key={item.leaveTypeId}
                        className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {item.name}
                          </span>
                          <StatusBadge tone={item.isPaid ? 'success' : 'neutral'}>
                            {item.isPaid ? 'Paid' : 'Unpaid'}
                          </StatusBadge>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Annual Limit: <strong className="text-slate-800 dark:text-slate-200">{item.annualLimit}d</strong>
                          {' · '}Used: <strong className="text-slate-800 dark:text-slate-200">{item.approvedDaysUsed}d</strong>
                          {item.remainingDays !== null
                            ? ` · Remaining: ${item.remainingDays}d`
                            : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-4 text-[11px] text-slate-500 dark:text-slate-400">
                  Carry-forward accruals and opening leave ledger adjustments are not stored in the current database schema; balances reflect approved days against <code className="font-mono">annualLimit</code>.
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SHIFTS, HOLIDAYS & LEAVE TYPES */}
      {activeTab === 'shifts-holidays' && (
        <div className="space-y-6">
          {/* Shifts */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Work Shifts & Weekly Off Schedules ({shiftSummaries.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Working days: {orgWorkingDays.join(', ')} · Weekly offs:{' '}
                  {orgWeeklyOffDays.length > 0 ? orgWeeklyOffDays.join(', ') : 'None configured'}
                </p>
              </div>
              {permissions.canConfigureAttendance && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setConfigModalEntity('shift')}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Create Shift
                </Button>
              )}
            </div>

            {shiftSummaries.length === 0 ? (
              <EmptyState
                icon={<Clock className="w-6 h-6" />}
                title="No custom shifts configured"
                description="Create organization shifts to track start/end hours, late grace periods, and weekly off days."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {shiftSummaries.map((shift) => (
                  <Card key={shift.id}>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {shift.name}
                      </h3>
                      <StatusBadge tone="info">
                        {shift.gracePeriodMinutes}m grace
                      </StatusBadge>
                    </div>
                    <div className="text-sm font-mono font-semibold text-violet-600 dark:text-violet-400 mb-3">
                      {shift.startTime} – {shift.endTime}
                    </div>
                    <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-3">
                      <div>Working Days: {shift.workDays.join(', ')}</div>
                      <div>
                        Weekly Offs:{' '}
                        {shift.weeklyOffDays.length > 0
                          ? shift.weeklyOffDays.join(', ')
                          : 'None'}
                      </div>
                      <div>Employees Assigned: {shift.assignedEmployeesCount}</div>
                      <div>Attendance Logs Linked: {shift.assignedAttendanceLogs}</div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>

          {/* Holidays */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Holiday Calendar ({sortedHolidays.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Explicitly registered workspace holidays (excluded from absent counts).
                </p>
              </div>
              {permissions.canConfigureAttendance && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setConfigModalEntity('holiday')}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Holiday
                </Button>
              )}
            </div>

            {sortedHolidays.length === 0 ? (
              <EmptyState
                icon={<CalendarIcon className="w-6 h-6" />}
                title="No holidays registered"
                description="Add public or optional organization holidays to reflect accurately in calendar and attendance calculations."
              />
            ) : (
              <TableContainer>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-3 px-4">Holiday Name</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Classification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {sortedHolidays.map((h: any) => (
                      <tr key={h.id}>
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          {h.name}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                          {formatAttDate(h.date)}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={h.isOptional ? 'neutral' : 'info'}>
                            {h.isOptional ? 'Optional / Floating' : 'Official Holiday'}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
            )}
          </div>

          {/* Leave Types */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Leave Types ({scopedData.leaveTypes.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Organization leave categories available during leave applications.
                </p>
              </div>
              {permissions.canConfigureAttendance && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setConfigModalEntity('leave_type')}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Leave Type
                </Button>
              )}
            </div>

            {scopedData.leaveTypes.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {scopedData.leaveTypes.map((lt: any) => (
                  <Card key={lt.id}>
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {lt.name}
                      </h3>
                      <StatusBadge tone={lt.isPaid ? 'success' : 'neutral'}>
                        {lt.isPaid ? 'Paid' : 'Unpaid'}
                      </StatusBadge>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      Annual Limit: {lt.annualLimit} days/year
                    </div>
                    {lt.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                        {lt.description}
                      </p>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </div>

          <AlertBanner tone="info" title="Configuration Endpoints Scope">
            Creating shifts, holidays, and leave types is live via <code className="font-mono">POST /records</code>. Editing or deleting existing shifts, holidays, or leave types awaits dedicated backend update/delete endpoints.
          </AlertBanner>
        </div>
      )}

      {/* TAB 6: REPORTS & CSV EXPORT */}
      {activeTab === 'reports' && (
        <div className="space-y-5">
          <Card>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
                <Input
                  label="From Date"
                  type="date"
                  mono
                  value={reportStartDate}
                  onChange={(e) => setReportStartDate(e.target.value)}
                />
                <Input
                  label="To Date"
                  type="date"
                  mono
                  value={reportEndDate}
                  onChange={(e) => setReportEndDate(e.target.value)}
                />
                <Select
                  label="Department"
                  value={reportDeptId}
                  onChange={(e) => setReportDeptId(e.target.value)}
                >
                  <option value="all">All Departments</option>
                  <option value="unassigned">Unassigned / General</option>
                  {scopedData.departments.map((d: any) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>

              <Button
                size="sm"
                variant="primary"
                onClick={handleExportReportCsv}
                leftIcon={<Download className="w-3.5 h-3.5" />}
              >
                Export Current Report CSV
              </Button>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
              {(
                [
                  { id: 'employees', label: 'Employee-wise Attendance' },
                  { id: 'departments', label: 'Department-wise Summary' },
                  { id: 'late', label: 'Late Arrival Report' },
                  { id: 'leave', label: 'Leave Summary Report' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setReportView(item.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                    reportView === item.id
                      ? 'bg-violet-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </Card>

          {reportView === 'employees' && (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4 text-right">Logs</th>
                    <th className="py-3 px-4 text-right">Present</th>
                    <th className="py-3 px-4 text-right">Late</th>
                    <th className="py-3 px-4 text-right">Leave</th>
                    <th className="py-3 px-4 text-right">Total Hours</th>
                    <th className="py-3 px-4 text-right">Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {reportScopedData.empSummaries.map((row) => (
                    <tr
                      key={row.employeeId}
                      onClick={() => setQuickEmployeeId(row.employeeId)}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {row.employeeName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {row.employeeCode}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {row.departmentName}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">{row.daysLogged}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                        {row.presentDays + row.remoteDays + row.halfDays}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-amber-600 dark:text-amber-400">
                        {row.lateDays}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">{row.onLeaveDays}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-medium">
                        {formatMinutesToHours(row.totalWorkingMinutes)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold">
                        {row.attendanceRate !== null ? `${row.attendanceRate}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
          )}

          {reportView === 'departments' && (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4 text-right">Workforce</th>
                    <th className="py-3 px-4 text-right">Present</th>
                    <th className="py-3 px-4 text-right">Late</th>
                    <th className="py-3 px-4 text-right">On Leave</th>
                    <th className="py-3 px-4 text-right">Avg Hours</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {reportScopedData.deptMetrics.map((dept) => (
                    <tr key={dept.departmentId ?? dept.departmentName}>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        {dept.departmentName}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">{dept.workforceCount}</td>
                      <td className="py-3 px-4 text-right tabular-nums">{dept.presentCount}</td>
                      <td className="py-3 px-4 text-right tabular-nums">{dept.lateCount}</td>
                      <td className="py-3 px-4 text-right tabular-nums">{dept.onLeaveCount}</td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        {dept.avgWorkingMinutes !== null
                          ? formatMinutesToHours(dept.avgWorkingMinutes)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
          )}

          {reportView === 'late' && (
            reportScopedData.lateRecords.length === 0 ? (
              <EmptyState
                icon={<Clock className="w-6 h-6" />}
                title="No late arrivals in selected range"
                description="Records with lateMinutes > 0 or explicit late status appear here."
              />
            ) : (
              <TableContainer>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Check-In</th>
                      <th className="py-3 px-4 text-right">Late Minutes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {reportScopedData.lateRecords.map((rec) => (
                      <tr key={rec.id}>
                        <td className="py-3 px-4 font-mono">{formatAttDate(rec.date)}</td>
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          {rec.employeeName} ({rec.employeeCode})
                        </td>
                        <td className="py-3 px-4">{rec.departmentName}</td>
                        <td className="py-3 px-4 font-mono">{formatAttTime(rec.checkIn)}</td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                          +{rec.lateMinutes}m
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
            )
          )}

          {reportView === 'leave' && (
            reportScopedData.periodLeaves.length === 0 ? (
              <EmptyState
                icon={<Coffee className="w-6 h-6" />}
                title="No leave applications in selected range"
                description="Adjust date range or department filters to view leave summary records."
              />
            ) : (
              <TableContainer>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Leave Type</th>
                      <th className="py-3 px-4">Period</th>
                      <th className="py-3 px-4 text-right">Days</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Reviewer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {reportScopedData.periodLeaves.map((l) => (
                      <tr key={l.id}>
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          {l.employeeName} ({l.employeeCode})
                        </td>
                        <td className="py-3 px-4">{l.leaveTypeName}</td>
                        <td className="py-3 px-4 font-mono">
                          {l.startDate} → {l.endDate}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">{l.totalDays}</td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getLeaveStatusTone(l.status)}>{l.status}</StatusBadge>
                        </td>
                        <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                          {l.approvedByEmail || 'Pending'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
            )
          )}
        </div>
      )}

      {/* Modals & Drawers */}
      <CheckInActionModal
        isOpen={checkModalState.open}
        mode={checkModalState.mode}
        initialEmployeeId={checkModalState.employeeId}
        roster={todayRoster}
        permissions={permissions}
        activeOrgId={activeOrgId}
        apiRequest={apiRequest}
        onClose={() => setCheckModalState((prev) => ({ ...prev, open: false }))}
        onSuccess={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <LeaveApplicationModal
        isOpen={leaveModalOpen}
        onClose={() => setLeaveModalOpen(false)}
        employees={scopedData.employees}
        leaveTypes={scopedData.leaveTypes}
        leaveApplications={scopedData.leaveApplications}
        shifts={scopedData.shifts}
        permissions={permissions}
        activeOrgId={activeOrgId}
        orgTimezone={orgTimezone}
        apiRequest={apiRequest}
        onSubmitted={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <LeaveDetailDrawer
        leave={selectedLeave}
        leaveTypes={scopedData.leaveTypes}
        leaveApplications={scopedData.leaveApplications}
        employees={scopedData.employees}
        permissions={permissions}
        submittingDecision={submittingDecision}
        onClose={() => setSelectedLeaveId(null)}
        onDecideLeave={handleDecideLeave}
        onCancelLeave={
          permissions.canDecideLeave || permissions.canApplyLeave
            ? handleCancelLeave
            : undefined
        }
        onOpenEmployeeStats={(empId) => {
          setSelectedLeaveId(null);
          setQuickEmployeeId(empId);
        }}
      />

      {configModalEntity && (
        <AttendanceConfigModal
          isOpen={Boolean(configModalEntity)}
          entityType={configModalEntity}
          permissions={permissions}
          activeOrgId={activeOrgId}
          apiRequest={apiRequest}
          onClose={() => setConfigModalEntity(null)}
          onCreated={(msg) => setToast({ tone: 'success', message: msg })}
        />
      )}

      <EmployeeAttendanceQuickDrawer
        employee={quickEmployee}
        departmentName={
          quickEmployee?.departmentId
            ? departmentNameMap.get(Number(quickEmployee.departmentId)) || 'General'
            : 'General'
        }
        records={enrichedRecords}
        leaves={enrichedLeaves}
        leaveTypes={scopedData.leaveTypes}
        permissions={permissions}
        onClose={() => setQuickEmployeeId(null)}
        onNavigateModule={(modId: ModuleId) => setActiveModule(modId)}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingLeaveDecision)}
        title={
          pendingLeaveDecision?.decision === 'approved'
            ? 'Approve Leave Request'
            : 'Reject Leave Request'
        }
        description={
          pendingLeaveDecision
            ? `Are you sure you want to mark ${pendingLeaveDecision.employeeName}'s leave request as ${pendingLeaveDecision.decision}?`
            : ''
        }
        confirmLabel={
          pendingLeaveDecision?.decision === 'approved' ? 'Approve Leave' : 'Reject Leave'
        }
        danger={pendingLeaveDecision?.decision === 'rejected'}
        loading={submittingDecision}
        onClose={() => setPendingLeaveDecision(null)}
        onConfirm={() => {
          if (!pendingLeaveDecision) return;
          void handleDecideLeave(
            pendingLeaveDecision.leaveId,
            pendingLeaveDecision.decision
          );
        }}
      />
    </div>
  );
};
