import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';
import { parseRecordTimestamp } from './dashboardAnalytics.ts';

export type AttendanceTabId =
  | 'overview'
  | 'register'
  | 'calendar'
  | 'leave'
  | 'shifts-holidays'
  | 'reports';

export type OverviewPeriodFilter = 'today' | 'week' | 'month';

export type AttendanceStatusId =
  | 'present'
  | 'remote'
  | 'late'
  | 'half_day'
  | 'on_leave'
  | 'absent'
  | 'holiday'
  | 'weekly_off';

export type AttendanceRegisterSortKey =
  | 'date_desc'
  | 'date_asc'
  | 'employee_asc'
  | 'checkin_desc'
  | 'hours_desc'
  | 'late_desc';

export type LeaveStatusFilter = 'all' | 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface AttendancePermissions {
  canView: boolean;
  canRecordAttendance: boolean;
  canApplyLeave: boolean;
  canDecideLeave: boolean;
  canConfigureAttendance: boolean;
  canViewHrProfiles: boolean;
  canViewAllEmployees: boolean;
  scope: 'organization' | 'self';
  linkedEmployeeId: number | null;
  linkedEmployee: any | null;
  currentUserEmail: string;
  isManagementRole: boolean;
}

export interface ScopedAttendanceData {
  employees: any[];
  departments: any[];
  attendance: any[];
  attendanceBreaks: any[];
  leaveApplications: any[];
  leaveTypes: any[];
  shifts: any[];
  holidays: any[];
  auditLogs: any[];
}

export interface AttendanceTrendPoint {
  date: string;
  label: string;
  present: number;
  late: number;
  onLeave: number;
  absent: number;
  isHoliday: boolean;
  isWeeklyOff: boolean;
  attendanceRate: number | null;
}

export interface DepartmentAttendanceStat {
  departmentId: number | null;
  departmentName: string;
  workforceCount: number;
  presentCount: number;
  lateCount: number;
  onLeaveCount: number;
  absentCount: number;
  attendanceRate: number | null;
  avgWorkingMinutes: number | null;
}

export interface AttendanceActivityItem {
  id: string;
  timestamp: string | null;
  title: string;
  subtitle: string;
  category: 'check_in' | 'check_out' | 'leave' | 'config';
}

export interface AttendanceOverviewMetrics {
  selectedDate: string;
  period: OverviewPeriodFilter;
  totalWorkforce: number;
  presentToday: number;
  remoteToday: number;
  halfDayToday: number;
  absentToday: number;
  explicitAbsentToday: number;
  unmarkedToday: number;
  lateArrivalsToday: number;
  onLeaveToday: number;
  attendanceRate: number | null;
  pendingLeaveRequests: number;
  approvedLeaveRequests: number;
  averageWorkingMinutes: number | null;
  isSelectedDateHoliday: boolean;
  selectedDateHolidayNames: string[];
  isSelectedDateWeeklyOff: boolean;
  statusDistribution: Array<{
    status: AttendanceStatusId;
    label: string;
    count: number;
    pct: number;
  }>;
  dailyTrend: AttendanceTrendPoint[];
  departmentComparison: DepartmentAttendanceStat[];
  upcomingHolidays: any[];
  recentActivity: AttendanceActivityItem[];
}

export interface EnrichedAttendanceRecord {
  id: number;
  employeeId: number;
  employeeName: string;
  employeeCode: string;
  departmentId: number | null;
  departmentName: string;
  designation: string;
  shiftId: number | null;
  shiftName: string | null;
  date: string;
  rawStatus: string;
  effectiveStatus: AttendanceStatusId;
  isLate: boolean;
  checkIn: string | null;
  checkOut: string | null;
  checkInLoc: string | null;
  checkOutLoc: string | null;
  totalWorkingMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  earlyExitMinutes: number;
  isCorrection: boolean;
  notes: string | null;
}

export interface AttendanceRegisterFilterState {
  search: string;
  startDate: string;
  endDate: string;
  departmentId: string;
  status: string;
  employeeId: string;
  sortKey: AttendanceRegisterSortKey;
}

export interface DailyRosterRow {
  employee: any;
  departmentName: string;
  todayRecord: EnrichedAttendanceRecord | null;
  approvedLeaveToday: any | null;
  holidayToday: any | null;
  hasCheckedIn: boolean;
  hasCheckedOut: boolean;
  canCheckIn: boolean;
  canCheckOut: boolean;
  stateLabel: string;
  effectiveStatus: AttendanceStatusId | 'not_marked';
}

export interface CalendarDayCell {
  date: string;
  dayNumber: number;
  inMonth: boolean;
  isToday: boolean;
  isWeeklyOff: boolean;
  holidays: any[];
  presentCount: number;
  remoteCount: number;
  lateCount: number;
  halfDayCount: number;
  onLeaveCount: number;
  absentCount: number;
  records: EnrichedAttendanceRecord[];
  approvedLeaves: any[];
  pendingLeaves: any[];
  primaryStatus: AttendanceStatusId | 'unmarked';
}

export interface EnrichedLeaveApplication {
  id: number;
  employeeId: number;
  employeeName: string;
  employeeCode: string;
  employeeEmail: string | null;
  departmentId: number | null;
  departmentName: string;
  designation: string;
  leaveTypeId: number;
  leaveTypeName: string;
  isPaid: boolean;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
  status: string;
  approvedByEmail: string | null;
  rejectionReason: string | null;
  appliedAt: string | null;
}

export interface LeaveEntitlementSummary {
  leaveTypeId: number;
  name: string;
  description: string | null;
  annualLimit: number;
  isPaid: boolean;
  approvedDaysUsed: number;
  pendingDaysRequested: number;
  remainingDays: number | null; // Only computed accurately when scoped to a single employee
  approvedApplicationsCount: number;
}

export interface ShiftSummary {
  id: number;
  name: string;
  startTime: string;
  endTime: string;
  gracePeriodMinutes: number;
  workDays: string[];
  weeklyOffDays: string[];
  assignedAttendanceLogs: number;
  assignedEmployeesCount: number;
  createdAt: string | null;
}

export interface EmployeeAttendanceSummaryRow {
  employeeId: number;
  employeeName: string;
  employeeCode: string;
  departmentName: string;
  designation: string;
  daysLogged: number;
  presentDays: number;
  remoteDays: number;
  halfDays: number;
  lateDays: number;
  onLeaveDays: number;
  absentDays: number;
  totalWorkingMinutes: number;
  avgWorkingMinutes: number | null;
  attendanceRate: number | null;
}

export interface LeaveApplicationDraftInput {
  employeeId: string | number;
  leaveTypeId?: string | number | null;
  startDate: string;
  endDate: string;
  totalDays?: string | number;
  reason: string;
}

export interface ShiftDraftInput {
  name: string;
  startTime: string;
  endTime: string;
  gracePeriodMinutes: string | number;
  workDays: string[];
}

export interface HolidayDraftInput {
  name: string;
  date: string;
  isOptional: boolean;
}

