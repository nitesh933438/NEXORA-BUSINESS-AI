import { NEXORA_MODULES } from '../config/modules.ts';
import { isValidModuleDestination } from './appShell.ts';
import { ModuleId } from '../types/nexora.ts';

export type RouteKind =
  | 'landing'
  | 'login'
  | 'register'
  | 'forgot_password'
  | 'workspace'
  | 'not_found';

export type AuthRouteKind = 'login' | 'register' | 'forgot_password';
export type AuthMode = 'signin' | 'register' | 'forgot';

export function isAuthRouteKind(kind: RouteKind | undefined): kind is AuthRouteKind {
  return kind === 'login' || kind === 'register' || kind === 'forgot_password';
}

export function authModeToRoutePath(mode: AuthMode): '/login' | '/register' | '/forgot-password' {
  if (mode === 'register') return '/register';
  if (mode === 'forgot') return '/forgot-password';
  return '/login';
}

export function routeKindToAuthMode(kind: RouteKind | undefined): AuthMode {
  if (kind === 'register') return 'register';
  if (kind === 'forgot_password') return 'forgot';
  return 'signin';
}

export interface ResolvedAppRoute {
  kind: RouteKind;
  viewMode: 'landing' | 'app';
  activeModule: ModuleId;
  canonicalPath: string;
  requestedPath: string;
  redirectTo: string | null;
  inviteToken: string | null;
  invalidSegment?: string;
}

export interface HistoryLike {
  pushState: (data: unknown, unused: string, url?: string | URL | null) => void;
  replaceState: (data: unknown, unused: string, url?: string | URL | null) => void;
}

export interface LocationLike {
  pathname: string;
  search?: string;
  hash?: string;
}

/**
 * Validates that a moduleId string is one of the 20 registered NEXORA ModuleId values.
 */
export function isValidModuleId(moduleId: string): moduleId is ModuleId {
  return isValidModuleDestination(moduleId, NEXORA_MODULES);
}

/**
 * Returns the canonical URL pathname for a valid NEXORA module.
 */
export function buildModulePath(moduleId: ModuleId): string {
  if (!isValidModuleId(moduleId) || moduleId === 'overview') {
    return '/app';
  }
  return `/app/${moduleId}`;
}

/**
 * Normalizes a pathname by collapsing duplicate slashes and removing trailing slashes (except root '/').
 */
export function normalizePathname(rawPathname: string): string {
  const trimmed = String(rawPathname || '').trim();
  if (!trimmed) {
    return '/';
  }
  const [pathOnly] = trimmed.split('?');
  const [cleanNoHash] = pathOnly.split('#');
  const collapsed = ('/' + cleanNoHash.replace(/^\/+/, '')).replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.replace(/\/+$/, '');
  }
  return collapsed || '/';
}

/**
 * Validates and normalizes an internal post-login redirect path.
 * Only permits safe internal workspace paths (/app, /dashboard, /app/:moduleId) to prevent open redirects.
 */
export function sanitizeRedirectDestination(rawRedirect: string | null | undefined): string | null {
  if (!rawRedirect || typeof rawRedirect !== 'string') {
    return null;
  }
  const trimmed = rawRedirect.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('://')) {
    return null;
  }
  const normalized = normalizePathname(trimmed);
  if (normalized === '/app' || normalized === '/dashboard' || normalized === '/app/overview') {
    return '/app';
  }
  if (normalized.startsWith('/app/')) {
    const segments = normalized.split('/').filter(Boolean);
    if (segments.length === 2 && isValidModuleId(segments[1])) {
      return segments[1] === 'overview' ? '/app' : `/app/${segments[1]}`;
    }
  }
  return null;
}

export const sanitizeInternalRedirectPath = sanitizeRedirectDestination;
export const MODULE_ROUTE_PREFIX = '/app';

/**
 * Appends preserved query parameters (such as invite token or redirect destination) to a canonical pathname.
 */
export function buildUrlWithParams(
  pathname: string,
  options?: {
    inviteToken?: string | null;
    redirectTo?: string | null;
  }
): string {
  const cleanPath = normalizePathname(pathname);
  const params = new URLSearchParams();
  if (options?.redirectTo) {
    const safeRedirect = sanitizeRedirectDestination(options.redirectTo);
    if (safeRedirect) {
      params.set('redirect', safeRedirect);
    }
  }
  if (options?.inviteToken && options.inviteToken.trim()) {
    params.set('invite', options.inviteToken.trim());
  }
  const qs = params.toString();
  return qs ? `${cleanPath}?${qs}` : cleanPath;
}

