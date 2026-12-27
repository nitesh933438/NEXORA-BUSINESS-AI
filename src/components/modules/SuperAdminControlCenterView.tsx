import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Building2,
  Cpu,
  Layers,
  Lock,
  LogIn,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { buildCsvDocument } from '../../lib/csv.ts';
import type { SuperAdminBillingMetrics } from '../../types/billing.ts';
import type {
  LaunchChecklistCategory,
  PlatformMetrics,
  PlatformOrganizationSummary,
  PlatformSecurityAuditLogItem,
  PlatformSettingsPayload,
  PlatformUserSummary,
  SystemHealthStatus,
} from '../../types/platform.ts';
import {
  buildOrganizationsDirectoryCsv,
  buildPlanUpsertPayload,
  redactSensitiveString,
  resolveSuperAdminAuthState,
  sanitizeAuditDetailsPreview,
  SUPER_ADMIN_CAPABILITIES,
  SUPER_ADMIN_SECTIONS,
  SuperAdminSectionId,
  validatePositiveEntityId,
} from '../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  ErrorState,
  Modal,
  SkeletonLoader,
  StatusBadge,
  Textarea,
  ToastNotification,
} from '../ui/index.ts';
import { SuperAdminOverviewPanel } from './superadmin/SuperAdminOverviewPanel.tsx';
import { SuperAdminOrganizationsPanel } from './superadmin/SuperAdminOrganizationsPanel.tsx';
import { SuperAdminUsersPanel } from './superadmin/SuperAdminUsersPanel.tsx';
import { SuperAdminBillingAnalyticsPanel } from './superadmin/SuperAdminBillingAnalyticsPanel.tsx';
import { SuperAdminPlansPanel } from './superadmin/SuperAdminPlansPanel.tsx';
import { SuperAdminRefundsPanel } from './superadmin/SuperAdminRefundsPanel.tsx';
import { SuperAdminAuditLogsPanel } from './superadmin/SuperAdminAuditLogsPanel.tsx';
import { SuperAdminDiagnosticsPanel } from './superadmin/SuperAdminDiagnosticsPanel.tsx';

export interface SuperAdminInitialData {
  metrics?: PlatformMetrics | null;
  billingAnalytics?: SuperAdminBillingMetrics | null;
  organizations?: PlatformOrganizationSummary[];
  orgTotal?: number;
  users?: PlatformUserSummary[];
  userTotal?: number;
  health?: SystemHealthStatus | null;
  settings?: PlatformSettingsPayload | null;
  auditLogs?: PlatformSecurityAuditLogItem[];
  auditTotal?: number;
  checklist?: LaunchChecklistCategory[];
}

export interface SuperAdminControlCenterViewProps {
  initialSection?: SuperAdminSectionId;
  initialData?: SuperAdminInitialData;
}

interface SuspensionModalState {
  type: 'org' | 'user';
  id: number;
  name: string;
  targetStatus: boolean;
  reason: string;
}

const SECTION_ICONS: Record<SuperAdminSectionId, React.ComponentType<{ className?: string }>> = {
  overview: Activity,
  organizations: Building2,
  users: Users,
  'billing-analytics': BarChart3,
  plans: Layers,
  refunds: RotateCcw,
  'audit-logs': ShieldAlert,
  diagnostics: Cpu,
};

const SECTION_GROUPS: ReadonlyArray<'Operations' | 'Monetization' | 'Governance & Infrastructure'> = [
  'Operations',
  'Monetization',
  'Governance & Infrastructure',
];

function triggerCsvDownload(csvContent: string, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = (err as any).statusCode ?? (err as any).status;
  if (typeof candidate === 'number' && Number.isFinite(candidate)) {
    return candidate;
  }
  return null;
}

