import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User as FirebaseUser } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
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

interface UserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
}

export interface WorkspaceContextValue {
  viewMode: 'landing' | 'app';
  setViewMode: (mode: 'landing' | 'app') => void;
  activeModule: ModuleId;
  setActiveModule: (mod: ModuleId) => void;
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
    tier: string;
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
    }
  ) => Promise<T>;
  joinWorkspaceWithToken: (token: string) => Promise<void>;
  formatCurrency: (amount: number | string) => string;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

const CURRENCY_LOCALES: Record<string, { locale: string; currency: string }> = {
  USD: { locale: 'en-US', currency: 'USD' },
  INR: { locale: 'en-IN', currency: 'INR' },
  EUR: { locale: 'de-DE', currency: 'EUR' },
  GBP: { locale: 'en-GB', currency: 'GBP' },
};

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [viewMode, setViewMode] = useState<'landing' | 'app'>('landing');
  const [activeModule, setActiveModule] = useState<ModuleId>('overview');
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
  const [sampleMode, setSampleMode] = useState<boolean>(false);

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

  // Listen to Firebase Auth state changes (storing verified ID token strictly in memory)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          const token = await user.getIdToken();
          setIdToken(token);
        } catch (err) {
          console.error('Failed to retrieve Firebase ID token:', err);
          setIdToken(null);
        }
      } else {
        setIdToken(null);
        setUserProfile(null);
        setWorkspaces([]);
        setBundle(null);
      }
      setAuthInitializing(false);
    });
    return () => unsubscribe();
  }, []);

  const fetchAuthHeaders = useCallback(async () => {
    if (!firebaseUser) {
      throw new Error('Authentication required: Please sign in with Google to access workspace data.');
    }
    const freshToken = await firebaseUser.getIdToken();
    setIdToken(freshToken);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freshToken}`,
    };

    if (devRoleSimulationEnabled && simulatedRole) {
      headers['X-Nexora-Dev-Role-Simulation'] = simulatedRole;
    }

    return headers;
  }, [firebaseUser, devRoleSimulationEnabled, simulatedRole]);

  const loadSessionAndBundle = useCallback(
    async (targetOrgId?: number) => {
      if (!firebaseUser && !idToken) {
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const headers = await fetchAuthHeaders();
        const meRes = await fetch('/api/me', { headers });
        if (!meRes.ok) {
          const errData = await meRes.json().catch(() => ({}));
          throw new Error(errData.error || 'Failed to load authenticated workspace session');
        }
        const meData = await meRes.json();
        setUserProfile(meData.user);
        setDevRoleSimulationEnabled(Boolean(meData.devRoleSimulationEnabled));
        setWorkspaces(meData.workspaces || []);

        const chosenOrgId =
          targetOrgId ||
          activeOrgId ||
          (meData.workspaces && meData.workspaces[0]?.organization?.id);

        if (chosenOrgId) {
          setActiveOrgId(chosenOrgId);
          const bundleRes = await fetch(`/api/organizations/${chosenOrgId}/bundle`, {
            headers,
          });
          if (!bundleRes.ok) {
            const errData = await bundleRes.json().catch(() => ({}));
            throw new Error(errData.error || 'Failed to load organization data');
          }
          const bundleData = await bundleRes.json();
          setBundle(bundleData);
        }
      } catch (err: any) {
        console.error('Workspace load error:', err);
        setError(err.message || 'Unable to load workspace data.');
      } finally {
        setLoading(false);
      }
    },
    [firebaseUser, idToken, fetchAuthHeaders, activeOrgId]
  );

  useEffect(() => {
    if (viewMode === 'app' && firebaseUser) {
      loadSessionAndBundle(activeOrgId || undefined);
    }
  }, [viewMode, firebaseUser, activeOrgId, simulatedRole]);

  const refreshWorkspace = useCallback(async () => {
    await loadSessionAndBundle(activeOrgId || undefined);
  }, [loadSessionAndBundle, activeOrgId]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const token = await result.user.getIdToken();
      setIdToken(token);
      setViewMode('app');
    } catch (err: any) {
      console.error('Google Sign-In error:', err);
      setError(
        err.message ||
          'Google Sign-In could not be completed. Please ensure popups are allowed for this window.'
      );
      setViewMode('app');
    }
  }, []);

  const enterWorkspaceSandbox = useCallback(async () => {
    setViewMode('app');
    if (!auth.currentUser) {
      try {
        const result = await signInWithPopup(auth, googleAuthProvider);
        const token = await result.user.getIdToken();
        setIdToken(token);
      } catch {
        // User remains on the authenticated sign-in gate inside AppShell until signed in
      }
    }
  }, []);

  const logoutWorkspace = useCallback(async () => {
    try {
      if (firebaseUser) {
        await signOut(auth);
      }
    } catch (err) {
      console.error('Sign out error:', err);
    }
    setSimulatedRole(null);
    setViewMode('landing');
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
      tier: string;
    }) => {
      const headers = await fetchAuthHeaders();
      const res = await fetch('/api/organizations', {
        method: 'POST',
        headers,
        body: JSON.stringify(input),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create organization');
      }
      const newOrgId = data.organization.id;
      setActiveOrgId(newOrgId);
      await loadSessionAndBundle(newOrgId);
    },
    [fetchAuthHeaders, loadSessionAndBundle]
  );

  const createRecord = useCallback(
    async (entityType: string, moduleKey: ModuleId, payload: Record<string, any>) => {
      if (!activeOrgId) throw new Error('No active organization selected');
      const headers = await fetchAuthHeaders();
      const res = await fetch(`/api/organizations/${activeOrgId}/records`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ entityType, moduleKey, payload }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create record');
      }
      await loadSessionAndBundle(activeOrgId);
    },
    [activeOrgId, fetchAuthHeaders, loadSessionAndBundle]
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
      const headers = await fetchAuthHeaders();
      const res = await fetch(`/api/organizations/${activeOrgId}/settings`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update organization settings');
      }
      await loadSessionAndBundle(activeOrgId);
    },
    [activeOrgId, fetchAuthHeaders, loadSessionAndBundle]
  );

  const apiRequest = useCallback(
    async <T = any>(
      subPath: string,
      options?: {
        method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
        body?: Record<string, any>;
        skipRefresh?: boolean;
      }
    ): Promise<T> => {
      const headers = await fetchAuthHeaders();
      const method = options?.method || 'GET';
      const cleanPath = subPath.startsWith('/') ? subPath : `/${subPath}`;
      let targetUrl: string;
      if (cleanPath.startsWith('/api/')) {
        targetUrl = cleanPath;
      } else if (cleanPath.startsWith('/organizations/') || cleanPath.startsWith('/workspaces/')) {
        targetUrl = `/api${cleanPath}`;
      } else {
        if (!activeOrgId) throw new Error('No active organization selected');
        targetUrl = `/api/organizations/${activeOrgId}${cleanPath}`;
      }

      const res = await fetch(targetUrl, {
        method,
        headers,
        ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Request failed with status ${res.status}`);
      }
      if (!options?.skipRefresh && method !== 'GET' && activeOrgId) {
        await loadSessionAndBundle(activeOrgId);
      }
      return data as T;
    },
    [activeOrgId, fetchAuthHeaders, loadSessionAndBundle]
  );

  const joinWorkspaceWithToken = useCallback(
    async (token: string) => {
      const headers = await fetchAuthHeaders();
      const res = await fetch('/api/invitations/accept', {
        method: 'POST',
        headers,
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to join workspace');
      }
      setActiveOrgId(data.organizationId);
      await loadSessionAndBundle(data.organizationId);
      // Clear URL params
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.toString());
    },
    [fetchAuthHeaders, loadSessionAndBundle]
  );

  // Auto-join if token in URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('invite');
    if (token && firebaseUser && viewMode === 'app') {
      joinWorkspaceWithToken(token).catch((err) => {
        console.error('Auto-join failed:', err);
        setError(`Invitation Error: ${err.message}`);
      });
    }
  }, [firebaseUser, viewMode, joinWorkspaceWithToken]);

  const activeMembership =
    workspaces.find((w) => w.organization.id === activeOrgId) || workspaces[0] || null;

  const activeOrg = bundle?.organization || activeMembership?.organization || null;

  const actualRole: RoleType =
    (bundle as any)?.actualRole || activeMembership?.role || 'employee';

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
