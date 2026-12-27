import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  LayoutGrid,
  List,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  aggregateDepartments,
  aggregateDesignations,
  buildEmployeeDocumentsList,
  buildEmployeesCsv,
  computeHrOverviewMetrics,
  EMPLOYEE_STATUS_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  extractEmployeeFilterOptions,
  filterAndSortEmployees,
  filterHrAuditLogs,
  formatEmployeeStatusLabel,
  formatEmploymentTypeLabel,
  HrSortKey,
  HrStorageFileItem,
  HrTabId,
  resolveHrPermissions,
  toNumericSalary,
} from '../../lib/hrModule.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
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
  EmployeeAvatar,
  formatFileSize,
  formatHrDate,
  formatHrTenure,
  formatHrTimestamp,
  getDocumentExpiryLabel,
  getDocumentExpiryTone,
  getEmployeeStatusTone,
  getEmploymentTypeTone,
} from './hr/HrStatusBadges.tsx';
import { EmployeeFormModal } from './hr/EmployeeFormModal.tsx';
import { DepartmentFormModal } from './hr/DepartmentFormModal.tsx';
import { HrStorageUploadModal } from './hr/HrStorageUploadModal.tsx';
import { EmployeeDetailDrawer } from './hr/EmployeeDetailDrawer.tsx';

const PAGE_SIZE = 10;

interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  execute: () => Promise<void>;
}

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

