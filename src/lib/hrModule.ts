import { RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { getTodayIsoDate } from './crmModule.ts';
import { buildCsvDocument } from './csv.ts';
import { parseRecordTimestamp, roundCurrency } from './dashboardAnalytics.ts';

export type HrTabId =
  | 'overview'
  | 'employees'
  | 'departments'
  | 'designations'
  | 'documents'
  | 'activity';

export const EMPLOYEE_STATUS_OPTIONS = [
  'active',
  'on_leave',
  'inactive',
  'terminated',
] as const;

export type EmployeeStatusId = (typeof EMPLOYEE_STATUS_OPTIONS)[number];

export const EMPLOYMENT_TYPE_OPTIONS = [
  'full_time',
  'part_time',
  'contract',
  'intern',
] as const;

export type EmploymentTypeId = (typeof EMPLOYMENT_TYPE_OPTIONS)[number];

export type HrSortKey =
  | 'joining_desc'
  | 'joining_asc'
  | 'name_asc'
  | 'name_desc'
  | 'code_asc'
  | 'salary_desc'
  | 'salary_asc';

export interface HrPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canViewCompensation: boolean;
  canManageDepartments: boolean;
  canManageDocuments: boolean;
  canDecideLeave: boolean;
  canViewAttendance: boolean;
  canViewProjects: boolean;
  canViewTeam: boolean;
}

export interface HrFilterOptions {
  departments: Array<{ id: number; name: string }>;
  designations: string[];
  managers: Array<{ id: number; fullName: string; designation: string }>;
  employmentTypes: string[];
  statuses: string[];
}

export interface EmployeeFilterState {
  search: string;
  departmentId: string;
  designation: string;
  status: string;
  employmentType: string;
  managerId: string;
  sortKey: HrSortKey;
}

export interface HrOverviewMetrics {
  totalEmployees: number;
  activeEmployees: number;
  onLeaveEmployees: number;
  inactiveEmployees: number;
  terminatedEmployees: number;
  departmentCount: number;
  designationCount: number;
  newJoinersLast30Days: number;
  monthlyPayrollCommitment: number | null;
  averageSalary: number | null;
  presentTodayCount: number | null;
  pendingLeaveCount: number | null;
  approvedLeaveCount: number | null;
  expiringDocumentsCount: number;
  expiredDocumentsCount: number;
  totalDocumentsCount: number;
  statusDistribution: Array<{ status: string; label: string; count: number; pct: number }>;
  employmentTypeDistribution: Array<{ type: string; label: string; count: number; pct: number }>;
  departmentBreakdown: Array<{
    departmentId: number | null;
    departmentName: string;
    headcount: number;
    activeCount: number;
    pct: number;
    monthlyPayroll: number | null;
  }>;
}

export interface DepartmentSummary {
  id: number;
  name: string;
  description: string | null;
  managerId: number | null;
  managerName: string | null;
  managerDesignation: string | null;
  totalHeadcount: number;
  activeHeadcount: number;
  onLeaveHeadcount: number;
  inactiveHeadcount: number;
  designations: string[];
  monthlyPayroll: number | null;
  createdAt: string | null;
}

export interface DesignationSummary {
  designation: string;
  totalHeadcount: number;
  activeHeadcount: number;
  departments: string[];
  employmentTypes: string[];
  minSalary: number | null;
  maxSalary: number | null;
  avgSalary: number | null;
}

export interface EmergencyContactInfo {
  name?: string;
  relationship?: string;
  phone?: string;
  email?: string;
  raw?: string;
}

export interface EmployeeDocumentItem {
  id: number;
  employeeId: number;
  employeeName: string;
  employeeCode: string;
  title: string;
  fileUrl: string;
  fileType: string | null;
  expiryDate: string | null;
  expiryState: 'valid' | 'expiring_soon' | 'expired' | 'no_expiry';
  storageFileId: number | null;
  createdAt: string | null;
}

export interface HrStorageFileItem {
  id: number;
  organizationId: number;
  uploadedByUserId: number | null;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  moduleKey: string;
  downloadUrl: string;
  createdAt: string | null;
}

export interface HrAuditEntry {
  id: number | string;
  action: string;
  entityType: string;
  entityId: string;
  actorEmail: string;
  createdAt: string | null;
  summary: string;
  metadata: Record<string, any> | null;
}

export interface Employee360Profile {
  employee: any;
  department: any | null;
  assignedShift: any | null;
  reportingManager: any | null;
  directReports: any[];
  emergencyContact: EmergencyContactInfo | null;
  documents: EmployeeDocumentItem[];
  attendanceSummary: {
    permitted: boolean;
    totalLogs: number;
    presentCount: number;
    remoteCount: number;
    onLeaveCount: number;
    lateCount: number;
    totalWorkingMinutes: number;
    todayRecord: any | null;
    recentLogs: any[];
  };
  leaveSummary: {
    permitted: boolean;
    totalApplications: number;
    pendingCount: number;
    approvedCount: number;
    rejectedCount: number;
    totalApprovedDays: number;
    applications: any[];
  };
  projectsSummary: {
    permitted: boolean;
    ownedProjects: any[];
    memberProjects: any[];
    assignedTasks: any[];
    openTaskCount: number;
    doneTaskCount: number;
  };
  teamLink: {
    permitted: boolean;
    member: any | null;
  };
  auditTrail: HrAuditEntry[];
}

export interface EmployeeDraftInput {
  employeeCode?: string;
  fullName: string;
  email?: string;
  phone?: string;
  departmentId?: string | number | null;
  designation: string;
  reportingManagerId?: string | number | null;
  shiftId?: string | number | null;
  employmentType?: string;
  workLocation?: string;
  joiningDate?: string;
  status?: string;
  salary?: string | number;
}

