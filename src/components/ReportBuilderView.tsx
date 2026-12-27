import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  Check,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  History,
  Pause,
  PieChart,
  Play,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Star,
  Table,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { auth } from '../lib/firebase.ts';
import { executeApiBlobRequest } from '../lib/apiClient.ts';
import {
  buildReportBuilderPreview,
  parseSavedReportConfig,
  ReportCategoryId,
  resolveAnalyticsReportsPermissions,
} from '../lib/endpointWiring.ts';
import { AlertBanner, Button, EmptyState, StatusBadge } from './ui/index.ts';

const REPORT_CATEGORIES: Array<{
  id: ReportCategoryId;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'financial', label: 'Financial & P&L', icon: BarChart3 },
  { id: 'sales', label: 'Sales & Revenue', icon: PieChart },
  { id: 'inventory', label: 'Inventory & Stock', icon: Table },
  { id: 'hr', label: 'Human Resources', icon: FileSpreadsheet },
];

const ALL_REPORT_TYPES: Array<{
  id: string;
  label: string;
  category: ReportCategoryId;
}> = [
  { id: 'sales', label: 'Sales Report', category: 'sales' },
  { id: 'purchase', label: 'Purchase Orders Report', category: 'inventory' },
  { id: 'revenue_expense', label: 'Revenue & Expense Report', category: 'financial' },
  { id: 'profit_loss', label: 'Profit & Loss (P&L) Statement', category: 'financial' },
  { id: 'cash_flow', label: 'Cash Flow Report', category: 'financial' },
  { id: 'inventory_valuation', label: 'Inventory Valuation & Stock Movement', category: 'inventory' },
  { id: 'customers', label: 'Customer Performance Report', category: 'sales' },
  { id: 'suppliers', label: 'Supplier Procurement Report', category: 'inventory' },
  { id: 'employees_attendance', label: 'Employee & Attendance Report', category: 'hr' },
  { id: 'leave', label: 'Employee Leave Report', category: 'hr' },
  { id: 'invoices_payments', label: 'Invoices & Payments Report', category: 'financial' },
  { id: 'quotation_conversion', label: 'Quotation Conversion Report', category: 'sales' },
  { id: 'tasks_projects', label: 'Tasks & Projects Report', category: 'hr' },
  { id: 'business_performance', label: 'Executive Business Performance Summary', category: 'financial' },
];