export interface LeaveTypeDraftInput {
  name: string;
  description?: string;
  annualLimit: string | number;
  isPaid: boolean;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function resolveModuleRow(
  permsList: readonly any[],
  effectiveRole: RoleType,
  moduleKey: string,
  isSuperAdmin: boolean
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  if (isSuperAdmin) {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }
  if (!Array.isArray(permsList) || permsList.length === 0) {
    const isOwner = effectiveRole === 'owner';
    return { canView: isOwner, canCreate: isOwner, canEdit: isOwner, canDelete: isOwner };
  }
  const row = permsList.find(
    (p: any) =>
      p &&
      typeof p === 'object' &&
      p.role === effectiveRole &&
      p.moduleKey === moduleKey
  );
  if (!row || typeof row.canView !== 'boolean') {
    const isOwner = effectiveRole === 'owner';
    return { canView: isOwner, canCreate: isOwner, canEdit: isOwner, canDelete: isOwner };
  }
  return {
    canView: row.canView === true,
    canCreate: row.canCreate === true,
    canEdit: row.canEdit === true,
    canDelete: row.canDelete === true,
  };
}

/**
 * Resolves strict, fail-closed permissions for Attendance & Leave Management.
 * Mirrors server routes:
 * - check-in / check-out / leave-applications / records(attendance): `attendance:create`
 * - leave decision: `employees-hr:edit` (per server.ts line 2390)
 * - non-management `employee` role without `employees-hr:view` is scoped to self record only.
 */
export function resolveAttendancePermissions(
  bundle: Pick<WorkspaceBundle, 'permissions' | 'employees'> | null | undefined,
  effectiveRole: RoleType,
  userProfile?: { id?: number | null; email?: string | null; isSuperAdmin?: boolean } | null,
  options?: { isSuperAdmin?: boolean }
): AttendancePermissions {
  const isSuperAdmin = Boolean(options?.isSuperAdmin ?? userProfile?.isSuperAdmin);
  const permsList = Array.isArray(bundle?.permissions) ? bundle!.permissions : [];
  const employees = Array.isArray(bundle?.employees) ? bundle!.employees : [];

  const attRow = resolveModuleRow(permsList, effectiveRole, 'attendance', isSuperAdmin);
  const hrRow = resolveModuleRow(permsList, effectiveRole, 'employees-hr', isSuperAdmin);

  const isManagementRole =
    isSuperAdmin ||
    effectiveRole === 'owner' ||
    effectiveRole === 'admin' ||
    effectiveRole === 'manager';

  const currentUserEmail = String(userProfile?.email || '').trim().toLowerCase();
  const currentUserId = userProfile?.id ? Number(userProfile.id) : null;

  const linkedEmployee =
    employees.find((emp: any) => {
      if (!emp) return false;
      if (currentUserId && Number(emp.userId) === currentUserId) return true;
      if (currentUserEmail && String(emp.email || '').trim().toLowerCase() === currentUserEmail) {
        return true;
      }
      return false;
    }) || null;

  const canViewAllEmployees = attRow.canView && (isManagementRole || hrRow.canView);

  return {
    canView: attRow.canView,
    canRecordAttendance: attRow.canView && attRow.canCreate,
    canApplyLeave: attRow.canView && attRow.canCreate,
    // Backend leave decision explicitly checks verifyTenantAccess(..., 'employees-hr', 'edit')
    canDecideLeave: attRow.canView && hrRow.canEdit && isManagementRole,
    // Creating shifts/holidays/leave_types via POST /records checks moduleKey 'attendance:create'
    canConfigureAttendance: attRow.canView && attRow.canCreate && isManagementRole,
    canViewHrProfiles: hrRow.canView,
    canViewAllEmployees,
    scope: canViewAllEmployees ? 'organization' : 'self',
    linkedEmployeeId: linkedEmployee?.id ? Number(linkedEmployee.id) : null,
    linkedEmployee,
    currentUserEmail,
    isManagementRole,
  };
}

/**
 * Prevents cross-employee exposure when a non-management user (`employee` role without `employees-hr:view`)
 * opens Attendance & Leave Management.
 */
export function scopeAttendanceData(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  permissions: AttendancePermissions
): ScopedAttendanceData {
  const rawEmployees = Array.isArray(bundle?.employees) ? bundle!.employees : [];
  const rawDepartments = Array.isArray(bundle?.departments) ? bundle!.departments : [];
  const rawAttendance = Array.isArray(bundle?.attendance) ? bundle!.attendance : [];
  const rawBreaks = Array.isArray(bundle?.attendanceBreaks) ? bundle!.attendanceBreaks : [];
  const rawLeaves = Array.isArray(bundle?.leaveApplications) ? bundle!.leaveApplications : [];
  const rawLeaveTypes = Array.isArray(bundle?.leaveTypes) ? bundle!.leaveTypes : [];
  const rawShifts = Array.isArray(bundle?.shifts) ? bundle!.shifts : [];
  const rawHolidays = Array.isArray(bundle?.holidays) ? bundle!.holidays : [];
  const rawAuditLogs = Array.isArray(bundle?.auditLogs) ? bundle!.auditLogs : [];

  if (!permissions.canView) {
    return {
      employees: [],
      departments: [],
      attendance: [],
      attendanceBreaks: [],
      leaveApplications: [],
      leaveTypes: [],
      shifts: [],
      holidays: [],
      auditLogs: [],
    };
  }

  if (permissions.scope === 'organization') {
    return {
      employees: rawEmployees,
      departments: rawDepartments,
      attendance: rawAttendance,
      attendanceBreaks: rawBreaks,
      leaveApplications: rawLeaves,
      leaveTypes: rawLeaveTypes,
      shifts: rawShifts,
      holidays: rawHolidays,
      auditLogs: rawAuditLogs,
    };
  }

  // Self-scoped mode
  const selfId = permissions.linkedEmployeeId;
  const selfEmployees = selfId
    ? rawEmployees.filter((e: any) => Number(e?.id) === selfId)
    : [];
  const selfAttendance = selfId
    ? rawAttendance.filter((a: any) => Number(a?.employeeId) === selfId)
    : [];
  const selfAttIds = new Set(selfAttendance.map((a: any) => Number(a?.id)));
  const selfBreaks = rawBreaks.filter((b: any) => selfAttIds.has(Number(b?.attendanceId)));
  const selfLeaves = selfId
    ? rawLeaves.filter((l: any) => Number(l?.employeeId) === selfId)
    : [];
  const selfAudit = selfId
    ? rawAuditLogs.filter((log: any) => {
        const entityType = String(log?.entityType || '').toLowerCase();
        if (!['attendance', 'leave_application'].includes(entityType)) return false;
        let metaEmpId: number | null = null;
        try {
          const parsed =
            typeof log?.metadataJson === 'string'
              ? JSON.parse(log.metadataJson)
              : log?.metadataJson;
          metaEmpId = parsed?.employeeId ? Number(parsed.employeeId) : null;
        } catch {
          metaEmpId = null;
        }
        return metaEmpId === selfId;
      })
    : [];

  return {
    employees: selfEmployees,
    departments: rawDepartments,
    attendance: selfAttendance,
    attendanceBreaks: selfBreaks,
    leaveApplications: selfLeaves,
    leaveTypes: rawLeaveTypes,
    shifts: rawShifts,
    holidays: rawHolidays,
    auditLogs: selfAudit,
  };
}

/**
 * Checks whether the current user is permitted to approve or reject a specific leave application.
 * Never allows self-approval unless explicitly allowed (default strict rule: block self-approval).
 */
export function canDecideLeaveApplication(
  leaveApp: { employeeId?: number | null; status?: string | null },
  employees: readonly any[],
  permissions: AttendancePermissions
): { allowed: boolean; reason?: string } {
  if (!permissions.canDecideLeave) {
    return {
      allowed: false,
      reason: 'Requires management role and employees-hr:edit permission.',
    };
  }
  const status = String(leaveApp?.status || '').toLowerCase();
  if (status !== 'pending') {
    return { allowed: false, reason: `Application is already ${status}.` };
  }
  const targetEmpId = Number(leaveApp?.employeeId);
  if (permissions.linkedEmployeeId && targetEmpId === permissions.linkedEmployeeId) {
    return {
      allowed: false,
      reason: 'Self-approval is disabled: another authorized manager or owner must decide your leave.',
    };
  }
  const emp = (Array.isArray(employees) ? employees : []).find(
    (e: any) => Number(e?.id) === targetEmpId
  );
  if (
    emp?.email &&
    permissions.currentUserEmail &&
    String(emp.email).trim().toLowerCase() === permissions.currentUserEmail
  ) {
    return {
      allowed: false,
      reason: 'Self-approval is disabled: another authorized manager or owner must decide your leave.',
    };
  }
  return { allowed: true };
}

export function normalizeAttDateIso(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : '';
  }
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const candidate = str.slice(0, 10);
    return isValidCalendarDate(candidate) ? candidate : '';
  }
  const ts = parseRecordTimestamp(str);
  return ts !== null ? new Date(ts).toISOString().slice(0, 10) : '';
}

