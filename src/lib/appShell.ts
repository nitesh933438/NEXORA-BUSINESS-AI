import { MODULE_CATEGORIES, NEXORA_MODULES } from '../config/modules.ts';
import { ModuleConfig, ModuleId, RoleType } from '../types/nexora.ts';

export type ViewportTier = 'mobile' | 'tablet' | 'desktop';

export const TARGET_BREAKPOINT_WIDTHS = [
  320, 360, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920,
] as const;

export const ALL_DEVICE_BREAKPOINT_WIDTHS = [
  320, 360, 375, 390, 430, 480, 640, 768, 820, 1024, 1280, 1366, 1440, 1600, 1920, 2560,
] as const;

export interface ResponsiveShellLayoutState {
  tier: ViewportTier;
  width: number;
  persistentSidebarVisible: boolean;
  defaultSidebarCollapsed: boolean;
  mobileDrawerAvailable: boolean;
  compactHeaderControls: boolean;
  isUltrawide: boolean;
  contentMaxWidthPx: number;
}

/**
 * Classifies any viewport width into mobile (320–767px), tablet (768–1279px), or desktop (1280px+).
 */
export function classifyViewportWidth(width: number): ViewportTier {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1280;
  if (safeWidth < 768) {
    return 'mobile';
  }
  if (safeWidth < 1280) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Computes deterministic responsive shell layout rules for a given viewport width and optional user sidebar preference.
 */
export function resolveShellLayoutForWidth(
  width: number,
  userCollapsedPreference?: boolean | null
): ResponsiveShellLayoutState {
  const tier = classifyViewportWidth(width);
  const persistentSidebarVisible = tier !== 'mobile';
  // On tablet (<1024px), default to compact rail unless user explicitly expanded/collapsed; on 1024+ default expanded.
  const defaultSidebarCollapsed =
    typeof userCollapsedPreference === 'boolean'
      ? userCollapsedPreference
      : tier === 'tablet' && width < 1024;
  const isUltrawide = width >= 1920;

  return {
    tier,
    width,
    persistentSidebarVisible,
    defaultSidebarCollapsed,
    mobileDrawerAvailable: tier === 'mobile',
    compactHeaderControls: width < 640,
    isUltrawide,
    contentMaxWidthPx: isUltrawide ? 1680 : 1600,
  };
}

export interface ModulePermissionRule {
  role: string;
  moduleKey: string;
  canView?: boolean | null;
}

/**
 * Determines whether a given module is permitted to appear in navigation for the active role and Super Admin flag.
 * - Super Admin Control Center ('super-admin') requires isSuperAdmin === true.
 * - All other modules require effectiveRole to be included in module.allowedRoles AND not revoked via roles_permissions.canView.
 */
export function isModuleVisibleInNav(
  mod: Pick<ModuleConfig, 'id' | 'allowedRoles'>,
  effectiveRole: RoleType,
  isSuperAdmin: boolean,
  permissions?: readonly ModulePermissionRule[] | null
): boolean {
  if (mod.id === 'super-admin') {
    return Boolean(isSuperAdmin);
  }
  if (!mod.allowedRoles.includes(effectiveRole)) {
    return false;
  }
  if (Array.isArray(permissions) && permissions.length > 0) {
    const match = permissions.find(
      (p) => p && p.role === effectiveRole && p.moduleKey === mod.id
    );
    if (match) {
      return match.canView === true;
    }
  }
  return true;
}

/**
 * Returns the ordered list of modules visible in navigation for a given role and Super Admin status.
 */
export function getVisibleModulesForRole(
  effectiveRole: RoleType,
  isSuperAdmin: boolean,
  modules: readonly ModuleConfig[] = NEXORA_MODULES,
  permissions?: readonly ModulePermissionRule[] | null
): ModuleConfig[] {
  return modules.filter((mod) =>
    isModuleVisibleInNav(mod, effectiveRole, isSuperAdmin, permissions)
  );
}

/**
 * Returns module categories that have at least one visible module for the given role and Super Admin status.
 */
export function getVisibleCategoriesForRole(
  effectiveRole: RoleType,
  isSuperAdmin: boolean,
  modules: readonly ModuleConfig[] = NEXORA_MODULES,
  permissions?: readonly ModulePermissionRule[] | null
): Array<{ category: string; modules: ModuleConfig[] }> {
  const visible = getVisibleModulesForRole(effectiveRole, isSuperAdmin, modules, permissions);
  return MODULE_CATEGORIES.map((category) => ({
    category,
    modules: visible.filter((m) => m.category === category),
  })).filter((group) => group.modules.length > 0);
}

/**
 * Validates that a target module ID exists in NEXORA_MODULES.
 */
export function isValidModuleDestination(
  moduleId: string,
  modules: readonly ModuleConfig[] = NEXORA_MODULES
): moduleId is ModuleId {
  return modules.some((m) => m.id === moduleId);
}

export interface FocusableElementLike {
  focus: () => void;
}

export interface KeyboardEventLike {
  key: string;
  shiftKey?: boolean;
  preventDefault: () => void;
}

/**
 * Handles keyboard interaction inside an open modal or mobile drawer:
 * - 'Escape' invokes onClose() and prevents default.
 * - 'Tab' / 'Shift+Tab' traps focus between the first and last focusable elements inside the container.
 */
export function handleDialogKeyDown(
  event: KeyboardEventLike,
  options: {
    isOpen: boolean;
    onClose: () => void;
    focusableElements?: FocusableElementLike[];
    activeElement?: FocusableElementLike | null;
  }
): 'closed' | 'trapped-last' | 'trapped-first' | 'ignored' {
  if (!options.isOpen) {
    return 'ignored';
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    options.onClose();
    return 'closed';
  }

  if (event.key === 'Tab' && options.focusableElements && options.focusableElements.length > 0) {
    const list = options.focusableElements;
    const first = list[0];
    const last = list[list.length - 1];

    if (event.shiftKey) {
      if (!options.activeElement || options.activeElement === first) {
        event.preventDefault();
        last.focus();
        return 'trapped-last';
      }
    } else {
      if (options.activeElement === last) {
        event.preventDefault();
        first.focus();
        return 'trapped-first';
      }
    }
  }

  return 'ignored';
}

/**
 * Locks background page scroll while a mobile drawer is open and returns a deterministic restore callback.
 */
export function lockBodyScroll(bodyStyle?: { overflow: string } | null): () => void {
  const target =
    bodyStyle !== undefined
      ? bodyStyle
      : typeof document !== 'undefined' && document.body
        ? document.body.style
        : null;

  if (!target) {
    return () => {};
  }

  const previousOverflow = target.overflow;
  target.overflow = 'hidden';

  return () => {
    target.overflow = previousOverflow;
  };
}

export const PINNED_MODULES_STORAGE_KEY = 'nexora_pinned_modules_v1';
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'nexora_sidebar_collapsed_v1';

export const DEFAULT_PINNED_MODULES: readonly ModuleId[] = [
  'overview',
  'crm',
  'sales-orders',
  'quotations-invoices',
];

/**
 * Validates and normalizes an array of pinned module IDs from storage or user state.
 */
export function normalizePinnedModules(
  raw: unknown,
  modules: readonly ModuleConfig[] = NEXORA_MODULES
): ModuleId[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_PINNED_MODULES];
  }
  const seen = new Set<ModuleId>();
  const valid: ModuleId[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && isValidModuleDestination(item, modules) && !seen.has(item)) {
      seen.add(item);
      valid.push(item);
    }
  }
  return valid;
}

