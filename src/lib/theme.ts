export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'nexora_theme_mode';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MediaQueryListLike {
  matches: boolean;
  addEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
  removeEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void;
}

export interface RootElementLike {
  classList: {
    add: (...tokens: string[]) => void;
    remove: (...tokens: string[]) => void;
    contains?: (token: string) => boolean;
  };
  style?: {
    colorScheme?: string;
  };
  setAttribute?: (name: string, value: string) => void;
}

/**
 * Validates any raw storage value and normalizes invalid or missing values to 'system'.
 */
export function normalizeThemePreference(raw: unknown): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

/**
 * Safely reads the user's stored theme preference from storage.
 * Falls back to 'system' if storage is unavailable, throws, or contains an invalid value.
 */
export function readStoredThemePreference(
  storage?: StorageLike | null
): ThemePreference {
  try {
    const targetStorage =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    if (!targetStorage) {
      return 'system';
    }
    const raw = targetStorage.getItem(THEME_STORAGE_KEY);
    return normalizeThemePreference(raw);
  } catch {
    return 'system';
  }
}

/**
 * Safely writes the user's selected theme preference ('light' | 'dark' | 'system') to storage.
 * Never persists the resolved appearance in place of 'system'.
 */
export function writeStoredThemePreference(
  preference: ThemePreference,
  storage?: StorageLike | null
): boolean {
  const validPreference = normalizeThemePreference(preference);
  try {
    const targetStorage =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    if (!targetStorage) {
      return false;
    }
    targetStorage.setItem(THEME_STORAGE_KEY, validPreference);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the effective visual appearance ('light' | 'dark') from a preference and OS dark state.
 */
export function resolveEffectiveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  const normalized = normalizeThemePreference(preference);
  if (normalized === 'dark') return 'dark';
  if (normalized === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

/**
 * Queries whether the operating system currently prefers a dark color scheme.
 */
export function getSystemPrefersDark(
  matchMediaFn?: ((query: string) => MediaQueryListLike) | null
): boolean {
  try {
    const fn =
      matchMediaFn !== undefined
        ? matchMediaFn
        : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia.bind(window)
          : null;
    if (!fn) return false;
    return Boolean(fn('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

export const THEME_COLOR_LIGHT = '#f8fafc';
export const THEME_COLOR_DARK = '#0B0F19';

/**
 * Resolves the browser/PWA status bar theme-color hex value for the given theme.
 */
export function resolveThemeColorHex(resolved: ResolvedTheme): string {
  return resolved === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
}

/**
 * Applies the resolved theme ('light' | 'dark') and preference metadata to the root <html> element,
 * and synchronizes <meta name="theme-color"> for mobile browsers and standalone PWA chrome.
 */
export function applyResolvedThemeToRoot(
  resolved: ResolvedTheme,
  preference?: ThemePreference,
  rootElement?: RootElementLike | null
): ResolvedTheme {
  const root =
    rootElement !== undefined
      ? rootElement
      : typeof document !== 'undefined'
        ? document.documentElement
        : null;

  if (root) {
    if (resolved === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
    if (root.style) {
      root.style.colorScheme = resolved;
    }
    if (root.setAttribute) {
      root.setAttribute('data-theme', resolved);
      if (preference) {
        root.setAttribute('data-theme-preference', normalizeThemePreference(preference));
      }
    }
  }

  if (rootElement === undefined && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    try {
      const themeMeta = document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"][data-nexora-theme-color="true"]'
      ) || document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', resolveThemeColorHex(resolved));
      }
    } catch {
      // Ignore DOM meta query errors in non-browser environments
    }
  }

  return resolved;
}

/**
 * Performs synchronous early theme initialization before first paint.
 */
export function initializeDocumentTheme(options?: {
  storage?: StorageLike | null;
  matchMediaFn?: ((query: string) => MediaQueryListLike) | null;
  rootElement?: RootElementLike | null;
}): { preference: ThemePreference; resolvedTheme: ResolvedTheme } {
  const preference = readStoredThemePreference(options?.storage);
  const systemPrefersDark = getSystemPrefersDark(options?.matchMediaFn);
  const resolvedTheme = resolveEffectiveTheme(preference, systemPrefersDark);
  applyResolvedThemeToRoot(resolvedTheme, preference, options?.rootElement);
  return { preference, resolvedTheme };
}

/**
 * Subscribes to OS color-scheme changes when preference is 'system'.
 * Does NOT overwrite stored 'system' preference in localStorage when OS preference changes.
 * Returns a deterministic cleanup function.
 */
export function subscribeToSystemThemeChanges(options: {
  preference: ThemePreference;
  matchMediaFn?: ((query: string) => MediaQueryListLike) | null;
  rootElement?: RootElementLike | null;
  onResolvedChange?: (resolved: ResolvedTheme) => void;
}): () => void {
  const normalized = normalizeThemePreference(options.preference);
  let mediaQuery: MediaQueryListLike | null = null;

  try {
    const fn =
      options.matchMediaFn !== undefined
        ? options.matchMediaFn
        : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          ? window.matchMedia.bind(window)
          : null;
    mediaQuery = fn ? fn('(prefers-color-scheme: dark)') : null;
  } catch {
    mediaQuery = null;
  }

  const applyCurrent = (prefersDark: boolean) => {
    const resolved = resolveEffectiveTheme(normalized, prefersDark);
    applyResolvedThemeToRoot(resolved, normalized, options.rootElement);
    options.onResolvedChange?.(resolved);
  };

  applyCurrent(Boolean(mediaQuery?.matches));

  if (normalized !== 'system' || !mediaQuery || typeof mediaQuery.addEventListener !== 'function') {
    return () => {};
  }

  const listener = (event: { matches: boolean }) => {
    const prefersDark =
      typeof event?.matches === 'boolean' ? event.matches : Boolean(mediaQuery?.matches);
    applyCurrent(prefersDark);
  };

  mediaQuery.addEventListener('change', listener);

  return () => {
    try {
      mediaQuery?.removeEventListener?.('change', listener);
    } catch {
      // Ignore cleanup errors in non-standard environments
    }
  };
}