/**
 * Resolves a browser location (pathname + search) into a structured NEXORA route descriptor.
 * - `/` -> Public Landing Page (unless `?invite=<token>` is present, which routes directly into the workspace/auth gate flow)
 * - `/login` | `/register` | `/forgot-password` -> Authentication views
 * - `/app` | `/dashboard` | `/app/overview` -> Workspace overview (`activeModule: 'overview'`)
 * - `/app/:moduleId` -> Workspace module for all 20 registered `ModuleId`s
 * - Unknown paths or invalid module IDs -> `kind: 'not_found'`
 */
export function resolveRouteFromLocation(
  pathname: string,
  search = ''
): ResolvedAppRoute {
  const normalizedPath = normalizePathname(pathname);
  const rawSearch = search.startsWith('?') ? search.slice(1) : search;
  const searchParams = new URLSearchParams(rawSearch);
  const inviteToken = searchParams.get('invite')?.trim() || null;
  const redirectTo =
    sanitizeRedirectDestination(searchParams.get('redirect')) ??
    sanitizeRedirectDestination(searchParams.get('redirectTo'));

  // Root path '/'
  if (normalizedPath === '/') {
    if (inviteToken) {
      return {
        kind: 'workspace',
        viewMode: 'app',
        activeModule: 'overview',
        canonicalPath: '/app',
        requestedPath: '/',
        redirectTo: '/app',
        inviteToken,
      };
    }
    return {
      kind: 'landing',
      viewMode: 'landing',
      activeModule: 'overview',
      canonicalPath: '/',
      requestedPath: '/',
      redirectTo: null,
      inviteToken: null,
    };
  }

  // Dedicated authentication paths: '/login', '/register', '/forgot-password'
  if (
    normalizedPath === '/login' ||
    normalizedPath === '/register' ||
    normalizedPath === '/forgot-password'
  ) {
    const authKind: AuthRouteKind =
      normalizedPath === '/register'
        ? 'register'
        : normalizedPath === '/forgot-password'
          ? 'forgot_password'
          : 'login';
    const targetModuleFromRedirect = extractModuleFromCanonicalPath(redirectTo);
    return {
      kind: authKind,
      viewMode: 'app',
      activeModule: targetModuleFromRedirect || 'overview',
      canonicalPath: normalizedPath,
      requestedPath: normalizedPath,
      redirectTo,
      inviteToken,
    };
  }

  // Workspace overview paths: '/app', '/dashboard', '/app/overview'
  if (
    normalizedPath === '/app' ||
    normalizedPath === '/dashboard' ||
    normalizedPath === '/app/overview'
  ) {
    return {
      kind: 'workspace',
      viewMode: 'app',
      activeModule: 'overview',
      canonicalPath: '/app',
      requestedPath: normalizedPath,
      redirectTo: '/app',
      inviteToken,
    };
  }

  // Module paths: '/app/:moduleId'
  if (normalizedPath.startsWith('/app/')) {
    const segments = normalizedPath.split('/').filter(Boolean);
    const candidateModuleId = segments[1] || '';

    if (segments.length === 2 && isValidModuleId(candidateModuleId)) {
      const canonicalPath = buildModulePath(candidateModuleId);
      return {
        kind: 'workspace',
        viewMode: 'app',
        activeModule: candidateModuleId,
        canonicalPath,
        requestedPath: normalizedPath,
        redirectTo: canonicalPath,
        inviteToken,
      };
    }

    return {
      kind: 'not_found',
      viewMode: 'app',
      activeModule: 'overview',
      canonicalPath: normalizedPath,
      requestedPath: normalizedPath,
      redirectTo: null,
      inviteToken,
      invalidSegment: candidateModuleId || normalizedPath,
    };
  }

  // Any other unmatched top-level path
  return {
    kind: 'not_found',
    viewMode: 'landing',
    activeModule: 'overview',
    canonicalPath: normalizedPath,
    requestedPath: normalizedPath,
    redirectTo: null,
    inviteToken,
    invalidSegment: normalizedPath,
  };
}

/**
 * Extracts the corresponding ModuleId from a validated canonical workspace path.
 */
export function extractModuleFromCanonicalPath(path: string | null | undefined): ModuleId | null {
  const safe = sanitizeRedirectDestination(path);
  if (!safe) {
    return null;
  }
  if (safe === '/app') {
    return 'overview';
  }
  const segments = safe.split('/').filter(Boolean);
  if (segments.length === 2 && isValidModuleId(segments[1])) {
    return segments[1];
  }
  return null;
}

export interface AuthNavigationDecision {
  shouldReplaceUrl: boolean;
  targetUrl: string;
  nextRouteKind: RouteKind;
  nextViewMode: 'landing' | 'app';
  nextActiveModule: ModuleId;
}

/**
 * Computes deterministic route and URL synchronization after considering Firebase authentication state.
 * - While authInitializing is true, preserves the resolved route without premature redirect.
 * - When unauthenticated on a protected workspace route, redirects to `/login` preserving `redirect` and `invite`.
 * - When authenticated on `/login`, redirects to the preserved `redirect` destination (or `/app`) preserving `invite`.
 */