/**
 * Toggles a module ID in the pinned list (up to maxPins).
 */
export function togglePinnedModule(
  currentPinned: readonly ModuleId[],
  targetId: ModuleId,
  maxPins = 8
): ModuleId[] {
  if (currentPinned.includes(targetId)) {
    return currentPinned.filter((id) => id !== targetId);
  }
  if (currentPinned.length >= maxPins) {
    return [...currentPinned.slice(1), targetId];
  }
  return [...currentPinned, targetId];
}

/**
 * Filters pinned module IDs down to modules permitted for the user's effective role.
 */
export function getVisiblePinnedModulesForRole(
  pinnedIds: readonly ModuleId[],
  effectiveRole: RoleType,
  isSuperAdmin: boolean,
  modules: readonly ModuleConfig[] = NEXORA_MODULES,
  permissions?: readonly ModulePermissionRule[] | null
): ModuleConfig[] {
  const visibleMap = new Map(
    getVisibleModulesForRole(effectiveRole, isSuperAdmin, modules, permissions).map((m) => [
      m.id,
      m,
    ])
  );
  const result: ModuleConfig[] = [];
  for (const id of pinnedIds) {
    const mod = visibleMap.get(id);
    if (mod) {
      result.push(mod);
    }
  }
  return result;
}

export interface QuickCreateItemConfig {
  id: string;
  label: string;
  description: string;
  entityType: string;
  moduleId: ModuleId;
}