export function isValidCalendarDate(iso: string): boolean {
  if (!ISO_DATE_REGEX.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function calculateInclusiveLeaveDays(startDate: string, endDate: string): number {
  if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate)) return 0;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1;
}

export function addDaysIso(iso: string, deltaDays: number): string {
  if (!isValidCalendarDate(iso)) return iso;
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function getWeekdayShort(iso: string): string {
  if (!isValidCalendarDate(iso)) return '';
  const dt = new Date(`${iso}T00:00:00Z`);
  return WEEKDAY_NAMES[dt.getUTCDay()] || '';
}

export function parseWorkDaysJson(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((d) => String(d).trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((d) => String(d).trim()).filter(Boolean);
      }
    } catch {
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
}

export function deriveOrgWorkingDays(shifts: readonly any[]): Set<string> {
  if (!Array.isArray(shifts) || shifts.length === 0) {
    return new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  }
  const union = new Set<string>();
  for (const s of shifts) {
    for (const day of parseWorkDaysJson(s?.workDaysJson)) {
      union.add(day);
    }
  }
  return union.size > 0 ? union : new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
}

export function deriveWeeklyOffDays(workDays: readonly string[]): string[] {
  const workSet = new Set(workDays.map((w) => w.toLowerCase()));
  return WEEKDAY_NAMES.filter((d) => !workSet.has(d.toLowerCase()));
}

export function resolveEmployeeWorkingDays(params: {
  employee?: { shiftId?: number | null } | null;
  shifts: readonly any[];
}): {
  workingDays: Set<string>;
  shift: any | null;
  source: 'assigned_shift' | 'organization_fallback' | 'unconfigured';
} {
  const shiftList = Array.isArray(params.shifts) ? params.shifts : [];
  const rawShiftId = params.employee?.shiftId ? Number(params.employee.shiftId) : null;
  if (rawShiftId) {
    const assigned = shiftList.find((s: any) => Number(s?.id) === rawShiftId) || null;
    if (assigned) {
      return {
        workingDays: new Set(parseWorkDaysJson(assigned.workDaysJson)),
        shift: assigned,
        source: 'assigned_shift',
      };
    }
  }
  if (shiftList.length > 0) {
    return {
      workingDays: deriveOrgWorkingDays(shiftList),
      shift: null,
      source: 'organization_fallback',
    };
  }
  return {
    workingDays: deriveOrgWorkingDays([]),
    shift: null,
    source: 'unconfigured',
  };
}

export function formatMinutesToHours(minutes: unknown): string {
  const mins = Number(minutes || 0);
  if (!Number.isFinite(mins) || mins <= 0) return '0h 00m';
  const whole = Math.round(mins);
  const hrs = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${hrs}h ${String(rem).padStart(2, '0')}m`;
}

export function formatAttendanceStatusLabel(status: unknown): string {
  const clean = String(status || 'present').trim().toLowerCase();
  switch (clean) {
    case 'present':
      return 'Present';
    case 'remote':
      return 'Remote';
    case 'late':
      return 'Late';
    case 'half_day':
      return 'Half Day';
    case 'on_leave':
      return 'On Leave';
    case 'absent':
      return 'Absent';
    case 'holiday':
      return 'Holiday';
    case 'weekly_off':
      return 'Weekly Off';
    case 'not_marked':
      return 'Not Marked';
    default:
      return clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
}

export function computeRecordWorkingMinutes(
  rec: any,
  breakMinutes = 0
): number {
  const stored = Number(rec?.totalWorkingMinutes || 0);
  if (Number.isFinite(stored) && stored > 0) return Math.round(stored);
  if (rec?.checkIn && rec?.checkOut) {
    const startMs = Date.parse(String(rec.checkIn));
    const endMs = Date.parse(String(rec.checkOut));
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const rawMins = Math.floor((endMs - startMs) / 60000);
      return Math.max(0, rawMins - Math.max(0, breakMinutes));
    }
  }
  return 0;
}

export function resolveEffectiveAttendanceStatus(rec: any): {
  effectiveStatus: AttendanceStatusId;
  isLate: boolean;
} {
  const raw = String(rec?.status || 'present').trim().toLowerCase();
  const lateMins = Number(rec?.lateMinutes || 0);
  const isLate = raw === 'late' || (Number.isFinite(lateMins) && lateMins > 0);

  if (raw === 'absent') return { effectiveStatus: 'absent', isLate: false };
  if (raw === 'on_leave') return { effectiveStatus: 'on_leave', isLate: false };
  if (raw === 'holiday') return { effectiveStatus: 'holiday', isLate: false };
  if (raw === 'half_day') return { effectiveStatus: 'half_day', isLate };
  if (raw === 'remote') return { effectiveStatus: 'remote', isLate };
  if (isLate) return { effectiveStatus: 'late', isLate: true };
  return { effectiveStatus: 'present', isLate: false };
}

export function enrichAttendanceRecords(data: ScopedAttendanceData): EnrichedAttendanceRecord[] {
  const empMap = new Map<number, any>();
  for (const emp of data.employees) {
    if (emp?.id) empMap.set(Number(emp.id), emp);
  }
  const deptMap = new Map<number, string>();
  for (const dept of data.departments) {
    if (dept?.id) deptMap.set(Number(dept.id), String(dept.name || ''));
  }
  const shiftMap = new Map<number, string>();
  for (const shift of data.shifts) {
    if (shift?.id) shiftMap.set(Number(shift.id), String(shift.name || ''));
  }
  const breakMap = new Map<number, number>();
  for (const br of data.attendanceBreaks) {
    const attId = Number(br?.attendanceId);
    if (!attId) continue;
    breakMap.set(attId, (breakMap.get(attId) || 0) + Math.max(0, Number(br?.durationMinutes || 0)));
  }

  return data.attendance
    .filter((rec) => rec && rec.id)
    .map((rec) => {
      const empId = Number(rec.employeeId);
      const emp = empMap.get(empId);
      const deptId = emp?.departmentId ? Number(emp.departmentId) : null;
      const breakMinutes = breakMap.get(Number(rec.id)) || 0;
      const { effectiveStatus, isLate } = resolveEffectiveAttendanceStatus(rec);
      const totalWorkingMinutes = computeRecordWorkingMinutes(rec, breakMinutes);
      const notes =
        rec.correctionReason ||
        (rec.checkInLoc || rec.checkOutLoc
          ? [rec.checkInLoc ? `In: ${rec.checkInLoc}` : null, rec.checkOutLoc ? `Out: ${rec.checkOutLoc}` : null]
              .filter(Boolean)
              .join(' · ')
          : null);

      return {
        id: Number(rec.id),
        employeeId: empId,
        employeeName: String(emp?.fullName || `Employee #${empId}`),
        employeeCode: String(emp?.employeeCode || '—'),
        departmentId: deptId,
        departmentName: deptId ? deptMap.get(deptId) || 'General' : 'General',
        designation: String(emp?.designation || '—'),
        shiftId: rec.shiftId ? Number(rec.shiftId) : null,
        shiftName: rec.shiftId ? shiftMap.get(Number(rec.shiftId)) || null : null,
        date: normalizeAttDateIso(rec.date) || String(rec.date || ''),
        rawStatus: String(rec.status || 'present'),
        effectiveStatus,
        isLate,
        checkIn: rec.checkIn ? String(rec.checkIn) : null,
        checkOut: rec.checkOut ? String(rec.checkOut) : null,
        checkInLoc: rec.checkInLoc ? String(rec.checkInLoc) : null,
        checkOutLoc: rec.checkOutLoc ? String(rec.checkOutLoc) : null,
        totalWorkingMinutes,
        breakMinutes,
        lateMinutes: Math.max(0, Number(rec.lateMinutes || 0)),
        earlyExitMinutes: Math.max(0, Number(rec.earlyExitMinutes || 0)),
        isCorrection: Boolean(rec.isCorrection),
        notes,
      };
    });
}

