import { MODULE_CATEGORIES, NEXORA_MODULES } from '../config/modules.ts';
import { ModuleConfig, ModuleId, RoleType } from '../types/nexora.ts';

export type ViewportTier = 'mobile' | 'tablet' | 'desktop';

export const TARGET_BREAKPOINT_WIDTHS = [
  320, 360, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920,
] as const;

export interface ResponsiveShellLayoutState {
  tier: ViewportTier;
  width: number;
  persistentSidebarVisible: boolean;
  defaultSidebarCollapsed: boolean;
  mobileDrawerAvailable: boolean;
  compactHeaderControls: boolean;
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

  return {
    tier,
    width,
    persistentSidebarVisible,
    defaultSidebarCollapsed,
    mobileDrawerAvailable: tier === 'mobile',
    compactHeaderControls: width < 640,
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
