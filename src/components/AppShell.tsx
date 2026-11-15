import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Briefcase,
  Building2,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  MessageSquareShare,
  Monitor,
  Moon,
  Package,
  Plus,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Target,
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
  getVisibleCategoriesForRole,
  handleDialogKeyDown,
  isModuleVisibleInNav,
  lockBodyScroll,
  resolveShellLayoutForWidth,
} from '../lib/appShell.ts';
import { OverviewDashboard } from './OverviewDashboard.tsx';
import { AiAssistantView } from './AiAssistantView.tsx';
import { ModuleWorkspaceView } from './ModuleWorkspaceView.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { CreateOrgModal } from './CreateOrgModal.tsx';
import { QuickRecordModal } from './QuickRecordModal.tsx';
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
import { SuperAdminControlCenterView } from './modules/SuperAdminControlCenterView.tsx';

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
    signInWithGoogle,
    logoutWorkspace,
    error,
  } = useWorkspace();

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [userCollapsedPreference, setUserCollapsedPreference] = useState<boolean | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [quickRecordType, setQuickRecordType] = useState<string | null>(null);

  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const wasMobileMenuOpenRef = useRef<boolean>(false);

  const layoutState = resolveShellLayoutForWidth(viewportWidth, userCollapsedPreference);
  const sidebarCollapsed = layoutState.defaultSidebarCollapsed;

  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);
  const visibleCategories = getVisibleCategoriesForRole(effectiveRole, isSuperAdmin);

  const currentModuleConfig =
    NEXORA_MODULES.find((m) => m.id === activeModule) || NEXORA_MODULES[0];
  const isCurrentModulePermitted = isModuleVisibleInNav(
    currentModuleConfig,
    effectiveRole,
    isSuperAdmin
  );

  const unreadNotificationsCount = (bundle?.notifications || []).filter((n) => !n.isRead).length;

  const closeMobileDrawer = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  const handleSelectModule = useCallback(
    (id: ModuleId) => {
      setActiveModule(id);
      setMobileMenuOpen(false);
    },
    [setActiveModule]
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
    return (
      <div className="nx-page min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 p-4 sm:p-6">
        <div className="nx-surface max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between">
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
              NEXORA BUSINESS AI
            </span>
            <Lock className="w-5 h-5 text-violet-600 dark:text-violet-400" />
          </div>

          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white mb-2">
              Authenticate to Access Workspace
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Every NEXORA workspace endpoint requires a cryptographically verified Firebase ID
              token and active PostgreSQL organization membership. Unauthenticated sandbox sessions
              are disabled.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-300">
              {error}
            </div>
          )}

          <div className="space-y-3">
            <button
              onClick={signInWithGoogle}
              className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer"
            >
              Sign In with Google OAuth
            </button>
            <button
              onClick={logoutWorkspace}
              className="w-full min-h-[44px] py-2 px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors cursor-pointer"
            >
              ← Return to Public Landing Page
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>Protected by Firebase Admin SDK & PostgreSQL Tenant Isolation</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="nx-page min-h-screen flex bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Persistent Sidebar for Tablet (768px–1279px) & Desktop (1280px+) */}
      <aside
        id="nexora-desktop-sidebar"
        aria-label="Primary workspace navigation"
        className={`nx-sidebar hidden md:flex flex-col shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-all duration-200 ${
          sidebarCollapsed ? 'w-18' : 'w-68'
        }`}
      >
        {/* Brand & Multi-Tenant Workspace Switcher */}
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => handleSelectModule('overview')}
                className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate cursor-pointer text-left"
              >
                NEXORA BUSINESS AI
              </button>
            )}
            <button
              type="button"
              onClick={() => setUserCollapsedPreference(!sidebarCollapsed)}
              aria-expanded={!sidebarCollapsed}
              aria-controls="nexora-desktop-sidebar"
              className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0 mx-auto md:mx-0"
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
            </div>
          ) : (
            <div className="mt-2.5 flex justify-center">
              <button
                type="button"
                onClick={() => setCreateOrgOpen(true)}
                className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg bg-violet-600/10 text-violet-600 dark:text-violet-400 hover:bg-violet-600/20 cursor-pointer"
                title={`Workspace: ${activeOrg?.name || 'Organization'} — Create New Workspace`}
                aria-label="Create New Organization Workspace"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Role-Filtered Modules Grouped by Category */}
        <nav
          aria-label="Business modules"
          className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5"
        >
          {visibleCategories.map(({ category, modules }) => (
            <div key={category}>
              {!sidebarCollapsed && (
                <div className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  {category}
                </div>
              )}
              <div className="space-y-0.5">
                {modules.map((mod) => {
                  const Icon = MODULE_ICONS[mod.id] || Activity;
                  const isActive = activeModule === mod.id;
                  return (
                    <button
                      type="button"
                      key={mod.id}
                      onClick={() => handleSelectModule(mod.id)}
                      aria-current={isActive ? 'page' : undefined}
                      title={`${mod.number}. ${mod.title}`}
                      className={`w-full flex items-center ${
                        sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-2.5'
                      } gap-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-violet-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 truncate">
                        <Icon className="w-4 h-4 shrink-0" />
                        {!sidebarCollapsed && (
                          <span className="truncate">{mod.shortTitle}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Sidebar Footer: PostgreSQL Role Display (Dev Simulation Only When Enabled) & Sign Out */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {!sidebarCollapsed && (
            <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">
                PostgreSQL Membership Role
              </div>
              {devRoleSimulationEnabled && actualRole === 'owner' ? (
                <select
                  aria-label="Simulate PostgreSQL Membership Role"
                  value={effectiveRole}
                  onChange={(e) => {
                    const val = e.target.value as RoleType;
                    setSimulatedRole(val === 'owner' ? null : val);
                  }}
                  className="nx-select w-full px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100 uppercase cursor-pointer"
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
                  {effectiveRole} {isSuperAdmin ? '· SUPER ADMIN' : ''}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={logoutWorkspace}
            title="Sign Out / Return to Landing"
            aria-label="Sign Out / Return to Landing"
            className={`w-full flex items-center ${
              sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5'
            } py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer`}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Sign Out / Landing</span>}
          </button>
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
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={closeMobileDrawer}
            aria-hidden="true"
          />
          <div
            ref={drawerPanelRef}
            className="nx-sidebar nx-safe-top nx-safe-bottom relative z-10 w-[min(85vw,20rem)] max-w-full bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 shadow-2xl"
          >
            {/* Mobile Drawer Header */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleSelectModule('overview')}
                className="font-display text-sm font-bold text-slate-900 dark:text-white truncate text-left cursor-pointer"
              >
                NEXORA BUSINESS AI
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

            {/* Mobile Organization Switcher & Provision Action */}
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
            </div>

            {/* Mobile Role-Filtered Module Navigation */}
            <nav
              aria-label="Mobile business modules"
              className="flex-1 overflow-y-auto p-3 space-y-4"
            >
              {visibleCategories.map(({ category, modules }) => (
                <div key={category}>
                  <div className="px-2.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {category}
                  </div>
                  <div className="space-y-1">
                    {modules.map((mod) => {
                      const Icon = MODULE_ICONS[mod.id] || Activity;
                      const isActive = activeModule === mod.id;
                      return (
                        <button
                          type="button"
                          key={mod.id}
                          onClick={() => handleSelectModule(mod.id)}
                          aria-current={isActive ? 'page' : undefined}
                          className={`w-full min-h-[44px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-violet-600 text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{mod.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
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
                <div className="min-w-0">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                    {userProfile?.email || 'Authenticated User'}
                  </div>
                  <div className="text-xs font-mono font-semibold uppercase text-slate-900 dark:text-white truncate">
                    {effectiveRole} {isSuperAdmin ? '· SUPER ADMIN' : ''}
                  </div>
                </div>
                {devRoleSimulationEnabled && actualRole === 'owner' && (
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
                )}
              </div>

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

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Top Bar */}
        <header className="nx-header nx-safe-top sticky top-0 z-30 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-5 lg:px-6 py-2.5 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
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

            <div className="flex items-center gap-1.5 sm:gap-2 text-xs text-slate-500 dark:text-slate-400 min-w-0 truncate">
              <Building2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0 hidden xs:inline sm:inline" />
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate hidden sm:inline max-w-[160px] lg:max-w-[220px]">
                {activeOrg?.name || 'Workspace'}
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                /
              </span>
              <span className="hidden lg:inline truncate">{currentModuleConfig.category}</span>
              <span aria-hidden="true" className="hidden lg:inline">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {currentModuleConfig.shortTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Global Search / Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 px-2.5 sm:px-3 py-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:border-violet-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Open command palette"
              title="Search modules and actions (⌘K)"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Search modules...</span>
              <kbd className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                ⌘K
              </kbd>
            </button>

            {/* Three-State Theme Selector: Light, Dark, System (visible on sm+ in header; also inside Mobile Drawer for <768px) */}
            <div
              role="group"
              aria-label="Theme preference selector"
              className="hidden sm:inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700"
            >
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                aria-label="Light theme"
                title="Light theme"
                className={`min-w-[32px] min-h-[30px] px-2 py-1 rounded-md inline-flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  theme === 'light'
                    ? 'bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Sun className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">Light</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                aria-label="Dark theme"
                title="Dark theme"
                className={`min-w-[32px] min-h-[30px] px-2 py-1 rounded-md inline-flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-white dark:bg-slate-900 text-violet-600 dark:text-violet-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Moon className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">Dark</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('system')}
                aria-pressed={theme === 'system'}
                aria-label={`System theme (currently ${resolvedTheme})`}
                title={`System theme (currently ${resolvedTheme})`}
                className={`min-w-[32px] min-h-[30px] px-2 py-1 rounded-md inline-flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  theme === 'system'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">System</span>
              </button>
            </div>

            {/* Notification Center Quick Access */}
            <button
              type="button"
              onClick={() => handleSelectModule('notifications')}
              aria-label={
                unreadNotificationsCount > 0
                  ? `Notifications (${unreadNotificationsCount} unread)`
                  : 'Notifications'
              }
              title="Notification Center"
              className={`relative min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                activeModule === 'notifications'
                  ? 'bg-violet-600/10 border-violet-500/40 text-violet-600 dark:text-violet-400'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-violet-600 text-white text-[10px] font-mono font-bold inline-flex items-center justify-center">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>

            {/* Profile & Settings Quick Access */}
            <button
              type="button"
              onClick={() => handleSelectModule('profile-settings')}
              aria-label="Profile and Workspace Settings"
              title="Profile & Settings"
              className={`hidden xs:inline-flex sm:inline-flex min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                activeModule === 'profile-settings'
                  ? 'bg-violet-600/10 border-violet-500/40 text-violet-600 dark:text-violet-400'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* Primary Quick Record Action */}
            <button
              type="button"
              onClick={() => setQuickRecordType('customer')}
              aria-label="Create new workspace record"
              className="min-w-[44px] min-h-[44px] sm:min-h-[38px] px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">New Record</span>
              <span className="sm:hidden">New</span>
            </button>
          </div>
        </header>

        {error && (
          <div className="mx-3 sm:mx-6 mt-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-300 flex items-center justify-between">
            <span>{error}</span>
          </div>
        )}

        <main className="flex-1 p-3 sm:p-5 lg:p-8 max-w-7xl w-full mx-auto min-w-0">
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
