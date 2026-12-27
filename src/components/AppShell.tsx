import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderKanban,
  HelpCircle,
  Keyboard,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  MessageSquareShare,
  Monitor,
  Moon,
  Package,
  Plus,
  RefreshCw,
  Search,
  ServerCrash,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Sun,
  Target,
  User,
  UserCheck,
  Users,
  Wallet,
  Workflow,
  X,
} from 'lucide-react';
import { NEXORA_MODULES } from '../config/modules.ts';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { ModuleId, RoleType } from '../types/nexora.ts';
import {
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  filterCategoriesByQuery,
  getPermittedQuickCreateItems,
  getSidebarModuleLabel,
  getUserInitials,
  getVisibleCategoriesForRole,
  handleDialogKeyDown,
  isModuleVisibleInNav,
  lockBodyScroll,
  resolveShellLayoutForWidth,
} from '../lib/appShell.ts';
import {
  NOTIFICATION_BACKEND_CAPABILITIES,
  resolveNotificationPermissions,
  scopeNotificationsForUserAndOrg,
  validateNotificationDeepLink,
  type ParsedNotification,
} from '../lib/notificationsModule.ts';
import { formatNotificationRelativeTime } from './modules/notifications/NotificationHelpers.tsx';
import { OverviewDashboard } from './OverviewDashboard.tsx';
import { AuthGateView } from './AuthGateView.tsx';
import { AiAssistantView } from './AiAssistantView.tsx';
import { ModuleWorkspaceView } from './ModuleWorkspaceView.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { CreateOrgModal } from './CreateOrgModal.tsx';
import { QuickRecordModal } from './QuickRecordModal.tsx';
import { ThemeModeSelector } from './ui/ThemeModeSelector.tsx';
import { DropdownMenu } from './ui/DropdownMenu.tsx';
import { Modal } from './ui/Modal.tsx';
import { PWAInstallButton } from './ui/PWAInstallButton.tsx';
import { CrmModuleView } from './modules/CrmModuleView.tsx';
import { LeadsModuleView } from './modules/LeadsModuleView.tsx';
import { SalesOrdersModuleView } from './modules/SalesOrdersModuleView.tsx';
import { QuotationsInvoicesModuleView } from './modules/QuotationsInvoicesModuleView.tsx';
import { InventoryPurchaseModuleView } from './modules/InventoryPurchaseModuleView.tsx';
import { FinancialsModuleView } from './modules/FinancialsModuleView.tsx';
import { HrModuleView } from './modules/HrModuleView.tsx';
import { AttendanceModuleView } from './modules/AttendanceModuleView.tsx';
import { ProjectManagementModuleView } from './modules/ProjectManagementModuleView.tsx';
import { AnalyticsModuleView } from './modules/AnalyticsModuleView.tsx';
import { MarketingModuleView } from './modules/MarketingModuleView.tsx';
import { WhatsAppModuleView } from './modules/WhatsAppModuleView.tsx';
import { NotificationCenterView } from './modules/NotificationCenterView.tsx';
import { AutomationModuleView } from './modules/AutomationModuleView.tsx';
import { SubscriptionBillingModuleView } from './modules/SubscriptionBillingModuleView.tsx';
import { ProfileSettingsModuleView } from './modules/ProfileSettingsModuleView.tsx';
import { SuperAdminControlCenterView } from './modules/SuperAdminControlCenterView.tsx';
import { TeamModuleView } from './modules/TeamModuleView.tsx';

