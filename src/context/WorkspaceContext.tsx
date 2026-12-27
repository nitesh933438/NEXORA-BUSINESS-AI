import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  onIdTokenChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  auth,
  googleAuthProvider,
  firebaseConfigValidation,
  ensureFirebaseBrowserPersistence,
  getFirebaseAuthOrThrow,
  FirebaseConfigValidationResult,
} from '../lib/firebase.ts';
import {
  classifyWorkspaceSyncFailure,
  evaluateInvitationAutoJoin,
  executeEmailRegistrationFlow,
  executeEmailSignInFlow,
  executeEmailVerificationRefreshFlow,
  executeGoogleSignInFlow,
  executeLogoutCleanupFlow,
  executePasswordResetFlow,
  extractErrorMessage,
  logSafeAuthDiagnostic,
  mapFirebaseAuthError,
} from '../lib/authHelpers.ts';
import {
  ModuleId,
  Organization,
  RoleType,
  WorkspaceBundle,
  WorkspaceMembership,
} from '../types/nexora.ts';
import {
  ThemePreference,
  ResolvedTheme,
  readStoredThemePreference,
  writeStoredThemePreference,
  resolveEffectiveTheme,
  getSystemPrefersDark,
  subscribeToSystemThemeChanges,
  normalizeThemePreference,
} from '../lib/theme.ts';
import {
  ApiErrorKind,
  executeApiRequest,
  isApiClientError,
} from '../lib/apiClient.ts';
import {
  RouteKind,
  ResolvedAppRoute,
  buildModulePath,
  buildUrlWithParams,
  computeAuthNavigationDecision,
  extractModuleFromCanonicalPath,
  isAuthRouteKind,
  isValidModuleId,
  resolveRouteFromLocation,
  syncBrowserHistoryUrl,
} from '../lib/router.ts';

interface UserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
}

export type WorkspaceSyncState =
  | 'auth_loading'
  | 'backend_unavailable'
  | 'api_misconfigured'
  | 'zero_organizations'
  | 'ready'
  | 'sync_error';

export interface WorkspaceSyncErrorDetails {
  kind: ApiErrorKind;
  code: string;
  statusCode: number;
  message: string;
  endpoint: string;
}

