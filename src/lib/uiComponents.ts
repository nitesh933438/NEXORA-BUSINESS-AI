import { classifyViewportWidth, ViewportTier } from './appShell.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'icon';
export type ButtonSize = 'sm' | 'md' | 'lg';
export type BadgeTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';
export type AlertTone = 'info' | 'success' | 'warning' | 'error';
export type SplitPaneMobileMode = 'list' | 'detail';

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
}

/**
 * Resolves accessible, theme-aware Tailwind classes for the reusable Button component.
 * Enforces >=44x44px touch targets on mobile viewports (<640px) via min-h-[44px] / min-w-[44px].
 */
export function resolveButtonClasses(options: ButtonStyleOptions = {}): string {
  const {
    variant = 'primary',
    size = 'md',
    fullWidth = false,
    loading = false,
    disabled = false,
    className = '',
  } = options;

  const base =
    'inline-flex items-center justify-center gap-2 font-semibold rounded-lg transition-colors select-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

  const variantMap: Record<ButtonVariant, string> = {
    primary:
      'bg-violet-600 hover:bg-violet-500 active:bg-violet-700 text-white border border-transparent shadow-xs',
    secondary:
      'bg-slate-100 hover:bg-slate-200 active:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:active:bg-slate-600 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700',
    outline:
      'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700',
    ghost:
      'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent',
    danger:
      'bg-red-600 hover:bg-red-500 active:bg-red-700 text-white border border-transparent shadow-xs',
    icon:
      'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 p-2',
  };

  const sizeMap: Record<ButtonSize, string> = {
    sm:
      variant === 'icon'
        ? 'min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] text-xs'
        : 'min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs',
    md:
      variant === 'icon'
        ? 'min-w-[44px] min-h-[44px] text-xs'
        : 'min-h-[44px] px-4 py-2 text-xs',
    lg:
      variant === 'icon'
        ? 'min-w-[48px] min-h-[48px] text-sm'
        : 'min-h-[48px] px-5 py-2.5 text-sm',
  };

  const widthClass = fullWidth ? 'w-full' : '';
  const stateClass = loading || disabled ? 'opacity-60 pointer-events-none' : '';

  return [base, variantMap[variant], sizeMap[size], widthClass, stateClass, className]
    .filter(Boolean)
    .join(' ');
}

export interface FormFieldAriaInput {
  id: string;
  error?: string | null;
  description?: string | null;
  required?: boolean;
}

export interface FormFieldAriaResult {
  inputId: string;
  labelId: string;
  descriptionId?: string;
  errorId?: string;
  ariaInvalid: boolean;
  ariaRequired: boolean;
  ariaDescribedBy?: string;
}

/**
 * Computes deterministic ARIA attributes and element IDs for form controls.
 */
export function resolveFormFieldAria(input: FormFieldAriaInput): FormFieldAriaResult {
  const safeId = input.id.trim() || 'nx-field';
  const hasError = Boolean(input.error && input.error.trim().length > 0);
  const hasDescription = Boolean(input.description && input.description.trim().length > 0);

  const descriptionId = hasDescription ? `${safeId}-description` : undefined;
  const errorId = hasError ? `${safeId}-error` : undefined;

  const describedByParts = [descriptionId, errorId].filter(Boolean);

  return {
    inputId: safeId,
    labelId: `${safeId}-label`,
    descriptionId,
    errorId,
    ariaInvalid: hasError,
    ariaRequired: Boolean(input.required),
    ariaDescribedBy: describedByParts.length > 0 ? describedByParts.join(' ') : undefined,
  };
}

export interface PaginationInput {
  totalItems: number;
  currentPage: number;
  pageSize: number;
}

export interface PaginationState {
  totalItems: number;
  pageSize: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
  hasPrev: boolean;
  hasNext: boolean;
  visibleRangeLabel: string;
}

/**
 * Computes safe, bounded pagination metrics for responsive tables.
 */
export function computePaginationState(input: PaginationInput): PaginationState {
  const totalItems = Math.max(0, Math.floor(Number(input.totalItems) || 0));
  const pageSize = Math.max(1, Math.floor(Number(input.pageSize) || 10));
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = Math.floor(Number(input.currentPage) || 1);
  const currentPage = Math.min(Math.max(1, rawPage), totalPages);

  if (totalItems === 0) {
    return {
      totalItems: 0,
      pageSize,
      totalPages: 1,
      currentPage: 1,
      startIndex: 0,
      endIndex: 0,
      hasPrev: false,
      hasNext: false,
      visibleRangeLabel: '0 of 0',
    };
  }

  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);

  return {
    totalItems,
    pageSize,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
    hasPrev: currentPage > 1,
    hasNext: currentPage < totalPages,
    visibleRangeLabel: `${startIndex + 1}–${endIndex} of ${totalItems}`,
  };
}