function triggerSignedUrlNavigation(signedUrl: string) {
  const anchor = document.createElement('a');
  anchor.href = signedUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export const HrModuleView: React.FC = () => {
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
    formatCurrency,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<HrTabId>('overview');

  // Directory filters, sort, layout, pagination
  const [searchTerm, setSearchTerm] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [designationFilter, setDesignationFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [employmentTypeFilter, setEmploymentTypeFilter] = useState('all');
  const [managerFilter, setManagerFilter] = useState('all');
  const [sortKey, setSortKey] = useState<HrSortKey>('joining_desc');
  const [directoryViewMode, setDirectoryViewMode] = useState<'table' | 'grid'>('table');
  const [directoryPage, setDirectoryPage] = useState(1);

  // Documents tab filters & HR Storage Vault state
  const [docSearch, setDocSearch] = useState('');
  const [docExpiryFilter, setDocExpiryFilter] = useState('all');
  const [vaultFiles, setVaultFiles] = useState<HrStorageFileItem[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);

  // Activity tab filter
  const [activitySearch, setActivitySearch] = useState('');

  // Modals, Drawer & Feedback
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [departmentModalOpen, setDepartmentModalOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const permissions = useMemo(
    () =>
      resolveHrPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );

  const activeOrgId = activeOrg?.id ?? bundle?.organization?.id ?? null;
  const currencyCode = activeOrg?.currency || bundle?.organization?.currency || 'USD';

  const employees = useMemo(
    () => (Array.isArray(bundle?.employees) ? bundle.employees : []),
    [bundle?.employees]
  );
  const departments = useMemo(
    () => (Array.isArray(bundle?.departments) ? bundle.departments : []),
    [bundle?.departments]
  );
  const employeeDocuments = useMemo(
    () => (Array.isArray(bundle?.employeeDocuments) ? bundle.employeeDocuments : []),
    [bundle?.employeeDocuments]
  );
  const attendance = useMemo(
    () => (Array.isArray(bundle?.attendance) ? bundle.attendance : []),
    [bundle?.attendance]
  );
  const leaveApplications = useMemo(
    () => (Array.isArray(bundle?.leaveApplications) ? bundle.leaveApplications : []),
    [bundle?.leaveApplications]
  );
  const leaveTypes = useMemo(
    () => (Array.isArray(bundle?.leaveTypes) ? bundle.leaveTypes : []),
    [bundle?.leaveTypes]
  );

  const loadHrVaultFiles = useCallback(async () => {
    if (!activeOrgId || !permissions.canView) return;
    setVaultLoading(true);
    setVaultError(null);
    try {
      const res = await apiRequest<{ files?: HrStorageFileItem[] }>(
        '/storage/files?module=employees-hr',
        { method: 'GET', skipRefresh: true }
      );
      setVaultFiles(Array.isArray(res?.files) ? res.files : []);
    } catch (err: any) {
      setVaultError(err?.message || 'Unable to load HR vault files.');
    } finally {
      setVaultLoading(false);
    }
  }, [activeOrgId, permissions.canView, apiRequest]);

  useEffect(() => {
    if (activeTab === 'documents' && permissions.canView) {
      void loadHrVaultFiles();
    }
  }, [activeTab, permissions.canView, loadHrVaultFiles]);

  const overviewMetrics = useMemo(
    () =>
      computeHrOverviewMetrics({
        employees,
        departments,
        employeeDocuments,
        attendance,
        leaveApplications,
        permissions,
      }),
    [employees, departments, employeeDocuments, attendance, leaveApplications, permissions]
  );

  const filterOptions = useMemo(
    () => extractEmployeeFilterOptions(employees, departments),
    [employees, departments]
  );

  const departmentNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const d of departments) {
      if (d?.id) map.set(Number(d.id), String(d.name || ''));
    }
    return map;
  }, [departments]);

  const employeeNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const e of employees) {
      if (e?.id) map.set(Number(e.id), String(e.fullName || ''));
    }
    return map;
  }, [employees]);

  const filteredEmployees = useMemo(
    () =>
      filterAndSortEmployees(
        employees,
        departments,
        {
          search: searchTerm,
          departmentId: departmentFilter,
          designation: designationFilter,
          status: statusFilter,
          employmentType: employmentTypeFilter,
          managerId: managerFilter,
          sortKey,
        },
        { canSortBySalary: permissions.canViewCompensation }
      ),
    [
      employees,
      departments,
      searchTerm,
      departmentFilter,
      designationFilter,
      statusFilter,
      employmentTypeFilter,
      managerFilter,
      sortKey,
      permissions.canViewCompensation,
    ]
  );

  const directoryPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredEmployees.length,
        currentPage: directoryPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredEmployees.length, directoryPage]
  );

  const pagedEmployees = useMemo(
    () =>
      filteredEmployees.slice(
        directoryPagination.startIndex,
        directoryPagination.endIndex
      ),
    [filteredEmployees, directoryPagination.startIndex, directoryPagination.endIndex]
  );

  useEffect(() => {
    setDirectoryPage(1);
  }, [
    searchTerm,
    departmentFilter,
    designationFilter,
    statusFilter,
    employmentTypeFilter,
    managerFilter,
    sortKey,
  ]);

  const departmentSummaries = useMemo(
    () => aggregateDepartments(departments, employees, permissions),
    [departments, employees, permissions]
  );

  const designationSummaries = useMemo(
    () => aggregateDesignations(employees, departments, permissions),
    [employees, departments, permissions]
  );

  const allDocumentsList = useMemo(
    () =>
      buildEmployeeDocumentsList({
        employeeDocuments,
        employees,
        activeOrgId,
      }),
    [employeeDocuments, employees, activeOrgId]
  );

  const filteredDocuments = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return allDocumentsList.filter((doc) => {
      if (docExpiryFilter !== 'all' && doc.expiryState !== docExpiryFilter) return false;
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.employeeName.toLowerCase().includes(q) ||
        doc.employeeCode.toLowerCase().includes(q) ||
        (doc.fileType || '').toLowerCase().includes(q)
      );
    });
  }, [allDocumentsList, docSearch, docExpiryFilter]);

  const filteredVaultFiles = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return vaultFiles;
    return vaultFiles.filter(
      (f) =>
        f.originalFilename.toLowerCase().includes(q) ||
        f.mimeType.toLowerCase().includes(q)
    );
  }, [vaultFiles, docSearch]);

  const hrAuditEntries = useMemo(
    () =>
      filterHrAuditLogs(bundle?.auditLogs || [], permissions, {
        search: activitySearch,
      }),
    [bundle?.auditLogs, permissions, activitySearch]
  );

  const pendingLeaveQueue = useMemo(() => {
    if (!permissions.canViewAttendance) return [];
    const empMap = new Map<number, any>();
    for (const e of employees) {
      if (e?.id) empMap.set(Number(e.id), e);
    }
    const ltMap = new Map<number, string>();
    for (const lt of leaveTypes) {
      if (lt?.id) ltMap.set(Number(lt.id), String(lt.name || 'Leave'));
    }
    return leaveApplications
      .filter((l: any) => String(l?.status || '').toLowerCase() === 'pending')
      .map((l: any) => ({
        ...l,
        employeeName: empMap.get(Number(l.employeeId))?.fullName || `Employee #${l.employeeId}`,
        employeeDesignation: empMap.get(Number(l.employeeId))?.designation || '',
        leaveTypeName: ltMap.get(Number(l.leaveTypeId)) || 'Leave',
      }))
      .slice(0, 8);
  }, [permissions.canViewAttendance, leaveApplications, employees, leaveTypes]);

  const selectedEmployee = useMemo(
    () => employees.find((e: any) => Number(e?.id) === Number(selectedEmployeeId)) || null,
    [employees, selectedEmployeeId]
  );

  const handleDownloadStorageFile = useCallback(
    async (fileId: number) => {
      setDownloadingId(fileId);
      try {
        const res = await apiRequest<{ signedUrl?: string }>(
          `/storage/download/${fileId}`,
          { method: 'GET', skipRefresh: true }
        );
        if (!res?.signedUrl) {
          throw new Error('Signed download link was not returned by storage service.');
        }
        triggerSignedUrlNavigation(res.signedUrl);
      } catch (err: any) {
        setToast({
          tone: 'error',
          message: err?.message || 'Unable to generate secure download link.',
        });
      } finally {
        setDownloadingId(null);
      }
    },
    [apiRequest]
  );

  const handleRequestLeaveDecision = useCallback(
    (leaveId: number, decision: 'approved' | 'rejected', employeeName: string) => {
      if (!activeOrgId || !permissions.canDecideLeave) return;
      setPendingConfirm({
        title: `${decision === 'approved' ? 'Approve' : 'Reject'} Leave Request`,
        description: `Are you sure you want to mark ${employeeName}'s leave application as ${decision}?`,
        confirmLabel: decision === 'approved' ? 'Approve Leave' : 'Reject Leave',
        danger: decision === 'rejected',
        execute: async () => {
          await apiRequest(`/organizations/${activeOrgId}/leave-applications/${leaveId}/decision`, {
            method: 'POST',
            body: { status: decision },
          });
          setToast({
            tone: 'success',
            message: `Leave application for ${employeeName} ${decision}.`,
          });
        },
      });
    },
    [activeOrgId, permissions.canDecideLeave, apiRequest]
  );

  const handleRequestDeleteVaultFile = useCallback(
    (file: HrStorageFileItem) => {
      if (!permissions.canDelete && !permissions.canEdit) return;
      setPendingConfirm({
        title: 'Delete HR Vault File',
        description: `Permanently delete '${file.originalFilename}' from encrypted HR storage?`,
        confirmLabel: 'Delete File',
        danger: true,
        execute: async () => {
          await apiRequest(`/storage/files/${file.id}`, {
            method: 'DELETE',
            skipRefresh: true,
          });
          setToast({
            tone: 'success',
            message: `Deleted '${file.originalFilename}' from HR storage.`,
          });
          await loadHrVaultFiles();
        },
      });
    },
    [permissions.canDelete, permissions.canEdit, apiRequest, loadHrVaultFiles]
  );

  const handleConfirmExecute = async () => {
    if (!pendingConfirm) return;
    setConfirmSubmitting(true);
    try {
      await pendingConfirm.execute();
      setPendingConfirm(null);
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err?.message || 'Action failed.',
      });
      setPendingConfirm(null);
    } finally {
      setConfirmSubmitting(false);
    }
  };

  const handleExportCsv = () => {
    if (!permissions.canView) return;
    const csv = buildEmployeesCsv(filteredEmployees, departments, {
      includeCompensation: permissions.canViewCompensation,
    });
    const slug = (activeOrg?.slug || 'workspace').replace(/[^a-z0-9-_]/gi, '-');
    triggerCsvDownload(`nexora-employees-${slug}.csv`, csv);
    setToast({
      tone: 'success',
      message: permissions.canViewCompensation
        ? `Exported ${filteredEmployees.length} employee record(s) to CSV.`
        : `Exported ${filteredEmployees.length} employee record(s) (compensation omitted by RBAC).`,
    });
  };

  const handleJumpToDirectoryForDepartment = (deptId: number | null) => {
    setDepartmentFilter(deptId ? String(deptId) : 'unassigned');
    setDesignationFilter('all');
    setActiveTab('employees');
  };

  const handleJumpToDirectoryForDesignation = (designation: string) => {
    setDesignationFilter(designation);
    setDepartmentFilter('all');
    setActiveTab('employees');
  };

  const handleClearDirectoryFilters = () => {
    setSearchTerm('');
    setDepartmentFilter('all');
    setDesignationFilter('all');
    setStatusFilter('all');
    setEmploymentTypeFilter('all');
    setManagerFilter('all');
    setSortKey('joining_desc');
  };

  const hasActiveDirectoryFilters =
    Boolean(searchTerm.trim()) ||
    departmentFilter !== 'all' ||
    designationFilter !== 'all' ||
    statusFilter !== 'all' ||
    employmentTypeFilter !== 'all' ||
    managerFilter !== 'all';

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
        title="Unable to load HR workspace"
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
              Employees & HR Access Restricted
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your current workspace role ({String(effectiveRole || '').toUpperCase()}) does not have
              view permissions configured for the Employees & HR module. Contact a workspace Owner or
              Admin to review role permissions.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  const hrTabs = [
    { id: 'overview', label: 'HR Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    {
      id: 'employees',
      label: 'Employees',
      icon: <Users className="w-3.5 h-3.5" />,
      badge: employees.length,
    },
    {
      id: 'departments',
      label: 'Departments',
      icon: <Building2 className="w-3.5 h-3.5" />,
      badge: departments.length,
    },
    {
      id: 'designations',
      label: 'Designations',
      icon: <Award className="w-3.5 h-3.5" />,
      badge: designationSummaries.length,
    },
    {
      id: 'documents',
      label: 'Employee Documents',
      icon: <FileText className="w-3.5 h-3.5" />,
      badge: allDocumentsList.length,
    },
    {
      id: 'activity',
      label: 'HR Activity',
      icon: <Clock className="w-3.5 h-3.5" />,
    },
  ];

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
            Employees & HR
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Workforce directory, departments, role hierarchy, confidential documents, and leave governance for{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {activeOrg?.name || 'your workspace'}
            </span>
            .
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
          {employees.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              leftIcon={<Download className="w-3.5 h-3.5" />}
            >
              Export CSV
            </Button>
          )}
          {permissions.canManageDepartments && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDepartmentModalOpen(true)}
              leftIcon={<Building2 className="w-3.5 h-3.5" />}
            >
              New Department
            </Button>
          )}
          {permissions.canCreate && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => setEmployeeModalOpen(true)}
              leftIcon={<UserPlus className="w-3.5 h-3.5" />}
            >
              Onboard Employee
            </Button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <Tabs
        tabs={hrTabs}
        activeTab={activeTab}
        onChange={(id) => setActiveTab(id as HrTabId)}
        ariaLabel="Employees and HR workspace sections"
      />

      {/* TAB 1: HR OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiCard
              label="Total Workforce"
              value={overviewMetrics.totalEmployees}
              subtext={`${overviewMetrics.activeEmployees} active · ${overviewMetrics.newJoinersLast30Days} joined in 30d`}
              icon={<Users className="w-4 h-4" />}
            />
            <KpiCard
              label="Departments & Roles"
              value={`${overviewMetrics.departmentCount} / ${overviewMetrics.designationCount}`}
              subtext="Departments / distinct designations"
              icon={<Building2 className="w-4 h-4" />}
            />
            {permissions.canViewCompensation ? (
              <KpiCard
                label="Monthly Payroll Commitment"
                value={formatCurrency(overviewMetrics.monthlyPayrollCommitment ?? 0)}
                subtext={
                  overviewMetrics.averageSalary !== null
                    ? `Avg ${formatCurrency(overviewMetrics.averageSalary)} / active member`
                    : 'No active payroll entries'
                }
                icon={<Wallet className="w-4 h-4" />}
              />
            ) : (
              <KpiCard
                label="Compensation Access"
                value="Restricted"
                subtext="Owner, Admin, or Manager role required"
                icon={<Lock className="w-4 h-4" />}
              />
            )}
            {permissions.canViewAttendance ? (
              <KpiCard
                label="Present Today"
                value={overviewMetrics.presentTodayCount ?? 0}
                subtext={`${overviewMetrics.pendingLeaveCount ?? 0} pending leave request(s)`}
                icon={<CheckCircle2 className="w-4 h-4" />}
              />
            ) : (
              <KpiCard
                label="Employee Documents"
                value={overviewMetrics.totalDocumentsCount}
                subtext={
                  overviewMetrics.expiredDocumentsCount + overviewMetrics.expiringDocumentsCount > 0
                    ? `${overviewMetrics.expiredDocumentsCount} expired · ${overviewMetrics.expiringDocumentsCount} expiring soon`
                    : 'All tracked documents valid'
                }
                icon={<FileText className="w-4 h-4" />}
              />
            )}
          </div>

          {(overviewMetrics.expiredDocumentsCount > 0 ||
            overviewMetrics.expiringDocumentsCount > 0) && (
            <AlertBanner
              tone={overviewMetrics.expiredDocumentsCount > 0 ? 'warning' : 'info'}
              title="Employee Document Expiry Attention"
              action={
                <Button size="sm" variant="secondary" onClick={() => setActiveTab('documents')}>
                  Review Documents
                </Button>
              }
            >
              {overviewMetrics.expiredDocumentsCount} expired and{' '}
              {overviewMetrics.expiringDocumentsCount} expiring-within-30-days document(s) detected.
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Department Headcount Breakdown */}
            <Card className="lg:col-span-2">
              <CardHeader
                title="Department Headcount Distribution"
                subtitle="Active and total workforce allocated across organization units"
                actions={
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setActiveTab('departments')}
                  >
                    View Departments
                  </Button>
                }
              />
              {overviewMetrics.departmentBreakdown.length === 0 ? (
                <EmptyState
                  icon={<Building2 className="w-6 h-6" />}
                  title="No workforce assigned yet"
                  description="Onboard employees and create departments to populate distribution metrics."
                />
              ) : (
                <div className="mt-4 space-y-3">
                  {overviewMetrics.departmentBreakdown.slice(0, 7).map((dept) => (
                    <button
                      key={dept.departmentId ?? 'unassigned'}
                      type="button"
                      onClick={() => handleJumpToDirectoryForDepartment(dept.departmentId)}
                      className="w-full text-left group cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-medium text-slate-900 dark:text-white group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors">
                          {dept.departmentName}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          {dept.headcount} member{dept.headcount !== 1 ? 's' : ''} ({dept.pct}%)
                          {permissions.canViewCompensation && dept.monthlyPayroll !== null
                            ? ` · ${formatCurrency(dept.monthlyPayroll)}`
                            : ''}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-violet-600 dark:bg-violet-500 transition-all"
                          style={{ width: `${Math.max(4, dept.pct)}%` }}
                        />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>

            {/* Employment Mix & Status */}
            <Card>
              <CardHeader
                title="Workforce Mix"
                subtitle="Employment types and operational status"
              />
              {employees.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No employees onboarded yet.
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Status Breakdown
                    </div>
                    <div className="space-y-1.5">
                      {overviewMetrics.statusDistribution.map((item) => (
                        <div
                          key={item.status}
                          className="flex items-center justify-between text-xs"
                        >
                          <StatusBadge tone={getEmployeeStatusTone(item.status)}>
                            {item.label}
                          </StatusBadge>
                          <span className="font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                            {item.count} ({item.pct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Employment Types
                    </div>
                    <div className="space-y-1.5">
                      {overviewMetrics.employmentTypeDistribution.map((item) => (
                        <div
                          key={item.type}
                          className="flex items-center justify-between text-xs"
                        >
                          <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                          <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                            {item.count} ({item.pct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>

          {/* Attendance & Pending Leave Queue */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader
                title="Pending Leave Approvals"
                subtitle={
                  permissions.canViewAttendance
                    ? 'Leave applications awaiting HR or manager decision'
                    : 'Requires Attendance module view access'
                }
                actions={
                  permissions.canViewAttendance ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setActiveModule('attendance')}
                      rightIcon={<ExternalLink className="w-3.5 h-3.5" />}
                    >
                      Open Attendance
                    </Button>
                  ) : undefined
                }
              />
              {!permissions.canViewAttendance ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  Leave queue is hidden because your role lacks Attendance module view permission.
                </div>
              ) : pendingLeaveQueue.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No pending leave requests right now.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {pendingLeaveQueue.map((leave: any) => (
                    <div
                      key={leave.id}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {leave.employeeName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {leave.leaveTypeName} · {formatHrDate(leave.startDate)} →{' '}
                          {formatHrDate(leave.endDate)} ({leave.totalDays}d)
                        </div>
                      </div>
                      {permissions.canDecideLeave && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              handleRequestLeaveDecision(
                                Number(leave.id),
                                'approved',
                                leave.employeeName
                              )
                            }
                            leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              handleRequestLeaveDecision(
                                Number(leave.id),
                                'rejected',
                                leave.employeeName
                              )
                            }
                            leftIcon={<XCircle className="w-3.5 h-3.5 text-red-600" />}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Recent HR Activity"
                subtitle="Latest onboarding, department, and HR governance logs"
                actions={
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab('activity')}>
                    View All
                  </Button>
                }
              />
              {hrAuditEntries.length === 0 ? (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  No HR audit activity logged yet.
                </div>
              ) : (
                <div className="mt-4 space-y-2">
                  {hrAuditEntries.slice(0, 5).map((entry) => (
                    <div
                      key={entry.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 dark:text-white truncate">
                          {entry.summary}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {formatHrTimestamp(entry.createdAt)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {entry.actorEmail}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: EMPLOYEES DIRECTORY */}
      {activeTab === 'employees' && (
        <div className="space-y-4">
          <Card>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="lg:col-span-2">
                <SearchInput
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onClear={() => setSearchTerm('')}
                  placeholder="Search name, code, email, role, location..."
                  aria-label="Search employees"
                />
              </div>

              <Select
                aria-label="Filter by department"
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
              >
                <option value="all">All Departments</option>
                <option value="unassigned">Unassigned / General</option>
                {filterOptions.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by designation"
                value={designationFilter}
                onChange={(e) => setDesignationFilter(e.target.value)}
              >
                <option value="all">All Designations</option>
                {filterOptions.designations.map((des) => (
                  <option key={des} value={des}>
                    {des}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by employee status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                {EMPLOYEE_STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {formatEmployeeStatusLabel(st)}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by employment type"
                value={employmentTypeFilter}
                onChange={(e) => setEmploymentTypeFilter(e.target.value)}
              >
                <option value="all">All Types</option>
                {EMPLOYMENT_TYPE_OPTIONS.map((et) => (
                  <option key={et} value={et}>
                    {formatEmploymentTypeLabel(et)}
                  </option>
                ))}
              </Select>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-48">
                  <Select
                    aria-label="Filter by reporting manager"
                    value={managerFilter}
                    onChange={(e) => setManagerFilter(e.target.value)}
                  >
                    <option value="all">All Reporting Managers</option>
                    {filterOptions.managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        Reports to: {m.fullName}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="w-44">
                  <Select
                    aria-label="Sort employees"
                    value={sortKey}
                    onChange={(e) => setSortKey(e.target.value as HrSortKey)}
                  >
                    <option value="joining_desc">Newest Joiners</option>
                    <option value="joining_asc">Longest Tenure</option>
                    <option value="name_asc">Name (A–Z)</option>
                    <option value="name_desc">Name (Z–A)</option>
                    <option value="code_asc">Employee Code</option>
                    {permissions.canViewCompensation && (
                      <>
                        <option value="salary_desc">Salary (High–Low)</option>
                        <option value="salary_asc">Salary (Low–High)</option>
                      </>
                    )}
                  </Select>
                </div>

                {hasActiveDirectoryFilters && (
                  <Button size="sm" variant="ghost" onClick={handleClearDirectoryFilters}>
                    Reset Filters
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredEmployees.length} of {employees.length} shown
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setDirectoryViewMode('table')}
                    aria-label="Table view"
                    className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                      directoryViewMode === 'table'
                        ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectoryViewMode('grid')}
                    aria-label="Card grid view"
                    className={`p-1.5 rounded-md cursor-pointer transition-colors ${
                      directoryViewMode === 'grid'
                        ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {filteredEmployees.length === 0 ? (
            <EmptyState
              icon={<Users className="w-6 h-6" />}
              title={
                employees.length === 0
                  ? 'No employees onboarded yet'
                  : 'No employees match current filters'
              }
              description={
                employees.length === 0
                  ? 'Start building your organization workforce directory by onboarding your first team member.'
                  : 'Adjust search terms or reset department, status, and role filters.'
              }
              action={
                hasActiveDirectoryFilters ? (
                  <Button size="sm" variant="secondary" onClick={handleClearDirectoryFilters}>
                    Clear Filters
                  </Button>
                ) : permissions.canCreate ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setEmployeeModalOpen(true)}
                    leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                  >
                    Onboard Employee
                  </Button>
                ) : undefined
              }
            />
          ) : directoryViewMode === 'table' ? (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Role & Department</th>
                    <th className="py-3 px-4">Type & Location</th>
                    <th className="py-3 px-4">Joined</th>
                    <th className="py-3 px-4">Status</th>
                    {permissions.canViewCompensation && (
                      <th className="py-3 px-4 text-right">Monthly Salary</th>
                    )}
                    <th className="py-3 px-4 text-right">Profile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {pagedEmployees.map((emp: any) => {
                    const deptName = emp.departmentId
                      ? departmentNameMap.get(Number(emp.departmentId)) || 'General'
                      : 'General';
                    const mgrName = emp.reportingManagerId
                      ? employeeNameMap.get(Number(emp.reportingManagerId)) || null
                      : null;
                    return (
                      <tr
                        key={emp.id}
                        onClick={() => setSelectedEmployeeId(Number(emp.id))}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <EmployeeAvatar
                              fullName={emp.fullName || 'Employee'}
                              profileImageUrl={emp.profileImageUrl}
                              activeOrgId={activeOrgId}
                              apiRequest={apiRequest}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">
                                {emp.fullName}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                <span className="font-mono">{emp.employeeCode}</span>
                                {emp.email && (
                                  <>
                                    <span>·</span>
                                    <span className="truncate max-w-[180px]">{emp.email}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {emp.designation}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {deptName}
                            {mgrName ? ` · Reports to ${mgrName}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-col items-start gap-1">
                            <StatusBadge tone={getEmploymentTypeTone(emp.employmentType)}>
                              {formatEmploymentTypeLabel(emp.employmentType)}
                            </StatusBadge>
                            {emp.workLocation && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {emp.workLocation}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          <div>{formatHrDate(emp.joiningDate)}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {formatHrTenure(emp.joiningDate)} tenure
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getEmployeeStatusTone(emp.status)}>
                            {formatEmployeeStatusLabel(emp.status)}
                          </StatusBadge>
                        </td>
                        {permissions.canViewCompensation && (
                          <td className="py-3 px-4 text-right font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatCurrency(toNumericSalary(emp.salary))}
                          </td>
                        )}
                        <td
                          className="py-3 px-4 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedEmployeeId(Number(emp.id))}
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                          >
                            360°
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <TablePagination
                currentPage={directoryPagination.currentPage}
                pageSize={directoryPagination.pageSize}
                totalItems={directoryPagination.totalItems}
                onPageChange={setDirectoryPage}
              />
            </TableContainer>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {pagedEmployees.map((emp: any) => {
                  const deptName = emp.departmentId
                    ? departmentNameMap.get(Number(emp.departmentId)) || 'General'
                    : 'General';
                  return (
                    <Card
                      key={emp.id}
                      onClick={() => setSelectedEmployeeId(Number(emp.id))}
                      className="cursor-pointer hover:border-violet-500/40 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <EmployeeAvatar
                            fullName={emp.fullName || 'Employee'}
                            profileImageUrl={emp.profileImageUrl}
                            activeOrgId={activeOrgId}
                            apiRequest={apiRequest}
                            size="md"
                          />
                          <div className="min-w-0">
                            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                              {emp.fullName}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {emp.designation}
                            </p>
                          </div>
                        </div>
                        <StatusBadge tone={getEmployeeStatusTone(emp.status)}>
                          {formatEmployeeStatusLabel(emp.status)}
                        </StatusBadge>
                      </div>

                      <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400 mb-4">
                        <div className="flex items-center gap-2">
                          <Briefcase className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{deptName}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Mail className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{emp.email || 'No email'}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Calendar className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {emp.employeeCode} · Joined {formatHrDate(emp.joiningDate)}
                          </span>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                        {permissions.canViewCompensation ? (
                          <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                            {formatCurrency(toNumericSalary(emp.salary))}{' '}
                            <span className="text-[11px] font-normal text-slate-500">/ mo</span>
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">
                            {formatEmploymentTypeLabel(emp.employmentType)}
                          </span>
                        )}
                        <span className="text-violet-600 dark:text-violet-400 font-medium">
                          View 360° →
                        </span>
                      </div>
                    </Card>
                  );
                })}
              </div>

              <Card padded={false}>
                <TablePagination
                  currentPage={directoryPagination.currentPage}
                  pageSize={directoryPagination.pageSize}
                  totalItems={directoryPagination.totalItems}
                  onPageChange={setDirectoryPage}
                />
              </Card>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DEPARTMENTS */}
      {activeTab === 'departments' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Organization Departments ({departmentSummaries.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Department headcount, assigned department heads, and role composition.
              </p>
            </div>
            {permissions.canManageDepartments && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => setDepartmentModalOpen(true)}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                Create Department
              </Button>
            )}
          </div>

          {departmentSummaries.length === 0 ? (
            <EmptyState
              icon={<Building2 className="w-6 h-6" />}
              title="No departments created"
              description="Group employees into structured departments with dedicated managers."
              action={
                permissions.canManageDepartments ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => setDepartmentModalOpen(true)}
                    leftIcon={<Plus className="w-3.5 h-3.5" />}
                  >
                    Create First Department
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {departmentSummaries.map((dept) => (
                <Card key={dept.id}>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {dept.name}
                    </h3>
                    <StatusBadge tone="info">
                      {dept.totalHeadcount} member{dept.totalHeadcount !== 1 ? 's' : ''}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 min-h-[32px] mb-3">
                    {dept.description || 'No department description provided.'}
                  </p>

                  <div className="space-y-2 text-xs border-t border-slate-100 dark:border-slate-800 pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Department Head</span>
                      <span className="font-medium text-slate-900 dark:text-white truncate">
                        {dept.managerName || 'Unassigned'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Active / On Leave</span>
                      <span className="font-medium text-slate-900 dark:text-white tabular-nums">
                        {dept.activeHeadcount} active · {dept.onLeaveHeadcount} leave
                      </span>
                    </div>
                    {permissions.canViewCompensation && dept.monthlyPayroll !== null && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400">Monthly Payroll</span>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(dept.monthlyPayroll)}
                        </span>
                      </div>
                    )}
                    {dept.designations.length > 0 && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        Roles: {dept.designations.slice(0, 3).join(', ')}
                        {dept.designations.length > 3
                          ? ` +${dept.designations.length - 3} more`
                          : ''}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleJumpToDirectoryForDepartment(dept.id)}
                    >
                      View Members →
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

          <AlertBanner tone="info" title="Department Management Scope">
            Department creation is live via <code className="font-mono">POST /records</code>. Renaming or deleting existing departments requires a dedicated backend <code className="font-mono">PATCH/DELETE /departments/:id</code> endpoint.
          </AlertBanner>
        </div>
      )}

      {/* TAB 4: DESIGNATIONS */}
      {activeTab === 'designations' && (
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Job Designations & Role Distribution ({designationSummaries.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Derived directly from employee HR titles. Job designations are independent from workspace RBAC security roles.
            </p>
          </div>

          {designationSummaries.length === 0 ? (
            <EmptyState
              icon={<Award className="w-6 h-6" />}
              title="No job designations recorded"
              description="Onboard employees with job titles to see role distribution and compensation bands."
            />
          ) : (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4">Designation</th>
                    <th className="py-3 px-4">Departments</th>
                    <th className="py-3 px-4">Employment Types</th>
                    <th className="py-3 px-4 text-right">Headcount</th>
                    {permissions.canViewCompensation && (
                      <th className="py-3 px-4 text-right">Salary Band ({currencyCode})</th>
                    )}
                    <th className="py-3 px-4 text-right">Directory</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {designationSummaries.map((des) => (
                    <tr
                      key={des.designation}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        {des.designation}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {des.departments.join(', ')}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {des.employmentTypes.join(', ')}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {des.totalHeadcount}
                        </span>{' '}
                        <span className="text-slate-500 dark:text-slate-400">
                          ({des.activeHeadcount} active)
                        </span>
                      </td>
                      {permissions.canViewCompensation && (
                        <td className="py-3 px-4 text-right tabular-nums text-slate-700 dark:text-slate-200">
                          {des.minSalary !== null && des.maxSalary !== null
                            ? des.minSalary === des.maxSalary
                              ? formatCurrency(des.avgSalary ?? 0)
                              : `${formatCurrency(des.minSalary)} – ${formatCurrency(des.maxSalary)}`
                            : '—'}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleJumpToDirectoryForDesignation(des.designation)}
                        >
                          Filter Employees
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
          )}
        </div>
      )}

      {/* TAB 5: EMPLOYEE DOCUMENTS & HR STORAGE VAULT */}
      {activeTab === 'documents' && (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[220px] max-w-sm">
                  <SearchInput
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    onClear={() => setDocSearch('')}
                    placeholder="Search document title, employee, or file..."
                    aria-label="Search employee documents"
                  />
                </div>
                <div className="w-44">
                  <Select
                    aria-label="Filter by expiry status"
                    value={docExpiryFilter}
                    onChange={(e) => setDocExpiryFilter(e.target.value)}
                  >
                    <option value="all">All Expiry States</option>
                    <option value="expired">Expired</option>
                    <option value="expiring_soon">Expiring Within 30d</option>
                    <option value="valid">Valid</option>
                    <option value="no_expiry">No Expiry</option>
                  </Select>
                </div>
              </div>

              {permissions.canManageDocuments && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setUploadModalOpen(true)}
                  leftIcon={<Upload className="w-3.5 h-3.5" />}
                >
                  Upload to HR Vault
                </Button>
              )}
            </div>
          </Card>

          {/* Employee Document Records */}
          <div className="space-y-3">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Tracked Employee Documents ({filteredDocuments.length})
            </h2>
            {filteredDocuments.length === 0 ? (
              <EmptyState
                icon={<FileText className="w-6 h-6" />}
                title="No employee document records found"
                description="Tracked records from the employee_documents table appear here with expiry status and secure download links."
              />
            ) : (
              <TableContainer>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-3 px-4">Document</th>
                      <th className="py-3 px-4">Employee</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Expiry Status</th>
                      <th className="py-3 px-4 text-right">Download</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {filteredDocuments.map((doc) => (
                      <tr
                        key={doc.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          {doc.title}
                        </td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => setSelectedEmployeeId(doc.employeeId)}
                            className="text-left hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
                          >
                            <div className="font-medium text-slate-900 dark:text-white">
                              {doc.employeeName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {doc.employeeCode}
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {doc.fileType || 'Document'}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge tone={getDocumentExpiryTone(doc.expiryState)}>
                            {getDocumentExpiryLabel(doc.expiryState, doc.expiryDate)}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {doc.storageFileId ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={downloadingId === doc.storageFileId}
                              onClick={() => void handleDownloadStorageFile(doc.storageFileId!)}
                              leftIcon={<Download className="w-3.5 h-3.5" />}
                            >
                              Download
                            </Button>
                          ) : (
                            <span className="text-[11px] text-slate-400">No storage ID</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
            )}
          </div>

          {/* Live HR Storage Vault */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  HR Encrypted Storage Vault ({filteredVaultFiles.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Files stored under <code className="font-mono">employees-hr</code> with signed presigned download URLs.
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void loadHrVaultFiles()}
                loading={vaultLoading}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              >
                Reload Vault
              </Button>
            </div>

            {vaultError && <AlertBanner tone="error">{vaultError}</AlertBanner>}

            {vaultLoading && vaultFiles.length === 0 ? (
              <SkeletonLoader rows={3} />
            ) : filteredVaultFiles.length === 0 ? (
              <EmptyState
                icon={<FolderOpen className="w-6 h-6" />}
                title="No HR storage vault files uploaded"
                description="Upload contracts, ID verification scans, or policy documents directly to tenant-isolated HR object storage."
                action={
                  permissions.canManageDocuments ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setUploadModalOpen(true)}
                      leftIcon={<Upload className="w-3.5 h-3.5" />}
                    >
                      Upload HR File
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <TableContainer>
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                      <th className="py-3 px-4">Filename</th>
                      <th className="py-3 px-4">MIME Type</th>
                      <th className="py-3 px-4">Size</th>
                      <th className="py-3 px-4">Uploaded</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {filteredVaultFiles.map((file) => (
                      <tr
                        key={file.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                          {file.originalFilename}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {file.mimeType}
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-600 dark:text-slate-300">
                          {formatFileSize(file.fileSize)}
                        </td>
                        <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                          {formatHrTimestamp(file.createdAt)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={downloadingId === file.id}
                              onClick={() => void handleDownloadStorageFile(file.id)}
                              leftIcon={<Download className="w-3.5 h-3.5" />}
                            >
                              Download
                            </Button>
                            {(permissions.canDelete || permissions.canEdit) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleRequestDeleteVaultFile(file)}
                                leftIcon={<Trash2 className="w-3.5 h-3.5 text-red-600" />}
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableContainer>
            )}

            <AlertBanner tone="info" title="Document Metadata Linking">
              Uploading, downloading, and deleting files in the HR Storage Vault are live. Binding newly uploaded files into per-employee <code className="font-mono">employee_documents</code> metadata rows awaits a dedicated backend document-attachment endpoint.
            </AlertBanner>
          </div>
        </div>
      )}

      {/* TAB 6: HR ACTIVITY */}
      {activeTab === 'activity' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="max-w-sm w-full">
                <SearchInput
                  value={activitySearch}
                  onChange={(e) => setActivitySearch(e.target.value)}
                  onClear={() => setActivitySearch('')}
                  placeholder="Search HR audit events or actor email..."
                  aria-label="Search HR activity logs"
                />
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {hrAuditEntries.length} HR event{hrAuditEntries.length !== 1 ? 's' : ''}
                {!permissions.canViewCompensation ? ' · Compensation metadata redacted' : ''}
              </span>
            </div>
          </Card>

          {hrAuditEntries.length === 0 ? (
            <EmptyState
              icon={<Clock className="w-6 h-6" />}
              title="No HR audit events found"
              description="Employee onboarding, department creation, and leave governance actions are logged here automatically."
            />
          ) : (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Summary</th>
                    <th className="py-3 px-4">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {hrAuditEntries.map((entry) => (
                    <tr
                      key={entry.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatHrTimestamp(entry.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone="info">{entry.action}</StatusBadge>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                        {entry.summary}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {entry.actorEmail}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
          )}
        </div>
      )}

      {/* Modals & Drawers */}
      <EmployeeFormModal
        isOpen={employeeModalOpen}
        onClose={() => setEmployeeModalOpen(false)}
        departments={departments}
        employees={employees}
        shifts={Array.isArray(bundle?.shifts) ? bundle.shifts : []}
        permissions={permissions}
        currency={currencyCode}
        apiRequest={apiRequest}
        activeOrgId={activeOrgId}
        onCreated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <DepartmentFormModal
        isOpen={departmentModalOpen}
        onClose={() => setDepartmentModalOpen(false)}
        departments={departments}
        employees={employees}
        permissions={permissions}
        apiRequest={apiRequest}
        activeOrgId={activeOrgId}
        onCreated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <HrStorageUploadModal
        isOpen={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        permissions={permissions}
        apiRequest={apiRequest}
        onUploaded={(msg) => {
          setToast({ tone: 'success', message: msg });
          void loadHrVaultFiles();
        }}
      />

      <EmployeeDetailDrawer
        employee={selectedEmployee}
        bundle={bundle}
        permissions={permissions}
        activeOrgId={activeOrgId}
        formatCurrency={formatCurrency}
        apiRequest={apiRequest}
        onClose={() => setSelectedEmployeeId(null)}
        onSelectEmployee={(empId) => setSelectedEmployeeId(empId)}
        onNavigateModule={(modId: ModuleId) => setActiveModule(modId)}
        onRequestLeaveDecision={handleRequestLeaveDecision}
        onDownloadDocument={handleDownloadStorageFile}
        onShiftUpdated={(msg) => setToast({ tone: 'success', message: msg })}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ''}
        description={pendingConfirm?.description || ''}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        danger={Boolean(pendingConfirm?.danger)}
        loading={confirmSubmitting}
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => void handleConfirmExecute()}
      />
    </div>
  );
};
