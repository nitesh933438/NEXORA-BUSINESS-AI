import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { sendEmailVerification, sendPasswordResetEmail } from 'firebase/auth';
import {
  Building2,
  Globe,
  Layers,
  Lock,
  RefreshCw,
  Settings,
  Shield,
  SlidersHorizontal,
  User,
} from 'lucide-react';
import { auth } from '../../lib/firebase.ts';
import { SIDEBAR_COLLAPSED_STORAGE_KEY } from '../../lib/appShell.ts';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  buildOrganizationSettingsDraft,
  buildOrganizationSettingsPatchPayload,
  detectDirtyOrganizationSettings,
  filterSettingsAuditLogs,
  filterSettingsSections,
  OrganizationSettingsDraft,
  OrganizationSettingsFieldErrors,
  parseUserProfileSummary,
  resolveProfileSettingsPermissions,
  scopeOrganizationForSettings,
  SETTINGS_SECTIONS,
  SettingsSectionId,
  validateOrganizationSettingsDraft,
} from '../../lib/profileSettingsModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  SearchInput,
  SkeletonLoader,
  StatusBadge,
  ToastNotification,
} from '../ui/index.ts';
import { ProfileOverviewSection } from './settings/ProfileOverviewSection.tsx';
import {
  AccountSecuritySection,
  type AccountDeletionRequestSummary,
  type VerifiedSessionInfo,
} from './settings/AccountSecuritySection.tsx';
import { PreferencesSection } from './settings/PreferencesSection.tsx';
import { WorkspaceSettingsSections } from './settings/WorkspaceSettingsSections.tsx';

const SECTION_ICONS: Record<SettingsSectionId, React.FC<{ className?: string }>> = {
  'my-profile': User,
  'account-security': Shield,
  preferences: SlidersHorizontal,
  'workspace-profile': Building2,
  'regional-tax': Globe,
  'inventory-operations': Layers,
};

function readLocalSidebarCollapsed(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeLocalSidebarCollapsed(value: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, value ? 'true' : 'false');
  } catch {
    // Ignore storage write errors in restricted browsing contexts
  }
}

export interface ProfileSettingsModuleViewProps {
  initialSection?: SettingsSectionId;
}