export const QUICK_CREATE_ITEMS: readonly QuickCreateItemConfig[] = [
  {
    id: 'qc-customer',
    label: 'New Customer Record',
    description: 'CRM customer profile & credit limit',
    entityType: 'customer',
    moduleId: 'crm',
  },
  {
    id: 'qc-lead',
    label: 'New Sales Lead',
    description: 'Capture inbound prospect & deal value',
    entityType: 'lead',
    moduleId: 'leads',
  },
  {
    id: 'qc-order',
    label: 'New Sales Order',
    description: 'Multi-SKU sales order with live stock check',
    entityType: 'order',
    moduleId: 'sales-orders',
  },
  {
    id: 'qc-invoice',
    label: 'New Tax Invoice',
    description: 'Issue customer invoice with due date',
    entityType: 'invoice',
    moduleId: 'quotations-invoices',
  },
  {
    id: 'qc-product',
    label: 'New Product SKU',
    description: 'Catalog item, price, tax & stock threshold',
    entityType: 'product',
    moduleId: 'products-inventory',
  },
  {
    id: 'qc-expense',
    label: 'New Expense Voucher',
    description: 'Record operational expense & category',
    entityType: 'expense',
    moduleId: 'income-expenses',
  },
  {
    id: 'qc-employee',
    label: 'New Employee Profile',
    description: 'Onboard team member & department',
    entityType: 'employee',
    moduleId: 'employees-hr',
  },
  {
    id: 'qc-task',
    label: 'New Project Task',
    description: 'Assign deliverable, priority & due date',
    entityType: 'task',
    moduleId: 'projects-tasks',
  },
  {
    id: 'qc-campaign',
    label: 'New Marketing Campaign',
    description: 'Launch multichannel growth campaign',
    entityType: 'campaign',
    moduleId: 'marketing-campaigns',
  },
];

/**
 * Returns only the Quick Create options whose governing module is permitted for the active role.
 */
export function getPermittedQuickCreateItems(
  effectiveRole: RoleType,
  isSuperAdmin: boolean,
  permissions?: readonly ModulePermissionRule[] | null,
  modules: readonly ModuleConfig[] = NEXORA_MODULES
): QuickCreateItemConfig[] {
  const permittedModuleIds = new Set(
    getVisibleModulesForRole(effectiveRole, isSuperAdmin, modules, permissions).map((m) => m.id)
  );
  return QUICK_CREATE_ITEMS.filter((item) => permittedModuleIds.has(item.moduleId));
}

/**
 * Computes 1-2 uppercase initials for a user's profile avatar fallback.
 */
export function getUserInitials(fullName?: string | null, email?: string | null): string {
  const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
  if (cleanName.length > 0) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = typeof email === 'string' ? email.trim() : '';
  if (cleanEmail.length > 0) {
    return cleanEmail.slice(0, 2).toUpperCase();
  }
  return 'NX';
}

/**
 * Canonical sidebar labels for all 20 NEXORA modules.
 */
export const SIDEBAR_MODULE_LABELS: Readonly<Record<ModuleId, string>> = {
  overview: 'Overview',
  'ai-assistant': 'AI Assistant',
  crm: 'CRM',
  leads: 'Leads',
  'sales-orders': 'Sales & Orders',
  'products-inventory': 'Products & Inventory',
  'quotations-invoices': 'Quotations & Invoices',
  'income-expenses': 'Income & Expenses',
  'employees-hr': 'Employees & HR',
  attendance: 'Attendance & Leave',
  'projects-tasks': 'Projects & Tasks',
  'marketing-campaigns': 'Marketing',
  whatsapp: 'WhatsApp',
  automation: 'AI Automation',
  'analytics-reports': 'Analytics & Reports',
  team: 'Team',
  'subscription-billing': 'Subscription & Billing',
  notifications: 'Notifications',
  'profile-settings': 'Profile & Settings',
  'super-admin': 'Super Admin',
};

/**
 * Resolves the canonical sidebar label for a module.
 */
export function getSidebarModuleLabel(
  mod: Pick<ModuleConfig, 'id' | 'shortTitle' | 'title'>
): string {
  return SIDEBAR_MODULE_LABELS[mod.id] || mod.shortTitle || mod.title;
}

/**
 * Filters role-permitted module categories by an optional sidebar search query.
 */
export function filterCategoriesByQuery(
  categories: ReadonlyArray<{ category: string; modules: ModuleConfig[] }>,
  query: string
): Array<{ category: string; modules: ModuleConfig[] }> {
  const q = String(query || '').trim().toLowerCase();
  if (!q) {
    return categories.map((group) => ({
      category: group.category,
      modules: [...group.modules],
    }));
  }
  return categories
    .map((group) => ({
      category: group.category,
      modules: group.modules.filter((mod) => {
        const sidebarLabel = getSidebarModuleLabel(mod).toLowerCase();
        return (
          sidebarLabel.includes(q) ||
          mod.title.toLowerCase().includes(q) ||
          mod.shortTitle.toLowerCase().includes(q) ||
          mod.category.toLowerCase().includes(q) ||
          mod.number.toLowerCase().includes(q)
        );
      }),
    }))
    .filter((group) => group.modules.length > 0);
}