export const ReportBuilderView: React.FC = () => {
  const { activeOrg, bundle, effectiveRole, userProfile, apiRequest, formatCurrency } =
    useWorkspace();

  const permissions = useMemo(
    () =>
      resolveAnalyticsReportsPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );

  const [sectionTab, setSectionTab] = useState<'builder' | 'schedules' | 'executions'>('builder');
  const [activeTab, setActiveTab] = useState<ReportCategoryId>('financial');
  const [selectedReportType, setSelectedReportType] = useState<string>('revenue_expense');
  const [datePreset, setDatePreset] = useState<string>('all_time');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [exportFormat, setExportFormat] = useState<'csv' | 'excel_csv' | 'pdf_html'>('csv');
  const [savedSearch, setSavedSearch] = useState<string>('');
  const [favoriteOnly, setFavoriteOnly] = useState<boolean>(false);

  const [isSaving, setIsSaving] = useState(false);
  const [reportName, setReportName] = useState('New Custom Report');
  const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
  const [savedReports, setSavedReports] = useState<any[]>(bundle?.savedReports || []);
  const [loadingReports, setLoadingReports] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  // Server-backed live report preview result
  const [liveReportResult, setLiveReportResult] = useState<any | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [downloadingExecutionId, setDownloadingExecutionId] = useState<number | null>(null);

  // Scheduled Reports state
  const [schedules, setSchedules] = useState<any[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [scheduleName, setScheduleName] = useState('Weekly Executive Digest');
  const [scheduleFrequency, setScheduleFrequency] = useState<'daily' | 'weekly' | 'monthly' | 'custom_days'>('weekly');
  const [scheduleIntervalDays, setScheduleIntervalDays] = useState(3);
  const [scheduleTime, setScheduleTime] = useState('09:00');
  const [scheduleTimezone, setScheduleTimezone] = useState('UTC');
  const [scheduleDayOfWeek, setScheduleDayOfWeek] = useState(1);
  const [scheduleDayOfMonth, setScheduleDayOfMonth] = useState(1);
  const [scheduleFormat, setScheduleFormat] = useState<'csv' | 'excel_csv' | 'pdf_html'>('csv');
  const [isCreatingSchedule, setIsCreatingSchedule] = useState(false);

  // Execution History state
  const [executions, setExecutions] = useState<any[]>([]);
  const [loadingExecutions, setLoadingExecutions] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const activeOrgId = activeOrg?.id ?? null;

  const fetchSavedReports = useCallback(async () => {
    if (!activeOrgId || !permissions.canView) {
      setLoadingReports(false);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++requestSeqRef.current;

    setLoadingReports(true);
    setLoadError(null);

    try {
      const data = await apiRequest<{ reports: any[] }>(
        `/api/organizations/${activeOrgId}/reports/saved`,
        {
          method: 'GET',
          skipRefresh: true,
          signal: controller.signal,
        }
      );
      if (requestSeqRef.current === reqId) {
        setSavedReports(Array.isArray(data?.reports) ? data.reports : []);
        setLoadError(null);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (requestSeqRef.current === reqId) {
        setLoadError(err?.message || 'Unable to load saved report configurations.');
      }
    } finally {
      if (requestSeqRef.current === reqId) {
        setLoadingReports(false);
      }
    }
  }, [activeOrgId, permissions.canView, apiRequest]);

  const fetchLivePreview = useCallback(async () => {
    if (!activeOrgId || !permissions.canView) return;
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const res = await apiRequest<{ result: any }>(
        `/api/organizations/${activeOrgId}/reports/preview`,
        {
          method: 'POST',
          skipRefresh: true,
          body: {
            reportType: selectedReportType,
            category: activeTab,
            preset: datePreset,
            status: statusFilter,
            search: searchFilter,
          },
        }
      );
      if (res?.result) {
        setLiveReportResult(res.result);
      }
    } catch (err: any) {
      setPreviewError(
        err?.message || 'Unable to execute live server report query. Displaying workspace preview.'
      );
    } finally {
      setLoadingPreview(false);
    }
  }, [
    activeOrgId,
    permissions.canView,
    apiRequest,
    selectedReportType,
    activeTab,
    datePreset,
    statusFilter,
    searchFilter,
  ]);

  const fetchSchedulesAndExecutions = useCallback(async () => {
    if (!activeOrgId || !permissions.canView) return;
    setLoadingSchedules(true);
    setLoadingExecutions(true);
    try {
      const [schedData, execData] = await Promise.all([
        apiRequest<{ schedules: any[] }>(
          `/api/organizations/${activeOrgId}/reports/schedules`,
          { method: 'GET', skipRefresh: true }
        ),
        apiRequest<{ executions: any[] }>(
          `/api/organizations/${activeOrgId}/reports/executions`,
          { method: 'GET', skipRefresh: true }
        ),
      ]);
      setSchedules(Array.isArray(schedData?.schedules) ? schedData.schedules : []);
      setExecutions(Array.isArray(execData?.executions) ? execData.executions : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load scheduled reports and execution history.');
    } finally {
      setLoadingSchedules(false);
      setLoadingExecutions(false);
    }
  }, [activeOrgId, permissions.canView, apiRequest]);

  useEffect(() => {
    setSelectedReportId(null);
    setSaveError(null);
    setSaveSuccess(null);
    setLoadError(null);
    setSavedReports(Array.isArray(bundle?.savedReports) ? bundle.savedReports : []);

    if (activeOrgId && permissions.canView) {
      fetchSavedReports();
    } else {
      setLoadingReports(false);
    }

    return () => {
      abortRef.current?.abort();
    };
  }, [activeOrgId, permissions.canView, fetchSavedReports]);

  useEffect(() => {
    if (activeOrgId && permissions.canView && (sectionTab === 'schedules' || sectionTab === 'executions')) {
      fetchSchedulesAndExecutions();
    }
  }, [activeOrgId, permissions.canView, sectionTab, fetchSchedulesAndExecutions]);

  const handleSaveReport = async () => {
    if (!activeOrg || isSaving || !permissions.canCreate) return;
    const trimmedName = reportName.trim();
    if (!trimmedName) {
      setSaveError('Please enter a report name before saving.');
      setSaveSuccess(null);
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const config = {
        reportType: selectedReportType,
        category: activeTab,
        preset: datePreset,
        status: statusFilter,
        search: searchFilter,
        columns: ['date', 'amount', 'status'],
        filters: {
          preset: datePreset,
          status: statusFilter,
          search: searchFilter,
        },
      };
      const data = await apiRequest<{ report: any }>(
        `/api/organizations/${activeOrg.id}/reports/saved`,
        {
          method: 'POST',
          body: {
            name: trimmedName,
            category: activeTab,
            reportType: selectedReportType,
            config,
          },
        }
      );
      if (!data?.report) {
        throw new Error('Server did not return a saved report record.');
      }
      setSavedReports((prev) => [data.report, ...prev.filter((r) => r.id !== data.report.id)]);
      setSelectedReportId(data.report.id ?? null);
      setReportName('New Custom Report');
      setSaveSuccess(`Saved report "${data.report.name || trimmedName}".`);
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to save report configuration. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectSavedReport = (report: any) => {
    const parsed = parseSavedReportConfig(report?.configJson, report?.category || 'financial');
    setActiveTab(parsed.category);
    if (report?.reportType) {
      setSelectedReportType(report.reportType);
    }
    setSelectedReportId(report?.id ?? null);
    if (typeof report?.name === 'string' && report.name.trim()) {
      setReportName(report.name);
    }
    setSaveError(null);
  };

  const handleDuplicateSavedReport = async (reportId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeOrg || !permissions.canCreate) return;
    setSaveError(null);
    try {
      const res = await apiRequest<{ report: any }>(
        `/api/organizations/${activeOrg.id}/reports/saved/${reportId}/duplicate`,
        { method: 'POST', body: {} }
      );
      if (res?.report) {
        setSavedReports((prev) => [res.report, ...prev]);
        setSaveSuccess(`Duplicated report as "${res.report.name}".`);
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to duplicate saved report.');
    }
  };

  const handleToggleFavoriteReport = async (reportId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeOrg || !permissions.canEdit) return;
    try {
      const res = await apiRequest<{ report: any }>(
        `/api/organizations/${activeOrg.id}/reports/saved/${reportId}/favorite`,
        { method: 'PATCH', body: {} }
      );
      if (res?.report) {
        setSavedReports((prev) =>
          prev.map((r) => (r.id === reportId ? { ...r, isFavorite: res.report.isFavorite } : r))
        );
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to update report favorite status.');
    }
  };

  const handleDeleteSavedReport = async (reportId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeOrg || !permissions.canDelete) return;
    setSaveError(null);
    try {
      await apiRequest(`/api/organizations/${activeOrg.id}/reports/saved/${reportId}`, {
        method: 'DELETE',
      });
      setSavedReports((prev) => prev.filter((r) => r.id !== reportId));
      if (selectedReportId === reportId) {
        setSelectedReportId(null);
      }
      setSaveSuccess('Deleted saved report.');
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to delete saved report.');
    }
  };

  const handleCreateSchedule = async () => {
    if (!activeOrg || !permissions.canCreate || isCreatingSchedule) return;
    const trimmed = scheduleName.trim();
    if (!trimmed) {
      setSaveError('Please enter a schedule name.');
      return;
    }
    setIsCreatingSchedule(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const res = await apiRequest<{ schedule: any }>(
        `/api/organizations/${activeOrg.id}/reports/schedules`,
        {
          method: 'POST',
          body: {
            name: trimmed,
            savedReportId: selectedReportId,
            reportType: selectedReportType,
            category: activeTab,
            frequency: scheduleFrequency,
            intervalDays: scheduleFrequency === 'custom_days' ? scheduleIntervalDays : undefined,
            scheduledTime: scheduleTime,
            timezone: scheduleTimezone,
            dayOfWeek: scheduleFrequency === 'weekly' ? scheduleDayOfWeek : undefined,
            dayOfMonth: scheduleFrequency === 'monthly' ? scheduleDayOfMonth : undefined,
            exportFormat: scheduleFormat,
            config: {
              reportType: selectedReportType,
              category: activeTab,
              preset: datePreset,
              status: statusFilter,
            },
          },
        }
      );
      if (res?.schedule) {
        setSchedules((prev) => [res.schedule, ...prev]);
        setSaveSuccess(`Scheduled report "${res.schedule.name}" created.`);
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to create report schedule.');
    } finally {
      setIsCreatingSchedule(false);
    }
  };

  const handleToggleScheduleStatus = async (schedule: any) => {
    if (!activeOrg || !permissions.canEdit) return;
    const nextStatus = schedule.status === 'active' ? 'paused' : 'active';
    try {
      const res = await apiRequest<{ schedule: any }>(
        `/api/organizations/${activeOrg.id}/reports/schedules/${schedule.id}/status`,
        { method: 'PATCH', body: { status: nextStatus } }
      );
      if (res?.schedule) {
        setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? res.schedule : s)));
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to update schedule status.');
    }
  };

  const handleRunScheduleNow = async (scheduleId: number) => {
    if (!activeOrg || !permissions.canEdit) return;
    setSaveError(null);
    try {
      await apiRequest(
        `/api/organizations/${activeOrg.id}/reports/schedules/${scheduleId}/run-now`,
        { method: 'POST', body: {} }
      );
      setSaveSuccess('Scheduled report executed and delivered to recipients.');
      fetchSchedulesAndExecutions();
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to execute scheduled report.');
    }
  };

  const handleDeleteSchedule = async (scheduleId: number) => {
    if (!activeOrg || !permissions.canDelete) return;
    try {
      await apiRequest(`/api/organizations/${activeOrg.id}/reports/schedules/${scheduleId}`, {
        method: 'DELETE',
      });
      setSchedules((prev) => prev.filter((s) => s.id !== scheduleId));
      setSaveSuccess('Deleted scheduled report.');
    } catch (err: any) {
      setSaveError(err?.message || 'Failed to delete scheduled report.');
    }
  };

  const preview = useMemo(
    () => buildReportBuilderPreview(activeTab, bundle, formatCurrency, permissions.canView),
    [activeTab, bundle, formatCurrency, permissions.canView]
  );

  const filteredSavedReports = useMemo(() => {
    return savedReports.filter((r) => {
      if (favoriteOnly && !r.isFavorite) return false;
      if (savedSearch.trim()) {
        const needle = savedSearch.trim().toLowerCase();
        const hay = `${r.name || ''} ${r.category || ''} ${r.reportType || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [savedReports, favoriteOnly, savedSearch]);

  const resolveDownloadToken = async (forceRefresh = false): Promise<string | null> => {
    const currentUser = auth?.currentUser;
    if (!currentUser) return null;
    return currentUser.getIdToken(forceRefresh);
  };

  const triggerBrowserBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadReport = async () => {
    if (!activeOrg || !permissions.canView || isExporting) return;
    setIsExporting(true);
    setSaveError(null);
    try {
      const { blob, filename } = await executeApiBlobRequest(
        `/api/organizations/${activeOrg.id}/reports/export`,
        {
          method: 'POST',
          activeOrgId: activeOrg.id,
          getAuthToken: resolveDownloadToken,
          body: {
            reportType: selectedReportType,
            category: activeTab,
            preset: datePreset,
            status: statusFilter,
            search: searchFilter,
            format: exportFormat,
          },
        }
      );
      const ext = exportFormat === 'pdf_html' ? 'html' : 'csv';
      const fallbackName = `nexora-${selectedReportType}-${activeOrg.id}.${ext}`;
      triggerBrowserBlobDownload(blob, filename || fallbackName);
      setSaveSuccess(`Exported ${selectedReportType} (${exportFormat.toUpperCase()}).`);
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to export report from server.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadExecutionArtifact = async (execution: any) => {
    if (!activeOrg || !execution?.downloadUrl || downloadingExecutionId === execution.id) return;
    setDownloadingExecutionId(execution.id);
    setSaveError(null);
    try {
      const { blob, filename } = await executeApiBlobRequest(execution.downloadUrl, {
        method: 'GET',
        activeOrgId: activeOrg.id,
        getAuthToken: resolveDownloadToken,
      });
      const ext = execution.exportFormat === 'pdf_html' ? 'html' : 'csv';
      const fallbackName = `nexora-scheduled-${execution.reportType}-${execution.id}.${ext}`;
      triggerBrowserBlobDownload(blob, filename || fallbackName);
    } catch (err: any) {
      setSaveError(err?.message || 'Unable to download scheduled report artifact.');
    } finally {
      setDownloadingExecutionId(null);
    }
  };

  if (!permissions.canView) {
    return (
      <EmptyState
        icon={<ShieldAlert className="w-5 h-5 text-amber-500" />}
        title="Report Builder Restricted"
        description={`Your active role (${effectiveRole.toUpperCase()}) does not have permission to view custom business intelligence reports.`}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Report Builder</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Design, schedule, and export custom business intelligence reports across all 14 enterprise domains
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => setSectionTab('builder')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                sectionTab === 'builder'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Report Studio
            </button>
            <button
              type="button"
              onClick={() => setSectionTab('schedules')}
              className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                sectionTab === 'schedules'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Scheduled Reports</span>
            </button>
            <button
              type="button"
              onClick={() => setSectionTab('executions')}
              className={`flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                sectionTab === 'executions'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Execution History</span>
            </button>
          </div>

          {permissions.canCreate && sectionTab === 'builder' && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Report Name"
                value={reportName}
                onChange={(e) => setReportName(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
              />
              <button
                type="button"
                onClick={handleSaveReport}
                disabled={isSaving}
                className="flex items-center gap-2 px-4 py-1.5 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{isSaving ? 'Saving...' : 'Save Report'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {loadError && (
        <AlertBanner
          tone="error"
          title="Saved Reports Load Failed"
          action={
            <Button variant="secondary" size="sm" onClick={fetchSavedReports} loading={loadingReports}>
              Retry
            </Button>
          }
          onDismiss={() => setLoadError(null)}
        >
          {loadError}
        </AlertBanner>
      )}
      {previewError && (
        <AlertBanner tone="warning" title="Live Report Preview Notice" onDismiss={() => setPreviewError(null)}>
          {previewError}
        </AlertBanner>
      )}
      {saveError && (
        <AlertBanner tone="error" title="Report Action Failed" onDismiss={() => setSaveError(null)}>
          {saveError}
        </AlertBanner>
      )}
      {saveSuccess && (
        <AlertBanner tone="success" onDismiss={() => setSaveSuccess(null)}>
          {saveSuccess}
        </AlertBanner>
      )}

      {sectionTab === 'builder' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Config Sidebar */}
          <div className="lg:col-span-3 space-y-6">
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white mb-3">
                  Report Categories
                </h3>
                <div className="space-y-1">
                  {REPORT_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(cat.id);
                        setSelectedReportId(null);
                        const firstForCat = ALL_REPORT_TYPES.find((rt) => rt.category === cat.id);
                        if (firstForCat) setSelectedReportType(firstForCat.id);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        activeTab === cat.id
                          ? 'bg-violet-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <cat.icon className="w-4 h-4" />
                      <span>{cat.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Report Type (14 Enterprise Engines)
                  <select
                    value={selectedReportType}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setSelectedReportType(nextType);
                      const matched = ALL_REPORT_TYPES.find((rt) => rt.id === nextType);
                      if (matched) setActiveTab(matched.category);
                    }}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    {ALL_REPORT_TYPES.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Date Window
                  <select
                    value={datePreset}
                    onChange={(e) => setDatePreset(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="all_time">All Time</option>
                    <option value="today">Today</option>
                    <option value="last_7_days">Last 7 Days</option>
                    <option value="last_30_days">Last 30 Days</option>
                    <option value="this_month">This Month</option>
                    <option value="last_month">Last Month</option>
                    <option value="this_quarter">This Quarter</option>
                    <option value="this_year">This Year</option>
                  </select>
                </label>

                <button
                  type="button"
                  onClick={fetchLivePreview}
                  disabled={loadingPreview}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingPreview ? 'animate-spin' : ''}`} />
                  <span>{loadingPreview ? 'Running Engine...' : 'Run Live Query'}</span>
                </button>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">Saved Reports</h3>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setFavoriteOnly((prev) => !prev)}
                    aria-label="Filter favorite reports"
                    className={`p-1 rounded cursor-pointer ${
                      favoriteOnly
                        ? 'text-amber-500'
                        : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={fetchSavedReports}
                    disabled={loadingReports}
                    aria-label="Refresh saved reports"
                    className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingReports ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="relative mb-2.5">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  placeholder="Filter saved reports..."
                  value={savedSearch}
                  onChange={(e) => setSavedSearch(e.target.value)}
                  className="w-full pl-8 pr-2.5 py-1 text-[11px] rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                {filteredSavedReports.length === 0 ? (
                  <p className="text-[11px] text-slate-500 italic">
                    {loadingReports ? 'Loading saved reports...' : 'No saved reports yet'}
                  </p>
                ) : (
                  filteredSavedReports.map((report) => {
                    const isSelected = selectedReportId === report.id;
                    return (
                      <div
                        key={report.id}
                        className={`flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg text-[11px] transition-colors ${
                          isSelected
                            ? 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectSavedReport(report)}
                          className="flex-1 flex items-center justify-between gap-2 text-left truncate cursor-pointer"
                        >
                          <span className="truncate">{report.name}</span>
                          <span className="inline-flex items-center gap-1 shrink-0 text-[10px] uppercase text-slate-400">
                            {report.category || 'financial'}
                            {isSelected && (
                              <Check className="w-3 h-3 text-violet-600 dark:text-violet-400" />
                            )}
                          </span>
                        </button>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {permissions.canEdit && (
                            <button
                              type="button"
                              onClick={(e) => handleToggleFavoriteReport(report.id, e)}
                              aria-label={`Favorite ${report.name}`}
                              className={`p-0.5 rounded cursor-pointer ${
                                report.isFavorite ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'
                              }`}
                            >
                              <Star className="w-3 h-3" />
                            </button>
                          )}
                          {permissions.canCreate && (
                            <button
                              type="button"
                              onClick={(e) => handleDuplicateSavedReport(report.id, e)}
                              aria-label={`Duplicate ${report.name}`}
                              className="p-0.5 rounded text-slate-400 hover:text-violet-600 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          )}
                          {permissions.canDelete && (
                            <button
                              type="button"
                              onClick={(e) => handleDeleteSavedReport(report.id, e)}
                              aria-label={`Remove ${report.name}`}
                              className="p-0.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Report Preview */}
          <div className="lg:col-span-9 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-900/50">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Filter className="w-4 h-4 text-slate-400" />
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    Category: {REPORT_CATEGORIES.find((c) => c.id === activeTab)?.label || activeTab}
                  </span>
                </div>
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {preview.rows.length} {preview.rows.length === 1 ? 'record' : 'records'} · Export: CSV
                </span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Export Format"
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as any)}
                  className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  <option value="csv">Standard CSV</option>
                  <option value="excel_csv">Excel CSV (UTF-8 BOM)</option>
                  <option value="pdf_html">Printable Executive HTML</option>
                </select>
                <button
                  type="button"
                  onClick={handleDownloadReport}
                  disabled={isExporting}
                  className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {isExporting
                      ? 'Exporting...'
                      : exportFormat === 'csv'
                      ? 'Download CSV'
                      : exportFormat === 'excel_csv'
                      ? 'Download Excel CSV'
                      : 'Download HTML'}
                  </span>
                </button>
              </div>
            </div>

            {liveReportResult?.kpis && Array.isArray(liveReportResult.kpis) && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 py-4 bg-slate-50/40 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800">
                {liveReportResult.kpis.map((kpi: any) => (
                  <div
                    key={kpi.key}
                    className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      {kpi.label}
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                      {kpi.formattedValue}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
                    <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      Date
                    </th>
                    <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      Reference
                    </th>
                    <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      Category
                    </th>
                    <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      Status
                    </th>
                    <th className="px-6 py-3 text-[10px] font-bold text-slate-500 uppercase tracking-wider text-right">
                      Value
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {preview.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        No records available for the selected report category yet.
                      </td>
                    </tr>
                  ) : (
                    preview.rows.slice(0, 25).map((row) => (
                      <tr
                        key={row.id}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="px-6 py-3.5 text-xs text-slate-600 dark:text-slate-400 font-mono">
                          {row.date}
                        </td>
                        <td className="px-6 py-3.5 text-xs font-medium text-slate-900 dark:text-white">
                          {row.reference}
                        </td>
                        <td className="px-6 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                          {row.category}
                        </td>
                        <td className="px-6 py-3.5">
                          <StatusBadge tone={row.statusTone}>{row.status}</StatusBadge>
                        </td>
                        <td className="px-6 py-3.5 text-xs font-semibold font-mono text-slate-900 dark:text-white text-right">
                          {row.amountDisplay}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-6 border-t border-slate-200 dark:border-slate-800 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mb-3 text-slate-400">
                <BarChart3 className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Custom Reporting Data
              </h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Select a category or saved configuration on the left to preview live tenant-isolated
                records and export spreadsheet-safe CSV files.
              </p>
            </div>
          </div>
        </div>
      )}

      {sectionTab === 'schedules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {permissions.canCreate && (
            <div className="lg:col-span-4 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Create Scheduled Report
              </h3>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Schedule Name
                <input
                  type="text"
                  value={scheduleName}
                  onChange={(e) => setScheduleName(e.target.value)}
                  className="mt-1 w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Report Type
                <select
                  value={selectedReportType}
                  onChange={(e) => setSelectedReportType(e.target.value)}
                  className="mt-1 w-full px-3 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                >
                  {ALL_REPORT_TYPES.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Frequency
                  <select
                    value={scheduleFrequency}
                    onChange={(e) => setScheduleFrequency(e.target.value as any)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="custom_days">Custom Interval</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Time (HH:mm)
                  <input
                    type="time"
                    value={scheduleTime}
                    onChange={(e) => setScheduleTime(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </label>
              </div>
              {scheduleFrequency === 'weekly' && (
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Day of Week
                  <select
                    value={scheduleDayOfWeek}
                    onChange={(e) => setScheduleDayOfWeek(Number(e.target.value))}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value={1}>Monday</option>
                    <option value={2}>Tuesday</option>
                    <option value={3}>Wednesday</option>
                    <option value={4}>Thursday</option>
                    <option value={5}>Friday</option>
                    <option value={6}>Saturday</option>
                    <option value={0}>Sunday</option>
                  </select>
                </label>
              )}
              {scheduleFrequency === 'monthly' && (
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Day of Month (1-28)
                  <input
                    type="number"
                    min={1}
                    max={28}
                    value={scheduleDayOfMonth}
                    onChange={(e) => setScheduleDayOfMonth(Number(e.target.value))}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </label>
              )}
              {scheduleFrequency === 'custom_days' && (
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Repeat Every N Days (1-365)
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={scheduleIntervalDays}
                    onChange={(e) =>
                      setScheduleIntervalDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))
                    }
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  />
                </label>
              )}
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Timezone
                  <select
                    value={scheduleTimezone}
                    onChange={(e) => setScheduleTimezone(e.target.value)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="UTC">UTC</option>
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                    <option value="America/New_York">America/New_York (EST)</option>
                    <option value="Europe/London">Europe/London (GMT)</option>
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Delivery Format
                  <select
                    value={scheduleFormat}
                    onChange={(e) => setScheduleFormat(e.target.value as any)}
                    className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="csv">CSV</option>
                    <option value="excel_csv">Excel CSV</option>
                    <option value="pdf_html">Executive HTML</option>
                  </select>
                </label>
              </div>
              <button
                type="button"
                onClick={handleCreateSchedule}
                disabled={isCreatingSchedule}
                className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <CalendarClock className="w-4 h-4" />
                <span>{isCreatingSchedule ? 'Scheduling...' : 'Create Schedule'}</span>
              </button>
            </div>
          )}

          <div className={`${permissions.canCreate ? 'lg:col-span-8' : 'lg:col-span-12'} p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800`}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Active & Paused Report Schedules
              </h3>
              <button
                type="button"
                onClick={fetchSchedulesAndExecutions}
                className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${loadingSchedules ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {schedules.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No scheduled reports configured yet. Create a recurring schedule to deliver automated reports and in-app notifications.
              </p>
            ) : (
              <div className="space-y-3">
                {schedules.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {s.name}
                        </span>
                        <StatusBadge tone={s.status === 'active' ? 'success' : 'warning'}>
                          {s.status}
                        </StatusBadge>
                        <StatusBadge
                          tone={
                            s.lastStatus === 'success'
                              ? 'success'
                              : s.lastStatus === 'failure'
                              ? 'error'
                              : 'neutral'
                          }
                        >
                          Last: {s.lastStatus || 'pending'}
                        </StatusBadge>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Type: {s.reportType} · Frequency: {s.frequency} at {s.scheduledTime} ({s.timezone}) · Format: {String(s.exportFormat || 'csv').toUpperCase()}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>
                          Next Run: {s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : '—'}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {permissions.canEdit && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRunScheduleNow(s.id)}
                            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 hover:bg-violet-100 cursor-pointer"
                          >
                            <Play className="w-3 h-3" />
                            <span>Run Now</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleScheduleStatus(s)}
                            className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            {s.status === 'active' ? (
                              <>
                                <Pause className="w-3 h-3" />
                                <span>Pause</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3" />
                                <span>Resume</span>
                              </>
                            )}
                          </button>
                        </>
                      )}
                      {permissions.canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSchedule(s.id)}
                          aria-label={`Remove schedule ${s.name}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {sectionTab === 'executions' && (
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Scheduled & Manual Report Execution History
            </h3>
            <button
              type="button"
              onClick={fetchSchedulesAndExecutions}
              className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loadingExecutions ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {executions.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No report executions recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2.5 px-3">Report</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Trigger</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Rows</th>
                    <th className="py-2.5 px-3">Duration</th>
                    <th className="py-2.5 px-3">Completed</th>
                    <th className="py-2.5 px-3 text-right">Artifact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {executions.map((ex) => (
                    <tr key={ex.id}>
                      <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">
                        {ex.reportName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">{ex.reportType}</td>
                      <td className="py-2.5 px-3 text-slate-500">{ex.triggerSource}</td>
                      <td className="py-2.5 px-3">
                        <StatusBadge
                          tone={
                            ex.status === 'success'
                              ? 'success'
                              : ex.status === 'failure'
                              ? 'error'
                              : 'warning'
                          }
                        >
                          {ex.status}
                        </StatusBadge>
                      </td>
                      <td className="py-2.5 px-3 font-mono">{ex.rowCount}</td>
                      <td className="py-2.5 px-3 font-mono">{ex.durationMs} ms</td>
                      <td className="py-2.5 px-3 text-slate-500">
                        {ex.completedAt ? new Date(ex.completedAt).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {ex.downloadUrl ? (
                          <button
                            type="button"
                            onClick={() => handleDownloadExecutionArtifact(ex)}
                            disabled={downloadingExecutionId === ex.id}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/50 disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>
                              {downloadingExecutionId === ex.id
                                ? 'Downloading...'
                                : `Download ${String(ex.exportFormat || 'csv').toUpperCase()}`}
                            </span>
                          </button>
                        ) : ex.artifactExpired ? (
                          <StatusBadge tone="neutral">Expired</StatusBadge>
                        ) : (
                          <span className="text-rose-500 text-[11px]">{ex.errorSummary || '—'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