export function computeAuthNavigationDecision(params: {
  route: ResolvedAppRoute;
  authInitializing: boolean;
  isAuthenticated: boolean;
}): AuthNavigationDecision {
  const { route, authInitializing, isAuthenticated } = params;

  if (route.kind === 'not_found') {
    return {
      shouldReplaceUrl: false,
      targetUrl: buildUrlWithParams(route.canonicalPath, {
        inviteToken: route.inviteToken,
      }),
      nextRouteKind: 'not_found',
      nextViewMode: route.viewMode,
      nextActiveModule: route.activeModule,
    };
  }

  if (route.kind === 'landing') {
    return {
      shouldReplaceUrl: false,
      targetUrl: '/',
      nextRouteKind: 'landing',
      nextViewMode: 'landing',
      nextActiveModule: route.activeModule,
    };
  }

  // While Firebase onAuthStateChanged is still initializing, hold the requested route
  if (authInitializing) {
    return {
      shouldReplaceUrl: false,
      targetUrl: buildUrlWithParams(route.canonicalPath, {
        redirectTo: isAuthRouteKind(route.kind) ? route.redirectTo : null,
        inviteToken: route.inviteToken,
      }),
      nextRouteKind: route.kind,
      nextViewMode: 'app',
      nextActiveModule: route.activeModule,
    };
  }

  // Unauthenticated user on a protected workspace route -> redirect to /login
  if (!isAuthenticated && route.kind === 'workspace') {
    const redirectTarget =
      route.canonicalPath !== '/app' ? route.canonicalPath : route.requestedPath === '/dashboard' ? '/app' : null;
    const loginUrl = buildUrlWithParams('/login', {
      redirectTo: redirectTarget,
      inviteToken: route.inviteToken,
    });
    return {
      shouldReplaceUrl: true,
      targetUrl: loginUrl,
      nextRouteKind: 'login',
      nextViewMode: 'app',
      nextActiveModule: route.activeModule,
    };
  }

  // Authenticated user on /login, /register, or /forgot-password -> redirect to requested destination or /app
  if (isAuthenticated && isAuthRouteKind(route.kind)) {
    const destinationModule =
      extractModuleFromCanonicalPath(route.redirectTo) || route.activeModule || 'overview';
    const destinationPath = buildModulePath(destinationModule);
    const targetUrl = buildUrlWithParams(destinationPath, {
      inviteToken: route.inviteToken,
    });
    return {
      shouldReplaceUrl: true,
      targetUrl,
      nextRouteKind: 'workspace',
      nextViewMode: 'app',
      nextActiveModule: destinationModule,
    };
  }

  // Authenticated user on /dashboard or /app/overview or /?invite=... -> normalize URL to canonical /app or /app/:moduleId
  if (isAuthenticated && route.kind === 'workspace') {
    const targetUrl = buildUrlWithParams(route.canonicalPath, {
      inviteToken: route.inviteToken,
    });
    const needsNormalization = route.requestedPath !== route.canonicalPath;
    return {
      shouldReplaceUrl: needsNormalization,
      targetUrl,
      nextRouteKind: 'workspace',
      nextViewMode: 'app',
      nextActiveModule: route.activeModule,
    };
  }

  // Unauthenticated user already on /login, /register, or /forgot-password
  const authPath = isAuthRouteKind(route.kind) ? route.canonicalPath : '/login';
  const nextAuthKind: AuthRouteKind = isAuthRouteKind(route.kind) ? route.kind : 'login';
  const currentAuthUrl = buildUrlWithParams(authPath, {
    redirectTo: route.redirectTo,
    inviteToken: route.inviteToken,
  });
  return {
    shouldReplaceUrl: false,
    targetUrl: currentAuthUrl,
    nextRouteKind: nextAuthKind,
    nextViewMode: 'app',
    nextActiveModule: route.activeModule,
  };
}

/**
 * Safely updates browser History without creating duplicate consecutive entries.
 */
export function syncBrowserHistoryUrl(
  targetUrl: string,
  mode: 'push' | 'replace' = 'push',
  historyObj?: HistoryLike | null,
  locationObj?: LocationLike | null
): boolean {
  const hist =
    historyObj !== undefined
      ? historyObj
      : typeof window !== 'undefined'
        ? window.history
        : null;
  const loc =
    locationObj !== undefined
      ? locationObj
      : typeof window !== 'undefined'
        ? window.location
        : null;

  if (!hist || !loc) {
    return false;
  }

  const currentUrl = `${loc.pathname || '/'}${loc.search || ''}`;
  if (currentUrl === targetUrl) {
    return false;
  }

  if (mode === 'replace') {
    hist.replaceState({}, '', targetUrl);
  } else {
    hist.pushState({}, '', targetUrl);
  }
  return true;
}