function extractSafeErrorMessage(err: unknown, fallback: string): string {
  const raw =
    err && typeof err === 'object' && 'message' in err && typeof (err as any).message === 'string'
      ? (err as any).message
      : fallback;
  const sanitized = redactSensitiveString(raw).trim();
  return sanitized || fallback;
}

export const SuperAdminControlCenterView: React.FC<SuperAdminControlCenterViewProps> = ({
  initialSection = 'overview',
  initialData,
}) => {
  const {
    authInitializing,
    syncState,
    syncErrorDetails,
    firebaseUser,
    userProfile,
    apiRequest,
    refreshWorkspace,
    setActiveModule,
    signInWithGoogle,
  } = useWorkspace();

  const [activeSection, setActiveSection] = useState<SuperAdminSectionId>(initialSection);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [authApiError, setAuthApiError] = useState<{
    status: number | null;
    message: string | null;
  }>({ status: null, message: null });
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'warning' | 'info';
    message: string;
  } | null>(null);

  // Domain telemetry states
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(initialData?.metrics ?? null);
  const [billingAnalytics, setBillingAnalytics] = useState<SuperAdminBillingMetrics | null>(
    initialData?.billingAnalytics ?? null
  );
  const [organizations, setOrganizations] = useState<PlatformOrganizationSummary[]>(
    initialData?.organizations ?? []
  );
  const [orgTotal, setOrgTotal] = useState<number>(
    initialData?.orgTotal ?? initialData?.organizations?.length ?? 0
  );
  const [platformUsers, setPlatformUsers] = useState<PlatformUserSummary[]>(
    initialData?.users ?? []
  );
  const [userTotal, setUserTotal] = useState<number>(
    initialData?.userTotal ?? initialData?.users?.length ?? 0
  );
  const [health, setHealth] = useState<SystemHealthStatus | null>(initialData?.health ?? null);
  const [settings, setSettings] = useState<PlatformSettingsPayload | null>(
    initialData?.settings ?? null
  );
  const [auditLogs, setAuditLogs] = useState<PlatformSecurityAuditLogItem[]>(
    initialData?.auditLogs ?? []
  );
  const [auditTotal, setAuditTotal] = useState<number>(
    initialData?.auditTotal ?? initialData?.auditLogs?.length ?? 0
  );
  const [checklist, setChecklist] = useState<LaunchChecklistCategory[]>(
    initialData?.checklist ?? []
  );

  // Audited suspension modal state
  const [suspensionModal, setSuspensionModal] = useState<SuspensionModalState | null>(null);
  const [suspensionSubmitting, setSuspensionSubmitting] = useState(false);

  const hasInitialDataRef = useRef<boolean>(Boolean(initialData));

  const authResolution = resolveSuperAdminAuthState({
    authInitializing,
    syncState,
    firebaseUser,
    userProfile,
    apiErrorStatus: authApiError.status ?? syncErrorDetails?.statusCode ?? null,
    apiErrorMessage: authApiError.message ?? syncErrorDetails?.message ?? null,
  });

  const handleApiError = useCallback((err: unknown, fallbackMessage: string) => {
    const status = extractHttpStatus(err);
    const safeMessage = extractSafeErrorMessage(err, fallbackMessage);

    if (status === 401 || status === 403 || status === 502 || status === 503 || status === 504 || status === 0) {
      setAuthApiError({ status, message: safeMessage });
    }
    setSectionError(safeMessage);
  }, []);

  const loadSectionData = useCallback(
    async (section: SuperAdminSectionId, silent = false) => {
      if (!authResolution.authorized) {
        setLoading(false);
        return;
      }

      if (silent) setRefreshing(true);
      else setLoading(true);
      setSectionError(null);
      setPartialWarning(null);
      const partialFailures: string[] = [];

      try {
        if (section === 'overview') {
          const [metricsRes, billingResult] = await Promise.all([
            apiRequest<PlatformMetrics>('/api/super-admin/platform/metrics', { skipRefresh: true }),
            apiRequest<SuperAdminBillingMetrics>('/api/super-admin/billing/analytics', {
              skipRefresh: true,
            }).catch((err) => {
              partialFailures.push(
                `Billing Analytics (${extractSafeErrorMessage(err, 'unavailable')})`
              );
              return null;
            }),
          ]);
          setMetrics(metricsRes);
          if (billingResult) setBillingAnalytics(billingResult);
        } else if (section === 'organizations') {
          const res = await apiRequest<{
            organizations: PlatformOrganizationSummary[];
            total: number;
          }>('/api/super-admin/platform/organizations?limit=100', { skipRefresh: true });
          setOrganizations(res.organizations || []);
          setOrgTotal(typeof res.total === 'number' ? res.total : (res.organizations || []).length);
        } else if (section === 'users') {
          const res = await apiRequest<{ users: PlatformUserSummary[]; total: number }>(
            '/api/super-admin/platform/users?limit=100',
            { skipRefresh: true }
          );
          setPlatformUsers(res.users || []);
          setUserTotal(typeof res.total === 'number' ? res.total : (res.users || []).length);
        } else if (section === 'billing-analytics') {
          const [billingRes, metricsResult] = await Promise.all([
            apiRequest<SuperAdminBillingMetrics>('/api/super-admin/billing/analytics', {
              skipRefresh: true,
            }),
            apiRequest<PlatformMetrics>('/api/super-admin/platform/metrics', {
              skipRefresh: true,
            }).catch((err) => {
              partialFailures.push(
                `Platform Metrics (${extractSafeErrorMessage(err, 'unavailable')})`
              );
              return null;
            }),
          ]);
          setBillingAnalytics(billingRes);
          if (metricsResult) setMetrics(metricsResult);
        } else if (section === 'plans') {
          const billingRes = await apiRequest<SuperAdminBillingMetrics>(
            '/api/super-admin/billing/analytics',
            { skipRefresh: true }
          );
          setBillingAnalytics(billingRes);
        } else if (section === 'refunds') {
          const [billingRes, healthResult] = await Promise.all([
            apiRequest<SuperAdminBillingMetrics>('/api/super-admin/billing/analytics', {
              skipRefresh: true,
            }),
            apiRequest<SystemHealthStatus>('/api/super-admin/platform/health', {
              skipRefresh: true,
            }).catch((err) => {
              partialFailures.push(
                `System Health (${extractSafeErrorMessage(err, 'unavailable')})`
              );
              return null;
            }),
          ]);
          setBillingAnalytics(billingRes);
          if (healthResult) setHealth(healthResult);
        } else if (section === 'audit-logs') {
          const res = await apiRequest<{ logs: PlatformSecurityAuditLogItem[]; total: number }>(
            '/api/super-admin/platform/audit-logs?limit=100',
            { skipRefresh: true }
          );
          setAuditLogs(res.logs || []);
          setAuditTotal(typeof res.total === 'number' ? res.total : (res.logs || []).length);
        } else if (section === 'diagnostics') {
          const [healthRes, settingsResult, checklistResult] = await Promise.all([
            apiRequest<SystemHealthStatus>('/api/super-admin/platform/health', {
              skipRefresh: true,
            }),
            apiRequest<{ settings: PlatformSettingsPayload }>(
              '/api/super-admin/platform/settings',
              { skipRefresh: true }
            ).catch((err) => {
              partialFailures.push(
                `Platform Settings (${extractSafeErrorMessage(err, 'unavailable')})`
              );
              return null;
            }),
            apiRequest<{ categories: LaunchChecklistCategory[] }>(
              '/api/super-admin/platform/launch-checklist',
              { skipRefresh: true }
            ).catch((err) => {
              partialFailures.push(
                `Launch Checklist (${extractSafeErrorMessage(err, 'unavailable')})`
              );
              return null;
            }),
          ]);
          setHealth(healthRes);
          if (settingsResult?.settings) setSettings(settingsResult.settings);
          if (checklistResult?.categories) setChecklist(checklistResult.categories);
        }
        if (partialFailures.length > 0) {
          setPartialWarning(
            `Some secondary telemetry panels failed to load: ${partialFailures.join('; ')}.`
          );
        }
      } catch (err) {
        handleApiError(err, 'Failed to load verified Super Admin platform data.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [apiRequest, authResolution.authorized, handleApiError]
  );

  useEffect(() => {
    if (!authResolution.authorized) {
      setLoading(false);
      return;
    }
    if (hasInitialDataRef.current) {
      hasInitialDataRef.current = false;
      return;
    }
    void loadSectionData(activeSection, false);
  }, [activeSection, authResolution.authorized, loadSectionData]);

  // CSV Exports (spreadsheet formula-injection neutralized + secret redacted)
  const handleExportOrganizationsCsv = useCallback((rows: PlatformOrganizationSummary[]) => {
    const csv = buildOrganizationsDirectoryCsv(rows);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `nexora-super-admin-organizations-${dateStamp}.csv`);
    setToast({
      tone: 'success',
      message: `Exported ${rows.length} organization record${rows.length === 1 ? '' : 's'} to CSV.`,
    });
  }, []);

  const handleExportAuditLogsCsv = useCallback((rows: PlatformSecurityAuditLogItem[]) => {
    const headers = [
      'ID',
      'Timestamp',
      'Severity',
      'Action',
      'Actor Email',
      'Org ID',
      'IP Address',
      'Redacted Details',
    ];
    const csvRows = rows.map((l) => [
      l.id,
      l.timestamp,
      l.severity,
      l.action,
      l.actorEmail,
      l.organizationId ?? '',
      l.ipAddress ?? '',
      sanitizeAuditDetailsPreview(l.details, 500),
    ]);
    const csv = buildCsvDocument(headers, csvRows);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `nexora-super-admin-audit-logs-${dateStamp}.csv`);
    setToast({
      tone: 'success',
      message: `Exported ${rows.length} redacted audit log record${rows.length === 1 ? '' : 's'} to CSV.`,
    });
  }, []);

  // Safeguarded Suspension Flows
  const handleRequestOrgSuspension = useCallback((org: PlatformOrganizationSummary) => {
    if (!validatePositiveEntityId(org.id)) {
      setToast({ tone: 'error', message: 'Invalid organization identifier.' });
      return;
    }
    setSuspensionModal({
      type: 'org',
      id: org.id,
      name: org.name,
      targetStatus: !org.isSuspended,
      reason: '',
    });
  }, []);

  const handleRequestUserSuspension = useCallback(
    (user: PlatformUserSummary) => {
      if (!validatePositiveEntityId(user.id)) {
        setToast({ tone: 'error', message: 'Invalid user identifier.' });
        return;
      }
      if (userProfile?.id && user.id === userProfile.id) {
        setToast({
          tone: 'warning',
          message: 'Super Admin accounts cannot suspend their own active session.',
        });
        return;
      }
      setSuspensionModal({
        type: 'user',
        id: user.id,
        name: user.fullName || user.email,
        targetStatus: !user.isSuspended,
        reason: '',
      });
    },
    [userProfile?.id]
  );

  const handleConfirmSuspension = async () => {
    if (!suspensionModal || suspensionSubmitting) return;
    const validId = validatePositiveEntityId(suspensionModal.id);
    if (!validId) {
      setToast({ tone: 'error', message: 'Invalid target identifier.' });
      return;
    }

    setSuspensionSubmitting(true);
    try {
      const endpoint =
        suspensionModal.type === 'org'
          ? `/api/super-admin/platform/organizations/${validId}/suspension`
          : `/api/super-admin/platform/users/${validId}/suspension`;

      await apiRequest(endpoint, {
        method: 'POST',
        body: {
          isSuspended: suspensionModal.targetStatus,
          reason:
            suspensionModal.reason.trim() ||
            (suspensionModal.targetStatus
              ? 'Suspended by Platform Super Admin'
              : 'Reactivated by Platform Super Admin'),
        },
        skipRefresh: true,
      });

      const entityLabel = suspensionModal.type === 'org' ? 'Organization' : 'User';
      const actionLabel = suspensionModal.targetStatus ? 'suspended' : 'reactivated';
      setToast({
        tone: 'success',
        message: `${entityLabel} "${suspensionModal.name}" was ${actionLabel} and recorded in platform audit logs.`,
      });
      setSuspensionModal(null);
      await loadSectionData(activeSection, true);
    } catch (err) {
      const msg = extractSafeErrorMessage(err, 'Failed to update suspension status.');
      setToast({ tone: 'error', message: msg });
      handleApiError(err, msg);
    } finally {
      setSuspensionSubmitting(false);
    }
  };

  // Safeguarded Plan Upsert Flow
  const handleSavePlan = useCallback(
    async (payload: ReturnType<typeof buildPlanUpsertPayload>) => {
      try {
        await apiRequest('/api/super-admin/plans', {
          method: 'POST',
          body: payload,
          skipRefresh: true,
        });
        setToast({
          tone: 'success',
          message: payload.id
            ? `Plan "${payload.name}" updated successfully.`
            : `Plan "${payload.name}" created successfully.`,
        });
        await loadSectionData('plans', true);
      } catch (err) {
        const msg = extractSafeErrorMessage(err, 'Failed to save SaaS plan.');
        setToast({ tone: 'error', message: msg });
        handleApiError(err, msg);
        throw err;
      }
    },
    [apiRequest, handleApiError, loadSectionData]
  );

  // Safeguarded Platform Settings Save Flow
  const handleSaveSettings = useCallback(
    async (nextSettings: PlatformSettingsPayload) => {
      try {
        const res = await apiRequest<{ settings?: PlatformSettingsPayload }>(
          '/api/super-admin/platform/settings',
          {
            method: 'POST',
            body: nextSettings as unknown as Record<string, any>,
            skipRefresh: true,
          }
        );
        if (res?.settings) {
          setSettings(res.settings);
        } else {
          setSettings(nextSettings);
        }
        setToast({
          tone: 'success',
          message: 'Global platform settings saved and recorded in security audit logs.',
        });
      } catch (err) {
        const msg = extractSafeErrorMessage(err, 'Failed to update platform settings.');
        setToast({ tone: 'error', message: msg });
        handleApiError(err, msg);
        throw err;
      }
    },
    [apiRequest, handleApiError]
  );

  // ============================================================================
  // FAIL-CLOSED AUTHORIZATION BOUNDARY STATES
  // ============================================================================

  if (authResolution.status === 'verifying') {
    return (
      <div className="max-w-3xl mx-auto py-8 space-y-6">
        <Card>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {authResolution.title}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {authResolution.description}
              </p>
            </div>
          </div>
          <div className="mt-5">
            <SkeletonLoader rows={3} />
          </div>
        </Card>
      </div>
    );
  }

  if (authResolution.status === 'backend_unavailable') {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <ErrorState
          title={authResolution.title}
          message={authResolution.description}
          onRetry={() => {
            setAuthApiError({ status: null, message: null });
            void refreshWorkspace();
          }}
        />
      </div>
    );
  }

  if (authResolution.status === 'auth_expired') {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <Card>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {authResolution.title}
                </h1>
                <StatusBadge tone="warning">Session Expired</StatusBadge>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {authResolution.description}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-3">
                <Button
                  size="sm"
                  leftIcon={<LogIn className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setAuthApiError({ status: null, message: null });
                    void signInWithGoogle();
                  }}
                >
                  Sign In Again
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                  onClick={() => setActiveModule('overview')}
                >
                  Return to Overview
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (!authResolution.authorized) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <Card>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-3 min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {authResolution.title}
                </h1>
                <StatusBadge tone="error">Access Denied</StatusBadge>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {authResolution.description}
              </p>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 text-xs font-mono text-slate-600 dark:text-slate-400 break-all">
                Verified Operator: {authResolution.operatorEmail || 'Authenticated User'} · Super
                Admin Privilege: FALSE
              </div>
              <div className="pt-1">
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                  onClick={() => setActiveModule('overview')}
                >
                  Return to Workspace Overview
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  // ============================================================================
  // AUTHORIZED PLATFORM SUPER ADMIN CONTROL CENTER
  // ============================================================================

  const currentSectionMeta =
    SUPER_ADMIN_SECTIONS.find((s) => s.id === activeSection) || SUPER_ADMIN_SECTIONS[0];

  return (
    <div className="space-y-6 min-w-0">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Executive Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Super Admin Control Center
            </h1>
            <StatusBadge tone="info">Platform Super Admin</StatusBadge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            {currentSectionMeta.description}
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
            Verified Operator: {authResolution.operatorEmail || 'Platform Admin'} · Scope: Cross-Tenant
            Governance
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="secondary"
            loading={refreshing}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void loadSectionData(activeSection, true)}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Mobile / Tablet Section Selector (prevents horizontal overflow at 320px) */}
      <nav
        aria-label="Super Admin sections"
        className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1"
      >
        {SUPER_ADMIN_SECTIONS.map((section) => {
          const Icon = SECTION_ICONS[section.id];
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => setActiveSection(section.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{section.shortTitle}</span>
            </button>
          );
        })}
      </nav>

      {/* Responsive Split Workspace: Grouped Desktop Rail + Active Panel */}
      <div className="flex flex-col lg:flex-row items-start gap-6 min-w-0">
        <aside
          aria-label="Super Admin navigation"
          className="hidden lg:block w-60 shrink-0 sticky top-4 space-y-5"
        >
          <Card className="space-y-5">
            {SECTION_GROUPS.map((groupName) => {
              const items = SUPER_ADMIN_SECTIONS.filter((s) => s.group === groupName);
              return (
                <div key={groupName} className="space-y-1.5">
                  <div className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {groupName}
                  </div>
                  <div className="space-y-0.5">
                    {items.map((section) => {
                      const Icon = SECTION_ICONS[section.id];
                      const isActive = activeSection === section.id;
                      return (
                        <button
                          key={section.id}
                          type="button"
                          onClick={() => setActiveSection(section.id)}
                          aria-current={isActive ? 'page' : undefined}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-left transition-colors ${
                            isActive
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{section.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 px-2 space-y-1">
              <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                Security Boundary
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {SUPER_ADMIN_CAPABILITIES.unsupported.impersonateUser}
              </p>
            </div>
          </Card>
        </aside>

        {/* Active Section Canvas */}
        <main className="flex-1 min-w-0 w-full space-y-5">
          {sectionError && (
            <AlertBanner
              tone="error"
              title="Telemetry Request Error"
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void loadSectionData(activeSection, false)}
                >
                  Retry
                </Button>
              }
            >
              {sectionError}
            </AlertBanner>
          )}
          {!sectionError && partialWarning && (
            <AlertBanner
              tone="warning"
              title="Partial Telemetry Warning"
              onDismiss={() => setPartialWarning(null)}
            >
              {partialWarning}
            </AlertBanner>
          )}

          {activeSection === 'overview' && (
            <SuperAdminOverviewPanel
              metrics={metrics}
              billingAnalytics={billingAnalytics}
              loading={loading}
              onNavigateSection={setActiveSection}
            />
          )}

          {activeSection === 'organizations' && (
            <SuperAdminOrganizationsPanel
              organizations={organizations}
              totalFromServer={orgTotal}
              loading={loading}
              onExportCsv={handleExportOrganizationsCsv}
              onRequestSuspensionToggle={handleRequestOrgSuspension}
            />
          )}

          {activeSection === 'users' && (
            <SuperAdminUsersPanel
              users={platformUsers}
              totalFromServer={userTotal}
              currentAdminUserId={userProfile?.id ?? null}
              loading={loading}
              onRequestUserSuspensionToggle={handleRequestUserSuspension}
            />
          )}

          {activeSection === 'billing-analytics' && (
            <SuperAdminBillingAnalyticsPanel
              billingAnalytics={billingAnalytics}
              platformMetrics={metrics}
              loading={loading}
            />
          )}

          {activeSection === 'plans' && (
            <SuperAdminPlansPanel
              plans={billingAnalytics?.plans ?? []}
              loading={loading}
              onSavePlan={handleSavePlan}
            />
          )}

          {activeSection === 'refunds' && (
            <SuperAdminRefundsPanel
              billingAnalytics={billingAnalytics}
              health={health}
              loading={loading}
            />
          )}

          {activeSection === 'audit-logs' && (
            <SuperAdminAuditLogsPanel
              logs={auditLogs}
              totalFromServer={auditTotal}
              loading={loading}
              onExportCsv={handleExportAuditLogsCsv}
            />
          )}

          {activeSection === 'diagnostics' && (
            <SuperAdminDiagnosticsPanel
              health={health}
              settings={settings}
              checklist={checklist}
              loading={loading}
              onSaveSettings={handleSaveSettings}
            />
          )}
        </main>
      </div>

      {/* Audited Suspension / Reactivation Modal */}
      <Modal
        isOpen={Boolean(suspensionModal)}
        onClose={() => {
          if (!suspensionSubmitting) setSuspensionModal(null);
        }}
        title={
          suspensionModal
            ? `${suspensionModal.targetStatus ? 'Suspend' : 'Reactivate'} ${
                suspensionModal.type === 'org' ? 'Organization' : 'User Account'
              }`
            : ''
        }
        subtitle={
          suspensionModal
            ? `Target: ${suspensionModal.name} (ID #${suspensionModal.id})`
            : undefined
        }
        size="md"
        footer={
          suspensionModal ? (
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                disabled={suspensionSubmitting}
                onClick={() => setSuspensionModal(null)}
              >
                Cancel
              </Button>
              <Button
                variant={suspensionModal.targetStatus ? 'danger' : 'primary'}
                loading={suspensionSubmitting}
                onClick={() => void handleConfirmSuspension()}
              >
                {suspensionModal.targetStatus ? 'Confirm Suspension' : 'Confirm Reactivation'}
              </Button>
            </div>
          ) : undefined
        }
      >
        {suspensionModal && (
          <div className="space-y-4">
            <AlertBanner
              tone={suspensionModal.targetStatus ? 'warning' : 'info'}
              title={
                suspensionModal.targetStatus
                  ? 'Audited Access Restriction'
                  : 'Audited Access Restoration'
              }
            >
              {suspensionModal.type === 'org'
                ? suspensionModal.targetStatus
                  ? 'Suspending this organization restricts tenant API operations until reactivated. No tenant data is deleted.'
                  : 'Reactivating restores normal tenant API access for this organization.'
                : suspensionModal.targetStatus
                  ? 'Suspending this user immediately blocks platform access across all assigned workspaces.'
                  : 'Reactivating restores platform access for this user.'}
            </AlertBanner>

            <Textarea
              label="Audit Log Reason"
              placeholder={
                suspensionModal.targetStatus
                  ? 'Document the compliance, billing, or security reason for this suspension...'
                  : 'Document the reason for reactivating access...'
              }
              rows={3}
              value={suspensionModal.reason}
              onChange={(e) =>
                setSuspensionModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))
              }
            />
          </div>
        )}
      </Modal>
    </div>
  );
};