export interface WorkspaceContextValue {
  viewMode: 'landing' | 'app';
  setViewMode: (mode: 'landing' | 'app') => void;
  activeModule: ModuleId;
  setActiveModule: (mod: ModuleId) => void;
  routeKind?: RouteKind;
  requestedPath?: string;
  navigateToPath?: (path: string, options?: { replace?: boolean }) => void;
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemePreference) => void;
  toggleTheme: () => void;
  authInitializing: boolean;
  firebaseUser: FirebaseUser | null;
  userProfile: UserProfile | null;
  workspaces: WorkspaceMembership[];
  activeOrg: Organization | null;
  switchOrganization: (orgId: number) => void;
  actualRole: RoleType;
  effectiveRole: RoleType;
  devRoleSimulationEnabled: boolean;
  setSimulatedRole: (role: RoleType | null) => void;
  bundle: WorkspaceBundle | null;
  loading: boolean;
  error: string | null;
  syncState?: WorkspaceSyncState;
  syncErrorDetails?: WorkspaceSyncErrorDetails | null;
  sampleMode: boolean;
  setSampleMode: (val: boolean) => void;
  refreshWorkspace: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  enterWorkspaceSandbox: () => Promise<void>;
  logoutWorkspace: () => Promise<void>;
  createOrganization: (input: {
    name: string;
    industry: string;
    currency: string;
    timezone: string;
    tier?: string;
    businessAddress?: string;
    taxId?: string;
    contactEmail?: string;
    contactPhone?: string;
    startTrial?: boolean;
    idempotencyKey?: string;
  }) => Promise<void>;
  createRecord: (
    entityType: string,
    moduleKey: ModuleId,
    payload: Record<string, any>
  ) => Promise<void>;
  updateOrgSettings: (updates: {
    name?: string;
    industry?: string;
    currency?: string;
    timezone?: string;
    businessAddress?: string;
    taxId?: string;
    logoUrl?: string;
    defaultTaxRate?: string;
    allowNegativeStock?: boolean;
    costingMethod?: string;
  }) => Promise<void>;
  apiRequest: <T = any>(
    subPath: string,
    options?: {
      method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: Record<string, any>;
      skipRefresh?: boolean;
      signal?: AbortSignal;
    }
  ) => Promise<T>;
  joinWorkspaceWithToken: (token: string) => Promise<void>;
  formatCurrency: (amount: number | string) => string;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (fullName: string, email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  pendingInviteToken?: string | null;
  inviteVerificationRequired?: boolean;
  verificationEmailSent?: boolean;
  resendVerificationEmail?: () => Promise<void>;
  checkEmailVerificationAndAcceptInvite?: () => Promise<boolean>;
  firebaseConfigValidation?: FirebaseConfigValidationResult;
  clearAuthError?: () => void;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

const CURRENCY_LOCALES: Record<string, { locale: string; currency: string }> = {
  USD: { locale: 'en-US', currency: 'USD' },
  INR: { locale: 'en-IN', currency: 'INR' },
  EUR: { locale: 'de-DE', currency: 'EUR' },
  GBP: { locale: 'en-GB', currency: 'GBP' },
};

function readCurrentWindowRoute(): ResolvedAppRoute {
  if (typeof window === 'undefined') {
    return resolveRouteFromLocation('/', '');
  }
  return resolveRouteFromLocation(window.location.pathname, window.location.search);
}

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialRouteRef = useRef<ResolvedAppRoute>(readCurrentWindowRoute());
  const [routeKind, setRouteKind] = useState<RouteKind>(initialRouteRef.current.kind);
  const [requestedPath, setRequestedPath] = useState<string>(initialRouteRef.current.requestedPath);
  const [viewMode, setViewModeState] = useState<'landing' | 'app'>(
    initialRouteRef.current.viewMode
  );
  const [activeModule, setActiveModuleState] = useState<ModuleId>(
    initialRouteRef.current.activeModule
  );
  const [theme, setThemeState] = useState<ThemePreference>(() => readStoredThemePreference());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveEffectiveTheme(readStoredThemePreference(), getSystemPrefersDark())
  );
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceMembership[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<number | null>(null);
  const [devRoleSimulationEnabled, setDevRoleSimulationEnabled] = useState<boolean>(false);
  const [simulatedRole, setSimulatedRole] = useState<RoleType | null>(null);
  const [bundle, setBundle] = useState<WorkspaceBundle | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<WorkspaceSyncState>('auth_loading');
  const [syncErrorDetails, setSyncErrorDetails] = useState<WorkspaceSyncErrorDetails | null>(null);
  const [sampleMode, setSampleMode] = useState<boolean>(false);
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(
    initialRouteRef.current.inviteToken
  );
  const [inviteVerificationRequired, setInviteVerificationRequired] = useState<boolean>(false);
  const [verificationEmailSent, setVerificationEmailSent] = useState<boolean>(false);

  // Deduplication guards to prevent duplicate concurrent workspace initialization or invite requests
  const inFlightSyncKeyRef = useRef<string | null>(null);
  const inFlightSyncPromiseRef = useRef<Promise<void> | null>(null);
  const syncRequestCounterRef = useRef<number>(0);
  const registrationSyncHoldRef = useRef<boolean>(false);
  const attemptedInviteKeysRef = useRef<Set<string>>(new Set());

  const setViewMode = useCallback(
    (mode: 'landing' | 'app') => {
      setViewModeState(mode);
      if (mode === 'landing') {
        setRouteKind('landing');
        setRequestedPath('/');
        syncBrowserHistoryUrl('/', 'push');
      } else {
        const currentRoute = readCurrentWindowRoute();
        const isAuthenticated = Boolean(firebaseUser || auth?.currentUser);
        const preservedInvite = currentRoute.inviteToken || pendingInviteToken;
        if (!authInitializing && !isAuthenticated) {
          const targetLoginUrl = buildUrlWithParams('/login', {
            redirectTo:
              activeModule !== 'overview' ? buildModulePath(activeModule) : currentRoute.redirectTo,
            inviteToken: preservedInvite,
          });
          setRouteKind('login');
          setRequestedPath('/login');
          syncBrowserHistoryUrl(targetLoginUrl, 'push');
        } else {
          const targetWorkspaceUrl = buildUrlWithParams(buildModulePath(activeModule), {
            inviteToken: preservedInvite,
          });
          setRouteKind('workspace');
          setRequestedPath(buildModulePath(activeModule));
          syncBrowserHistoryUrl(targetWorkspaceUrl, 'push');
        }
      }
    },
    [firebaseUser, authInitializing, activeModule, pendingInviteToken]
  );

  const setActiveModule = useCallback(
    (mod: ModuleId) => {
      const safeMod: ModuleId = isValidModuleId(mod) ? mod : 'overview';
      setActiveModuleState(safeMod);
      setViewModeState('app');
      const currentRoute = readCurrentWindowRoute();
      const targetModulePath = buildModulePath(safeMod);
      const isAuthenticated = Boolean(firebaseUser || auth?.currentUser);
      const preservedInvite = currentRoute.inviteToken || pendingInviteToken;

      if (!authInitializing && !isAuthenticated) {
        const loginUrl = buildUrlWithParams('/login', {
          redirectTo: safeMod !== 'overview' ? targetModulePath : null,
          inviteToken: preservedInvite,
        });
        setRouteKind('login');
        setRequestedPath('/login');
        syncBrowserHistoryUrl(loginUrl, 'push');
      } else {
        const workspaceUrl = buildUrlWithParams(targetModulePath, {
          inviteToken: preservedInvite,
        });
        setRouteKind('workspace');
        setRequestedPath(targetModulePath);
        syncBrowserHistoryUrl(workspaceUrl, 'push');
      }
    },
    [firebaseUser, authInitializing, pendingInviteToken]
  );

  const navigateToPath = useCallback(
    (path: string, options?: { replace?: boolean }) => {
      const searchPart = path.includes('?') ? path.slice(path.indexOf('?')) : '';
      const resolved = resolveRouteFromLocation(path, searchPart);
      if (resolved.inviteToken) {
        setPendingInviteToken(resolved.inviteToken);
      }
      const decision = computeAuthNavigationDecision({
        route: resolved,
        authInitializing,
        isAuthenticated: Boolean(firebaseUser || auth?.currentUser),
      });
      setRouteKind(decision.nextRouteKind);
      setViewModeState(decision.nextViewMode);
      setActiveModuleState(decision.nextActiveModule);
      setRequestedPath(resolved.requestedPath);
      syncBrowserHistoryUrl(
        decision.targetUrl,
        options?.replace || decision.shouldReplaceUrl ? 'replace' : 'push'
      );
    },
    [authInitializing, firebaseUser]
  );

  // Synchronize route state with Firebase auth resolution and normalize protected/login routes
  useEffect(() => {
    const currentRoute = readCurrentWindowRoute();
    if (currentRoute.inviteToken) {
      setPendingInviteToken(currentRoute.inviteToken);
    }
    const decision = computeAuthNavigationDecision({
      route: currentRoute,
      authInitializing,
      isAuthenticated: Boolean(firebaseUser),
    });

    setRouteKind(decision.nextRouteKind);
    setViewModeState(decision.nextViewMode);
    setActiveModuleState(decision.nextActiveModule);
    setRequestedPath(currentRoute.requestedPath);

    if (decision.shouldReplaceUrl) {
      syncBrowserHistoryUrl(decision.targetUrl, 'replace');
    }
  }, [authInitializing, firebaseUser]);

  // Synchronize browser Back / Forward navigation via popstate
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const poppedRoute = readCurrentWindowRoute();
      if (poppedRoute.inviteToken) {
        setPendingInviteToken(poppedRoute.inviteToken);
      }
      const decision = computeAuthNavigationDecision({
        route: poppedRoute,
        authInitializing,
        isAuthenticated: Boolean(firebaseUser || auth?.currentUser),
      });
      setRouteKind(decision.nextRouteKind);
      setViewModeState(decision.nextViewMode);
      setActiveModuleState(decision.nextActiveModule);
      setRequestedPath(poppedRoute.requestedPath);

      if (decision.shouldReplaceUrl) {
        syncBrowserHistoryUrl(decision.targetUrl, 'replace');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [authInitializing, firebaseUser]);

  const setTheme = useCallback(
    (
      newThemeOrUpdater:
        | ThemePreference
        | ((prev: ThemePreference) => ThemePreference)
    ) => {
      setThemeState((prev) => {
        const nextPref = normalizeThemePreference(
          typeof newThemeOrUpdater === 'function' ? newThemeOrUpdater(prev) : newThemeOrUpdater
        );
        writeStoredThemePreference(nextPref);
        return nextPref;
      });
    },
    []
  );

  // Sync theme with <html> element and system preference without overwriting saved 'system' preference
  useEffect(() => {
    return subscribeToSystemThemeChanges({
      preference: theme,
      onResolvedChange: (nextResolved) => {
        setResolvedTheme(nextResolved);
      },
    });
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      if (prev === 'light') return 'dark';
      if (prev === 'dark') return 'system';
      return 'light';
    });
  }, [setTheme]);

  // Listen to Firebase Auth & ID token changes (storing verified ID token strictly in memory)
  useEffect(() => {
    if (!auth || !firebaseConfigValidation.isValid) {
      setFirebaseUser(null);
      setIdToken(null);
      setAuthInitializing(false);
      return;
    }

    const activeAuth = auth;
    let active = true;

    void ensureFirebaseBrowserPersistence(activeAuth);

    // Complete any pending Google OAuth redirect sign-in cleanly (e.g. after popup-blocked fallback)
    void getRedirectResult(activeAuth)
      .then(async (redirectResult) => {
        if (!active || !redirectResult?.user) return;
        const token = await redirectResult.user.getIdToken();
        if (!active) return;
        setFirebaseUser(redirectResult.user);
        setIdToken(token);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const hostname = typeof window !== 'undefined' ? window.location.hostname : undefined;
        logSafeAuthDiagnostic('google_redirect_result', err, hostname);
        setError(
          mapFirebaseAuthError(err, {
            hostname,
            projectId: firebaseConfigValidation.projectId,
          })
        );
      });

    const unsubscribe = onIdTokenChanged(activeAuth, async (user) => {
      if (!active) return;
      setFirebaseUser(user);
      if (user) {
        try {
          const token = await user.getIdToken();
          if (active) setIdToken(token);
        } catch (err: unknown) {
          logSafeAuthDiagnostic('id_token_fetch', err);
          if (active) setIdToken(null);
        }
      } else {
        setIdToken(null);
        setUserProfile(null);
        setWorkspaces([]);
        setBundle(null);
        setSyncErrorDetails(null);
        setSyncState('auth_loading');
      }
      if (active) setAuthInitializing(false);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const resolveAuthToken = useCallback(
    async (forceRefresh = false): Promise<string | null> => {
      const activeUser = firebaseUser || auth?.currentUser || null;
      if (!activeUser) {
        throw new Error(
          'Authentication required: Please sign in to access workspace data.'
        );
      }
      const freshToken = await activeUser.getIdToken(Boolean(forceRefresh));
      setIdToken(freshToken);
      return freshToken;
    },
    [firebaseUser]
  );

  const clearAuthError = useCallback(() => {
    setError(null);
  }, []);

  const loadSessionAndBundle = useCallback(
    async (targetOrgId?: number, options?: { force?: boolean }) => {
      const activeUser = firebaseUser || auth?.currentUser || null;
      if (!activeUser && !idToken) {
        return;
      }

      const desiredOrgKey = targetOrgId ?? activeOrgId ?? 'initial';
      const syncKey = `${activeUser?.uid || 'token'}:${desiredOrgKey}:${simulatedRole || 'actual'}`;

      if (!options?.force && inFlightSyncKeyRef.current === syncKey && inFlightSyncPromiseRef.current) {
        return inFlightSyncPromiseRef.current;
      }

      const currentSeq = ++syncRequestCounterRef.current;

      const runSync = async () => {
        setLoading(true);
        setError(null);
        setSyncErrorDetails(null);
        if (!userProfile && !bundle) {
          setSyncState('auth_loading');
        }

        try {
          const meData = await executeApiRequest<{
            user: UserProfile;
            devRoleSimulationEnabled?: boolean;
            workspaces?: WorkspaceMembership[];
          }>('/api/me', {
            method: 'GET',
            getAuthToken: resolveAuthToken,
            devSimulatedRole:
              devRoleSimulationEnabled && simulatedRole ? simulatedRole : null,
          });

          if (currentSeq !== syncRequestCounterRef.current) return;

          const nextWorkspaces = Array.isArray(meData.workspaces) ? meData.workspaces : [];
          setUserProfile(meData.user);
          setDevRoleSimulationEnabled(Boolean(meData.devRoleSimulationEnabled));
          setWorkspaces(nextWorkspaces);

          if (nextWorkspaces.length === 0) {
            setActiveOrgId(null);
            setBundle(null);
            setSyncState('zero_organizations');
            return;
          }

          const chosenOrgId =
            targetOrgId ||
            (activeOrgId && nextWorkspaces.some((w) => w.organization?.id === activeOrgId)
              ? activeOrgId
              : nextWorkspaces[0]?.organization?.id);

          if (chosenOrgId) {
            setActiveOrgId(chosenOrgId);
            const bundleData = await executeApiRequest<WorkspaceBundle>(
              `/api/organizations/${chosenOrgId}/bundle`,
              {
                method: 'GET',
                getAuthToken: resolveAuthToken,
                devSimulatedRole:
                  Boolean(meData.devRoleSimulationEnabled) && simulatedRole
                    ? simulatedRole
                    : null,
              }
            );

            if (currentSeq !== syncRequestCounterRef.current) return;

            setBundle(bundleData);
            setSyncState('ready');
          } else {
            setBundle(null);
            setSyncState('zero_organizations');
          }
        } catch (err: unknown) {
          if (currentSeq !== syncRequestCounterRef.current) return;
          logSafeAuthDiagnostic('workspace_sync', err);
          const classified = classifyWorkspaceSyncFailure(err);

          if (classified.shouldForceSignOut && auth) {
            try {
              await signOut(auth);
            } catch (signOutErr: unknown) {
              logSafeAuthDiagnostic('force_signout_after_admin_policy', signOutErr);
            }
            setIdToken(null);
            setUserProfile(null);
            setWorkspaces([]);
            setBundle(null);
            setSyncErrorDetails(null);
            setError(classified.message);
            setRouteKind('login');
            setRequestedPath('/login');
            syncBrowserHistoryUrl('/login', 'replace');
            return;
          }

          setError(classified.message);
          setSyncErrorDetails({
            kind: isApiClientError(err) ? err.kind : 'unknown_error',
            code: classified.code,
            statusCode: classified.statusCode,
            message: classified.message,
            endpoint: classified.endpoint,
          });
          setSyncState(classified.syncState);
        } finally {
          if (currentSeq === syncRequestCounterRef.current) {
            setLoading(false);
          }
          if (inFlightSyncKeyRef.current === syncKey) {
            inFlightSyncKeyRef.current = null;
            inFlightSyncPromiseRef.current = null;
          }
        }
      };

      const promise = runSync();
      inFlightSyncKeyRef.current = syncKey;
      inFlightSyncPromiseRef.current = promise;
      return promise;
    },
    [
      firebaseUser,
      idToken,
      activeOrgId,
      simulatedRole,
      devRoleSimulationEnabled,
      resolveAuthToken,
      userProfile,
      bundle,
    ]
  );

  useEffect(() => {
    if (viewMode === 'app' && firebaseUser && !registrationSyncHoldRef.current) {
      loadSessionAndBundle(activeOrgId || undefined);
    }
  }, [viewMode, firebaseUser, activeOrgId, simulatedRole]);

  const refreshWorkspace = useCallback(async () => {
    await loadSessionAndBundle(activeOrgId || undefined, { force: true });
  }, [loadSessionAndBundle, activeOrgId]);

  const completePostAuthNavigation = useCallback(
    async (user: FirebaseUser, explicitToken?: string) => {
      const currentRoute = readCurrentWindowRoute();
      const targetModule =
        extractModuleFromCanonicalPath(currentRoute.redirectTo) || activeModule || 'overview';
      const preservedInvite = currentRoute.inviteToken || pendingInviteToken;
      if (preservedInvite) {
        setPendingInviteToken(preservedInvite);
      }

      const token = explicitToken ?? (await user.getIdToken());
      setIdToken(token);
      setActiveModuleState(targetModule);
      setViewModeState('app');
      setRouteKind('workspace');

      const modulePath = buildModulePath(targetModule);
      const targetUrl = buildUrlWithParams(modulePath, {
        inviteToken: preservedInvite,
      });
      setRequestedPath(modulePath);
      syncBrowserHistoryUrl(targetUrl, 'replace');
    },
    [activeModule, pendingInviteToken]
  );

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    setSyncErrorDetails(null);
    const currentRoute = readCurrentWindowRoute();
    const targetModule =
      extractModuleFromCanonicalPath(currentRoute.redirectTo) || activeModule || 'overview';
    const preservedInvite = currentRoute.inviteToken || pendingInviteToken;
    const hostname = typeof window !== 'undefined' ? window.location.hostname : undefined;
    try {
      const flowResult = await executeGoogleSignInFlow({
        isConfigValid: firebaseConfigValidation.isValid && Boolean(auth),
        configErrorMessage: firebaseConfigValidation.summary,
        fallbackToRedirectOnPopupBlocked: true,
        signInWithPopupFn: async () => {
          const activeAuth = getFirebaseAuthOrThrow();
          await ensureFirebaseBrowserPersistence(activeAuth);
          return signInWithPopup(activeAuth, googleAuthProvider);
        },
        signInWithRedirectFn: async () => {
          const activeAuth = getFirebaseAuthOrThrow();
          await ensureFirebaseBrowserPersistence(activeAuth);
          await signInWithRedirect(activeAuth, googleAuthProvider);
        },
      });

      if (flowResult.status === 'authenticated') {
        await completePostAuthNavigation(flowResult.user as FirebaseUser, flowResult.idToken);
      }
    } catch (err: unknown) {
      logSafeAuthDiagnostic('google_sign_in', err, hostname);
      const friendlyMessage = mapFirebaseAuthError(err, {
        hostname,
        projectId: firebaseConfigValidation.projectId,
      });
      setError(friendlyMessage);
      setViewModeState('app');
      const authPath = isAuthRouteKind(currentRoute.kind) ? currentRoute.canonicalPath : '/login';
      const nextAuthKind = isAuthRouteKind(currentRoute.kind) ? currentRoute.kind : 'login';
      setRouteKind(nextAuthKind);
      const loginUrl = buildUrlWithParams(authPath, {
        redirectTo:
          targetModule !== 'overview' ? buildModulePath(targetModule) : currentRoute.redirectTo,
        inviteToken: preservedInvite,
      });
      setRequestedPath(authPath);
      syncBrowserHistoryUrl(loginUrl, isAuthRouteKind(currentRoute.kind) ? 'replace' : 'push');
      throw err;
    }
  }, [activeModule, pendingInviteToken, completePostAuthNavigation]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      setError(null);
      setSyncErrorDetails(null);
      try {
        const flowResult = await executeEmailSignInFlow({
          email,
          password,
          isConfigValid: firebaseConfigValidation.isValid && Boolean(auth),
          configErrorMessage: firebaseConfigValidation.summary,
          signInWithEmailAndPasswordFn: async (cleanEmail, rawPassword) => {
            const activeAuth = getFirebaseAuthOrThrow();
            await ensureFirebaseBrowserPersistence(activeAuth);
            return signInWithEmailAndPassword(activeAuth, cleanEmail, rawPassword);
          },
        });
        await completePostAuthNavigation(flowResult.user as FirebaseUser, flowResult.idToken);
      } catch (err: unknown) {
        logSafeAuthDiagnostic('email_sign_in', err);
        throw err;
      }
    },
    [completePostAuthNavigation]
  );

  const registerWithEmail = useCallback(
    async (fullName: string, email: string, password: string) => {
      setError(null);
      setSyncErrorDetails(null);
      registrationSyncHoldRef.current = true;
      try {
        let createdUser: FirebaseUser | null = null;
        const flowResult = await executeEmailRegistrationFlow({
          fullName,
          email,
          password,
          isConfigValid: firebaseConfigValidation.isValid && Boolean(auth),
          configErrorMessage: firebaseConfigValidation.summary,
          createUser: async (cleanEmail, rawPassword) => {
            const activeAuth = getFirebaseAuthOrThrow();
            await ensureFirebaseBrowserPersistence(activeAuth);
            const cred = await createUserWithEmailAndPassword(activeAuth, cleanEmail, rawPassword);
            createdUser = cred.user;
            return cred;
          },
          updateUserProfile: async (_u, profile) => {
            if (createdUser) {
              await updateProfile(createdUser, profile);
            }
          },
          sendVerificationEmail: async () => {
            if (createdUser) {
              await sendEmailVerification(createdUser);
            }
          },
        });
        setVerificationEmailSent(flowResult.verificationEmailSent);
        if (createdUser) {
          await completePostAuthNavigation(createdUser, flowResult.idToken);
        }
        registrationSyncHoldRef.current = false;
        await loadSessionAndBundle(undefined, { force: true });
      } catch (err: unknown) {
        registrationSyncHoldRef.current = false;
        logSafeAuthDiagnostic('email_registration', err);
        throw err;
      }
    },
    [completePostAuthNavigation, loadSessionAndBundle]
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    setError(null);
    setSyncErrorDetails(null);
    const outcome = await executePasswordResetFlow({
      email,
      isConfigValid: firebaseConfigValidation.isValid && Boolean(auth),
      configErrorMessage: firebaseConfigValidation.summary,
      sendPasswordResetEmailFn: async (cleanEmail) => {
        const activeAuth = getFirebaseAuthOrThrow();
        await sendPasswordResetEmail(activeAuth, cleanEmail);
      },
    });
    if (!outcome.ok) {
      logSafeAuthDiagnostic('password_reset', outcome.error);
      throw new Error(outcome.error);
    }
  }, []);

  const enterWorkspaceSandbox = useCallback(async () => {
    setError(null);
    setSyncErrorDetails(null);
    const currentRoute = readCurrentWindowRoute();
    const preservedInvite = currentRoute.inviteToken || pendingInviteToken;
    const targetModule =
      extractModuleFromCanonicalPath(currentRoute.redirectTo) || activeModule || 'overview';
    const isAuthenticated = Boolean(firebaseUser || auth?.currentUser);

    if (!authInitializing && !isAuthenticated) {
      const authPath = isAuthRouteKind(currentRoute.kind) ? currentRoute.canonicalPath : '/login';
      const nextAuthKind = isAuthRouteKind(currentRoute.kind) ? currentRoute.kind : 'login';
      const redirectTarget =
        currentRoute.redirectTo ||
        (targetModule !== 'overview' ? buildModulePath(targetModule) : null);
      const loginUrl = buildUrlWithParams(authPath, {
        redirectTo: redirectTarget,
        inviteToken: preservedInvite,
      });
      setViewModeState('app');
      setRouteKind(nextAuthKind);
      setRequestedPath(authPath);
      syncBrowserHistoryUrl(loginUrl, isAuthRouteKind(currentRoute.kind) ? 'replace' : 'push');
      return;
    }

    const modulePath = buildModulePath(targetModule);
    setViewModeState('app');
    setRouteKind('workspace');
    const targetUrl = buildUrlWithParams(modulePath, {
      inviteToken: preservedInvite,
    });
    setRequestedPath(modulePath);
    syncBrowserHistoryUrl(targetUrl, 'push');
  }, [activeModule, authInitializing, firebaseUser, pendingInviteToken]);

  const logoutWorkspace = useCallback(async () => {
    const { signOutError } = await executeLogoutCleanupFlow({
      activeUser: firebaseUser || auth?.currentUser || null,
      signOutFn: async () => {
        if (auth) {
          await signOut(auth);
        }
      },
      clearClientSession: () => {
        registrationSyncHoldRef.current = false;
        attemptedInviteKeysRef.current.clear();
        setFirebaseUser(null);
        setIdToken(null);
        setUserProfile(null);
        setWorkspaces([]);
        setBundle(null);
        setSimulatedRole(null);
        setActiveOrgId(null);
        setActiveModuleState('overview');
        setError(null);
        setSyncErrorDetails(null);
        setSyncState('auth_loading');
        setPendingInviteToken(null);
        setInviteVerificationRequired(false);
        setVerificationEmailSent(false);
        setRouteKind('landing');
        setRequestedPath('/');
        setViewModeState('landing');
        syncBrowserHistoryUrl('/', 'push');
      },
    });
    if (signOutError) {
      logSafeAuthDiagnostic('logout', signOutError);
    }
  }, [firebaseUser]);

  const switchOrganization = useCallback((orgId: number) => {
    setSimulatedRole(null);
    setActiveOrgId(orgId);
  }, []);

  const createOrganization = useCallback(
    async (input: {
      name: string;
      industry: string;
      currency: string;
      timezone: string;
      tier?: string;
      businessAddress?: string;
      taxId?: string;
      contactEmail?: string;
      contactPhone?: string;
      startTrial?: boolean;
      idempotencyKey?: string;
    }) => {
      const { idempotencyKey, ...payload } = input;
      const data = await executeApiRequest<{ organization: Organization }>('/api/organizations', {
        method: 'POST',
        body: payload,
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
        getAuthToken: resolveAuthToken,
        devSimulatedRole:
          devRoleSimulationEnabled && simulatedRole ? simulatedRole : null,
      });
      const newOrgId = data.organization.id;
      setActiveOrgId(newOrgId);
      setActiveModule('overview');
      await loadSessionAndBundle(newOrgId, { force: true });
    },
    [resolveAuthToken, devRoleSimulationEnabled, simulatedRole, loadSessionAndBundle, setActiveModule]
  );

  const createRecord = useCallback(
    async (entityType: string, moduleKey: ModuleId, payload: Record<string, any>) => {
      if (!activeOrgId) throw new Error('No active organization selected');
      await executeApiRequest(`/api/organizations/${activeOrgId}/records`, {
        method: 'POST',
        body: { entityType, moduleKey, payload },
        getAuthToken: resolveAuthToken,
        devSimulatedRole:
          devRoleSimulationEnabled && simulatedRole ? simulatedRole : null,
      });
      await loadSessionAndBundle(activeOrgId, { force: true });
    },
    [activeOrgId, resolveAuthToken, devRoleSimulationEnabled, simulatedRole, loadSessionAndBundle]
  );

  const updateOrgSettings = useCallback(
    async (updates: {
      name?: string;
      industry?: string;
      currency?: string;
      timezone?: string;
      businessAddress?: string;
      taxId?: string;
      logoUrl?: string;
      defaultTaxRate?: string;
      allowNegativeStock?: boolean;
      costingMethod?: string;
    }) => {
      if (!activeOrgId) throw new Error('No active organization selected');
      await executeApiRequest(`/api/organizations/${activeOrgId}/settings`, {
        method: 'PATCH',
        body: updates,
        getAuthToken: resolveAuthToken,
        devSimulatedRole:
          devRoleSimulationEnabled && simulatedRole ? simulatedRole : null,
      });
      await loadSessionAndBundle(activeOrgId, { force: true });
    },
    [activeOrgId, resolveAuthToken, devRoleSimulationEnabled, simulatedRole, loadSessionAndBundle]
  );

  const apiRequest = useCallback(
    async <T = any>(
      subPath: string,
      options?: {
        method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
        body?: Record<string, any>;
        skipRefresh?: boolean;
        signal?: AbortSignal;
      }
    ): Promise<T> => {
      const method = options?.method || 'GET';
      const data = await executeApiRequest<T>(subPath, {
        method,
        body: options?.body,
        activeOrgId,
        signal: options?.signal,
        getAuthToken: resolveAuthToken,
        devSimulatedRole:
          devRoleSimulationEnabled && simulatedRole ? simulatedRole : null,
      });

      if (!options?.skipRefresh && method !== 'GET' && activeOrgId) {
        await loadSessionAndBundle(activeOrgId, { force: true });
      }
      return data;
    },
    [activeOrgId, resolveAuthToken, devRoleSimulationEnabled, simulatedRole, loadSessionAndBundle]
  );

  const joinWorkspaceWithToken = useCallback(
    async (token: string) => {
      const activeUser = firebaseUser || auth?.currentUser || null;
      if (!activeUser) {
        throw new Error('Authentication required: Please sign in to accept this workspace invitation.');
      }
      if (activeUser.emailVerified !== true) {
        setPendingInviteToken(token);
        setInviteVerificationRequired(true);
        throw new Error(
          'Please verify your email address before accepting this workspace invitation.'
        );
      }

      const data = await executeApiRequest<{ organizationId: number }>(
        '/api/invitations/accept',
        {
          method: 'POST',
          body: { token },
          getAuthToken: resolveAuthToken,
          devSimulatedRole:
            devRoleSimulationEnabled && simulatedRole ? simulatedRole : null,
        }
      );
      setPendingInviteToken(null);
      setInviteVerificationRequired(false);
      setActiveOrgId(data.organizationId);
      await loadSessionAndBundle(data.organizationId, { force: true });
      // Clear invite query parameter only after successful acceptance
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.toString());
      }
    },
    [firebaseUser, resolveAuthToken, devRoleSimulationEnabled, simulatedRole, loadSessionAndBundle]
  );

  const resendVerificationEmail = useCallback(async () => {
    const activeUser = firebaseUser || auth?.currentUser || null;
    if (!activeUser) {
      throw new Error('Authentication required: Please sign in first.');
    }
    await sendEmailVerification(activeUser);
    setVerificationEmailSent(true);
  }, [firebaseUser]);

  const checkEmailVerificationAndAcceptInvite = useCallback(async (): Promise<boolean> => {
    const activeUser = firebaseUser || auth?.currentUser || null;
    if (!activeUser) {
      return false;
    }

    const { verified, idToken: refreshedToken } =
      await executeEmailVerificationRefreshFlow(activeUser);
    if (!verified) {
      setInviteVerificationRequired(Boolean(pendingInviteToken));
      return false;
    }

    if (refreshedToken) {
      setIdToken(refreshedToken);
    }
    setFirebaseUser(auth?.currentUser ?? activeUser);
    setInviteVerificationRequired(false);
    setError(null);

    const tokenToAccept =
      pendingInviteToken ||
      (typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('invite')?.trim() || null
        : null);

    if (tokenToAccept) {
      const attemptKey = `${activeUser.uid}:${tokenToAccept}`;
      attemptedInviteKeysRef.current.add(attemptKey);
      await joinWorkspaceWithToken(tokenToAccept);
    }

    return true;
  }, [firebaseUser, pendingInviteToken, joinWorkspaceWithToken]);

  // Auto-join if invite token is present, gating on emailVerified and deduplicating attempts
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlToken = new URLSearchParams(window.location.search).get('invite')?.trim() || null;
    const activeToken = urlToken || pendingInviteToken;
    if (urlToken && urlToken !== pendingInviteToken) {
      setPendingInviteToken(urlToken);
    }

    const decision = evaluateInvitationAutoJoin({
      inviteToken: activeToken,
      user: firebaseUser,
      viewMode,
      attemptedKeys: attemptedInviteKeysRef.current,
    });

    if (decision.action === 'require_verification') {
      setInviteVerificationRequired(true);
      return;
    }

    if (decision.action === 'attempt_accept' && activeToken && decision.attemptKey) {
      setInviteVerificationRequired(false);
      attemptedInviteKeysRef.current.add(decision.attemptKey);
      joinWorkspaceWithToken(activeToken).catch((err: unknown) => {
        console.error('Auto-join failed:', err);
        setError(`Invitation Error: ${extractErrorMessage(err) || 'Unable to accept invitation.'}`);
      });
    }
  }, [firebaseUser, viewMode, pendingInviteToken, joinWorkspaceWithToken]);

  const activeMembership =
    workspaces.find((w) => w.organization.id === activeOrgId) || workspaces[0] || null;

  const activeOrg = bundle?.organization || activeMembership?.organization || null;

  const bundleActualRole =
    bundle && 'actualRole' in bundle && typeof (bundle as { actualRole?: unknown }).actualRole === 'string'
      ? ((bundle as { actualRole?: RoleType }).actualRole ?? null)
      : null;

  const actualRole: RoleType =
    bundleActualRole || activeMembership?.role || 'employee';

  const effectiveRole: RoleType = bundle?.effectiveRole || actualRole;

  const formatCurrency = useCallback(
    (amount: number | string) => {
      const num = typeof amount === 'string' ? parseFloat(amount) || 0 : amount || 0;
      const currCode = activeOrg?.currency || 'USD';
      const cfg = CURRENCY_LOCALES[currCode] || CURRENCY_LOCALES.USD;
      return new Intl.NumberFormat(cfg.locale, {
        style: 'currency',
        currency: cfg.currency,
        maximumFractionDigits: 2,
      }).format(num);
    },
    [activeOrg?.currency]
  );

  return (
    <WorkspaceContext.Provider
      value={{
        viewMode,
        setViewMode,
        activeModule,
        setActiveModule,
        routeKind,
        requestedPath,
        navigateToPath,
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
        error,
        syncState,
        syncErrorDetails,
        sampleMode,
        setSampleMode,
        refreshWorkspace,
        signInWithGoogle,
        enterWorkspaceSandbox,
        logoutWorkspace,
        createOrganization,
        createRecord,
        updateOrgSettings,
        apiRequest,
        joinWorkspaceWithToken,
        formatCurrency,
        signInWithEmail,
        registerWithEmail,
        sendPasswordReset,
        pendingInviteToken,
        inviteVerificationRequired,
        verificationEmailSent,
        resendVerificationEmail,
        checkEmailVerificationAndAcceptInvite,
        firebaseConfigValidation,
        clearAuthError,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
};

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}