const MODULE_ICONS: Record<ModuleId, React.FC<{ className?: string }>> = {
  overview: LayoutDashboard,
  'ai-assistant': Bot,
  crm: Users,
  leads: Target,
  'sales-orders': ShoppingCart,
  'products-inventory': Package,
  'quotations-invoices': FileSpreadsheet,
  'income-expenses': Wallet,
  'employees-hr': Briefcase,
  attendance: CalendarCheck,
  'projects-tasks': FolderKanban,
  'marketing-campaigns': Megaphone,
  whatsapp: MessageSquareShare,
  automation: Workflow,
  'analytics-reports': BarChart3,
  team: UserCheck,
  'subscription-billing': CreditCard,
  notifications: Bell,
  'profile-settings': Settings,
  'super-admin': Shield,
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const AppShell: React.FC = () => {
  const {
    activeModule,
    setActiveModule,
    theme,
    resolvedTheme,
    setTheme,
    toggleTheme,
    authInitializing,
    firebaseUser,
    userProfile,
    workspaces,
    activeOrg,
    switchOrganization,
    actualRole,
    effectiveRole,
    devRoleSimulationEnabled,
    setSimulatedRole,
    bundle,
    loading,
    syncState,
    syncErrorDetails,
    refreshWorkspace,
    apiRequest,
    createOrganization,
    signInWithGoogle,
    logoutWorkspace,
    error,
    inviteVerificationRequired,
    verificationEmailSent,
    resendVerificationEmail,
    checkEmailVerificationAndAcceptInvite,
  } = useWorkspace();

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [userCollapsedPreference, setUserCollapsedPreference] = useState<boolean | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {
      // Ignore storage access errors
    }
    return null;
  });
  const [sidebarFilterQuery, setSidebarFilterQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [quickRecordType, setQuickRecordType] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [refreshingNotifications, setRefreshingNotifications] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [notificationActionError, setNotificationActionError] = useState<string | null>(null);
  const markingNotifIdsRef = useRef<Set<number>>(new Set());
  const [helpOpen, setHelpOpen] = useState(false);

  // First Business Workspace form state (used when syncState === 'zero_organizations')
  const [firstOrgName, setFirstOrgName] = useState('');
  const [firstOrgIndustry, setFirstOrgIndustry] = useState('Technology & SaaS');
  const [firstOrgCurrency, setFirstOrgCurrency] = useState('INR');
  const [firstOrgTimezone, setFirstOrgTimezone] = useState('Asia/Kolkata');
  const [firstOrgTier, setFirstOrgTier] = useState('Beta Trial');
  const [firstOrgContactEmail, setFirstOrgContactEmail] = useState('');
  const [firstOrgAddress, setFirstOrgAddress] = useState('');
  const [firstOrgStartTrial, setFirstOrgStartTrial] = useState(true);
  const [firstOrgSubmitting, setFirstOrgSubmitting] = useState(false);
  const [firstOrgError, setFirstOrgError] = useState<string | null>(null);
  const firstOrgInFlightRef = useRef<boolean>(false);

  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const wasMobileMenuOpenRef = useRef<boolean>(false);
  const notificationsPopoverRef = useRef<HTMLDivElement | null>(null);
  const mainScrollContainerRef = useRef<HTMLDivElement | null>(null);

  const layoutState = resolveShellLayoutForWidth(viewportWidth, userCollapsedPreference);
  const sidebarCollapsed = layoutState.defaultSidebarCollapsed;

  const handleToggleSidebarCollapse = useCallback(() => {
    const nextVal = !sidebarCollapsed;
    setUserCollapsedPreference(nextVal);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(nextVal));
      } catch {
        // Ignore storage write errors
      }
    }
  }, [sidebarCollapsed]);

  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);
  const visibleCategories = getVisibleCategoriesForRole(
    effectiveRole,
    isSuperAdmin,
    NEXORA_MODULES,
    bundle?.permissions
  );
  const filteredSidebarCategories = filterCategoriesByQuery(visibleCategories, sidebarFilterQuery);

  const currentModuleConfig =
    NEXORA_MODULES.find((m) => m.id === activeModule) || NEXORA_MODULES[0];
  const isCurrentModulePermitted = isModuleVisibleInNav(
    currentModuleConfig,
    effectiveRole,
    isSuperAdmin,
    bundle?.permissions
  );

  const aiAssistantConfig = NEXORA_MODULES.find((m) => m.id === 'ai-assistant');
  const canViewAiAssistant = aiAssistantConfig
    ? isModuleVisibleInNav(aiAssistantConfig, effectiveRole, isSuperAdmin, bundle?.permissions)
    : false;
  const teamModuleConfig = NEXORA_MODULES.find((m) => m.id === 'team');
  const canViewTeamModule = teamModuleConfig
    ? isModuleVisibleInNav(teamModuleConfig, effectiveRole, isSuperAdmin, bundle?.permissions)
    : false;
  const billingModuleConfig = NEXORA_MODULES.find((m) => m.id === 'subscription-billing');
  const canViewBillingModule = billingModuleConfig
    ? isModuleVisibleInNav(billingModuleConfig, effectiveRole, isSuperAdmin, bundle?.permissions)
    : false;

  const permittedQuickCreateItems = getPermittedQuickCreateItems(
    effectiveRole,
    isSuperAdmin,
    bundle?.permissions
  );

  const notificationPermissions = useMemo(
    () => resolveNotificationPermissions(bundle?.permissions, effectiveRole, isSuperAdmin),
    [bundle?.permissions, effectiveRole, isSuperAdmin]
  );

  const notificationsList = useMemo(
    () =>
      notificationPermissions.canView
        ? scopeNotificationsForUserAndOrg(
            bundle?.notifications,
            activeOrg?.id,
            userProfile?.id
          )
        : [],
    [notificationPermissions.canView, bundle?.notifications, activeOrg?.id, userProfile?.id]
  );

  const unreadNotificationsCount = useMemo(
    () => notificationsList.filter((n) => !n.isRead).length,
    [notificationsList]
  );

  const personalUnreadNotificationsCount = useMemo(
    () => notificationsList.filter((n) => n.scope === 'personal' && !n.isRead).length,
    [notificationsList]
  );

  const userInitials = getUserInitials(
    userProfile?.fullName || firebaseUser?.displayName,
    userProfile?.email || firebaseUser?.email
  );

  const closeMobileDrawer = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  const handleSelectModule = useCallback(
    (id: ModuleId) => {
      setActiveModule(id);
      setMobileMenuOpen(false);
      if (mainScrollContainerRef.current) {
        mainScrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [setActiveModule]
  );

  // Close Notifications Popover immediately when switching workspaces so stale alerts never linger
  useEffect(() => {
    setNotificationsOpen(false);
  }, [activeOrg?.id]);

  const handleRefreshNotifications = useCallback(async () => {
    if (refreshingNotifications) return;
    setRefreshingNotifications(true);
    setNotificationActionError(null);
    try {
      await refreshWorkspace();
    } catch (err: any) {
      setNotificationActionError(err?.message || 'Unable to refresh workspace notifications.');
    } finally {
      setRefreshingNotifications(false);
    }
  }, [refreshingNotifications, refreshWorkspace]);

  const handleMarkAllHeaderNotificationsRead = useCallback(async () => {
    if (markingAllRead || personalUnreadNotificationsCount === 0) return;
    setMarkingAllRead(true);
    setNotificationActionError(null);
    try {
      await apiRequest('/notifications/mark-all-read', {
        method: 'POST',
        body: {},
      });
    } catch (err: any) {
      setNotificationActionError(err?.message || 'Unable to mark notifications as read.');
    } finally {
      setMarkingAllRead(false);
    }
  }, [markingAllRead, personalUnreadNotificationsCount, apiRequest]);

  const handleHeaderNotificationClick = useCallback(
    (notif: ParsedNotification) => {
      setNotificationsOpen(false);
      if (
        notif.scope === 'personal' &&
        !notif.isRead &&
        !markingNotifIdsRef.current.has(notif.id)
      ) {
        markingNotifIdsRef.current.add(notif.id);
        void apiRequest(`/notifications/${notif.id}/read`, {
          method: 'PATCH',
          body: {},
        })
          .catch((err) => {
            console.warn('Failed to mark header notification as read:', err?.message || err);
          })
          .finally(() => {
            markingNotifIdsRef.current.delete(notif.id);
          });
      }
      const deepLink = validateNotificationDeepLink(notif, notificationPermissions);
      if (deepLink.allowed && deepLink.targetModule) {
        handleSelectModule(deepLink.targetModule);
        return;
      }
      if (notificationPermissions.canView) {
        handleSelectModule('notifications');
      }
    },
    [notificationPermissions, handleSelectModule, apiRequest]
  );

  // Close Notifications Popover on outside click or Escape
  useEffect(() => {
    if (!notificationsOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        notificationsPopoverRef.current &&
        !notificationsPopoverRef.current.contains(e.target as Node)
      ) {
        setNotificationsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [notificationsOpen]);

  const handleCreateFirstOrganization = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (firstOrgInFlightRef.current || firstOrgSubmitting) return;
      const trimmedName = firstOrgName.trim();
      if (!trimmedName) {
        setFirstOrgError('Please enter a workspace name for your organization.');
        return;
      }
      firstOrgInFlightRef.current = true;
      setFirstOrgSubmitting(true);
      setFirstOrgError(null);
      try {
        await createOrganization({
          name: trimmedName,
          industry: firstOrgIndustry,
          currency: firstOrgCurrency,
          timezone: firstOrgTimezone,
          tier: firstOrgStartTrial ? 'Beta Trial' : firstOrgTier,
          contactEmail: firstOrgContactEmail.trim() || undefined,
          businessAddress: firstOrgAddress.trim() || undefined,
          startTrial: firstOrgStartTrial,
          idempotencyKey: `first-org-${Date.now().toString(36)}`,
        });
        setFirstOrgName('');
        setFirstOrgContactEmail('');
        setFirstOrgAddress('');
      } catch (err: any) {
        setFirstOrgError(err?.message || 'Unable to create organization workspace.');
      } finally {
        firstOrgInFlightRef.current = false;
        setFirstOrgSubmitting(false);
      }
    },
    [
      firstOrgSubmitting,
      firstOrgName,
      firstOrgIndustry,
      firstOrgCurrency,
      firstOrgTimezone,
      firstOrgTier,
      firstOrgContactEmail,
      firstOrgAddress,
      firstOrgStartTrial,
      createOrganization,
    ]
  );

  // Track viewport resize for responsive tablet/desktop sidebar defaults and auto-closing mobile drawer
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      const nextWidth = window.innerWidth;
      setViewportWidth(nextWidth);
      if (nextWidth >= 768) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Lock background page scroll and manage focus movement / restoration for mobile drawer
  useEffect(() => {
    if (mobileMenuOpen) {
      wasMobileMenuOpenRef.current = true;
      const unlockScroll = lockBodyScroll();
      const focusTimer = window.setTimeout(() => {
        drawerCloseButtonRef.current?.focus();
      }, 10);

      const onKeyDown = (event: KeyboardEvent) => {
        const focusableNodes = drawerPanelRef.current
          ? Array.from(drawerPanelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
          : [];
        handleDialogKeyDown(event, {
          isOpen: true,
          onClose: closeMobileDrawer,
          focusableElements: focusableNodes,
          activeElement: (document.activeElement as HTMLElement) || null,
        });
      };

      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.clearTimeout(focusTimer);
        window.removeEventListener('keydown', onKeyDown);
        unlockScroll();
      };
    } else if (wasMobileMenuOpenRef.current) {
      wasMobileMenuOpenRef.current = false;
      mobileMenuTriggerRef.current?.focus();
    }
  }, [mobileMenuOpen, closeMobileDrawer]);

  // Require real Firebase Authentication before accessing any workspace view or API
  if (!authInitializing && !firebaseUser) {
    return <AuthGateView />;
  }

  // State 1: Loading authentication or initial workspace synchronization
  if (authInitializing || (syncState === 'auth_loading' && !bundle)) {
    return (
      <div className="nx-page min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
        <div className="nx-surface max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-5 text-center">
          <div className="mx-auto w-11 h-11 rounded-xl bg-violet-600/10 border border-violet-500/20 flex items-center justify-center">
            <RefreshCw className="w-5 h-5 text-violet-600 dark:text-violet-400 animate-spin" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Synchronizing NEXORA Workspace
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Verifying Firebase identity token and loading your organization memberships from
              PostgreSQL...
            </p>
          </div>
        </div>
      </div>
    );
  }

  // States 2, 3 & 6: Connection Recovery Screen (Backend unavailable, API misconfigured, or Workspace sync failure)
  if (
    !bundle &&
    (syncState === 'backend_unavailable' ||
      syncState === 'api_misconfigured' ||
      syncState === 'sync_error')
  ) {
    const recoveryTitle =
      syncState === 'backend_unavailable'
        ? 'NEXORA Backend Service Unavailable'
        : syncState === 'api_misconfigured'
          ? 'API Routing Configuration Issue'
          : 'Workspace Synchronization Failed';

    const recoverySubheading =
      syncState === 'backend_unavailable'
        ? 'Your Firebase sign-in succeeded, but the frontend could not reach the NEXORA backend API (/api/me). The backend compute may be waking up or offline.'
        : syncState === 'api_misconfigured'
          ? 'Your Firebase sign-in succeeded, but the backend API request (/api/me) returned an HTML document instead of JSON. Verify VITE_API_BASE_URL or /api/* routing.'
          : 'Your Firebase sign-in succeeded, but an error occurred while synchronizing your account and organization memberships from the NEXORA backend (/api/me).';

    return (
      <div className="nx-page min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
        <div
          role="alert"
          aria-live="assertive"
          className="nx-surface max-w-lg w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
                {syncState === 'backend_unavailable' ? (
                  <ServerCrash className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                )}
              </div>
              <div>
                <span className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white block">
                  NEXORA CONNECTION RECOVERY
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {syncErrorDetails?.code || syncState.toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {recoveryTitle}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {recoverySubheading}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              Diagnostic Details
            </div>
            <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed break-words">
              {syncErrorDetails?.message || error || 'Unable to synchronize workspace session.'}
            </p>
            {syncErrorDetails?.endpoint && (
              <div className="text-[11px] font-mono text-amber-700/80 dark:text-amber-300/80 pt-1">
                Endpoint: {syncErrorDetails.endpoint}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              type="button"
              onClick={() => refreshWorkspace()}
              disabled={loading}
              className="flex-1 min-h-[44px] py-2.5 px-4 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-50 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Retrying Connection...' : 'Retry Connection'}</span>
            </button>
            <button
              type="button"
              onClick={logoutWorkspace}
              className="min-h-[44px] py-2.5 px-4 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Signed in as {firebaseUser?.email || 'Authenticated User'}
            </span>
            <ThemeModeSelector
              theme={theme}
              resolvedTheme={resolvedTheme}
              onChange={setTheme}
              ariaLabel="Recovery screen theme preference selector"
              size="sm"
            />
          </div>
        </div>
      </div>
    );
  }

  // State 4: Authenticated user confirmed to have zero organizations by /api/me
  if (syncState === 'zero_organizations' && workspaces.length === 0) {
    return (
      <div className="nx-page min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
        <div className="nx-surface max-w-lg w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-violet-600/10 border border-violet-500/20 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              </div>
              <div>
                <span className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white block">
                  NEXORA BUSINESS AI
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {userProfile?.email || firebaseUser?.email || 'Authenticated Account'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={logoutWorkspace}
              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Create Your First Business Workspace
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Provision your isolated multi-tenant PostgreSQL organization workspace to unlock all
              20 NEXORA business operating modules.
            </p>
          </div>

          {(firstOrgError || error) && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300">
              {firstOrgError || error}
            </div>
          )}

          <form onSubmit={handleCreateFirstOrganization} className="space-y-4">
            <div>
              <label
                htmlFor="first-org-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Organization / Business Name
              </label>
              <input
                id="first-org-name"
                required
                type="text"
                value={firstOrgName}
                onChange={(e) => setFirstOrgName(e.target.value)}
                placeholder="e.g., Apex Global Ventures"
                disabled={firstOrgSubmitting}
                className="w-full min-h-[44px] px-3.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label
                htmlFor="first-org-industry"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Industry Vertical
              </label>
              <select
                id="first-org-industry"
                value={firstOrgIndustry}
                onChange={(e) => setFirstOrgIndustry(e.target.value)}
                disabled={firstOrgSubmitting}
                className="nx-select w-full min-h-[44px] px-3.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
              >
                <option value="Technology & SaaS">Technology & SaaS</option>
                <option value="Retail & E-Commerce">Retail & E-Commerce</option>
                <option value="Manufacturing & Distribution">Manufacturing & Distribution</option>
                <option value="Healthcare & Clinics">Healthcare & Clinics</option>
                <option value="Professional Agency">Professional Agency</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="first-org-currency"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Base Currency
                </label>
                <select
                  id="first-org-currency"
                  value={firstOrgCurrency}
                  onChange={(e) => setFirstOrgCurrency(e.target.value)}
                  disabled={firstOrgSubmitting}
                  className="nx-select w-full min-h-[44px] px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                >
                  <option value="USD">USD ($)</option>
                  <option value="INR">INR (₹)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="first-org-timezone"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Timezone
                </label>
                <select
                  id="first-org-timezone"
                  value={firstOrgTimezone}
                  onChange={(e) => setFirstOrgTimezone(e.target.value)}
                  disabled={firstOrgSubmitting}
                  className="nx-select w-full min-h-[44px] px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                >
                  <option value="UTC">UTC</option>
                  <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                  <option value="America/New_York">America/New_York (EST)</option>
                  <option value="Europe/London">Europe/London (GMT)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="first-org-tier"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Plan Tier
                </label>
                <select
                  id="first-org-tier"
                  value={firstOrgTier}
                  onChange={(e) => setFirstOrgTier(e.target.value)}
                  disabled={firstOrgSubmitting}
                  className="nx-select w-full min-h-[44px] px-3.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                >
                  <option value="Beta Trial">Beta Trial</option>
                  <option value="Free">Free Starter</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="first-org-contact-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Business Contact Email (Optional)
                </label>
                <input
                  id="first-org-contact-email"
                  type="email"
                  value={firstOrgContactEmail}
                  onChange={(e) => setFirstOrgContactEmail(e.target.value)}
                  placeholder="contact@yourbusiness.com"
                  disabled={firstOrgSubmitting}
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
                />
              </div>
              <div>
                <label
                  htmlFor="first-org-address"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Business Address (Optional)
                </label>
                <input
                  id="first-org-address"
                  type="text"
                  value={firstOrgAddress}
                  onChange={(e) => setFirstOrgAddress(e.target.value)}
                  placeholder="City, State, Country"
                  disabled={firstOrgSubmitting}
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={firstOrgStartTrial}
                onChange={(e) => setFirstOrgStartTrial(e.target.checked)}
                disabled={firstOrgSubmitting}
                className="mt-0.5 rounded border-slate-300 text-violet-600 focus:ring-violet-500"
              />
              <span>Activate configurable free trial (no payment card required)</span>
            </label>

            <div className="pt-2">
              <button
                type="submit"
                disabled={firstOrgSubmitting}
                className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-50 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {firstOrgSubmitting
                    ? 'Provisioning Business Workspace...'
                    : 'Create Business Workspace & Open Overview'}
                </span>
              </button>
            </div>
          </form>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Appearance Mode
            </span>
            <ThemeModeSelector
              theme={theme}
              resolvedTheme={resolvedTheme}
              onChange={setTheme}
              ariaLabel="Onboarding screen theme preference selector"
              size="sm"
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="nx-page h-screen h-[100dvh] w-full overflow-hidden flex bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Persistent Sidebar for Tablet (768px–1279px) & Desktop (1280px+) */}
      <aside
        id="nexora-desktop-sidebar"
        aria-label="Primary workspace navigation"
        className={`nx-sidebar hidden md:flex flex-col shrink-0 h-full overflow-hidden bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-colors duration-150 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64 xl:w-[268px]'
        }`}
      >
        {/* Top Sidebar Brand & Current Workspace Context */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center justify-between gap-2">
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => handleSelectModule('overview')}
                className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left group focus:outline-none"
              >
                <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-display font-bold text-[11px] inline-flex items-center justify-center shrink-0 shadow-xs">
                  NX
                </span>
                <span className="min-w-0">
                  <span className="font-display text-xs font-bold tracking-tight text-slate-900 dark:text-white truncate block">
                    NEXORA BUSINESS AI
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate block">
                    Enterprise Operating System
                  </span>
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleSidebarCollapse}
              aria-expanded={!sidebarCollapsed}
              aria-controls="nexora-desktop-sidebar"
              className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0 mx-auto md:mx-0"
              title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              aria-label={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
          </div>

          {!sidebarCollapsed ? (
            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Active Organization Workspace"
                  value={activeOrg?.id || ''}
                  onChange={(e) => switchOrganization(Number(e.target.value))}
                  className="nx-select w-full px-2.5 py-2 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:border-violet-500 truncate"
                >
                  {workspaces.map((w) => (
                    <option
                      key={w.organization.id}
                      value={w.organization.id}
                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {w.organization.name} ({w.organization.currency})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setCreateOrgOpen(true)}
                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg bg-violet-600/10 text-violet-600 dark:text-violet-400 hover:bg-violet-600/20 shrink-0 cursor-pointer"
                  title="Create New Organization Workspace"
                  aria-label="Create New Organization Workspace"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              {activeOrg && (
                <div className="flex items-center justify-between px-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span className="truncate">{activeOrg.industry || 'Business Workspace'}</span>
                  <span className="font-mono uppercase font-semibold text-violet-600 dark:text-violet-400 shrink-0">
                    {activeOrg.tier || 'Growth'} · {activeOrg.currency}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-2.5 flex flex-col items-center gap-1.5">
              <div className="relative group">
                <button
                  type="button"
                  onClick={() => setCreateOrgOpen(true)}
                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg bg-violet-600/10 text-violet-600 dark:text-violet-400 hover:bg-violet-600/20 cursor-pointer"
                  title={`Workspace: ${activeOrg?.name || 'Organization'} (${activeOrg?.currency || 'USD'}) — Create New Workspace`}
                  aria-label="Create New Organization Workspace"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-medium whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity shadow-lg border border-slate-700/80 z-50"
                >
                  {activeOrg?.name || 'Workspace'} ({activeOrg?.currency || 'USD'}) · + New Workspace
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Optional Quick Module Filter when Sidebar is Expanded */}
        {!sidebarCollapsed && (
          <div className="px-3 pt-2.5 pb-1 shrink-0">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                value={sidebarFilterQuery}
                onChange={(e) => setSidebarFilterQuery(e.target.value)}
                placeholder="Filter modules..."
                aria-label="Filter sidebar modules"
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
              />
              {sidebarFilterQuery && (
                <button
                  type="button"
                  onClick={() => setSidebarFilterQuery('')}
                  aria-label="Clear module filter"
                  className="absolute right-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Role-Filtered Modules Grouped by Category */}
        <nav
          aria-label="Business modules"
          className="flex-1 min-h-0 py-3 px-2.5 space-y-4 overflow-y-auto overflow-x-hidden nx-scrollbar-subtle"
        >
          {filteredSidebarCategories.length === 0 ? (
            !sidebarCollapsed && (
              <div className="px-3 py-6 text-center space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No modules match "{sidebarFilterQuery}".
                </p>
                <button
                  type="button"
                  onClick={() => setSidebarFilterQuery('')}
                  className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                >
                  Reset filter
                </button>
              </div>
            )
          ) : (
            filteredSidebarCategories.map(({ category, modules }, categoryIdx) => (
              <div key={category}>
                {!sidebarCollapsed ? (
                  <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center justify-between">
                    <span>{category}</span>
                    <span className="font-mono text-[10px] opacity-75">{modules.length}</span>
                  </div>
                ) : (
                  categoryIdx > 0 && (
                    <div
                      aria-hidden="true"
                      className="my-2 mx-2 border-t border-slate-200 dark:border-slate-800"
                    />
                  )
                )}
                <div className="space-y-0.5">
                  {modules.map((mod) => {
                    const Icon = MODULE_ICONS[mod.id] || Activity;
                    const isActive = activeModule === mod.id;
                    const moduleLabel = getSidebarModuleLabel(mod);
                    const showUnreadBadge =
                      mod.id === 'notifications' && unreadNotificationsCount > 0;

                    return (
                      <div key={mod.id} className="relative group">
                        <button
                          type="button"
                          onClick={() => handleSelectModule(mod.id)}
                          aria-current={isActive ? 'page' : undefined}
                          title={`${mod.number}. ${moduleLabel}`}
                          className={`relative w-full flex items-center ${
                            sidebarCollapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-2.5 py-2'
                          } gap-2.5 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer ${
                            isActive
                              ? 'bg-violet-600 text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                                isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white'
                              }`}
                            />
                            {!sidebarCollapsed && (
                              <span className="truncate">{moduleLabel}</span>
                            )}
                          </div>

                          {!sidebarCollapsed && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {showUnreadBadge && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                    isActive
                                      ? 'bg-white text-violet-700'
                                      : 'bg-violet-600 text-white'
                                  }`}
                                >
                                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                                </span>
                              )}
                              <span
                                className={`font-mono text-[10px] tabular-nums ${
                                  isActive
                                    ? 'text-violet-100'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {mod.number}
                              </span>
                            </div>
                          )}

                          {sidebarCollapsed && showUnreadBadge && (
                            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-violet-500 ring-2 ring-white dark:ring-slate-900" />
                          )}
                        </button>

                        {/* Floating Tooltip in Collapsed Mode */}
                        {sidebarCollapsed && (
                          <span
                            role="tooltip"
                            className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-medium whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity shadow-lg border border-slate-700/80 z-50 flex items-center gap-2"
                          >
                            <span className="font-mono text-[10px] text-violet-300">
                              {mod.number}
                            </span>
                            <span>{moduleLabel}</span>
                            {showUnreadBadge && (
                              <span className="px-1.5 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-mono font-bold">
                                {unreadNotificationsCount}
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </nav>

        {/* Bottom Sidebar Section: Operator Profile, Role Context, Settings Shortcut & Sign Out */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50/40 dark:bg-slate-950/30 shrink-0">
          {!sidebarCollapsed ? (
            <>
              <div className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-md bg-violet-600 text-white font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                      {userInitials}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {userProfile?.fullName ||
                          firebaseUser?.displayName ||
                          userProfile?.email?.split('@')[0] ||
                          'Operator'}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {userProfile?.email || firebaseUser?.email}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectModule('profile-settings')}
                    title="Open Profile & Settings"
                    aria-label="Open Profile & Settings"
                    className={`min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-md transition-colors cursor-pointer shrink-0 ${
                      activeModule === 'profile-settings'
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Settings className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      Active Access Role
                    </span>
                    {isSuperAdmin && (
                      <span className="px-1.5 py-0.5 rounded bg-violet-600/15 text-violet-700 dark:text-violet-300 font-mono text-[9px] font-bold uppercase">
                        SUPER ADMIN
                      </span>
                    )}
                  </div>
                  {devRoleSimulationEnabled && actualRole === 'owner' ? (
                    <select
                      aria-label="Simulate PostgreSQL Membership Role"
                      value={effectiveRole}
                      onChange={(e) => {
                        const val = e.target.value as RoleType;
                        setSimulatedRole(val === 'owner' ? null : val);
                      }}
                      className="nx-select w-full px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100 uppercase cursor-pointer"
                    >
                      <option value="owner" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                        Owner (Dev Sim)
                      </option>
                      <option value="admin" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                        Admin (Dev Sim)
                      </option>
                      <option value="manager" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                        Manager (Dev Sim)
                      </option>
                      <option value="employee" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
                        Employee (Dev Sim)
                      </option>
                    </select>
                  ) : (
                    <div className="text-xs font-mono font-semibold uppercase text-slate-900 dark:text-white truncate">
                      {effectiveRole} {isSuperAdmin ? '· GLOBAL CONTROL' : ''}
                    </div>
                  )}
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {isSuperAdmin
                      ? 'Full Platform, Users, Roles & Modules Control'
                      : effectiveRole === 'owner'
                        ? 'Full Workspace, Billing & Role Control'
                        : effectiveRole === 'admin'
                          ? 'Workspace Operations & Team Management'
                          : effectiveRole === 'manager'
                            ? 'Department & Operational Supervision'
                            : 'Assigned Operational Modules Access'}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={logoutWorkspace}
                title="Sign Out / Return to Landing"
                aria-label="Sign Out / Return to Landing"
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out / Landing</span>
              </button>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <div className="relative group">
                <button
                  type="button"
                  onClick={() => handleSelectModule('profile-settings')}
                  title={`Profile & Settings (${effectiveRole.toUpperCase()})`}
                  aria-label="Open Profile & Settings"
                  className={`w-9 h-9 rounded-lg font-mono text-[11px] font-bold inline-flex items-center justify-center transition-colors cursor-pointer ${
                    activeModule === 'profile-settings'
                      ? 'bg-violet-600 text-white ring-2 ring-violet-400'
                      : 'bg-violet-600/15 text-violet-700 dark:text-violet-300 hover:bg-violet-600 hover:text-white'
                  }`}
                >
                  {userInitials}
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-medium whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity shadow-lg border border-slate-700/80 z-50"
                >
                  Profile & Settings ({effectiveRole.toUpperCase()})
                </span>
              </div>

              <div className="relative group">
                <button
                  type="button"
                  onClick={logoutWorkspace}
                  title="Sign Out / Return to Landing"
                  aria-label="Sign Out / Return to Landing"
                  className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-medium whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity shadow-lg border border-slate-700/80 z-50"
                >
                  Sign Out / Return to Landing
                </span>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Navigation Drawer Overlay (320px–767px) */}
      {mobileMenuOpen && (
        <div
          id="nexora-mobile-drawer"
          className="fixed inset-0 z-50 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile workspace navigation"
        >
          <div
            className="nx-backdrop-enter fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={closeMobileDrawer}
            aria-hidden="true"
          />
          <div
            ref={drawerPanelRef}
            className="nx-sidebar nx-drawer-left-enter nx-safe-top nx-safe-bottom relative z-10 w-[min(85vw,20rem)] max-w-full bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 shadow-2xl overflow-x-hidden"
          >
            {/* Mobile Drawer Header */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleSelectModule('overview')}
                className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
              >
                <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-display font-bold text-[11px] inline-flex items-center justify-center shrink-0">
                  NX
                </span>
                <span className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                  NEXORA BUSINESS AI
                </span>
              </button>
              <button
                ref={drawerCloseButtonRef}
                type="button"
                onClick={closeMobileDrawer}
                aria-label="Close navigation menu"
                title="Close navigation menu"
                className="nx-touch-target -mr-1 inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Organization Switcher & Module Filter */}
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Mobile Active Organization Workspace"
                  value={activeOrg?.id || ''}
                  onChange={(e) => {
                    switchOrganization(Number(e.target.value));
                    closeMobileDrawer();
                  }}
                  className="nx-select min-h-[44px] w-full px-2.5 py-2 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white truncate"
                >
                  {workspaces.map((w) => (
                    <option
                      key={w.organization.id}
                      value={w.organization.id}
                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {w.organization.name} ({w.organization.currency})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    closeMobileDrawer();
                    setCreateOrgOpen(true);
                  }}
                  className="nx-touch-target inline-flex items-center justify-center rounded-lg bg-violet-600/10 text-violet-600 dark:text-violet-400 hover:bg-violet-600/20 shrink-0 cursor-pointer"
                  title="Create New Organization Workspace"
                  aria-label="Create New Organization Workspace"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={sidebarFilterQuery}
                  onChange={(e) => setSidebarFilterQuery(e.target.value)}
                  placeholder="Filter business modules..."
                  aria-label="Filter mobile business modules"
                  className="w-full min-h-[40px] pl-8 pr-8 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
                />
                {sidebarFilterQuery && (
                  <button
                    type="button"
                    onClick={() => setSidebarFilterQuery('')}
                    aria-label="Clear mobile module filter"
                    className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Mobile Role-Filtered Module Navigation */}
            <nav
              aria-label="Mobile business modules"
              className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-4"
            >
              {filteredSidebarCategories.length === 0 ? (
                <div className="px-3 py-6 text-center space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No modules match "{sidebarFilterQuery}".
                  </p>
                  <button
                    type="button"
                    onClick={() => setSidebarFilterQuery('')}
                    className="text-xs font-semibold text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                  >
                    Reset filter
                  </button>
                </div>
              ) : (
                filteredSidebarCategories.map(({ category, modules }) => (
                  <div key={category}>
                    <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center justify-between">
                      <span>{category}</span>
                      <span className="font-mono">{modules.length}</span>
                    </div>
                    <div className="space-y-1">
                      {modules.map((mod) => {
                        const Icon = MODULE_ICONS[mod.id] || Activity;
                        const isActive = activeModule === mod.id;
                        const moduleLabel = getSidebarModuleLabel(mod);
                        const showUnreadBadge =
                          mod.id === 'notifications' && unreadNotificationsCount > 0;

                        return (
                          <button
                            type="button"
                            key={mod.id}
                            onClick={() => handleSelectModule(mod.id)}
                            aria-current={isActive ? 'page' : undefined}
                            className={`w-full min-h-[44px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              isActive
                                ? 'bg-violet-600 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Icon className="w-4 h-4 shrink-0" />
                              <span className="truncate">{moduleLabel}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {showUnreadBadge && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                    isActive
                                      ? 'bg-white text-violet-700'
                                      : 'bg-violet-600 text-white'
                                  }`}
                                >
                                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                                </span>
                              )}
                              <span
                                className={`font-mono text-[10px] tabular-nums ${
                                  isActive
                                    ? 'text-violet-100'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {mod.number}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </nav>

            {/* Mobile Drawer Footer: Theme Selector, Role Context & Sign Out */}
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/60 dark:bg-slate-950/50">
              <div>
                <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1.5 px-1">
                  Appearance Mode
                </div>
                <div
                  role="group"
                  aria-label="Mobile theme preference selector"
                  className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700"
                >
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    aria-pressed={theme === 'light'}
                    className={`min-h-[44px] px-2 py-1.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      theme === 'light'
                        ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5 shrink-0" />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    aria-pressed={theme === 'dark'}
                    className={`min-h-[44px] px-2 py-1.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      theme === 'dark'
                        ? 'bg-white dark:bg-slate-900 text-violet-600 dark:text-violet-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                    <span>Dark</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('system')}
                    aria-pressed={theme === 'system'}
                    className={`min-h-[44px] px-2 py-1.5 rounded-md inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      theme === 'system'
                        ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5 shrink-0" />
                    <span>System</span>
                  </button>
                </div>
              </div>

              <div className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-md bg-violet-600 text-white font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                    {userInitials}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {userProfile?.email || 'Authenticated User'}
                    </div>
                    <div className="text-xs font-mono font-semibold uppercase text-slate-900 dark:text-white truncate">
                      {effectiveRole} {isSuperAdmin ? '· SUPER ADMIN' : ''}
                    </div>
                  </div>
                </div>
                {devRoleSimulationEnabled && actualRole === 'owner' ? (
                  <select
                    aria-label="Mobile Simulate PostgreSQL Membership Role"
                    value={effectiveRole}
                    onChange={(e) => {
                      const val = e.target.value as RoleType;
                      setSimulatedRole(val === 'owner' ? null : val);
                    }}
                    className="nx-select px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-900 dark:text-slate-100 uppercase"
                  >
                    <option value="owner">Owner</option>
                    <option value="admin">Admin</option>
                    <option value="manager">Manager</option>
                    <option value="employee">Employee</option>
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSelectModule('profile-settings')}
                    aria-label="Mobile Profile & Settings"
                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                )}
              </div>

              <PWAInstallButton variant="drawer" />

              <button
                type="button"
                onClick={logoutWorkspace}
                className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out / Landing</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area (Independent Viewport Column) */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Phase 3B-1 / 5F: Zero-Collision Adaptive Main Application Header with Standalone PWA Safe-Area Bar */}
        <header className="nx-header nx-safe-top nx-safe-x shrink-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
          <div className="px-3 sm:px-5 lg:px-6 h-14 sm:h-[60px] flex items-center justify-between gap-2 sm:gap-3">
          {/* Left Zone: Mobile Drawer Trigger, Brand (when sidebar collapsed/mobile), Workspace Switcher & Active Module Context */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 overflow-hidden">
            <button
              ref={mobileMenuTriggerRef}
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-expanded={mobileMenuOpen}
              aria-controls="nexora-mobile-drawer"
              aria-label="Open navigation menu"
              className="md:hidden nx-touch-target -ml-1 inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* 1. NEXORA Logo & Branding (Visible on mobile or when desktop sidebar is collapsed) */}
            <button
              type="button"
              onClick={() => handleSelectModule('overview')}
              aria-label="NEXORA Business AI Overview"
              title="NEXORA Business AI — Go to Executive Overview"
              className={`${
                sidebarCollapsed ? 'inline-flex' : 'inline-flex md:hidden'
              } items-center gap-2 shrink-0 group cursor-pointer focus:outline-none`}
            >
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-display font-bold text-xs flex items-center justify-center shadow-xs group-hover:from-violet-500 group-hover:to-indigo-500 transition-all">
                NX
              </div>
              <span className="font-display text-xs sm:text-sm font-bold tracking-tight text-slate-900 dark:text-white hidden xs:inline md:hidden">
                NEXORA
              </span>
            </button>

            <span
              aria-hidden="true"
              className={`${
                sidebarCollapsed ? 'hidden sm:inline' : 'hidden sm:inline md:hidden'
              } text-slate-300 dark:text-slate-700 select-none shrink-0`}
            >
              /
            </span>

            {/* 2. Workspace / Business Name & Interactive Switcher Dropdown */}
            <DropdownMenu
              align="left"
              ariaLabel="Switch active business workspace"
              className="min-w-0 shrink"
              triggerIcon={
                <Building2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              }
              triggerLabel={
                <span className="inline-flex items-center gap-1.5 max-w-[95px] xs:max-w-[125px] sm:max-w-[160px] lg:max-w-[190px] xl:max-w-[230px] min-w-0">
                  <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                    {activeOrg?.name || 'Workspace'}
                  </span>
                  {activeOrg?.currency && (
                    <span className="hidden xl:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 shrink-0">
                      {activeOrg.currency}
                    </span>
                  )}
                </span>
              }
              items={[
                ...workspaces.map((w) => ({
                  id: `switch-org-${w.organization.id}`,
                  label: `${w.organization.name} (${w.organization.currency}) · ${w.role.toUpperCase()}`,
                  icon:
                    w.organization.id === activeOrg?.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    ),
                  onSelect: () => {
                    if (w.organization.id !== activeOrg?.id) {
                      switchOrganization(w.organization.id);
                    }
                  },
                })),
                {
                  id: 'create-new-org-header',
                  label: '+ Create New Business Workspace',
                  icon: <Plus className="w-3.5 h-3.5 text-violet-500" />,
                  onSelect: () => setCreateOrgOpen(true),
                },
              ]}
            />

            {/* Active Module Context Breadcrumb */}
            <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 min-w-0 truncate">
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 shrink-0">
                /
              </span>
              <span className="hidden 2xl:inline truncate">{currentModuleConfig.category}</span>
              <span aria-hidden="true" className="hidden 2xl:inline text-slate-300 dark:text-slate-700 shrink-0">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {currentModuleConfig.shortTitle}
              </span>
            </div>
          </div>

          {/* Right Zone: Search, Quick Create, AI Shortcut, Theme, Notifications, Help & Profile Dropdown */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* 3. Global Search UI Trigger (Command Palette ⌘K) */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:border-violet-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Open command palette"
              title="Search modules, workspaces, and actions (⌘K)"
            >
              <Search className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
              <span className="hidden xl:inline">Search modules...</span>
              <kbd className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                ⌘K
              </kbd>
            </button>

            {/* 4. Quick Create Dropdown (Role-filtered quick creation actions) */}
            {permittedQuickCreateItems.length > 0 && (
              <DropdownMenu
                align="right"
                ariaLabel="Quick create new workspace record"
                className="shrink-0"
                triggerIcon={<Plus className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />}
                triggerLabel={
                  <span className="font-semibold text-violet-700 dark:text-violet-300">
                    <span className="hidden lg:inline">Quick Create</span>
                    <span className="hidden sm:inline lg:hidden">Create</span>
                    <span className="hidden xs:inline sm:hidden">New</span>
                  </span>
                }
                items={permittedQuickCreateItems.map((item) => {
                  const ItemIcon = MODULE_ICONS[item.moduleId] || Plus;
                  return {
                    id: item.id,
                    label: item.label,
                    icon: <ItemIcon className="w-3.5 h-3.5 text-violet-500" />,
                    onSelect: () => setQuickRecordType(item.entityType),
                  };
                })}
              />
            )}

            {/* 5. AI Assistant Shortcut Button */}
            {canViewAiAssistant && (
              <button
                type="button"
                onClick={() => handleSelectModule('ai-assistant')}
                aria-label="Open AI Business Assistant"
                title="NEXORA AI Business Assistant"
                className={`hidden sm:inline-flex min-w-[38px] min-h-[38px] px-2 sm:px-2.5 py-1.5 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                  activeModule === 'ai-assistant'
                    ? 'bg-violet-600/15 border-violet-500/50 text-violet-700 dark:text-violet-300'
                    : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-violet-500/40 hover:text-violet-600 dark:hover:text-violet-300'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                <span className="hidden xl:inline">AI Copilot</span>
              </button>
            )}

            {/* 5b. Installable PWA Trigger (automatically hides in standalone mode or unsupported browsers) */}
            <PWAInstallButton variant="compact" className="hidden md:inline-flex" />

            {/* 8. Single Adaptive Theme Toggle Button (Auto-adjusts icon + label across devices; cycles Light -> Dark -> System) */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Workspace header theme preference selector (currently ${theme}, ${resolvedTheme})`}
              title={`Appearance: ${
                theme === 'system'
                  ? `Auto System (${resolvedTheme})`
                  : theme === 'dark'
                    ? 'Dark Mode'
                    : 'Light Mode'
              } — Click to switch`}
              className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] px-2 sm:px-2.5 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-violet-500/40 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
            >
              {theme === 'light' ? (
                <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : theme === 'dark' ? (
                <Moon className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              ) : (
                <Monitor className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              )}
              <span className="hidden xl:inline capitalize">
                {theme === 'system' ? 'Auto' : theme}
              </span>
            </button>

            {/* 6. Notifications Button & Workspace-Scoped Notifications Popover */}
            {notificationPermissions.canView && (
              <div ref={notificationsPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-expanded={notificationsOpen}
                  aria-haspopup="dialog"
                  aria-label={
                    unreadNotificationsCount > 0
                      ? `Notifications (${unreadNotificationsCount} unread)`
                      : 'Notifications'
                  }
                  title="Notifications & Alerts"
                  className={`relative min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                    notificationsOpen || activeModule === 'notifications'
                      ? 'bg-violet-600/10 border-violet-500/40 text-violet-600 dark:text-violet-400'
                      : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                  {unreadNotificationsCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-violet-600 text-white text-[10px] font-mono tabular-nums font-bold inline-flex items-center justify-center">
                      {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div
                    role="dialog"
                    aria-label="Workspace notifications panel"
                    className="nx-popover nx-popover-enter absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl z-50 overflow-hidden"
                  >
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {activeOrg?.name ? `${activeOrg.name} Alerts` : 'Workspace Notifications'}
                        </h3>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {unreadNotificationsCount} unread · {notificationsList.length} total
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={refreshingNotifications}
                          onClick={handleRefreshNotifications}
                          aria-label="Refresh notifications"
                          title="Refresh workspace notifications"
                          className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${refreshingNotifications ? 'animate-spin' : ''}`}
                          />
                        </button>
                        {personalUnreadNotificationsCount > 0 && (
                          <button
                            type="button"
                            disabled={markingAllRead}
                            onClick={handleMarkAllHeaderNotificationsRead}
                            title={NOTIFICATION_BACKEND_CAPABILITIES.unavailableReasons.markAllRead}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:bg-violet-600/10 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            <span>{markingAllRead ? 'Marking...' : 'Mark all read'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {notificationActionError && (
                      <div
                        role="alert"
                        className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/20 text-[11px] text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{notificationActionError}</span>
                        <button
                          type="button"
                          onClick={() => setNotificationActionError(null)}
                          className="text-[10px] font-semibold underline shrink-0 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                      {notificationsList.length === 0 ? (
                        <div className="p-6 text-center space-y-1.5">
                          <Bell className="w-5 h-5 text-slate-400 mx-auto" />
                          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            No workspace notifications yet
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Persisted workflow, order, leave, and billing alerts appear here on workspace sync.
                          </p>
                        </div>
                      ) : (
                        notificationsList.slice(0, 8).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleHeaderNotificationClick(n)}
                            className={`w-full text-left px-4 py-3 flex items-start justify-between gap-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer ${
                              n.isRead
                                ? 'bg-transparent'
                                : 'bg-violet-500/5 dark:bg-violet-500/10'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-xs truncate ${
                                    n.isRead
                                      ? 'font-medium text-slate-700 dark:text-slate-300'
                                      : 'font-semibold text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {n.title}
                                </span>
                                <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                                  {formatNotificationRelativeTime(n.createdAt)}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                                {n.message}
                              </p>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                <span>{n.categoryLabel}</span>
                                <span aria-hidden="true">·</span>
                                <span>{n.isRead ? 'Read' : 'Unread'}</span>
                              </div>
                            </div>
                          </button>
                        ))
                      )}
                    </div>

                    <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          handleSelectModule('notifications');
                        }}
                        className="w-full min-h-[40px] py-1.5 px-3 rounded-lg text-xs font-semibold text-violet-600 dark:text-violet-400 hover:bg-violet-600/10 transition-colors cursor-pointer"
                      >
                        Open Full Notification Center →
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 7. Help & Support Entry */}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="Help, keyboard shortcuts and support"
              title="Help & Keyboard Shortcuts"
              className="hidden xs:inline-flex min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            {/* 9 & 10. Profile Avatar & Account Dropdown (Profile, Super Admin, Team Roles, Billing, Sign Out) */}
            <DropdownMenu
              align="right"
              ariaLabel="Account profile and workspace settings menu"
              className="shrink-0"
              triggerIcon={
                <span className="w-6 h-6 rounded-md bg-violet-600 text-white font-mono text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                  {userInitials}
                </span>
              }
              triggerLabel={
                <span className="hidden lg:flex flex-col items-start leading-tight max-w-[140px]">
                  <span className="text-[11px] font-semibold text-slate-900 dark:text-white truncate w-full">
                    {userProfile?.fullName ||
                      firebaseUser?.displayName ||
                      userProfile?.email?.split('@')[0] ||
                      'Account'}
                  </span>
                  <span className="text-[9px] font-mono uppercase text-violet-600 dark:text-violet-400 font-semibold truncate w-full">
                    {isSuperAdmin ? `SUPER ADMIN · ${effectiveRole}` : effectiveRole}
                  </span>
                </span>
              }
              items={[
                {
                  id: 'profile-menu-account',
                  label: `My Profile (${isSuperAdmin ? `SUPER ADMIN · ${effectiveRole.toUpperCase()}` : effectiveRole.toUpperCase()})`,
                  icon: <User className="w-3.5 h-3.5 text-violet-500" />,
                  onSelect: () => handleSelectModule('profile-settings'),
                },
                ...(isSuperAdmin
                  ? [
                      {
                        id: 'profile-menu-super-admin',
                        label: 'Super Admin Control Center',
                        icon: <Shield className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />,
                        onSelect: () => handleSelectModule('super-admin'),
                      },
                    ]
                  : []),
                ...(canViewTeamModule
                  ? [
                      {
                        id: 'profile-menu-team',
                        label: 'Team & Role Permissions',
                        icon: <UserCheck className="w-3.5 h-3.5 text-slate-400" />,
                        onSelect: () => handleSelectModule('team'),
                      },
                    ]
                  : []),
                ...(canViewBillingModule
                  ? [
                      {
                        id: 'profile-menu-billing',
                        label: 'Subscription & Billing',
                        icon: <CreditCard className="w-3.5 h-3.5 text-slate-400" />,
                        onSelect: () => handleSelectModule('subscription-billing'),
                      },
                    ]
                  : []),
                {
                  id: 'profile-menu-workspace-settings',
                  label: 'Workspace Preferences',
                  icon: <Settings className="w-3.5 h-3.5 text-slate-400" />,
                  onSelect: () => handleSelectModule('profile-settings'),
                },
                {
                  id: 'profile-menu-help',
                  label: 'Role Guide & Keyboard Shortcuts',
                  icon: <Keyboard className="w-3.5 h-3.5 text-slate-400" />,
                  onSelect: () => setHelpOpen(true),
                },
                {
                  id: 'profile-menu-signout',
                  label: 'Sign Out',
                  icon: <LogOut className="w-3.5 h-3.5 text-rose-500" />,
                  danger: true,
                  onSelect: () => logoutWorkspace(),
                },
              ]}
            />
          </div>
          </div>
        </header>

        {/* Independent Scrollable Workspace Body */}
        <div
          ref={mainScrollContainerRef}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden nx-scrollbar-subtle"
        >
          {inviteVerificationRequired && (
            <div className="mx-3 sm:mx-6 mt-4 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3">
                <Mail className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <p className="text-xs font-semibold">Email Verification Required for Workspace Invitation</p>
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Please verify your email address to automatically join the invited organization.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void resendVerificationEmail?.();
                  }}
                  className="px-3 py-1.5 text-xs font-medium bg-amber-200/50 hover:bg-amber-200 dark:bg-amber-800/40 dark:hover:bg-amber-800/60 rounded-lg transition-colors cursor-pointer"
                >
                  {verificationEmailSent ? 'Verification Email Sent' : 'Resend Email'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void checkEmailVerificationAndAcceptInvite?.();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors cursor-pointer"
                >
                  I've Verified
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="mx-3 sm:mx-6 mt-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-300 flex items-center justify-between">
              <span>{error}</span>
            </div>
          )}

          {/* Graceful Subscription Lifecycle Notice Banner */}
          {(() => {
            const sub = Array.isArray(bundle?.subscriptions)
              ? bundle.subscriptions[0]
              : undefined;
            const status = String(sub?.status || '').toLowerCase();
            if (!sub || status === 'active' || !status) return null;

            const isCritical =
              status === 'expired' || status === 'suspended' || status === 'paused' || status === 'past_due';
            const isTrial = status === 'trialing';
            if (!isCritical && !isTrial && status !== 'cancelled' && status !== 'canceled') {
              return null;
            }

            const renewLabel = sub.renewsAt
              ? new Date(sub.renewsAt).toLocaleDateString()
              : null;

            const message =
              status === 'suspended' || status === 'paused'
                ? 'Your organization subscription is currently suspended. Premium actions and quota-gated workflows are restricted until restored.'
                : status === 'expired'
                  ? 'Your subscription or trial period has expired. Review plan options or contact platform administration to restore full access.'
                  : status === 'past_due'
                    ? 'Your subscription status is past due. Please review your plan status to avoid service interruption.'
                    : status === 'trialing'
                      ? `Your ${sub.planName || 'Beta'} free trial is active${renewLabel ? ` through ${renewLabel}` : ''}.`
                      : `Your subscription is scheduled to end${renewLabel ? ` on ${renewLabel}` : ''}.`;

            return (
              <div
                role="status"
                className={`mx-3 sm:mx-6 mt-3 px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  isCritical
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    : 'bg-violet-500/10 border-violet-500/25 text-violet-800 dark:text-violet-200'
                }`}
              >
                <span className="leading-relaxed">{message}</span>
                {canViewBillingModule && activeModule !== 'subscription-billing' && (
                  <button
                    type="button"
                    onClick={() => handleSelectModule('subscription-billing')}
                    className="px-2.5 py-1 rounded-md font-semibold bg-white/80 dark:bg-slate-900/80 border border-current/20 hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                  >
                    Manage Plan
                  </button>
                )}
              </div>
            );
          })()}

          <main className="p-3 sm:p-5 lg:p-7 2xl:px-10 nx-safe-bottom nx-safe-x max-w-[1680px] w-full mx-auto min-w-0">
            <div key={activeModule} className="module-enter min-w-0">
              {!isCurrentModulePermitted ? (
                <ModuleWorkspaceView
                  moduleId={activeModule}
                  onOpenQuickRecord={(type) => setQuickRecordType(type)}
                  onOpenCreateOrg={() => setCreateOrgOpen(true)}
                />
              ) : activeModule === 'overview' ? (
                <OverviewDashboard
                  onOpenQuickRecord={(type) => setQuickRecordType(type)}
                  onOpenCreateOrg={() => setCreateOrgOpen(true)}
                />
              ) : activeModule === 'ai-assistant' ? (
                <AiAssistantView />
              ) : activeModule === 'crm' ? (
                <CrmModuleView />
              ) : activeModule === 'leads' ? (
                <LeadsModuleView />
              ) : activeModule === 'sales-orders' ? (
                <SalesOrdersModuleView />
              ) : activeModule === 'quotations-invoices' ? (
                <QuotationsInvoicesModuleView />
              ) : activeModule === 'products-inventory' ? (
                <InventoryPurchaseModuleView />
              ) : activeModule === 'income-expenses' ? (
                <FinancialsModuleView />
              ) : activeModule === 'employees-hr' ? (
                <HrModuleView />
              ) : activeModule === 'attendance' ? (
                <AttendanceModuleView />
              ) : activeModule === 'projects-tasks' ? (
                <ProjectManagementModuleView />
              ) : activeModule === 'analytics-reports' ? (
                <AnalyticsModuleView />
              ) : activeModule === 'marketing-campaigns' ? (
                <MarketingModuleView onOpenQuickRecord={(type) => setQuickRecordType(type)} />
              ) : activeModule === 'whatsapp' ? (
                <WhatsAppModuleView />
              ) : activeModule === 'automation' ? (
                <AutomationModuleView />
              ) : activeModule === 'notifications' ? (
                <NotificationCenterView />
              ) : activeModule === 'subscription-billing' ? (
                <SubscriptionBillingModuleView />
              ) : activeModule === 'profile-settings' ? (
                <ProfileSettingsModuleView />
              ) : activeModule === 'team' ? (
                <TeamModuleView />
              ) : activeModule === 'super-admin' ? (
                <SuperAdminControlCenterView />
              ) : (
                <ModuleWorkspaceView
                  moduleId={activeModule}
                  onOpenQuickRecord={(type) => setQuickRecordType(type)}
                  onOpenCreateOrg={() => setCreateOrgOpen(true)}
                />
              )}
            </div>
          </main>
        </div>
      </div>

      {/* Help, Role Hierarchy Matrix & Keyboard Shortcuts Modal (Shared Accessible Modal) */}
      <Modal
        isOpen={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="NEXORA Role Governance & Workspace Guide"
        subtitle="Role hierarchy, permissions matrix, active tenant context & keyboard shortcuts"
        icon={<HelpCircle className="w-4 h-4" />}
        size="xl"
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setHelpOpen(false);
                setCommandOpen(true);
              }}
              className="min-h-[44px] sm:min-h-[36px] px-3 py-2 rounded-lg text-xs font-medium text-violet-600 dark:text-violet-400 hover:bg-violet-600/10 transition-colors cursor-pointer"
            >
              Open Global Search (⌘K)
            </button>
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="min-h-[44px] sm:min-h-[36px] px-4 py-2 rounded-lg text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-white">
                Active Workspace &amp; Operator Authority
              </span>
              {isSuperAdmin && (
                <span className="px-2 py-0.5 rounded bg-violet-600 text-white font-mono text-[10px] font-bold uppercase">
                  SUPER ADMIN (GLOBAL CONTROL)
                </span>
              )}
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              Organization:{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                {activeOrg?.name || 'None'}
              </span>{' '}
              ({activeOrg?.currency || 'USD'})
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              Signed-in Account:{' '}
              <span className="font-mono text-[11px]">
                {userProfile?.email || firebaseUser?.email}
              </span>
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              Active PostgreSQL Role:{' '}
              <span className="font-mono uppercase font-semibold text-violet-600 dark:text-violet-400">
                {effectiveRole} {isSuperAdmin ? '· SUPER ADMIN' : ''}
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              System Role Hierarchy &amp; Control Details
            </div>
            <div className="grid grid-cols-1 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-violet-500/5 border border-violet-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div>
                  <span className="font-mono font-bold text-violet-700 dark:text-violet-300 uppercase">
                    1. Super Admin
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    All 20 modules, all organizations, create/edit/delete/block any user or tenant, assign any role, and view system diagnostics.
                  </p>
                </div>
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-violet-600/15 text-violet-700 dark:text-violet-300 shrink-0 self-start sm:self-center">
                  20 / 20 Modules
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div>
                  <span className="font-mono font-bold text-slate-900 dark:text-white uppercase">
                    2. Owner
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Full organization control, subscription &amp; billing, custom role permission matrix, invite/suspend members, and all business modules.
                  </p>
                </div>
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0 self-start sm:self-center">
                  19 Modules
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div>
                  <span className="font-mono font-bold text-slate-900 dark:text-white uppercase">
                    3. Admin
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Manage CRM, sales, inventory, finance, HR, automation, analytics, and team invitations/status (cannot remove Owner).
                  </p>
                </div>
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0 self-start sm:self-center">
                  19 Modules
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div>
                  <span className="font-mono font-bold text-slate-900 dark:text-white uppercase">
                    4. Manager
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Supervise departmental operations, approve attendance/leave, manage leads, orders, projects, and reports (no billing access).
                  </p>
                </div>
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0 self-start sm:self-center">
                  18 Modules
                </span>
              </div>

              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div>
                  <span className="font-mono font-bold text-slate-900 dark:text-white uppercase">
                    5. Employee
                  </span>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Daily operational access to Overview, AI Assistant, CRM, Leads, Sales Orders, Inventory, Attendance &amp; Leave, Projects, and Notifications.
                  </p>
                </div>
                <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0 self-start sm:self-center">
                  10 Modules
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Keyboard Shortcuts
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-300">Command Palette</span>
                <kbd className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  ⌘K / Ctrl+K
                </kbd>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-300">Dismiss Dialog</span>
                <kbd className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  Esc
                </kbd>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      <CommandPalette
        isOpen={commandOpen}
        onClose={() => setCommandOpen(false)}
        onOpenCreateOrg={() => setCreateOrgOpen(true)}
        onOpenQuickRecord={(type) => setQuickRecordType(type)}
      />

      <CreateOrgModal
        isOpen={createOrgOpen}
        onClose={() => setCreateOrgOpen(false)}
      />

      <QuickRecordModal
        isOpen={Boolean(quickRecordType)}
        initialEntityType={quickRecordType || 'customer'}
        onClose={() => setQuickRecordType(null)}
      />
    </div>
  );
};