export interface DepartmentDraftInput {
  name: string;
  description?: string;
  managerId?: string | number | null;
}

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const ALLOWED_HR_STORAGE_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
] as const;

export const MAX_HR_UPLOAD_BYTES = 10 * 1024 * 1024; // Matches server 10 MB limit

function resolveModuleViewPermission(
  permsList: readonly any[],
  effectiveRole: RoleType,
  moduleKey: string,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  if (!Array.isArray(permsList) || permsList.length === 0) {
    return effectiveRole === 'owner';
  }
  const row = permsList.find(
    (p: any) =>
      p &&
      typeof p === 'object' &&
      p.role === effectiveRole &&
      p.moduleKey === moduleKey
  );
  if (row && typeof row.canView === 'boolean') {
    return row.canView === true;
  }
  return effectiveRole === 'owner';
}

function resolveModulePermissionRow(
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
 * Resolves strict, fail-closed HR & cross-module permissions from the workspace
 * `roles_permissions` rows. Compensation visibility requires both `employees-hr:view`
 * and an elevated management/HR role (`owner` | `admin` | `manager` or `isSuperAdmin`),
 * matching the governance model documented in `modules.ts`.
 */
export function resolveHrPermissions(
  bundle: Pick<WorkspaceBundle, 'permissions'> | null | undefined,
  effectiveRole: RoleType,
  options?: { isSuperAdmin?: boolean }
): HrPermissions {
  const isSuperAdmin = Boolean(options?.isSuperAdmin);
  const permsList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];

  const hrRow = resolveModulePermissionRow(permsList, effectiveRole, 'employees-hr', isSuperAdmin);
  const canViewAttendance = resolveModuleViewPermission(
    permsList,
    effectiveRole,
    'attendance',
    isSuperAdmin
  );
  const canViewProjects = resolveModuleViewPermission(
    permsList,
    effectiveRole,
    'projects-tasks',
    isSuperAdmin
  );
  const canViewTeam = resolveModuleViewPermission(
    permsList,
    effectiveRole,
    'team',
    isSuperAdmin
  );

  const isPrivilegedHrRole =
    isSuperAdmin ||
    effectiveRole === 'owner' ||
    effectiveRole === 'admin' ||
    effectiveRole === 'manager';

  return {
    canView: hrRow.canView,
    canCreate: hrRow.canCreate,
    canEdit: hrRow.canEdit,
    canDelete: hrRow.canDelete,
    canViewCompensation: hrRow.canView && isPrivilegedHrRole,
    canManageDepartments: hrRow.canCreate,
    canManageDocuments: hrRow.canCreate || hrRow.canEdit,
    canDecideLeave: hrRow.canEdit && canViewAttendance,
    canViewAttendance,
    canViewProjects,
    canViewTeam,
  };
}

export function normalizeHrDateIso(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    return Number.isFinite(raw.getTime()) ? raw.toISOString().slice(0, 10) : '';
  }
  const str = String(raw).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const ts = parseRecordTimestamp(str);
  return ts !== null ? new Date(ts).toISOString().slice(0, 10) : '';
}

export function toNumericSalary(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || Number.isNaN(num) || num < 0) return 0;
  return roundCurrency(num);
}