export const ProfileSettingsModuleView: React.FC<ProfileSettingsModuleViewProps> = ({
  initialSection = 'my-profile',
}) => {
  const {
    firebaseUser,
    userProfile,
    workspaces,
    activeOrg,
    effectiveRole,
    bundle,
    loading,
    error,
    theme,
    resolvedTheme,
    setTheme,
    setActiveModule,
    switchOrganization,
    refreshWorkspace,
    updateOrgSettings,
    logoutWorkspace,
    apiRequest,
  } = useWorkspace();

  const [activeSection, setActiveSection] = useState<SettingsSectionId>(initialSection);
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => readLocalSidebarCollapsed());

  // Workspace settings draft state (strictly tenant-scoped to activeOrg)
  const scopedOrg = useMemo(
    () => scopeOrganizationForSettings(activeOrg, activeOrg?.id ?? null),
    [activeOrg]
  );

  const [draft, setDraft] = useState<OrganizationSettingsDraft>(() =>
    buildOrganizationSettingsDraft(scopedOrg)
  );
  const [fieldErrors, setFieldErrors] = useState<OrganizationSettingsFieldErrors>({});
  const [saving, setSaving] = useState(false);

  // Dialog & feedback states
  const [pendingSectionSwitch, setPendingSectionSwitch] = useState<SettingsSectionId | null>(null);
  const [confirmSensitiveSaveOpen, setConfirmSensitiveSaveOpen] = useState(false);
  const [confirmSignOutOpen, setConfirmSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deletionRequests, setDeletionRequests] = useState<AccountDeletionRequestSummary[]>([]);
  const [sessionInfo, setSessionInfo] = useState<VerifiedSessionInfo | null>(null);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    message: string;
  } | null>(null);

  const notify = useCallback(
    (tone: 'success' | 'error' | 'info' | 'warning', message: string) => {
      setToast({ tone, message });
    },
    []
  );

  // Auto-dismiss toast notifications after 5 seconds
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Reset form draft cleanly whenever active organization changes or refreshes from server
  useEffect(() => {
    setDraft(buildOrganizationSettingsDraft(scopedOrg));
    setFieldErrors({});
    setConfirmSensitiveSaveOpen(false);
    setPendingSectionSwitch(null);
  }, [
    scopedOrg?.id,
    scopedOrg?.name,
    scopedOrg?.industry,
    scopedOrg?.currency,
    scopedOrg?.timezone,
    scopedOrg?.businessAddress,
    scopedOrg?.taxId,
    scopedOrg?.logoUrl,
    scopedOrg?.defaultTaxRate,
    scopedOrg?.allowNegativeStock,
    scopedOrg?.costingMethod,
  ]);

  const permissions = useMemo(
    () =>
      resolveProfileSettingsPermissions(
        effectiveRole,
        bundle?.permissions,
        Boolean(userProfile?.isSuperAdmin)
      ),
    [effectiveRole, bundle?.permissions, userProfile?.isSuperAdmin]
  );

  const profileSummary = useMemo(
    () =>
      parseUserProfileSummary({
        userProfile,
        firebaseUser,
        activeOrg: scopedOrg,
        workspaces,
        effectiveRole,
      }),
    [userProfile, firebaseUser, scopedOrg, workspaces, effectiveRole]
  );

  const dirtySummary = useMemo(
    () => detectDirtyOrganizationSettings(scopedOrg, draft),
    [scopedOrg, draft]
  );

  const filteredSections = useMemo(
    () => filterSettingsSections(searchQuery, SETTINGS_SECTIONS),
    [searchQuery]
  );

  const personalSections = useMemo(
    () => filteredSections.filter((s) => s.group === 'Personal Account'),
    [filteredSections]
  );

  const workspaceSections = useMemo(
    () => filteredSections.filter((s) => s.group === 'Workspace Configuration'),
    [filteredSections]
  );

  const auditEntries = useMemo(
    () => filterSettingsAuditLogs(bundle?.auditLogs, scopedOrg?.id ?? null, 8),
    [bundle?.auditLogs, scopedOrg?.id]
  );

  // Warn browser tab close/reload if workspace edits are unsaved
  useEffect(() => {
    if (typeof window === 'undefined' || !dirtySummary.isDirty || !permissions.canEditWorkspaceSettings) {
      return;
    }
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirtySummary.isDirty, permissions.canEditWorkspaceSettings]);

  const handleFieldChange = useCallback(
    <K extends keyof OrganizationSettingsDraft>(key: K, value: OrganizationSettingsDraft[K]) => {
      setDraft((prev) => ({ ...prev, [key]: value }));
      setFieldErrors((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    []
  );

  const handleDiscardChanges = useCallback(() => {
    setDraft(buildOrganizationSettingsDraft(scopedOrg));
    setFieldErrors({});
    setConfirmSensitiveSaveOpen(false);
    notify('info', 'Unsaved workspace changes were discarded.');
  }, [scopedOrg, notify]);

  const handleSelectSection = useCallback(
    (targetSection: SettingsSectionId) => {
      if (targetSection === activeSection) return;
      if (dirtySummary.isDirty && permissions.canEditWorkspaceSettings) {
        setPendingSectionSwitch(targetSection);
        return;
      }
      setActiveSection(targetSection);
    },
    [activeSection, dirtySummary.isDirty, permissions.canEditWorkspaceSettings]
  );

  const executeWorkspaceSettingsSave = useCallback(async () => {
    if (!scopedOrg || !permissions.canEditWorkspaceSettings || saving) return;

    const validation = validateOrganizationSettingsDraft(draft, scopedOrg.id);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      notify('error', 'Please fix the highlighted validation errors before saving.');
      return;
    }

    const patchPayload = buildOrganizationSettingsPatchPayload(scopedOrg, draft);
    if (Object.keys(patchPayload).length === 0) {
      notify('info', 'No changes detected to save.');
      return;
    }

    setSaving(true);
    setConfirmSensitiveSaveOpen(false);
    try {
      await updateOrgSettings(patchPayload);
      setFieldErrors({});
      notify('success', 'Workspace settings saved to PostgreSQL.');
    } catch (err: any) {
      notify('error', err?.message || 'Failed to save workspace settings.');
    } finally {
      setSaving(false);
    }
  }, [scopedOrg, permissions.canEditWorkspaceSettings, saving, draft, updateOrgSettings, notify]);

  const handleRequestSave = useCallback(() => {
    if (!scopedOrg || !permissions.canEditWorkspaceSettings || saving) return;

    const validation = validateOrganizationSettingsDraft(draft, scopedOrg.id);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      notify('error', 'Please resolve the highlighted form errors before saving.');
      return;
    }

    if (dirtySummary.hasSensitiveChanges) {
      setConfirmSensitiveSaveOpen(true);
      return;
    }

    void executeWorkspaceSettingsSave();
  }, [
    scopedOrg,
    permissions.canEditWorkspaceSettings,
    saving,
    draft,
    dirtySummary.hasSensitiveChanges,
    executeWorkspaceSettingsSave,
    notify,
  ]);

  const handleSendPasswordReset = useCallback(async () => {
    if (!profileSummary.hasPasswordProvider || !profileSummary.email) {
      notify('info', 'Password reset emails apply only to Email & Password accounts.');
      return;
    }
    if (!auth) {
      notify(
        'error',
        'Firebase Authentication is not configured in this environment. Please verify VITE_FIREBASE_API_KEY.'
      );
      return;
    }
    try {
      await sendPasswordResetEmail(auth, profileSummary.email);
      notify('success', `Password reset email sent to ${profileSummary.email}.`);
    } catch (err: any) {
      notify('error', err?.message || 'Unable to send password reset email.');
    }
  }, [profileSummary.hasPasswordProvider, profileSummary.email, notify]);

  const handleSendEmailVerification = useCallback(async () => {
    if (!firebaseUser) {
      notify('error', 'Active Firebase session is required to send a verification email.');
      return;
    }
    if (firebaseUser.emailVerified) {
      notify('info', 'Your email address is already verified.');
      return;
    }
    try {
      await sendEmailVerification(firebaseUser);
      notify('success', `Verification email sent to ${profileSummary.email}.`);
    } catch (err: any) {
      notify('error', err?.message || 'Unable to send verification email right now.');
    }
  }, [firebaseUser, profileSummary.email, notify]);

  useEffect(() => {
    if (activeSection !== 'account-security' || !firebaseUser) return;
    let active = true;
    apiRequest<{ requests: AccountDeletionRequestSummary[] }>('/api/account/deletion-request', {
      skipRefresh: true,
    })
      .then((res) => {
        if (active && Array.isArray(res?.requests)) {
          setDeletionRequests(res.requests);
        }
      })
      .catch(() => {
        // Non-blocking: deletion request history is optional if offline
      });
    apiRequest<{ session: VerifiedSessionInfo }>('/api/account/session-info', {
      skipRefresh: true,
    })
      .then((res) => {
        if (active && res?.session) {
          setSessionInfo(res.session);
        }
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, [activeSection, firebaseUser, apiRequest]);

  const handleRevokeAllSessions = useCallback(async () => {
    try {
      const res = await apiRequest<{ revoked: boolean; note?: string }>(
        '/api/account/revoke-sessions',
        { method: 'POST', skipRefresh: true }
      );
      notify(
        'success',
        res?.note || 'All Firebase refresh tokens revoked. Signing out of this device.'
      );
      await logoutWorkspace();
    } catch (err: any) {
      notify('error', err?.message || 'Unable to revoke remote sessions right now.');
    }
  }, [apiRequest, logoutWorkspace, notify]);

  const handleSubmitDeletionRequest = useCallback(
    async (params: {
      reason: string;
      scope: 'account_and_personal_data' | 'organization_and_account';
    }) => {
      try {
        const res = await apiRequest<{ request: AccountDeletionRequestSummary }>(
          '/api/account/deletion-request',
          {
            method: 'POST',
            body: {
              reason: params.reason,
              scope: params.scope,
              organizationId: scopedOrg?.id ?? null,
            },
            skipRefresh: true,
          }
        );
        if (res?.request) {
          setDeletionRequests((prev) => [res.request, ...prev]);
          notify(
            'success',
            `Deletion request ${res.request.requestId} recorded for compliance review.`
          );
        }
      } catch (err: any) {
        notify('error', err?.message || 'Unable to submit deletion request right now.');
      }
    },
    [apiRequest, scopedOrg?.id, notify]
  );

  const handleToggleSidebarCollapsed = useCallback(
    (nextCollapsed: boolean) => {
      setSidebarCollapsed(nextCollapsed);
      writeLocalSidebarCollapsed(nextCollapsed);
      notify(
        'info',
        nextCollapsed
          ? 'Compact desktop sidebar preference saved on this device.'
          : 'Expanded desktop sidebar preference saved on this device.'
      );
    },
    [notify]
  );

  const handleConfirmSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutWorkspace();
    } finally {
      setSigningOut(false);
      setConfirmSignOutOpen(false);
    }
  }, [signingOut, logoutWorkspace]);

  // 1. Initial Loading State
  if (loading && !bundle) {
    return (
      <div className="space-y-6 min-w-0">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            Profile &amp; Settings
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Loading account identity and workspace configuration...
          </p>
        </div>
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  // 2. Fatal Sync Error State (No active workspace loaded)
  if (!scopedOrg && error) {
    return (
      <div className="space-y-6 min-w-0">
        <ErrorState
          title="Unable to load Profile & Settings"
          message={error}
          onRetry={() => void refreshWorkspace()}
        />
      </div>
    );
  }

  // 3. Fail-Closed RBAC Access Guard
  if (bundle && !permissions.canViewModule) {
    return (
      <div className="space-y-6 min-w-0">
        <EmptyState
          icon={<Lock className="w-5 h-5 text-amber-500" />}
          title="Access Restricted"
          description="Your active workspace role does not have permission to view Profile & Settings. Contact a Workspace Owner or Admin if you need access."
          action={
            <Button variant="secondary" size="sm" onClick={() => setActiveModule('overview')}>
              Return to Overview
            </Button>
          }
        />
      </div>
    );
  }

  const renderNavGroup = (
    title: string,
    items: readonly (typeof SETTINGS_SECTIONS)[number][]
  ) => {
    if (items.length === 0) return null;
    return (
      <div className="space-y-1">
        <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {title}
        </div>
        {items.map((section) => {
          const Icon = SECTION_ICONS[section.id];
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => handleSelectSection(section.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full min-h-[40px] px-3 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                isActive
                  ? 'bg-violet-600/10 text-violet-700 dark:text-violet-300 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-xs truncate">{section.title}</span>
              </span>
              {section.requiresAdminToEdit && !permissions.canEditWorkspaceSettings && (
                <Lock className="w-3 h-3 text-slate-400 shrink-0" aria-label="Read-only" />
              )}
            </button>
          );
        })}
      </div>
    );
  };

  const isWorkspaceSection =
    activeSection === 'workspace-profile' ||
    activeSection === 'regional-tax' ||
    activeSection === 'inventory-operations';

  return (
    <div className="space-y-6 min-w-0">
      {/* Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Settings className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0" />
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
              Profile &amp; Settings
            </h1>
            <StatusBadge tone={permissions.canEditWorkspaceSettings ? 'success' : 'neutral'}>
              {permissions.canEditWorkspaceSettings ? 'Admin Access' : 'Personal Access'}
            </StatusBadge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage your authenticated account, device preferences, and{' '}
            {scopedOrg ? `${scopedOrg.name} workspace configuration.` : 'workspace configuration.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {dirtySummary.isDirty && permissions.canEditWorkspaceSettings && (
            <StatusBadge tone="warning">
              {dirtySummary.changedFields.length} Unsaved
            </StatusBadge>
          )}
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
            onClick={() => void refreshWorkspace()}
            disabled={loading || saving}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <AlertBanner
          tone="warning"
          title="Workspace synchronization notice"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refreshWorkspace()}>
              Retry
            </Button>
          }
        >
          {error}
        </AlertBanner>
      )}

      {/* Mobile / Tablet Section Switcher & Search */}
      <div className="lg:hidden space-y-3">
        <SearchInput
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onClear={() => setSearchQuery('')}
          placeholder="Search settings (theme, tax, logo, currency...)"
          aria-label="Search settings sections"
        />

        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
        >
          {filteredSections.map((section) => {
            const Icon = SECTION_ICONS[section.id];
            const isActive = activeSection === section.id;
            return (
              <button
                key={section.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectSection(section.id)}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-violet-600 text-white border-violet-600'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{section.shortTitle}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Responsive Settings Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0">
        {/* Desktop Settings Navigation Rail */}
        <aside className="hidden lg:block lg:col-span-3 space-y-4 sticky top-20 min-w-0">
          <SearchInput
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onClear={() => setSearchQuery('')}
            placeholder="Search settings..."
            aria-label="Search settings sections"
          />

          <Card padded={false} className="p-2.5 space-y-3">
            {filteredSections.length === 0 ? (
              <div className="p-3 text-xs text-slate-500 dark:text-slate-400 text-center">
                No settings sections match "{searchQuery}".
              </div>
            ) : (
              <>
                {renderNavGroup('Personal Account', personalSections)}
                {renderNavGroup('Workspace Configuration', workspaceSections)}
              </>
            )}
          </Card>
        </aside>

        {/* Active Settings Content Panel */}
        <section className="lg:col-span-9 min-w-0 space-y-5" aria-label="Settings section content">
          {activeSection === 'my-profile' && (
            <ProfileOverviewSection
              profile={profileSummary}
              permissions={permissions}
              workspaces={workspaces}
              activeOrgId={scopedOrg?.id ?? null}
              onSwitchOrganization={switchOrganization}
              onNavigateModule={setActiveModule}
            />
          )}

          {activeSection === 'account-security' && (
            <AccountSecuritySection
              profile={profileSummary}
              auditEntries={auditEntries}
              sessionInfo={sessionInfo}
              deletionRequests={deletionRequests}
              onSubmitDeletionRequest={handleSubmitDeletionRequest}
              onRevokeAllSessions={handleRevokeAllSessions}
              onSendPasswordReset={handleSendPasswordReset}
              onSendEmailVerification={handleSendEmailVerification}
              onRequestSignOut={() => setConfirmSignOutOpen(true)}
            />
          )}

          {activeSection === 'preferences' && (
            <PreferencesSection
              theme={theme}
              resolvedTheme={resolvedTheme}
              onChangeTheme={setTheme}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebarCollapsed={handleToggleSidebarCollapsed}
              activeOrg={scopedOrg}
              notificationPreferencesCount={
                Array.isArray(bundle?.notificationPreferences)
                  ? bundle.notificationPreferences.length
                  : 0
              }
              permissions={permissions}
              onNavigateModule={setActiveModule}
            />
          )}

          {isWorkspaceSection &&
            (scopedOrg ? (
              <WorkspaceSettingsSections
                activeSection={activeSection}
                organization={scopedOrg}
                draft={draft}
                fieldErrors={fieldErrors}
                dirtySummary={dirtySummary}
                permissions={permissions}
                saving={saving}
                onChangeField={handleFieldChange}
                onRequestSave={handleRequestSave}
                onDiscardChanges={handleDiscardChanges}
                apiRequest={apiRequest}
                onNotify={notify}
              />
            ) : (
              <EmptyState
                icon={<Building2 className="w-5 h-5" />}
                title="No Active Workspace Selected"
                description="Select or create an organization workspace to view and configure workspace settings."
              />
            ))}
        </section>
      </div>

      {/* Unsaved Changes Section Switch Guard */}
      <ConfirmDialog
        isOpen={pendingSectionSwitch !== null}
        onClose={() => setPendingSectionSwitch(null)}
        onConfirm={() => {
          const target = pendingSectionSwitch;
          setDraft(buildOrganizationSettingsDraft(scopedOrg));
          setFieldErrors({});
          setPendingSectionSwitch(null);
          if (target) setActiveSection(target);
        }}
        title="Discard Unsaved Workspace Changes?"
        description={`You have ${dirtySummary.changedFields.length} unsaved workspace setting change${dirtySummary.changedFields.length === 1 ? '' : 's'}. Switching sections will discard them.`}
        confirmLabel="Discard & Switch"
        cancelLabel="Stay Here"
        danger
      />

      {/* Sensitive Workspace Setting Confirmation */}
      <ConfirmDialog
        isOpen={confirmSensitiveSaveOpen}
        onClose={() => setConfirmSensitiveSaveOpen(false)}
        onConfirm={() => void executeWorkspaceSettingsSave()}
        title="Confirm Sensitive Workspace Changes"
        description={`You are modifying sensitive workspace policies (${dirtySummary.sensitiveFields.join(', ')}). These updates take effect immediately across financial reporting, inventory valuation, or stock enforcement for ${scopedOrg?.name || 'this workspace'}.`}
        confirmLabel="Confirm & Save"
        cancelLabel="Review Changes"
        loading={saving}
      />

      {/* Sign Out Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmSignOutOpen}
        onClose={() => setConfirmSignOutOpen(false)}
        onConfirm={() => void handleConfirmSignOut()}
        title="Sign Out of NEXORA?"
        description="You will be signed out of your active Firebase session on this browser and returned to the sign-in screen."
        confirmLabel="Sign Out"
        cancelLabel="Cancel"
        danger
        loading={signingOut}
      />

      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