export function filterAndSortAttendanceRecords(
  records: readonly EnrichedAttendanceRecord[],
  filters: AttendanceRegisterFilterState
): EnrichedAttendanceRecord[] {
  const query = filters.search.trim().toLowerCase();
  const filtered = records.filter((rec) => {
    if (filters.startDate && rec.date < filters.startDate) return false;
    if (filters.endDate && rec.date > filters.endDate) return false;
    if (filters.departmentId !== 'all') {
      if (filters.departmentId === 'unassigned') {
        if (rec.departmentId !== null) return false;
      } else if (String(rec.departmentId ?? '') !== String(filters.departmentId)) {
        return false;
      }
    }
    if (filters.employeeId !== 'all' && String(rec.employeeId) !== String(filters.employeeId)) {
      return false;
    }
    if (filters.status !== 'all') {
      if (filters.status === 'late') {
        if (!rec.isLate && rec.effectiveStatus !== 'late') return false;
      } else if (rec.effectiveStatus !== filters.status && rec.rawStatus.toLowerCase() !== filters.status) {
        return false;
      }
    }
    if (query) {
      const hay = [
        rec.employeeName,
        rec.employeeCode,
        rec.departmentName,
        rec.designation,
        rec.checkInLoc,
        rec.checkOutLoc,
        rec.notes,
        rec.date,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sortKey) {
      case 'date_asc':
        return a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName);
      case 'employee_asc':
        return a.employeeName.localeCompare(b.employeeName) || b.date.localeCompare(a.date);
      case 'checkin_desc':
        return String(b.checkIn || '').localeCompare(String(a.checkIn || ''));
      case 'hours_desc':
        return b.totalWorkingMinutes - a.totalWorkingMinutes || b.date.localeCompare(a.date);
      case 'late_desc':
        return b.lateMinutes - a.lateMinutes || b.date.localeCompare(a.date);
      case 'date_desc':
      default:
        return b.date.localeCompare(a.date) || b.id - a.id;
    }
  });
}

export function buildDailyRoster(params: {
  data: ScopedAttendanceData;
  enrichedRecords: readonly EnrichedAttendanceRecord[];
  dateIso?: string;
}): DailyRosterRow[] {
  const dateIso = params.dateIso || getTodayIsoDate();
  const deptMap = new Map<number, string>();
  for (const d of params.data.departments) {
    if (d?.id) deptMap.set(Number(d.id), String(d.name || ''));
  }

  const holidayToday =
    params.data.holidays.find((h: any) => normalizeAttDateIso(h?.date) === dateIso) || null;

  const activeWorkEmployees = params.data.employees.filter(
    (emp: any) => String(emp?.status || 'active').toLowerCase() !== 'terminated'
  );

  return activeWorkEmployees
    .map((emp: any) => {
      const empId = Number(emp.id);
      const todayRecord =
        params.enrichedRecords.find(
          (r) => r.employeeId === empId && r.date === dateIso
        ) || null;

      const approvedLeaveToday =
        params.data.leaveApplications.find((l: any) => {
          if (Number(l?.employeeId) !== empId) return false;
          if (String(l?.status || '').toLowerCase() !== 'approved') return false;
          const s = normalizeAttDateIso(l.startDate);
          const e = normalizeAttDateIso(l.endDate || l.startDate);
          return Boolean(s && e && dateIso >= s && dateIso <= e);
        }) || null;

      const hasCheckedIn = Boolean(todayRecord?.checkIn);
      const hasCheckedOut = Boolean(todayRecord?.checkOut);
      const empStatus = String(emp.status || 'active').toLowerCase();
      const canCheckIn =
        !hasCheckedIn &&
        empStatus !== 'inactive' &&
        todayRecord?.effectiveStatus !== 'on_leave' &&
        !approvedLeaveToday;
      const canCheckOut = hasCheckedIn && !hasCheckedOut;

      let stateLabel = 'Not Checked In';
      let effectiveStatus: AttendanceStatusId | 'not_marked' = 'not_marked';
      if (todayRecord) {
        effectiveStatus = todayRecord.effectiveStatus;
        stateLabel = hasCheckedOut
          ? 'Shift Completed'
          : hasCheckedIn
            ? 'Checked In'
            : formatAttendanceStatusLabel(todayRecord.effectiveStatus);
      } else if (approvedLeaveToday || empStatus === 'on_leave') {
        effectiveStatus = 'on_leave';
        stateLabel = 'On Approved Leave';
      } else if (holidayToday) {
        effectiveStatus = 'holiday';
        stateLabel = holidayToday.name || 'Holiday';
      }

      return {
        employee: emp,
        departmentName: emp.departmentId
          ? deptMap.get(Number(emp.departmentId)) || 'General'
          : 'General',
        todayRecord,
        approvedLeaveToday,
        holidayToday,
        hasCheckedIn,
        hasCheckedOut,
        canCheckIn,
        canCheckOut,
        stateLabel,
        effectiveStatus,
      };
    })
    .sort((a, b) =>
      String(a.employee.fullName || '').localeCompare(String(b.employee.fullName || ''))
    );
}