export interface NavigableItem {
  id: string;
  disabled?: boolean;
}

/**
 * Resolves the next active tab ID for WAI-ARIA tablist keyboard navigation
 * (ArrowRight, ArrowLeft, Home, End), skipping disabled tabs.
 */
export function resolveNextTabId(
  tabs: readonly NavigableItem[],
  currentTabId: string,
  key: string
): string | null {
  const enabledTabs = tabs.filter((t) => !t.disabled);
  if (enabledTabs.length === 0) {
    return null;
  }

  const currentIndex = enabledTabs.findIndex((t) => t.id === currentTabId);
  const safeIndex = currentIndex >= 0 ? currentIndex : 0;

  if (key === 'ArrowRight' || key === 'ArrowDown') {
    const nextIndex = (safeIndex + 1) % enabledTabs.length;
    return enabledTabs[nextIndex].id;
  }
  if (key === 'ArrowLeft' || key === 'ArrowUp') {
    const prevIndex = (safeIndex - 1 + enabledTabs.length) % enabledTabs.length;
    return enabledTabs[prevIndex].id;
  }
  if (key === 'Home') {
    return enabledTabs[0].id;
  }
  if (key === 'End') {
    return enabledTabs[enabledTabs.length - 1].id;
  }

  return null;
}

/**
 * Resolves the next focused item index inside an accessible DropdownMenu
 * for ArrowDown, ArrowUp, Home, and End keys.
 */
export function resolveNextMenuIndex(
  items: readonly { disabled?: boolean }[],
  currentIndex: number,
  key: string
): number {
  const enabledIndices = items
    .map((item, idx) => (item.disabled ? -1 : idx))
    .filter((idx) => idx >= 0);

  if (enabledIndices.length === 0) {
    return -1;
  }

  const currentPos = enabledIndices.indexOf(currentIndex);

  if (key === 'ArrowDown') {
    if (currentPos === -1) return enabledIndices[0];
    return enabledIndices[(currentPos + 1) % enabledIndices.length];
  }
  if (key === 'ArrowUp') {
    if (currentPos === -1) return enabledIndices[enabledIndices.length - 1];
    return enabledIndices[(currentPos - 1 + enabledIndices.length) % enabledIndices.length];
  }
  if (key === 'Home') {
    return enabledIndices[0];
  }
  if (key === 'End') {
    return enabledIndices[enabledIndices.length - 1];
  }

  return currentIndex;
}

export interface SplitPaneVisibilityInput {
  viewportWidth: number;
  hasActiveSelection: boolean;
  mobileMode?: SplitPaneMobileMode;
}

export interface SplitPaneVisibilityState {
  tier: ViewportTier;
  isSideBySide: boolean;
  showListPane: boolean;
  showDetailPane: boolean;
  showMobileBackButton: boolean;
}

/**
 * Resolves responsive master-detail split-pane visibility for multi-pane modules
 * such as AI Business Assistant and WhatsApp Business Hub:
 * - On tablet & desktop (>=768px): both list pane and detail pane render side-by-side.
 * - On mobile (320px–767px): panes are mutually exclusive so neither is squeezed;
 *   when mobileMode is 'detail' (or hasActiveSelection is true and mode isn't forced to 'list'),
 *   detail pane is shown full-width with a Back to List button.
 */
export function resolveSplitPaneVisibility(
  input: SplitPaneVisibilityInput
): SplitPaneVisibilityState {
  const tier = classifyViewportWidth(input.viewportWidth);
  const isSideBySide = tier !== 'mobile';

  if (isSideBySide) {
    return {
      tier,
      isSideBySide: true,
      showListPane: true,
      showDetailPane: true,
      showMobileBackButton: false,
    };
  }

  const effectiveMobileMode: SplitPaneMobileMode =
    input.mobileMode !== undefined
      ? input.mobileMode
      : input.hasActiveSelection
        ? 'detail'
        : 'list';

  const showDetailPane = effectiveMobileMode === 'detail';

  return {
    tier: 'mobile',
    isSideBySide: false,
    showListPane: !showDetailPane,
    showDetailPane,
    showMobileBackButton: showDetailPane,
  };
}

/**
 * Resolves semantic badge classes for Light, Dark, and System themes.
 */
export function resolveStatusBadgeClasses(tone: BadgeTone = 'neutral'): string {
  const map: Record<BadgeTone, string> = {
    success:
      'nx-badge-success bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20',
    warning:
      'nx-badge-warning bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20',
    error:
      'nx-badge-danger bg-red-500/10 text-red-700 dark:text-red-400 border border-red-500/20',
    info:
      'nx-badge-info bg-violet-500/10 text-violet-700 dark:text-violet-400 border border-violet-500/20',
    neutral:
      'nx-badge-neutral bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20',
  };
  return `inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-medium ${map[tone]}`;
}