export function formatEmployeeStatusLabel(status: unknown): string {
  const clean = String(status || 'active').trim().toLowerCase();
  if (clean === 'on_leave') return 'On Leave';
  if (clean === 'inactive') return 'Inactive';
  if (clean === 'terminated') return 'Terminated';
  if (clean === 'active') return 'Active';
  return clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatEmploymentTypeLabel(type: unknown): string {
  const clean = String(type || 'full_time').trim().toLowerCase();
  if (clean === 'full_time') return 'Full-time';
  if (clean === 'part_time') return 'Part-time';
  if (clean === 'contract') return 'Contract';
  if (clean === 'intern') return 'Intern';
  return clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getEmployeeInitials(fullName: unknown): string {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'HR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function parseEmergencyContact(raw: unknown): EmergencyContactInfo | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, any>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : undefined;
    const relationship =
      typeof obj.relationship === 'string' ? obj.relationship.trim() : undefined;
    const phone = typeof obj.phone === 'string' ? obj.phone.trim() : undefined;
    const email = typeof obj.email === 'string' ? obj.email.trim() : undefined;
    if (!name && !relationship && !phone && !email) return null;
    return { name, relationship, phone, email };
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (str.startsWith('{')) {
    try {
      return parseEmergencyContact(JSON.parse(str));
    } catch {
      return { raw: str };
    }
  }
  return { raw: str };
}

export function extractHrStorageFileId(
  rawUrl: unknown,
  activeOrgId?: number | null
): number | null {
  if (typeof rawUrl !== 'string') return null;
  const match = rawUrl
    .trim()
    .match(/^\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/i);
  if (!match) return null;
  const urlOrgId = Number(match[1]);
  const fileId = Number(match[2]);
  if (!fileId || Number.isNaN(fileId) || fileId <= 0) return null;
  if (activeOrgId && urlOrgId !== Number(activeOrgId)) return null;
  return fileId;
}

export function resolveDocumentExpiryState(
  expiryDate: unknown,
  todayIso: string
): 'valid' | 'expiring_soon' | 'expired' | 'no_expiry' {
  const iso = normalizeHrDateIso(expiryDate);
  if (!iso || !ISO_DATE_REGEX.test(iso)) return 'no_expiry';
  if (iso < todayIso) return 'expired';
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const expiryMs = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isFinite(todayMs) && Number.isFinite(expiryMs)) {
    const diffDays = Math.ceil((expiryMs - todayMs) / (1000 * 60 * 60 * 24));
    if (diffDays <= 30) return 'expiring_soon';
  }
  return 'valid';
}

export function extractEmployeeFilterOptions(
  employees: readonly any[],
  departments: readonly any[]
): HrFilterOptions {
  const empList = Array.isArray(employees) ? employees : [];
  const deptList = Array.isArray(departments) ? departments : [];

  const deptOptions = deptList
    .filter((d) => d && d.id && typeof d.name === 'string')
    .map((d) => ({ id: Number(d.id), name: String(d.name).trim() }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const designationSet = new Set<string>();
  const employmentTypeSet = new Set<string>(EMPLOYMENT_TYPE_OPTIONS);
  const statusSet = new Set<string>(EMPLOYEE_STATUS_OPTIONS);
  const managerIdsUsed = new Set<number>();

  for (const emp of empList) {
    if (!emp) continue;
    const des = String(emp.designation || '').trim();
    if (des) designationSet.add(des);
    const type = String(emp.employmentType || '').trim();
    if (type) employmentTypeSet.add(type);
    const status = String(emp.status || '').trim();
    if (status) statusSet.add(status);
    if (emp.reportingManagerId) managerIdsUsed.add(Number(emp.reportingManagerId));
  }

  for (const dept of deptList) {
    if (dept?.managerId) managerIdsUsed.add(Number(dept.managerId));
  }

  const managers = empList
    .filter((emp) => emp && emp.id && managerIdsUsed.has(Number(emp.id)))
    .map((emp) => ({
      id: Number(emp.id),
      fullName: String(emp.fullName || `Employee #${emp.id}`),
      designation: String(emp.designation || ''),
    }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  return {
    departments: deptOptions,
    designations: Array.from(designationSet).sort((a, b) => a.localeCompare(b)),
    managers,
    employmentTypes: Array.from(employmentTypeSet),
    statuses: Array.from(statusSet),
  };
}

export function filterAndSortEmployees(
  employees: readonly any[],
  departments: readonly any[],
  filters: EmployeeFilterState,
  options?: { canSortBySalary?: boolean }
): any[] {
  const empList = Array.isArray(employees) ? employees : [];
  const deptMap = new Map<number, string>();
  for (const d of Array.isArray(departments) ? departments : []) {
    if (d?.id) deptMap.set(Number(d.id), String(d.name || ''));
  }

  const query = filters.search.trim().toLowerCase();

  const filtered = empList.filter((emp) => {
    if (!emp || typeof emp !== 'object') return false;

    if (filters.departmentId !== 'all') {
      if (filters.departmentId === 'unassigned') {
        if (emp.departmentId !== null && emp.departmentId !== undefined && emp.departmentId !== '') {
          return false;
        }
      } else if (String(emp.departmentId ?? '') !== String(filters.departmentId)) {
        return false;
      }
    }

    if (filters.designation !== 'all') {
      if (String(emp.designation || '').trim() !== filters.designation) {
        return false;
      }
    }

    if (filters.status !== 'all') {
      if (String(emp.status || 'active').trim().toLowerCase() !== filters.status.toLowerCase()) {
        return false;
      }
    }

    if (filters.employmentType !== 'all') {
      if (
        String(emp.employmentType || 'full_time').trim().toLowerCase() !==
        filters.employmentType.toLowerCase()
      ) {
        return false;
      }
    }

    if (filters.managerId !== 'all') {
      if (String(emp.reportingManagerId ?? '') !== String(filters.managerId)) {
        return false;
      }
    }

    if (query) {
      const deptName = emp.departmentId ? deptMap.get(Number(emp.departmentId)) || '' : '';
      const haystack = [
        emp.fullName,
        emp.employeeCode,
        emp.email,
        emp.phone,
        emp.designation,
        emp.workLocation,
        deptName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
  });

  const effectiveSortKey: HrSortKey =
    !options?.canSortBySalary &&
    (filters.sortKey === 'salary_desc' || filters.sortKey === 'salary_asc')
      ? 'joining_desc'
      : filters.sortKey;

  return [...filtered].sort((a, b) => {
    switch (effectiveSortKey) {
      case 'name_asc':
        return String(a.fullName || '').localeCompare(String(b.fullName || ''));
      case 'name_desc':
        return String(b.fullName || '').localeCompare(String(a.fullName || ''));
      case 'code_asc':
        return String(a.employeeCode || '').localeCompare(String(b.employeeCode || ''));
      case 'joining_asc': {
        const da = normalizeHrDateIso(a.joiningDate) || '0000-00-00';
        const db = normalizeHrDateIso(b.joiningDate) || '0000-00-00';
        return da.localeCompare(db) || Number(a.id || 0) - Number(b.id || 0);
      }
      case 'salary_desc':
        return toNumericSalary(b.salary) - toNumericSalary(a.salary);
      case 'salary_asc':
        return toNumericSalary(a.salary) - toNumericSalary(b.salary);
      case 'joining_desc':
      default: {
        const da = normalizeHrDateIso(a.joiningDate) || '0000-00-00';
        const db = normalizeHrDateIso(b.joiningDate) || '0000-00-00';
        return db.localeCompare(da) || Number(b.id || 0) - Number(a.id || 0);
      }
    }
  });
}

export function computeHrOverviewMetrics(params: {
  employees: readonly any[];
  departments: readonly any[];
  employeeDocuments: readonly any[];
  attendance?: readonly any[];
  leaveApplications?: readonly any[];
  permissions: HrPermissions;
  todayIso?: string;
}): HrOverviewMetrics {
  const empList = Array.isArray(params.employees) ? params.employees : [];
  const deptList = Array.isArray(params.departments) ? params.departments : [];
  const docList = Array.isArray(params.employeeDocuments) ? params.employeeDocuments : [];
  const attList = Array.isArray(params.attendance) ? params.attendance : [];
  const leaveList = Array.isArray(params.leaveApplications) ? params.leaveApplications : [];
  const todayIso = params.todayIso || getTodayIsoDate();

  const totalEmployees = empList.length;
  let activeEmployees = 0;
  let onLeaveEmployees = 0;
  let inactiveEmployees = 0;
  let terminatedEmployees = 0;
  let newJoinersLast30Days = 0;
  let totalSalary = 0;
  let salaryCount = 0;

  const statusCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();
  const designationSet = new Set<string>();

  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);

  for (const emp of empList) {
    if (!emp) continue;
    const status = String(emp.status || 'active').trim().toLowerCase();
    statusCounts.set(status, (statusCounts.get(status) || 0) + 1);

    if (status === 'active') activeEmployees += 1;
    else if (status === 'on_leave') onLeaveEmployees += 1;
    else if (status === 'inactive') inactiveEmployees += 1;
    else if (status === 'terminated') terminatedEmployees += 1;

    const empType = String(emp.employmentType || 'full_time').trim().toLowerCase();
    typeCounts.set(empType, (typeCounts.get(empType) || 0) + 1);

    const des = String(emp.designation || '').trim();
    if (des) designationSet.add(des);

    const joinIso = normalizeHrDateIso(emp.joiningDate);
    if (joinIso && Number.isFinite(todayMs)) {
      const joinMs = Date.parse(`${joinIso}T00:00:00Z`);
      if (Number.isFinite(joinMs)) {
        const diffDays = (todayMs - joinMs) / (1000 * 60 * 60 * 24);
        if (diffDays >= 0 && diffDays <= 30) {
          newJoinersLast30Days += 1;
        }
      }
    }

    if (status !== 'terminated' && status !== 'inactive') {
      totalSalary += toNumericSalary(emp.salary);
      salaryCount += 1;
    }
  }

  let expiredDocumentsCount = 0;
  let expiringDocumentsCount = 0;
  for (const doc of docList) {
    const state = resolveDocumentExpiryState(doc?.expiryDate, todayIso);
    if (state === 'expired') expiredDocumentsCount += 1;
    else if (state === 'expiring_soon') expiringDocumentsCount += 1;
  }

  let presentTodayCount: number | null = null;
  let pendingLeaveCount: number | null = null;
  let approvedLeaveCount: number | null = null;

  if (params.permissions.canViewAttendance) {
    const presentEmpIds = new Set<number>();
    for (const rec of attList) {
      if (!rec) continue;
      const recDate = normalizeHrDateIso(rec.date);
      const st = String(rec.status || '').toLowerCase();
      if (recDate === todayIso && ['present', 'remote', 'half_day'].includes(st)) {
        presentEmpIds.add(Number(rec.employeeId));
      }
    }
    presentTodayCount = presentEmpIds.size;
    pendingLeaveCount = leaveList.filter(
      (l) => String(l?.status || '').toLowerCase() === 'pending'
    ).length;
    approvedLeaveCount = leaveList.filter(
      (l) => String(l?.status || '').toLowerCase() === 'approved'
    ).length;
  }

  const statusDistribution = Array.from(statusCounts.entries())
    .map(([status, count]) => ({
      status,
      label: formatEmployeeStatusLabel(status),
      count,
      pct: totalEmployees > 0 ? Math.round((count / totalEmployees) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const employmentTypeDistribution = Array.from(typeCounts.entries())
    .map(([type, count]) => ({
      type,
      label: formatEmploymentTypeLabel(type),
      count,
      pct: totalEmployees > 0 ? Math.round((count / totalEmployees) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const deptNameMap = new Map<number, string>();
  for (const d of deptList) {
    if (d?.id) deptNameMap.set(Number(d.id), String(d.name || `Dept #${d.id}`));
  }

  const deptGroups = new Map<
    string,
    { departmentId: number | null; departmentName: string; headcount: number; activeCount: number; payroll: number }
  >();

  for (const d of deptList) {
    if (!d?.id) continue;
    deptGroups.set(String(d.id), {
      departmentId: Number(d.id),
      departmentName: String(d.name || `Dept #${d.id}`),
      headcount: 0,
      activeCount: 0,
      payroll: 0,
    });
  }

  for (const emp of empList) {
    if (!emp) continue;
    const deptId = emp.departmentId ? Number(emp.departmentId) : null;
    const key = deptId && deptNameMap.has(deptId) ? String(deptId) : 'unassigned';
    const current = deptGroups.get(key) || {
      departmentId: null,
      departmentName: 'Unassigned / General',
      headcount: 0,
      activeCount: 0,
      payroll: 0,
    };
    current.headcount += 1;
    const st = String(emp.status || 'active').toLowerCase();
    if (st === 'active') current.activeCount += 1;
    if (st !== 'terminated' && st !== 'inactive') {
      current.payroll += toNumericSalary(emp.salary);
    }
    deptGroups.set(key, current);
  }

  const departmentBreakdown = Array.from(deptGroups.values())
    .map((g) => ({
      departmentId: g.departmentId,
      departmentName: g.departmentName,
      headcount: g.headcount,
      activeCount: g.activeCount,
      pct: totalEmployees > 0 ? Math.round((g.headcount / totalEmployees) * 100) : 0,
      monthlyPayroll: params.permissions.canViewCompensation ? roundCurrency(g.payroll) : null,
    }))
    .sort((a, b) => b.headcount - a.headcount || a.departmentName.localeCompare(b.departmentName));

  return {
    totalEmployees,
    activeEmployees,
    onLeaveEmployees,
    inactiveEmployees,
    terminatedEmployees,
    departmentCount: deptList.length,
    designationCount: designationSet.size,
    newJoinersLast30Days,
    monthlyPayrollCommitment: params.permissions.canViewCompensation
      ? roundCurrency(totalSalary)
      : null,
    averageSalary:
      params.permissions.canViewCompensation && salaryCount > 0
        ? roundCurrency(totalSalary / salaryCount)
        : null,
    presentTodayCount,
    pendingLeaveCount,
    approvedLeaveCount,
    expiringDocumentsCount,
    expiredDocumentsCount,
    totalDocumentsCount: docList.length,
    statusDistribution,
    employmentTypeDistribution,
    departmentBreakdown,
  };
}

export function aggregateDepartments(
  departments: readonly any[],
  employees: readonly any[],
  permissions: HrPermissions
): DepartmentSummary[] {
  const deptList = Array.isArray(departments) ? departments : [];
  const empList = Array.isArray(employees) ? employees : [];
  const empById = new Map<number, any>();
  for (const e of empList) {
    if (e?.id) empById.set(Number(e.id), e);
  }

  return deptList
    .filter((d) => d && d.id)
    .map((dept) => {
      const deptId = Number(dept.id);
      const members = empList.filter((e) => Number(e?.departmentId) === deptId);
      const manager = dept.managerId ? empById.get(Number(dept.managerId)) || null : null;
      const designations = Array.from(
        new Set(
          members
            .map((m) => String(m?.designation || '').trim())
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b));

      let activeHeadcount = 0;
      let onLeaveHeadcount = 0;
      let inactiveHeadcount = 0;
      let payroll = 0;

      for (const m of members) {
        const st = String(m?.status || 'active').toLowerCase();
        if (st === 'active') activeHeadcount += 1;
        else if (st === 'on_leave') onLeaveHeadcount += 1;
        else inactiveHeadcount += 1;
        if (st !== 'terminated' && st !== 'inactive') {
          payroll += toNumericSalary(m?.salary);
        }
      }

      return {
        id: deptId,
        name: String(dept.name || `Department #${deptId}`),
        description: dept.description ? String(dept.description) : null,
        managerId: dept.managerId ? Number(dept.managerId) : null,
        managerName: manager?.fullName ? String(manager.fullName) : null,
        managerDesignation: manager?.designation ? String(manager.designation) : null,
        totalHeadcount: members.length,
        activeHeadcount,
        onLeaveHeadcount,
        inactiveHeadcount,
        designations,
        monthlyPayroll: permissions.canViewCompensation ? roundCurrency(payroll) : null,
        createdAt: dept.createdAt ? String(dept.createdAt) : null,
      };
    })
    .sort((a, b) => b.totalHeadcount - a.totalHeadcount || a.name.localeCompare(b.name));
}

export function aggregateDesignations(
  employees: readonly any[],
  departments: readonly any[],
  permissions: HrPermissions
): DesignationSummary[] {
  const empList = Array.isArray(employees) ? employees : [];
  const deptMap = new Map<number, string>();
  for (const d of Array.isArray(departments) ? departments : []) {
    if (d?.id) deptMap.set(Number(d.id), String(d.name || ''));
  }

  const groups = new Map<string, any[]>();
  for (const emp of empList) {
    const title = String(emp?.designation || '').trim();
    if (!title) continue;
    const list = groups.get(title) || [];
    list.push(emp);
    groups.set(title, list);
  }

  return Array.from(groups.entries())
    .map(([designation, members]) => {
      const deptNames = Array.from(
        new Set(
          members
            .map((m) =>
              m?.departmentId ? deptMap.get(Number(m.departmentId)) || 'Unassigned' : 'Unassigned'
            )
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b));

      const employmentTypes = Array.from(
        new Set(
          members.map((m) => formatEmploymentTypeLabel(m?.employmentType || 'full_time'))
        )
      );

      const activeHeadcount = members.filter(
        (m) => String(m?.status || 'active').toLowerCase() === 'active'
      ).length;

      let minSalary: number | null = null;
      let maxSalary: number | null = null;
      let avgSalary: number | null = null;

      if (permissions.canViewCompensation && members.length > 0) {
        const salaries = members.map((m) => toNumericSalary(m?.salary));
        minSalary = roundCurrency(Math.min(...salaries));
        maxSalary = roundCurrency(Math.max(...salaries));
        avgSalary = roundCurrency(salaries.reduce((s, v) => s + v, 0) / salaries.length);
      }

      return {
        designation,
        totalHeadcount: members.length,
        activeHeadcount,
        departments: deptNames,
        employmentTypes,
        minSalary,
        maxSalary,
        avgSalary,
      };
    })
    .sort((a, b) => b.totalHeadcount - a.totalHeadcount || a.designation.localeCompare(b.designation));
}

export function buildEmployeeDocumentsList(params: {
  employeeDocuments: readonly any[];
  employees: readonly any[];
  activeOrgId?: number | null;
  todayIso?: string;
}): EmployeeDocumentItem[] {
  const docs = Array.isArray(params.employeeDocuments) ? params.employeeDocuments : [];
  const empMap = new Map<number, any>();
  for (const emp of Array.isArray(params.employees) ? params.employees : []) {
    if (emp?.id) empMap.set(Number(emp.id), emp);
  }
  const todayIso = params.todayIso || getTodayIsoDate();

  return docs
    .filter((d) => d && d.id)
    .map((doc) => {
      const empId = Number(doc.employeeId);
      const emp = empMap.get(empId);
      const fileUrl = String(doc.fileUrl || '');
      return {
        id: Number(doc.id),
        employeeId: empId,
        employeeName: String(emp?.fullName || `Employee #${empId}`),
        employeeCode: String(emp?.employeeCode || '—'),
        title: String(doc.title || 'Untitled Document'),
        fileUrl,
        fileType: doc.fileType ? String(doc.fileType) : null,
        expiryDate: doc.expiryDate ? normalizeHrDateIso(doc.expiryDate) : null,
        expiryState: resolveDocumentExpiryState(doc.expiryDate, todayIso),
        storageFileId: extractHrStorageFileId(fileUrl, params.activeOrgId),
        createdAt: doc.createdAt ? String(doc.createdAt) : null,
      };
    })
    .sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return tb - ta || b.id - a.id;
    });
}

const HR_CORE_ENTITY_TYPES = new Set([
  'employee',
  'department',
  'employee_document',
]);
const HR_ATTENDANCE_ENTITY_TYPES = new Set([
  'attendance',
  'leave_application',
  'leave_type',
  'shift',
  'holiday',
]);

function redactHrMetadata(
  rawMeta: unknown,
  canViewCompensation: boolean
): Record<string, any> | null {
  if (!rawMeta) return null;
  let parsed: Record<string, any> | null = null;
  if (typeof rawMeta === 'string') {
    try {
      const candidate = JSON.parse(rawMeta);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate;
      }
    } catch {
      return null;
    }
  } else if (typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    parsed = { ...(rawMeta as Record<string, any>) };
  }
  if (!parsed) return null;
  if (!canViewCompensation) {
    const clone = { ...parsed };
    if ('salary' in clone) clone.salary = '[REDACTED]';
    if ('compensation' in clone) clone.compensation = '[REDACTED]';
    return clone;
  }
  return parsed;
}

function summarizeHrAuditEntry(
  log: any,
  meta: Record<string, any> | null
): string {
  const action = String(log?.action || '').toUpperCase();
  const entityType = String(log?.entityType || '').toLowerCase();
  if (entityType === 'employee') {
    const name = meta?.fullName || `Employee #${log?.entityId || ''}`;
    if (action.includes('CREATED')) return `Onboarded ${name}${meta?.designation ? ` (${meta.designation})` : ''}`;
    return `${action.replace(/_/g, ' ')} — ${name}`;
  }
  if (entityType === 'department') {
    const name = meta?.name || `Department #${log?.entityId || ''}`;
    if (action.includes('CREATED')) return `Created department ${name}`;
    return `${action.replace(/_/g, ' ')} — ${name}`;
  }
  if (entityType === 'leave_application') {
    const dates = meta?.startDate && meta?.endDate ? ` (${meta.startDate} → ${meta.endDate})` : '';
    return `${action.replace(/_/g, ' ')}${dates}`;
  }
  if (entityType === 'attendance') {
    return `${action.replace(/_/g, ' ')} (${meta?.checkInLoc || meta?.workingMinutes ? `${meta.workingMinutes}m logged` : `Emp #${meta?.employeeId || log?.entityId || ''}`})`;
  }
  return `${action.replace(/_/g, ' ')} (${entityType} #${log?.entityId || ''})`;
}

export function filterHrAuditLogs(
  auditLogs: readonly any[],
  permissions: HrPermissions,
  options?: { employeeId?: number | null; search?: string }
): HrAuditEntry[] {
  if (!permissions.canView || !Array.isArray(auditLogs)) return [];
  const targetEmployeeId = options?.employeeId ? Number(options.employeeId) : null;
  const search = (options?.search || '').trim().toLowerCase();

  const entries: HrAuditEntry[] = [];

  for (const log of auditLogs) {
    if (!log || typeof log !== 'object') continue;
    const entityType = String(log.entityType || '').trim().toLowerCase();
    const isCoreHr = HR_CORE_ENTITY_TYPES.has(entityType);
    const isAttendanceHr = HR_ATTENDANCE_ENTITY_TYPES.has(entityType);

    if (!isCoreHr && !(isAttendanceHr && permissions.canViewAttendance)) {
      continue;
    }

    const meta = redactHrMetadata(log.metadataJson ?? log.metadata, permissions.canViewCompensation);

    if (targetEmployeeId) {
      const entityMatchesEmployee =
        entityType === 'employee' && Number(log.entityId) === targetEmployeeId;
      const metaMatchesEmployee =
        Number(meta?.employeeId) === targetEmployeeId ||
        Number(meta?.reportingManagerId) === targetEmployeeId ||
        Number(meta?.managerId) === targetEmployeeId;
      if (!entityMatchesEmployee && !metaMatchesEmployee) continue;
    }

    const summary = summarizeHrAuditEntry(log, meta);
    const actorEmail = String(log.actorEmail || 'system');

    if (search) {
      const hay = `${log.action || ''} ${entityType} ${actorEmail} ${summary}`.toLowerCase();
      if (!hay.includes(search)) continue;
    }

    entries.push({
      id: log.id ?? `${entityType}-${log.entityId}-${log.createdAt}`,
      action: String(log.action || 'HR_EVENT'),
      entityType,
      entityId: String(log.entityId || ''),
      actorEmail,
      createdAt: log.createdAt ? String(log.createdAt) : null,
      summary,
      metadata: meta,
    });
  }

  return entries.sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return tb - ta;
  });
}

export function buildEmployee360Profile(params: {
  employee: any;
  bundle: any;
  permissions: HrPermissions;
  activeOrgId?: number | null;
  todayIso?: string;
}): Employee360Profile {
  const { employee, bundle, permissions, activeOrgId } = params;
  const todayIso = params.todayIso || getTodayIsoDate();
  const empId = Number(employee?.id);

  const employees = Array.isArray(bundle?.employees) ? bundle.employees : [];
  const departments = Array.isArray(bundle?.departments) ? bundle.departments : [];
  const allDocs = Array.isArray(bundle?.employeeDocuments) ? bundle.employeeDocuments : [];

  const shifts = Array.isArray(bundle?.shifts) ? bundle.shifts : [];

  const department = employee?.departmentId
    ? departments.find((d: any) => Number(d?.id) === Number(employee.departmentId)) || null
    : null;

  const assignedShift = employee?.shiftId
    ? shifts.find((s: any) => Number(s?.id) === Number(employee.shiftId)) || null
    : null;

  const reportingManager = employee?.reportingManagerId
    ? employees.find((e: any) => Number(e?.id) === Number(employee.reportingManagerId)) || null
    : null;

  const directReports = employees
    .filter((e: any) => Number(e?.reportingManagerId) === empId && Number(e?.id) !== empId)
    .sort((a: any, b: any) => String(a.fullName || '').localeCompare(String(b.fullName || '')));

  const documents = buildEmployeeDocumentsList({
    employeeDocuments: allDocs.filter((d: any) => Number(d?.employeeId) === empId),
    employees: [employee],
    activeOrgId,
    todayIso,
  });

  // Attendance & Leave (strictly gated by attendance:view)
  const rawAttendance = permissions.canViewAttendance && Array.isArray(bundle?.attendance)
    ? bundle.attendance.filter((a: any) => Number(a?.employeeId) === empId)
    : [];
  const sortedAttendance = [...rawAttendance].sort((a, b) =>
    String(b?.date || '').localeCompare(String(a?.date || ''))
  );
  const todayRecord =
    sortedAttendance.find((a) => normalizeHrDateIso(a?.date) === todayIso) || null;

  const rawLeaves = permissions.canViewAttendance && Array.isArray(bundle?.leaveApplications)
    ? bundle.leaveApplications.filter((l: any) => Number(l?.employeeId) === empId)
    : [];
  const leaveTypesMap = new Map<number, any>();
  for (const lt of Array.isArray(bundle?.leaveTypes) ? bundle.leaveTypes : []) {
    if (lt?.id) leaveTypesMap.set(Number(lt.id), lt);
  }
  const enrichedLeaves = [...rawLeaves]
    .map((l) => ({
      ...l,
      leaveTypeName: leaveTypesMap.get(Number(l?.leaveTypeId))?.name || 'Leave',
    }))
    .sort((a, b) => String(b?.startDate || '').localeCompare(String(a?.startDate || '')));

  // Projects & Tasks (strictly gated by projects-tasks:view)
  let ownedProjects: any[] = [];
  let memberProjects: any[] = [];
  let assignedTasks: any[] = [];
  if (permissions.canViewProjects) {
    const projects = Array.isArray(bundle?.projects) ? bundle.projects : [];
    const projectMembers = Array.isArray(bundle?.projectMembers) ? bundle.projectMembers : [];
    const tasks = Array.isArray(bundle?.tasks) ? bundle.tasks : [];

    ownedProjects = projects.filter((p: any) => Number(p?.ownerId) === empId);
    const memberProjectIds = new Set(
      projectMembers
        .filter((pm: any) => Number(pm?.employeeId) === empId)
        .map((pm: any) => Number(pm.projectId))
    );
    memberProjects = projects.filter((p: any) => memberProjectIds.has(Number(p?.id)));

    const empNameLower = String(employee?.fullName || '').trim().toLowerCase();
    assignedTasks = tasks.filter((t: any) => {
      if (Number(t?.assigneeId) === empId) return true;
      if (empNameLower && String(t?.assigneeName || '').trim().toLowerCase() === empNameLower) {
        return true;
      }
      return false;
    });
  }

  // Team Member Link (strictly gated by team:view)
  let linkedMember: any | null = null;
  if (permissions.canViewTeam && Array.isArray(bundle?.members)) {
    const empUserId = employee?.userId ? Number(employee.userId) : null;
    const empEmail = String(employee?.email || '').trim().toLowerCase();
    linkedMember =
      bundle.members.find((m: any) => {
        if (empUserId && Number(m?.userId) === empUserId) return true;
        if (empEmail && String(m?.email || '').trim().toLowerCase() === empEmail) return true;
        return false;
      }) || null;
  }

  const auditTrail = filterHrAuditLogs(bundle?.auditLogs || [], permissions, {
    employeeId: empId,
  });

  return {
    employee,
    department,
    assignedShift,
    reportingManager,
    directReports,
    emergencyContact: parseEmergencyContact(employee?.emergencyContactJson),
    documents,
    attendanceSummary: {
      permitted: permissions.canViewAttendance,
      totalLogs: sortedAttendance.length,
      presentCount: sortedAttendance.filter(
        (a) => String(a?.status || '').toLowerCase() === 'present'
      ).length,
      remoteCount: sortedAttendance.filter(
        (a) => String(a?.status || '').toLowerCase() === 'remote'
      ).length,
      onLeaveCount: sortedAttendance.filter(
        (a) => String(a?.status || '').toLowerCase() === 'on_leave'
      ).length,
      lateCount: sortedAttendance.filter((a) => Number(a?.lateMinutes || 0) > 0).length,
      totalWorkingMinutes: sortedAttendance.reduce(
        (sum, a) => sum + Math.max(0, Number(a?.totalWorkingMinutes || 0)),
        0
      ),
      todayRecord,
      recentLogs: sortedAttendance.slice(0, 10),
    },
    leaveSummary: {
      permitted: permissions.canViewAttendance,
      totalApplications: enrichedLeaves.length,
      pendingCount: enrichedLeaves.filter(
        (l) => String(l?.status || '').toLowerCase() === 'pending'
      ).length,
      approvedCount: enrichedLeaves.filter(
        (l) => String(l?.status || '').toLowerCase() === 'approved'
      ).length,
      rejectedCount: enrichedLeaves.filter(
        (l) => String(l?.status || '').toLowerCase() === 'rejected'
      ).length,
      totalApprovedDays: enrichedLeaves
        .filter((l) => String(l?.status || '').toLowerCase() === 'approved')
        .reduce((sum, l) => sum + Math.max(0, Number(l?.totalDays || 0)), 0),
      applications: enrichedLeaves.slice(0, 10),
    },
    projectsSummary: {
      permitted: permissions.canViewProjects,
      ownedProjects,
      memberProjects,
      assignedTasks: assignedTasks.slice(0, 15),
      openTaskCount: assignedTasks.filter(
        (t) => String(t?.status || '').toLowerCase() !== 'done'
      ).length,
      doneTaskCount: assignedTasks.filter(
        (t) => String(t?.status || '').toLowerCase() === 'done'
      ).length,
    },
    teamLink: {
      permitted: permissions.canViewTeam,
      member: linkedMember,
    },
    auditTrail,
  };
}

export function validateEmployeeDraft(
  draft: EmployeeDraftInput,
  existingEmployees: readonly any[] = []
): ValidationResult {
  const errors: Record<string, string> = {};
  const list = Array.isArray(existingEmployees) ? existingEmployees : [];

  const fullName = String(draft.fullName || '').trim();
  if (fullName.length < 2) {
    errors.fullName = 'Full name must be at least 2 characters.';
  } else if (fullName.length > 140) {
    errors.fullName = 'Full name cannot exceed 140 characters.';
  }

  const designation = String(draft.designation || '').trim();
  if (designation.length < 2) {
    errors.designation = 'Designation is required (minimum 2 characters).';
  } else if (designation.length > 120) {
    errors.designation = 'Designation cannot exceed 120 characters.';
  }

  const code = String(draft.employeeCode || '').trim();
  if (code) {
    if (code.length > 40) {
      errors.employeeCode = 'Employee code cannot exceed 40 characters.';
    } else if (
      list.some(
        (emp) => String(emp?.employeeCode || '').trim().toLowerCase() === code.toLowerCase()
      )
    ) {
      errors.employeeCode = `Employee code '${code}' already exists in this workspace.`;
    }
  }

  const email = String(draft.email || '').trim().toLowerCase();
  if (email) {
    if (!EMAIL_REGEX.test(email)) {
      errors.email = 'Enter a valid work email address.';
    } else if (
      list.some((emp) => String(emp?.email || '').trim().toLowerCase() === email)
    ) {
      errors.email = `An employee with email '${email}' already exists.`;
    }
  }

  const phone = String(draft.phone || '').trim();
  if (phone && phone.replace(/[^0-9]/g, '').length < 6) {
    errors.phone = 'Enter a valid phone number (at least 6 digits).';
  }

  const joiningDate = String(draft.joiningDate || '').trim();
  if (!joiningDate || !ISO_DATE_REGEX.test(joiningDate)) {
    errors.joiningDate = 'Joining date must be in YYYY-MM-DD format.';
  }

  if (draft.salary !== undefined && draft.salary !== '' && draft.salary !== null) {
    const sal = Number(draft.salary);
    if (!Number.isFinite(sal) || Number.isNaN(sal) || sal < 0) {
      errors.salary = 'Salary must be zero or a positive number.';
    } else if (sal > 999999999.99) {
      errors.salary = 'Salary exceeds the supported upper bound.';
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function validateDepartmentDraft(
  draft: DepartmentDraftInput,
  existingDepartments: readonly any[] = []
): ValidationResult {
  const errors: Record<string, string> = {};
  const list = Array.isArray(existingDepartments) ? existingDepartments : [];
  const name = String(draft.name || '').trim();

  if (name.length < 2) {
    errors.name = 'Department name must be at least 2 characters.';
  } else if (name.length > 100) {
    errors.name = 'Department name cannot exceed 100 characters.';
  } else if (
    list.some((d) => String(d?.name || '').trim().toLowerCase() === name.toLowerCase())
  ) {
    errors.name = `Department '${name}' already exists in this workspace.`;
  }

  if (draft.description && String(draft.description).trim().length > 400) {
    errors.description = 'Description cannot exceed 400 characters.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function generateSuggestedEmployeeCode(existingEmployees: readonly any[]): string {
  const list = Array.isArray(existingEmployees) ? existingEmployees : [];
  const used = new Set(
    list.map((e) => String(e?.employeeCode || '').trim().toUpperCase())
  );
  let nextNum = list.length + 101;
  while (used.has(`EMP-${nextNum}`)) {
    nextNum += 1;
  }
  return `EMP-${nextNum}`;
}

export function buildEmployeesCsv(
  employees: readonly any[],
  departments: readonly any[],
  options: { includeCompensation: boolean }
): string {
  const empList = Array.isArray(employees) ? employees : [];
  const deptMap = new Map<number, string>();
  for (const d of Array.isArray(departments) ? departments : []) {
    if (d?.id) deptMap.set(Number(d.id), String(d.name || ''));
  }
  const empNameMap = new Map<number, string>();
  for (const e of empList) {
    if (e?.id) empNameMap.set(Number(e.id), String(e.fullName || ''));
  }

  const headers = [
    'Employee Code',
    'Full Name',
    'Designation',
    'Department',
    'Status',
    'Employment Type',
    'Work Location',
    'Joining Date',
    'Email',
    'Phone',
    'Reporting Manager',
  ];
  if (options.includeCompensation) {
    headers.push('Monthly Salary');
  }

  const rows = empList.map((emp) => {
    const baseRow: Array<string | number> = [
      String(emp?.employeeCode || ''),
      String(emp?.fullName || ''),
      String(emp?.designation || ''),
      emp?.departmentId ? deptMap.get(Number(emp.departmentId)) || 'General' : 'General',
      formatEmployeeStatusLabel(emp?.status),
      formatEmploymentTypeLabel(emp?.employmentType),
      String(emp?.workLocation || ''),
      normalizeHrDateIso(emp?.joiningDate),
      String(emp?.email || ''),
      String(emp?.phone || ''),
      emp?.reportingManagerId
        ? empNameMap.get(Number(emp.reportingManagerId)) || ''
        : '',
    ];
    if (options.includeCompensation) {
      baseRow.push(toNumericSalary(emp?.salary).toFixed(2));
    }
    return baseRow;
  });

  return buildCsvDocument(headers, rows);
}