export function computeAttendanceOverviewMetrics(params: {
  data: ScopedAttendanceData;
  enrichedRecords: readonly EnrichedAttendanceRecord[];
  selectedDate?: string;
  period?: OverviewPeriodFilter;
  todayIso?: string;
}): AttendanceOverviewMetrics {
  const todayIso = params.todayIso || getTodayIsoDate();
  const selectedDate =
    params.selectedDate && isValidCalendarDate(params.selectedDate)
      ? params.selectedDate
      : todayIso;
  const period: OverviewPeriodFilter = params.period || 'today';

  const activeEmployees = params.data.employees.filter((e: any) => {
    const st = String(e?.status || 'active').toLowerCase();
    return st !== 'terminated' && st !== 'inactive';
  });
  const activeEmpIds = new Set(activeEmployees.map((e: any) => Number(e.id)));
  const totalWorkforce = activeEmployees.length;

  const orgWorkingDays = deriveOrgWorkingDays(params.data.shifts);
  const holidayDates = new Map<string, string[]>();
  for (const h of params.data.holidays) {
    const d = normalizeAttDateIso(h?.date);
    if (!d) continue;
    const list = holidayDates.get(d) || [];
    list.push(String(h.name || 'Holiday'));
    holidayDates.set(d, list);
  }

  const selectedDateHolidayNames = holidayDates.get(selectedDate) || [];
  const isSelectedDateHoliday = selectedDateHolidayNames.length > 0;
  const selectedWeekday = getWeekdayShort(selectedDate);
  const isSelectedDateWeeklyOff =
    Boolean(selectedWeekday) && !orgWorkingDays.has(selectedWeekday);

  // Records in scope for KPIs:
  // - In 'today' mode: strictly selectedDate
  // - In 'week' mode: 7 days ending on selectedDate
  // - In 'month' mode: calendar month YYYY-MM of selectedDate
  const periodStartDate =
    period === 'today'
      ? selectedDate
      : period === 'week'
        ? addDaysIso(selectedDate, -6)
        : `${selectedDate.slice(0, 7)}-01`;
  const periodEndDate = selectedDate;

  const dayRecords = params.enrichedRecords.filter((r) => r.date === selectedDate);
  const dayRecordByEmp = new Map<number, EnrichedAttendanceRecord>();
  for (const rec of dayRecords) {
    dayRecordByEmp.set(rec.employeeId, rec);
  }

  const workedStatuses = new Set<AttendanceStatusId>([
    'present',
    'remote',
    'half_day',
    'late',
    'holiday',
  ]);
  const approvedLeaveEmpIdsToday = new Set<number>();
  for (const l of params.data.leaveApplications) {
    if (String(l?.status || '').toLowerCase() !== 'approved') continue;
    const empId = Number(l.employeeId);
    const existingRec = dayRecordByEmp.get(empId);
    if (existingRec && workedStatuses.has(existingRec.effectiveStatus)) continue;
    const s = normalizeAttDateIso(l.startDate);
    const e = normalizeAttDateIso(l.endDate || l.startDate);
    if (s && e && selectedDate >= s && selectedDate <= e) {
      approvedLeaveEmpIdsToday.add(empId);
    }
  }
  for (const rec of dayRecords) {
    if (rec.effectiveStatus === 'on_leave') {
      approvedLeaveEmpIdsToday.add(rec.employeeId);
    }
  }

  let presentToday = 0;
  let remoteToday = 0;
  let halfDayToday = 0;
  let lateArrivalsToday = 0;
  let explicitAbsentToday = 0;

  for (const rec of dayRecords) {
    if (rec.isLate) lateArrivalsToday += 1;
    if (rec.effectiveStatus === 'remote') {
      remoteToday += 1;
      presentToday += 1;
    } else if (rec.effectiveStatus === 'half_day') {
      halfDayToday += 1;
      presentToday += 1;
    } else if (rec.effectiveStatus === 'present' || rec.effectiveStatus === 'late') {
      presentToday += 1;
    } else if (rec.effectiveStatus === 'absent') {
      explicitAbsentToday += 1;
    }
  }

  const onLeaveToday = approvedLeaveEmpIdsToday.size;

  // Unmarked active employees count as absent only when selectedDate <= todayIso and it's a working non-holiday day
  let unmarkedToday = 0;
  if (
    selectedDate <= todayIso &&
    !isSelectedDateHoliday &&
    !isSelectedDateWeeklyOff
  ) {
    for (const empId of activeEmpIds) {
      if (!dayRecordByEmp.has(empId) && !approvedLeaveEmpIdsToday.has(empId)) {
        unmarkedToday += 1;
      }
    }
  }
  const absentToday = explicitAbsentToday + unmarkedToday;

  const attendanceRate =
    totalWorkforce > 0
      ? Math.round((presentToday / totalWorkforce) * 1000) / 10
      : null;

  // Working hours & distribution over selected period
  const periodRecords = params.enrichedRecords.filter(
    (r) => r.date >= periodStartDate && r.date <= periodEndDate
  );
  const timedMinutes = periodRecords
    .map((r) => r.totalWorkingMinutes)
    .filter((m) => m > 0);
  const averageWorkingMinutes =
    timedMinutes.length > 0
      ? Math.round(timedMinutes.reduce((s, v) => s + v, 0) / timedMinutes.length)
      : null;

  const distCounts = new Map<AttendanceStatusId, number>();
  for (const r of periodRecords) {
    distCounts.set(r.effectiveStatus, (distCounts.get(r.effectiveStatus) || 0) + 1);
  }
  const distTotal = periodRecords.length;
  const statusDistribution = Array.from(distCounts.entries())
    .map(([status, count]) => ({
      status,
      label: formatAttendanceStatusLabel(status),
      count,
      pct: distTotal > 0 ? Math.round((count / distTotal) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  // Trend series (7 days for today/week, 14 days for month to keep UI clean and scannable)
  const trendSpanDays = period === 'month' ? 14 : 7;
  const dailyTrend: AttendanceTrendPoint[] = [];
  for (let offset = trendSpanDays - 1; offset >= 0; offset--) {
    const dIso = addDaysIso(selectedDate, -offset);
    const weekday = getWeekdayShort(dIso);
    const isHoliday = holidayDates.has(dIso);
    const isWeeklyOff = Boolean(weekday) && !orgWorkingDays.has(weekday);
    const recsForDay = params.enrichedRecords.filter((r) => r.date === dIso);
    const present = recsForDay.filter((r) =>
      ['present', 'remote', 'half_day', 'late'].includes(r.effectiveStatus)
    ).length;
    const late = recsForDay.filter((r) => r.isLate).length;
    const explicitAbs = recsForDay.filter((r) => r.effectiveStatus === 'absent').length;
    const leaveEmps = new Set<number>();
    for (const r of recsForDay) {
      if (r.effectiveStatus === 'on_leave') leaveEmps.add(r.employeeId);
    }
    for (const l of params.data.leaveApplications) {
      if (String(l?.status || '').toLowerCase() !== 'approved') continue;
      const s = normalizeAttDateIso(l.startDate);
      const e = normalizeAttDateIso(l.endDate || l.startDate);
      if (s && e && dIso >= s && dIso <= e) leaveEmps.add(Number(l.employeeId));
    }
    const onLeave = leaveEmps.size;
    const unmarked =
      dIso <= todayIso && !isHoliday && !isWeeklyOff
        ? Math.max(0, totalWorkforce - present - onLeave - explicitAbs)
        : 0;
    const absent = explicitAbs + unmarked;

    dailyTrend.push({
      date: dIso,
      label: `${dIso.slice(5)} (${weekday})`,
      present,
      late,
      onLeave,
      absent,
      isHoliday,
      isWeeklyOff,
      attendanceRate:
        totalWorkforce > 0 ? Math.round((present / totalWorkforce) * 100) : null,
    });
  }

  // Department attendance comparison for selected period (or selectedDate)
  const deptGroups = new Map<
    string,
    { departmentId: number | null; departmentName: string; empIds: Set<number> }
  >();
  for (const d of params.data.departments) {
    if (!d?.id) continue;
    deptGroups.set(String(d.id), {
      departmentId: Number(d.id),
      departmentName: String(d.name || `Department #${d.id}`),
      empIds: new Set<number>(),
    });
  }
  for (const emp of activeEmployees) {
    const deptId = emp.departmentId ? Number(emp.departmentId) : null;
    const key = deptId && deptGroups.has(String(deptId)) ? String(deptId) : 'unassigned';
    const current = deptGroups.get(key) || {
      departmentId: null,
      departmentName: 'Unassigned / General',
      empIds: new Set<number>(),
    };
    current.empIds.add(Number(emp.id));
    deptGroups.set(key, current);
  }

  const departmentComparison: DepartmentAttendanceStat[] = Array.from(deptGroups.values())
    .filter((g) => g.empIds.size > 0)
    .map((g) => {
      const deptDayRecs = dayRecords.filter((r) => g.empIds.has(r.employeeId));
      const deptPeriodRecs = periodRecords.filter((r) => g.empIds.has(r.employeeId));
      const deptPresent = deptDayRecs.filter((r) =>
        ['present', 'remote', 'half_day', 'late'].includes(r.effectiveStatus)
      ).length;
      const deptLate = deptDayRecs.filter((r) => r.isLate).length;
      const deptLeave = Array.from(g.empIds).filter((id) =>
        approvedLeaveEmpIdsToday.has(id)
      ).length;
      const deptExplicitAbsent = deptDayRecs.filter(
        (r) => r.effectiveStatus === 'absent'
      ).length;
      const deptUnmarked =
        selectedDate <= todayIso && !isSelectedDateHoliday && !isSelectedDateWeeklyOff
          ? Math.max(0, g.empIds.size - deptPresent - deptLeave - deptExplicitAbsent)
          : 0;
      const deptMinutes = deptPeriodRecs
        .map((r) => r.totalWorkingMinutes)
        .filter((m) => m > 0);
      return {
        departmentId: g.departmentId,
        departmentName: g.departmentName,
        workforceCount: g.empIds.size,
        presentCount: deptPresent,
        lateCount: deptLate,
        onLeaveCount: deptLeave,
        absentCount: deptExplicitAbsent + deptUnmarked,
        attendanceRate:
          g.empIds.size > 0 ? Math.round((deptPresent / g.empIds.size) * 100) : null,
        avgWorkingMinutes:
          deptMinutes.length > 0
            ? Math.round(deptMinutes.reduce((s, v) => s + v, 0) / deptMinutes.length)
            : null,
      };
    })
    .sort((a, b) => b.workforceCount - a.workforceCount);

  const pendingLeaveRequests = params.data.leaveApplications.filter(
    (l: any) => String(l?.status || '').toLowerCase() === 'pending'
  ).length;
  const approvedLeaveRequests = params.data.leaveApplications.filter(
    (l: any) => String(l?.status || '').toLowerCase() === 'approved'
  ).length;

  const upcomingHolidays = [...params.data.holidays]
    .filter((h) => {
      const d = normalizeAttDateIso(h?.date);
      return Boolean(d && d >= todayIso);
    })
    .sort((a, b) => normalizeAttDateIso(a.date).localeCompare(normalizeAttDateIso(b.date)))
    .slice(0, 6);

  // Recent Activity merged from real check-in/out logs + audit logs (strictly non-salary)
  const activityItems: AttendanceActivityItem[] = [];
  for (const rec of [...params.enrichedRecords]
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    .slice(0, 6)) {
    activityItems.push({
      id: `att-${rec.id}`,
      timestamp: rec.checkOut || rec.checkIn || rec.date,
      title: `${rec.employeeName} · ${formatAttendanceStatusLabel(rec.effectiveStatus)}`,
      subtitle: rec.checkOut
        ? `${rec.date} · Worked ${formatMinutesToHours(rec.totalWorkingMinutes)}`
        : rec.checkIn
          ? `${rec.date} · Checked in${rec.checkInLoc ? ` (${rec.checkInLoc})` : ''}`
          : `${rec.date} · ${rec.notes || 'Recorded'}`,
      category: rec.checkOut ? 'check_out' : 'check_in',
    });
  }
  for (const log of params.data.auditLogs) {
    const et = String(log?.entityType || '').toLowerCase();
    if (!['attendance', 'leave_application', 'shift', 'holiday', 'leave_type'].includes(et)) {
      continue;
    }
    activityItems.push({
      id: `audit-${log.id}`,
      timestamp: log.createdAt ? String(log.createdAt) : null,
      title: String(log.action || 'ATTENDANCE_EVENT').replace(/_/g, ' '),
      subtitle: `${log.actorEmail || 'system'}`,
      category: et === 'leave_application' ? 'leave' : 'config',
    });
  }

  const recentActivity = activityItems
    .sort((a, b) => {
      const ta = a.timestamp ? Date.parse(a.timestamp) : 0;
      const tb = b.timestamp ? Date.parse(b.timestamp) : 0;
      return tb - ta;
    })
    .slice(0, 8);

  return {
    selectedDate,
    period,
    totalWorkforce,
    presentToday,
    remoteToday,
    halfDayToday,
    absentToday,
    explicitAbsentToday,
    unmarkedToday,
    lateArrivalsToday,
    onLeaveToday,
    attendanceRate,
    pendingLeaveRequests,
    approvedLeaveRequests,
    averageWorkingMinutes,
    isSelectedDateHoliday,
    selectedDateHolidayNames,
    isSelectedDateWeeklyOff,
    statusDistribution,
    dailyTrend,
    departmentComparison,
    upcomingHolidays,
    recentActivity,
  };
}

export function buildMonthlyCalendarGrid(params: {
  monthIso: string; // YYYY-MM
  data: ScopedAttendanceData;
  enrichedRecords: readonly EnrichedAttendanceRecord[];
  employeeId?: string; // 'all' or numeric string
  todayIso?: string;
}): CalendarDayCell[] {
  const todayIso = params.todayIso || getTodayIsoDate();
  const cleanMonth = /^\d{4}-\d{2}$/.test(params.monthIso)
    ? params.monthIso
    : todayIso.slice(0, 7);
  const [year, month] = cleanMonth.split('-').map(Number);

  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const startDayOfWeek = firstOfMonth.getUTCDay(); // 0 = Sun
  const gridStartDate = new Date(Date.UTC(year, month - 1, 1 - startDayOfWeek));

  const targetEmpId =
    params.employeeId && params.employeeId !== 'all' ? Number(params.employeeId) : null;
  const targetEmployee = targetEmpId
    ? params.data.employees.find((e: any) => Number(e?.id) === targetEmpId) || null
    : null;
  const effectiveWorkDays = targetEmployee
    ? resolveEmployeeWorkingDays({ employee: targetEmployee, shifts: params.data.shifts }).workingDays
    : deriveOrgWorkingDays(params.data.shifts);

  const scopedRecords = targetEmpId
    ? params.enrichedRecords.filter((r) => r.employeeId === targetEmpId)
    : params.enrichedRecords;

  const scopedLeaves = targetEmpId
    ? params.data.leaveApplications.filter((l: any) => Number(l?.employeeId) === targetEmpId)
    : params.data.leaveApplications;

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(gridStartDate.getTime());
    cellDate.setUTCDate(gridStartDate.getUTCDate() + i);
    const iso = cellDate.toISOString().slice(0, 10);
    const inMonth = cellDate.getUTCMonth() === month - 1;
    const weekday = WEEKDAY_NAMES[cellDate.getUTCDay()];
    const isWeeklyOff = !effectiveWorkDays.has(weekday);

    const dayHolidays = params.data.holidays.filter(
      (h: any) => normalizeAttDateIso(h?.date) === iso
    );
    const dayRecords = scopedRecords.filter((r) => r.date === iso);

    const approvedLeaves = scopedLeaves.filter((l: any) => {
      if (String(l?.status || '').toLowerCase() !== 'approved') return false;
      const s = normalizeAttDateIso(l.startDate);
      const e = normalizeAttDateIso(l.endDate || l.startDate);
      return Boolean(s && e && iso >= s && iso <= e);
    });

    const pendingLeaves = scopedLeaves.filter((l: any) => {
      if (String(l?.status || '').toLowerCase() !== 'pending') return false;
      const s = normalizeAttDateIso(l.startDate);
      const e = normalizeAttDateIso(l.endDate || l.startDate);
      return Boolean(s && e && iso >= s && iso <= e);
    });

    const presentCount = dayRecords.filter(
      (r) => r.effectiveStatus === 'present'
    ).length;
    const remoteCount = dayRecords.filter((r) => r.effectiveStatus === 'remote').length;
    const lateCount = dayRecords.filter((r) => r.isLate).length;
    const halfDayCount = dayRecords.filter((r) => r.effectiveStatus === 'half_day').length;
    const absentCount = dayRecords.filter((r) => r.effectiveStatus === 'absent').length;
    const onLeaveSet = new Set<number>([
      ...dayRecords.filter((r) => r.effectiveStatus === 'on_leave').map((r) => r.employeeId),
      ...approvedLeaves.map((l: any) => Number(l.employeeId)),
    ]);
    const onLeaveCount = onLeaveSet.size;

    let primaryStatus: AttendanceStatusId | 'unmarked' = 'unmarked';
    if (dayHolidays.length > 0) primaryStatus = 'holiday';
    else if (dayRecords.length > 0) {
      if (presentCount > 0) primaryStatus = 'present';
      else if (remoteCount > 0) primaryStatus = 'remote';
      else if (lateCount > 0) primaryStatus = 'late';
      else if (halfDayCount > 0) primaryStatus = 'half_day';
      else if (onLeaveCount > 0) primaryStatus = 'on_leave';
      else if (absentCount > 0) primaryStatus = 'absent';
    } else if (onLeaveCount > 0) {
      primaryStatus = 'on_leave';
    } else if (isWeeklyOff) {
      primaryStatus = 'weekly_off';
    }

    cells.push({
      date: iso,
      dayNumber: cellDate.getUTCDate(),
      inMonth,
      isToday: iso === todayIso,
      isWeeklyOff,
      holidays: dayHolidays,
      presentCount,
      remoteCount,
      lateCount,
      halfDayCount,
      onLeaveCount,
      absentCount,
      records: dayRecords,
      approvedLeaves,
      pendingLeaves,
      primaryStatus,
    });
  }
  return cells;
}

export function enrichLeaveApplications(
  data: ScopedAttendanceData
): EnrichedLeaveApplication[] {
  const empMap = new Map<number, any>();
  for (const e of data.employees) {
    if (e?.id) empMap.set(Number(e.id), e);
  }
  const deptMap = new Map<number, string>();
  for (const d of data.departments) {
    if (d?.id) deptMap.set(Number(d.id), String(d.name || ''));
  }
  const ltMap = new Map<number, any>();
  for (const lt of data.leaveTypes) {
    if (lt?.id) ltMap.set(Number(lt.id), lt);
  }

  return data.leaveApplications
    .filter((l) => l && l.id)
    .map((l) => {
      const empId = Number(l.employeeId);
      const emp = empMap.get(empId);
      const deptId = emp?.departmentId ? Number(emp.departmentId) : null;
      const lt = ltMap.get(Number(l.leaveTypeId));
      return {
        id: Number(l.id),
        employeeId: empId,
        employeeName: String(emp?.fullName || `Employee #${empId}`),
        employeeCode: String(emp?.employeeCode || '—'),
        employeeEmail: emp?.email ? String(emp.email) : null,
        departmentId: deptId,
        departmentName: deptId ? deptMap.get(deptId) || 'General' : 'General',
        designation: String(emp?.designation || '—'),
        leaveTypeId: Number(l.leaveTypeId),
        leaveTypeName: String(lt?.name || 'General Leave'),
        isPaid: lt ? Boolean(lt.isPaid) : true,
        startDate: normalizeAttDateIso(l.startDate) || String(l.startDate || ''),
        endDate: normalizeAttDateIso(l.endDate || l.startDate) || String(l.endDate || ''),
        totalDays: Math.max(1, Number(l.totalDays || 1)),
        reason: String(l.reason || ''),
        status: String(l.status || 'pending').toLowerCase(),
        approvedByEmail: l.approvedByEmail ? String(l.approvedByEmail) : null,
        rejectionReason: l.rejectionReason ? String(l.rejectionReason) : null,
        appliedAt: l.appliedAt ? String(l.appliedAt) : null,
      };
    })
    .sort((a, b) => {
      const ta = a.appliedAt ? Date.parse(a.appliedAt) : 0;
      const tb = b.appliedAt ? Date.parse(b.appliedAt) : 0;
      return tb - ta || b.id - a.id;
    });
}

export function filterLeaveApplications(
  leaves: readonly EnrichedLeaveApplication[],
  filters: {
    search: string;
    status: LeaveStatusFilter;
    leaveTypeId: string;
    employeeId: string;
    startDate?: string;
    endDate?: string;
  }
): EnrichedLeaveApplication[] {
  const q = filters.search.trim().toLowerCase();
  return leaves.filter((l) => {
    if (filters.status !== 'all' && l.status !== filters.status) return false;
    if (filters.leaveTypeId !== 'all' && String(l.leaveTypeId) !== String(filters.leaveTypeId)) {
      return false;
    }
    if (filters.employeeId !== 'all' && String(l.employeeId) !== String(filters.employeeId)) {
      return false;
    }
    if (filters.startDate && l.endDate < filters.startDate) return false;
    if (filters.endDate && l.startDate > filters.endDate) return false;
    if (q) {
      const hay = [
        l.employeeName,
        l.employeeCode,
        l.departmentName,
        l.leaveTypeName,
        l.reason,
        l.approvedByEmail,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function detectOverlappingLeaves(
  leaveApplications: readonly any[],
  employeeId: number,
  startDate: string,
  endDate: string
): any[] {
  if (!employeeId || !isValidCalendarDate(startDate) || !isValidCalendarDate(endDate)) {
    return [];
  }
  return (Array.isArray(leaveApplications) ? leaveApplications : []).filter((l) => {
    if (!l || Number(l.employeeId) !== Number(employeeId)) return false;
    const st = String(l.status || '').toLowerCase();
    if (st === 'rejected' || st === 'cancelled') return false;
    const s = normalizeAttDateIso(l.startDate);
    const e = normalizeAttDateIso(l.endDate || l.startDate);
    if (!s || !e) return false;
    return s <= endDate && e >= startDate;
  });
}

export function computeLeaveTypeEntitlements(params: {
  leaveTypes: readonly any[];
  leaveApplications: readonly any[];
  employeeId?: number | null;
}): LeaveEntitlementSummary[] {
  const types = Array.isArray(params.leaveTypes) ? params.leaveTypes : [];
  const apps = Array.isArray(params.leaveApplications) ? params.leaveApplications : [];
  const targetEmpId = params.employeeId ? Number(params.employeeId) : null;

  return types
    .filter((t) => t && t.id)
    .map((lt) => {
      const ltId = Number(lt.id);
      const relevant = apps.filter(
        (a) =>
          Number(a?.leaveTypeId) === ltId &&
          (!targetEmpId || Number(a?.employeeId) === targetEmpId)
      );
      const approvedApps = relevant.filter(
        (a) => String(a?.status || '').toLowerCase() === 'approved'
      );
      const pendingApps = relevant.filter(
        (a) => String(a?.status || '').toLowerCase() === 'pending'
      );
      const approvedDaysUsed = approvedApps.reduce(
        (sum, a) => sum + Math.max(1, Number(a?.totalDays || 1)),
        0
      );
      const pendingDaysRequested = pendingApps.reduce(
        (sum, a) => sum + Math.max(1, Number(a?.totalDays || 1)),
        0
      );
      const annualLimit = Math.max(0, Number(lt.annualLimit ?? 12));

      return {
        leaveTypeId: ltId,
        name: String(lt.name || 'Leave Type'),
        description: lt.description ? String(lt.description) : null,
        annualLimit,
        isPaid: Boolean(lt.isPaid ?? true),
        approvedDaysUsed,
        pendingDaysRequested,
        // Remaining leave balance is only meaningful per individual employee
        remainingDays: targetEmpId ? Math.max(0, annualLimit - approvedDaysUsed) : null,
        approvedApplicationsCount: approvedApps.length,
      };
    });
}

export function parseShiftSummaries(
  shifts: readonly any[],
  attendance: readonly any[],
  employees: readonly any[] = []
): ShiftSummary[] {
  const shiftLogCounts = new Map<number, number>();
  for (const a of Array.isArray(attendance) ? attendance : []) {
    if (a?.shiftId) {
      const sid = Number(a.shiftId);
      shiftLogCounts.set(sid, (shiftLogCounts.get(sid) || 0) + 1);
    }
  }
  const shiftEmpCounts = new Map<number, number>();
  for (const emp of Array.isArray(employees) ? employees : []) {
    if (emp?.shiftId) {
      const sid = Number(emp.shiftId);
      shiftEmpCounts.set(sid, (shiftEmpCounts.get(sid) || 0) + 1);
    }
  }

  return (Array.isArray(shifts) ? shifts : [])
    .filter((s) => s && s.id)
    .map((s) => {
      const workDays = parseWorkDaysJson(s.workDaysJson);
      return {
        id: Number(s.id),
        name: String(s.name || `Shift #${s.id}`),
        startTime: String(s.startTime || '09:00'),
        endTime: String(s.endTime || '18:00'),
        gracePeriodMinutes: Math.max(0, Number(s.gracePeriodMinutes ?? 15)),
        workDays,
        weeklyOffDays: deriveWeeklyOffDays(workDays),
        assignedAttendanceLogs: shiftLogCounts.get(Number(s.id)) || 0,
        assignedEmployeesCount: shiftEmpCounts.get(Number(s.id)) || 0,
        createdAt: s.createdAt ? String(s.createdAt) : null,
      };
    });
}

export function validateLeaveApplicationDraft(
  draft: LeaveApplicationDraftInput
): ValidationResult {
  const errors: Record<string, string> = {};
  const empId = Number(draft.employeeId);
  if (!empId || Number.isNaN(empId) || empId <= 0) {
    errors.employeeId = 'Select an employee for this leave request.';
  }

  const startDate = String(draft.startDate || '').trim();
  const endDate = String(draft.endDate || '').trim();

  if (!isValidCalendarDate(startDate)) {
    errors.startDate = 'Enter a valid start date (YYYY-MM-DD).';
  }
  if (!isValidCalendarDate(endDate)) {
    errors.endDate = 'Enter a valid end date (YYYY-MM-DD).';
  }
  if (isValidCalendarDate(startDate) && isValidCalendarDate(endDate) && endDate < startDate) {
    errors.endDate = 'End date cannot be earlier than start date.';
  }

  const daysNum = Number(draft.totalDays);
  if (!Number.isFinite(daysNum) || daysNum < 1 || daysNum > 365) {
    errors.totalDays = 'Total days must be between 1 and 365.';
  }

  const reason = String(draft.reason || '').trim();
  if (reason.length < 5) {
    errors.reason = 'Leave reason must be at least 5 characters.';
  } else if (reason.length > 1000) {
    errors.reason = 'Leave reason cannot exceed 1000 characters.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateShiftDraft(draft: ShiftDraftInput): ValidationResult {
  const errors: Record<string, string> = {};
  const name = String(draft.name || '').trim();
  if (name.length < 2) {
    errors.name = 'Shift name must be at least 2 characters.';
  } else if (name.length > 100) {
    errors.name = 'Shift name cannot exceed 100 characters.';
  }
  if (!HH_MM_REGEX.test(String(draft.startTime || '').trim())) {
    errors.startTime = 'Start time must use 24-hour HH:MM format.';
  }
  if (!HH_MM_REGEX.test(String(draft.endTime || '').trim())) {
    errors.endTime = 'End time must use 24-hour HH:MM format.';
  }
  const grace = Number(draft.gracePeriodMinutes);
  if (!Number.isFinite(grace) || grace < 0 || grace > 240) {
    errors.gracePeriodMinutes = 'Grace period must be between 0 and 240 minutes.';
  }
  if (!Array.isArray(draft.workDays) || draft.workDays.length === 0) {
    errors.workDays = 'Select at least one working day.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateHolidayDraft(draft: HolidayDraftInput): ValidationResult {
  const errors: Record<string, string> = {};
  const name = String(draft.name || '').trim();
  if (name.length < 2) {
    errors.name = 'Holiday name must be at least 2 characters.';
  } else if (name.length > 150) {
    errors.name = 'Holiday name cannot exceed 150 characters.';
  }
  if (!isValidCalendarDate(String(draft.date || '').trim())) {
    errors.date = 'Enter a valid date in YYYY-MM-DD format.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function validateLeaveTypeDraft(draft: LeaveTypeDraftInput): ValidationResult {
  const errors: Record<string, string> = {};
  const name = String(draft.name || '').trim();
  if (name.length < 2) {
    errors.name = 'Leave type name must be at least 2 characters.';
  } else if (name.length > 100) {
    errors.name = 'Leave type name cannot exceed 100 characters.';
  }
  const limit = Number(draft.annualLimit);
  if (!Number.isFinite(limit) || limit < 0 || limit > 365) {
    errors.annualLimit = 'Annual limit must be between 0 and 365 days.';
  }
  if (draft.description && String(draft.description).trim().length > 400) {
    errors.description = 'Description cannot exceed 400 characters.';
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function buildEmployeeAttendanceSummary(params: {
  data: ScopedAttendanceData;
  records: readonly EnrichedAttendanceRecord[];
}): EmployeeAttendanceSummaryRow[] {
  const deptMap = new Map<number, string>();
  for (const d of params.data.departments) {
    if (d?.id) deptMap.set(Number(d.id), String(d.name || ''));
  }

  return params.data.employees
    .filter((e) => e && e.id)
    .map((emp) => {
      const empId = Number(emp.id);
      const recs = params.records.filter((r) => r.employeeId === empId);
      const presentDays = recs.filter((r) => r.effectiveStatus === 'present').length;
      const remoteDays = recs.filter((r) => r.effectiveStatus === 'remote').length;
      const halfDays = recs.filter((r) => r.effectiveStatus === 'half_day').length;
      const lateDays = recs.filter((r) => r.isLate).length;
      const onLeaveDays = recs.filter((r) => r.effectiveStatus === 'on_leave').length;
      const absentDays = recs.filter((r) => r.effectiveStatus === 'absent').length;
      const attendedDays = presentDays + remoteDays + halfDays + lateDays;
      const totalWorkingMinutes = recs.reduce((s, r) => s + r.totalWorkingMinutes, 0);
      const timed = recs.filter((r) => r.totalWorkingMinutes > 0);
      const avgWorkingMinutes =
        timed.length > 0
          ? Math.round(
              timed.reduce((s, r) => s + r.totalWorkingMinutes, 0) / timed.length
            )
          : null;

      return {
        employeeId: empId,
        employeeName: String(emp.fullName || `Employee #${empId}`),
        employeeCode: String(emp.employeeCode || '—'),
        departmentName: emp.departmentId
          ? deptMap.get(Number(emp.departmentId)) || 'General'
          : 'General',
        designation: String(emp.designation || '—'),
        daysLogged: recs.length,
        presentDays,
        remoteDays,
        halfDays,
        lateDays,
        onLeaveDays,
        absentDays,
        totalWorkingMinutes,
        avgWorkingMinutes,
        attendanceRate:
          recs.length > 0 ? Math.round((attendedDays / recs.length) * 100) : null,
      };
    })
    .sort((a, b) => b.daysLogged - a.daysLogged || a.employeeName.localeCompare(b.employeeName));
}

export function buildAttendanceRegisterCsv(
  records: readonly EnrichedAttendanceRecord[]
): string {
  const headers = [
    'Date',
    'Employee Code',
    'Employee Name',
    'Department',
    'Designation',
    'Status',
    'Late Indicator',
    'Late Minutes',
    'Check-In',
    'Check-Out',
    'Working Hours',
    'Location / Notes',
  ];
  const rows = records.map((r) => [
    r.date,
    r.employeeCode,
    r.employeeName,
    r.departmentName,
    r.designation,
    formatAttendanceStatusLabel(r.effectiveStatus),
    r.isLate ? 'Late' : 'On Time',
    r.lateMinutes,
    r.checkIn || '',
    r.checkOut || '',
    r.totalWorkingMinutes > 0 ? formatMinutesToHours(r.totalWorkingMinutes) : '—',
    r.notes || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildEmployeeSummaryCsv(
  rowsData: readonly EmployeeAttendanceSummaryRow[]
): string {
  const headers = [
    'Employee Code',
    'Employee Name',
    'Department',
    'Designation',
    'Logs Recorded',
    'Present',
    'Remote',
    'Half Day',
    'Late',
    'On Leave',
    'Absent',
    'Total Working Hours',
    'Avg Working Hours',
    'Attendance Rate (%)',
  ];
  const rows = rowsData.map((r) => [
    r.employeeCode,
    r.employeeName,
    r.departmentName,
    r.designation,
    r.daysLogged,
    r.presentDays,
    r.remoteDays,
    r.halfDays,
    r.lateDays,
    r.onLeaveDays,
    r.absentDays,
    formatMinutesToHours(r.totalWorkingMinutes),
    r.avgWorkingMinutes !== null ? formatMinutesToHours(r.avgWorkingMinutes) : '—',
    r.attendanceRate !== null ? r.attendanceRate : '—',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildDepartmentSummaryCsv(
  stats: readonly DepartmentAttendanceStat[]
): string {
  const headers = [
    'Department',
    'Active Workforce',
    'Present',
    'Late',
    'On Leave',
    'Absent',
    'Attendance Rate (%)',
    'Avg Working Hours',
  ];
  const rows = stats.map((d) => [
    d.departmentName,
    d.workforceCount,
    d.presentCount,
    d.lateCount,
    d.onLeaveCount,
    d.absentCount,
    d.attendanceRate !== null ? d.attendanceRate : '—',
    d.avgWorkingMinutes !== null ? formatMinutesToHours(d.avgWorkingMinutes) : '—',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildLeaveApplicationsCsv(
  leaves: readonly EnrichedLeaveApplication[]
): string {
  const headers = [
    'Employee Code',
    'Employee Name',
    'Department',
    'Leave Type',
    'Paid',
    'Start Date',
    'End Date',
    'Total Days',
    'Status',
    'Reason',
    'Reviewed By',
    'Rejection Reason',
  ];
  const rows = leaves.map((l) => [
    l.employeeCode,
    l.employeeName,
    l.departmentName,
    l.leaveTypeName,
    l.isPaid ? 'Paid' : 'Unpaid',
    l.startDate,
    l.endDate,
    l.totalDays,
    l.status.toUpperCase(),
    l.reason,
    l.approvedByEmail || '',
    l.rejectionReason || '',
  ]);
  return buildCsvDocument(headers, rows);
}
