import React, { useState } from 'react';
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
import { MODULE_CATEGORIES, NEXORA_MODULES } from '../config/modules.ts';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { ModuleId, RoleType } from '../types/nexora.ts';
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
import { EmailTemplatesView } from './modules/EmailTemplatesView.tsx';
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

export const AppShell: React.FC = () => {
  const {
    activeModule,
    setActiveModule,
    theme,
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
    signInWithGoogle,
    logoutWorkspace,
    error,
  } = useWorkspace();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [quickRecordType, setQuickRecordType] = useState<string | null>(null);

  const currentModuleConfig =
    NEXORA_MODULES.find((m) => m.id === activeModule) || NEXORA_MODULES[0];

  const handleSelectModule = (id: ModuleId) => {
    setActiveModule(id);
    setMobileMenuOpen(false);
  };

  // Require real Firebase Authentication before accessing any workspace view or API
  if (!authInitializing && !firebaseUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 p-6">
        <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 space-y-6">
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
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer"
            >
              Sign In with Google OAuth
            </button>
            <button
              onClick={logoutWorkspace}
              className="w-full py-2 px-4 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors cursor-pointer"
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
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800/90 transition-all ${
          sidebarCollapsed ? 'w-18' : 'w-68'
        }`}
      >
        {/* Brand & Multi-Tenant Workspace Switcher */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            {!sidebarCollapsed && (
              <button
                onClick={() => setActiveModule('overview')}
                className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate cursor-pointer"
              >
                NEXORA BUSINESS AI
              </button>
            )}
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
          </div>

          {!sidebarCollapsed && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Active Organization Workspace"
                  value={activeOrg?.id || ''}
                  onChange={(e) => switchOrganization(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500 truncate"
                >
                  {workspaces.map((w) => (
                    <option key={w.organization.id} value={w.organization.id}>
                      {w.organization.name} ({w.organization.currency})
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => setCreateOrgOpen(true)}
                  className="p-1.5 rounded-lg bg-violet-600/10 text-violet-600 dark:text-violet-400 hover:bg-violet-600/20 shrink-0 cursor-pointer"
                  title="Create New Organization Workspace"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* All 20 Modules Grouped by Category */}
        <div className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
          {MODULE_CATEGORIES.map((category) => {
            const categoryModules = NEXORA_MODULES.filter((m) => m.category === category);
            return (
              <div key={category}>
                {!sidebarCollapsed && (
                  <div className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {category}
                  </div>
                )}
                <div className="space-y-0.5">
                  {categoryModules.map((mod) => {
                    const Icon = MODULE_ICONS[mod.id] || Activity;
                    const isActive = activeModule === mod.id;
                    const permitted =
                      mod.id === 'super-admin'
                        ? Boolean(userProfile?.isSuperAdmin)
                        : mod.allowedRoles.includes(effectiveRole);
                    return (
                      <button
                        key={mod.id}
                        onClick={() => handleSelectModule(mod.id)}
                        title={`${mod.number}. ${mod.title}`}
                        className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <Icon className="w-4 h-4 shrink-0" />
                          {!sidebarCollapsed && (
                            <span className="truncate">{mod.shortTitle}</span>
                          )}
                        </div>
                        {!sidebarCollapsed && !permitted && (
                          <span className="text-[10px] font-mono opacity-60">RBAC</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Sidebar Footer: PostgreSQL Role Display (Dev Simulation Only When Enabled) & Sign Out */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {!sidebarCollapsed && (
            <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-[10px] text-slate-400 mb-0.5">
                PostgreSQL Membership Role
              </div>
              {devRoleSimulationEnabled && actualRole === 'owner' ? (
                <select
                  value={effectiveRole}
                  onChange={(e) => {
                    const val = e.target.value as RoleType;
                    setSimulatedRole(val === 'owner' ? null : val);
                  }}
                  className="w-full bg-transparent text-xs font-semibold text-slate-900 dark:text-white focus:outline-none uppercase cursor-pointer"
                >
                  <option value="owner">Owner (Dev Sim)</option>
                  <option value="admin">Admin (Dev Sim)</option>
                  <option value="manager">Manager (Dev Sim)</option>
                  <option value="employee">Employee (Dev Sim)</option>
                </select>
              ) : (
                <div className="text-xs font-mono font-semibold uppercase text-slate-900 dark:text-white">
                  {effectiveRole} {userProfile?.isSuperAdmin ? '· SUPER ADMIN' : ''}
                </div>
              )}
            </div>
          )}
          <button
            onClick={logoutWorkspace}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Sign Out / Landing</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-72 bg-white dark:bg-[#111827] h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                NEXORA BUSINESS AI
              </span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200 dark:border-slate-800">
              <select
                value={activeOrg?.id || ''}
                onChange={(e) => switchOrganization(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
              >
                {workspaces.map((w) => (
                  <option key={w.organization.id} value={w.organization.id}>
                    {w.organization.name} ({w.organization.currency})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-4">
              {MODULE_CATEGORIES.map((category) => (
                <div key={category}>
                  <div className="px-2 pb-1 text-[11px] font-medium text-slate-400">
                    {category}
                  </div>
                  {NEXORA_MODULES.filter((m) => m.category === category).map((mod) => {
                    const Icon = MODULE_ICONS[mod.id] || Activity;
                    return (
                      <button
                        key={mod.id}
                        onClick={() => handleSelectModule(mod.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium ${
                          activeModule === mod.id
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{mod.title}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Top Bar */}
        <header className="sticky top-0 z-30 bg-white/90 dark:bg-[#111827]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-6 py-3.5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <Building2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                {activeOrg?.name || 'Workspace'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="hidden sm:inline">{currentModuleConfig.category}</span>
              <span aria-hidden="true" className="hidden sm:inline">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {currentModuleConfig.shortTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => setCommandOpen(true)}
              className="inline-flex items-center gap-2.5 px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Search 20 modules...</span>
              <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700">
                ⌘K
              </kbd>
            </button>

            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-700" />
              )}
            </button>

            <button
              onClick={() => setQuickRecordType('customer')}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              + New Record
            </button>
          </div>
        </header>

        {error && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-300 flex items-center justify-between">
            <span>{error}</span>
          </div>
        )}

        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <div key={activeModule} className="module-enter">
          {activeModule === 'overview' ? (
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
