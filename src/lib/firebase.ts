import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  Auth,
  browserLocalPersistence,
  setPersistence,
} from 'firebase/auth';
import { getAnalytics, isSupported as isAnalyticsSupported, Analytics } from 'firebase/analytics';
import {
  getMessaging,
  isSupported as isMessagingSupported,
  getToken,
  onMessage,
  Messaging,
  MessagePayload,
} from 'firebase/messaging';
import firebaseConfigFromJson from '../../firebase-applet-config.json';

export const DEFAULT_FIREBASE_PROJECT_CONFIG = {
  projectId: 'nexora-business-ai-28f3d',
  authDomain: 'nexora-business-ai-28f3d.firebaseapp.com',
  storageBucket: 'nexora-business-ai-28f3d.firebasestorage.app',
  messagingSenderId: '1048338897260',
  appId: '1:1048338897260:web:f1046eb27fb91656f57b49',
  measurementId: 'G-MGTTS0F2LG',
} as const;

export const LEGACY_BLOCKED_FIREBASE_PROJECT_IDS = ['bustling-radar-m6gf7'] as const;

export interface ResolvedFirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId: string;
  firestoreDatabaseId?: string;
}

export type FirebaseConfigIssueCode =
  | 'MISSING_API_KEY'
  | 'PLACEHOLDER_API_KEY'
  | 'MALFORMED_API_KEY'
  | 'MISSING_PROJECT_ID'
  | 'UNEXPECTED_PROJECT_ID'
  | 'MISSING_AUTH_DOMAIN'
  | 'AUTH_DOMAIN_PROJECT_MISMATCH'
  | 'MISSING_APP_ID'
  | 'APP_ID_SENDER_MISMATCH';

export interface FirebaseConfigIssue {
  code: FirebaseConfigIssueCode;
  field: 'apiKey' | 'projectId' | 'authDomain' | 'appId' | 'messagingSenderId';
  envVar: string;
  message: string;
}

export interface FirebaseConfigValidationResult {
  isValid: boolean;
  code: 'OK' | FirebaseConfigIssueCode;
  summary: string;
  issues: FirebaseConfigIssue[];
  warnings: string[];
  projectId: string;
  authDomain: string;
  expectedProjectId: string;
  expectedAuthDomain: string;
  hasApiKey: boolean;
  isPlaceholderApiKey: boolean;
}

const PLACEHOLDER_API_KEY_PATTERNS: RegExp[] = [
  /^<.*>$/,
  /unconfigured/i,
  /placeholder/i,
  /your[_-]?firebase/i,
  /your[_-]?web[_-]?api[_-]?key/i,
  /your[_-]?api[_-]?key/i,
  /replace[_-]?me/i,
  /change[_-]?me/i,
  /example[_-]?key/i,
  /dummy[_-]?key/i,
  /^todo$/i,
  /^undefined$/i,
  /^null$/i,
];

const STANDARD_FIREBASE_WEB_API_KEY_REGEX = /^AIza[0-9A-Za-z_-]{20,}$/;
const FIREBASE_WEB_APP_ID_REGEX = /^1:(\d+):web:[0-9a-zA-Z_-]+$/;

export function isPlaceholderFirebaseApiKey(rawKey: string | null | undefined): boolean {
  const key = String(rawKey || '').trim();
  if (!key) return false;
  return PLACEHOLDER_API_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

export function resolveFirebaseClientConfig(
  envOverrides?: Record<string, string | undefined>
): ResolvedFirebaseClientConfig {
  const readEnv = (key: string, fallback: string): string => {
    if (envOverrides && Object.prototype.hasOwnProperty.call(envOverrides, key)) {
      const overrideVal = envOverrides[key];
      return typeof overrideVal === 'string' ? overrideVal.trim() : '';
    }
    const metaEnv = (import.meta as any).env;
    if (metaEnv && typeof metaEnv[key] === 'string' && metaEnv[key].trim() !== '') {
      return metaEnv[key].trim();
    }
    if (
      typeof process !== 'undefined' &&
      process.env &&
      typeof process.env[key] === 'string' &&
      process.env[key]!.trim() !== ''
    ) {
      return process.env[key]!.trim();
    }
    return fallback;
  };

  return {
    apiKey: readEnv('VITE_FIREBASE_API_KEY', firebaseConfigFromJson.apiKey || ''),
    authDomain: readEnv(
      'VITE_FIREBASE_AUTH_DOMAIN',
      firebaseConfigFromJson.authDomain || DEFAULT_FIREBASE_PROJECT_CONFIG.authDomain
    ),
    projectId: readEnv(
      'VITE_FIREBASE_PROJECT_ID',
      firebaseConfigFromJson.projectId || DEFAULT_FIREBASE_PROJECT_CONFIG.projectId
    ),
    storageBucket: readEnv(
      'VITE_FIREBASE_STORAGE_BUCKET',
      firebaseConfigFromJson.storageBucket || DEFAULT_FIREBASE_PROJECT_CONFIG.storageBucket
    ),
    messagingSenderId: readEnv(
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      firebaseConfigFromJson.messagingSenderId || DEFAULT_FIREBASE_PROJECT_CONFIG.messagingSenderId
    ),
    appId: readEnv(
      'VITE_FIREBASE_APP_ID',
      firebaseConfigFromJson.appId || DEFAULT_FIREBASE_PROJECT_CONFIG.appId
    ),
    measurementId: readEnv(
      'VITE_FIREBASE_MEASUREMENT_ID',
      firebaseConfigFromJson.measurementId || DEFAULT_FIREBASE_PROJECT_CONFIG.measurementId
    ),
    firestoreDatabaseId: firebaseConfigFromJson.firestoreDatabaseId,
  };
}

export function validateFirebaseClientConfig(
  config: ResolvedFirebaseClientConfig = firebaseConfig,
  options?: {
    expectedProjectId?: string;
    strictApiKeyFormat?: boolean;
  }
): FirebaseConfigValidationResult {
  const expectedProjectId =
    options?.expectedProjectId?.trim() || DEFAULT_FIREBASE_PROJECT_CONFIG.projectId;
  const expectedAuthDomain = `${expectedProjectId}.firebaseapp.com`;

  const issues: FirebaseConfigIssue[] = [];
  const warnings: string[] = [];

  const apiKey = String(config.apiKey || '').trim();
  const projectId = String(config.projectId || '').trim();
  const authDomain = String(config.authDomain || '').trim();
  const appId = String(config.appId || '').trim();
  const messagingSenderId = String(config.messagingSenderId || '').trim();

  const hasApiKey = apiKey.length > 0;
  const isPlaceholder = isPlaceholderFirebaseApiKey(apiKey);

  if (!hasApiKey) {
    issues.push({
      code: 'MISSING_API_KEY',
      field: 'apiKey',
      envVar: 'VITE_FIREBASE_API_KEY',
      message: `Firebase Web API key (VITE_FIREBASE_API_KEY) is missing for project ${expectedProjectId}.`,
    });
  } else if (isPlaceholder) {
    issues.push({
      code: 'PLACEHOLDER_API_KEY',
      field: 'apiKey',
      envVar: 'VITE_FIREBASE_API_KEY',
      message: `Firebase Web API key (VITE_FIREBASE_API_KEY) is set to a placeholder value instead of a valid Firebase Web API key for project ${expectedProjectId}.`,
    });
  } else if (apiKey.length < 16 || /\s/.test(apiKey)) {
    issues.push({
      code: 'MALFORMED_API_KEY',
      field: 'apiKey',
      envVar: 'VITE_FIREBASE_API_KEY',
      message:
        'Firebase Web API key (VITE_FIREBASE_API_KEY) has an invalid format. Copy the exact Web API Key from Firebase Console > Project Settings > General.',
    });
  } else if (!STANDARD_FIREBASE_WEB_API_KEY_REGEX.test(apiKey)) {
    if (options?.strictApiKeyFormat) {
      issues.push({
        code: 'MALFORMED_API_KEY',
        field: 'apiKey',
        envVar: 'VITE_FIREBASE_API_KEY',
        message:
          'Firebase Web API key (VITE_FIREBASE_API_KEY) does not match the expected Firebase Web API key format (AIza...).',
      });
    } else {
      warnings.push(
        'Configured VITE_FIREBASE_API_KEY does not start with the standard Firebase Web API key prefix (AIza...). Verify it matches Firebase Console > Project Settings > General.'
      );
    }
  }

  if (!projectId) {
    issues.push({
      code: 'MISSING_PROJECT_ID',
      field: 'projectId',
      envVar: 'VITE_FIREBASE_PROJECT_ID',
      message: `Firebase project ID (VITE_FIREBASE_PROJECT_ID) is missing. Expected ${expectedProjectId}.`,
    });
  } else if (
    (LEGACY_BLOCKED_FIREBASE_PROJECT_IDS as readonly string[]).includes(projectId) ||
    projectId !== expectedProjectId
  ) {
    issues.push({
      code: 'UNEXPECTED_PROJECT_ID',
      field: 'projectId',
      envVar: 'VITE_FIREBASE_PROJECT_ID',
      message: `Firebase project ID "${projectId}" does not match the intended NEXORA project "${expectedProjectId}".`,
    });
  }

  if (!authDomain) {
    issues.push({
      code: 'MISSING_AUTH_DOMAIN',
      field: 'authDomain',
      envVar: 'VITE_FIREBASE_AUTH_DOMAIN',
      message: `Firebase authDomain (VITE_FIREBASE_AUTH_DOMAIN) is missing. Expected ${expectedAuthDomain}.`,
    });
  } else if (/^https?:\/\//i.test(authDomain) || /[\s/]/.test(authDomain)) {
    issues.push({
      code: 'AUTH_DOMAIN_PROJECT_MISMATCH',
      field: 'authDomain',
      envVar: 'VITE_FIREBASE_AUTH_DOMAIN',
      message: `Firebase authDomain "${authDomain}" must be a bare hostname without protocol or path (e.g., ${expectedAuthDomain}).`,
    });
  } else {
    const lowerDomain = authDomain.toLowerCase();
    const firebaseHostedMatch = lowerDomain.match(/^([a-z0-9-]+)\.(firebaseapp\.com|web\.app)$/);
    if (firebaseHostedMatch && projectId && firebaseHostedMatch[1] !== projectId.toLowerCase()) {
      issues.push({
        code: 'AUTH_DOMAIN_PROJECT_MISMATCH',
        field: 'authDomain',
        envVar: 'VITE_FIREBASE_AUTH_DOMAIN',
        message: `Firebase authDomain "${authDomain}" belongs to project "${firebaseHostedMatch[1]}" instead of "${projectId}".`,
      });
    }
  }

  if (!appId) {
    issues.push({
      code: 'MISSING_APP_ID',
      field: 'appId',
      envVar: 'VITE_FIREBASE_APP_ID',
      message: `Firebase App ID (VITE_FIREBASE_APP_ID) is missing for project ${expectedProjectId}.`,
    });
  } else {
    const appIdMatch = appId.match(FIREBASE_WEB_APP_ID_REGEX);
    if (!appIdMatch) {
      issues.push({
        code: 'APP_ID_SENDER_MISMATCH',
        field: 'appId',
        envVar: 'VITE_FIREBASE_APP_ID',
        message:
          'Firebase App ID (VITE_FIREBASE_APP_ID) does not match a valid Firebase Web App ID format (1:<projectNumber>:web:<id>).',
      });
    } else if (messagingSenderId && appIdMatch[1] !== messagingSenderId) {
      issues.push({
        code: 'APP_ID_SENDER_MISMATCH',
        field: 'appId',
        envVar: 'VITE_FIREBASE_APP_ID',
        message: `Firebase App ID project number (${appIdMatch[1]}) does not match VITE_FIREBASE_MESSAGING_SENDER_ID (${messagingSenderId}).`,
      });
    }
  }

  const isValid = issues.length === 0;
  const primaryIssue = issues[0];

  return {
    isValid,
    code: isValid ? 'OK' : primaryIssue.code,
    summary: isValid
      ? `Firebase Authentication is configured for project ${projectId}.`
      : primaryIssue.message,
    issues,
    warnings,
    projectId,
    authDomain,
    expectedProjectId,
    expectedAuthDomain,
    hasApiKey,
    isPlaceholderApiKey: isPlaceholder,
  };
}

export function isFirebaseAuthReady(config: ResolvedFirebaseClientConfig = firebaseConfig): boolean {
  return validateFirebaseClientConfig(config).isValid;
}

export const firebaseConfig: ResolvedFirebaseClientConfig = resolveFirebaseClientConfig();
export const firebaseConfigValidation: FirebaseConfigValidationResult =
  validateFirebaseClientConfig(firebaseConfig);

export function createFirebaseConfigurationError(
  validation: FirebaseConfigValidationResult = firebaseConfigValidation
): Error & { code: string } {
  const err = new Error(
    validation.summary ||
      `Firebase Authentication is not configured for project ${DEFAULT_FIREBASE_PROJECT_CONFIG.projectId}.`
  ) as Error & { code: string };
  err.code =
    validation.code === 'MISSING_API_KEY' ||
    validation.code === 'PLACEHOLDER_API_KEY' ||
    validation.code === 'MALFORMED_API_KEY'
      ? 'auth/invalid-api-key'
      : 'auth/configuration-not-found';
  return err;
}

/**
 * Only initialize Firebase Web App and Firebase Auth when the resolved configuration
 * passes validation (never fall back to a silent placeholder API key).
 * When unconfigured (e.g., missing VITE_FIREBASE_API_KEY at build time or in unit tests),
 * `app` and `auth` remain null so the UI renders a clear diagnostic notice instead of crashing
 * or issuing doomed requests with a fake API key.
 */
let initializedApp: FirebaseApp | null = null;
let initializedAuth: Auth | null = null;

if (firebaseConfigValidation.isValid) {
  try {
    initializedApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
    initializedAuth = getAuth(initializedApp);
  } catch {
    initializedApp = null;
    initializedAuth = null;
  }
}

export const app: FirebaseApp | null = initializedApp;
export const auth: Auth | null = initializedAuth;

export function getFirebaseAuthOrThrow(): Auth {
  if (!firebaseConfigValidation.isValid || !auth) {
    throw createFirebaseConfigurationError(firebaseConfigValidation);
  }
  return auth;
}

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

let persistenceInitialized = false;

/**
 * Configures Firebase Auth local persistence safely in browser environments so sessions
 * survive page refreshes while gracefully degrading in restricted storage/iframe contexts.
 */
export async function ensureFirebaseBrowserPersistence(
  authInstance: Auth | null = auth
): Promise<boolean> {
  if (typeof window === 'undefined' || !authInstance) {
    return false;
  }
  if (persistenceInitialized) {
    return true;
  }
  try {
    await setPersistence(authInstance, browserLocalPersistence);
    persistenceInitialized = true;
    return true;
  } catch {
    // Some private/embedded browsers restrict IndexedDB/localStorage persistence;
    // Firebase falls back to session/memory persistence automatically.
    return false;
  }
}

export let analytics: Analytics | null = null;
export let messaging: Messaging | null = null;

/**
 * Safely initializes Firebase Analytics only in browser environments where
 * Analytics is supported and a valid Firebase configuration + measurementId are present.
 */
export async function initOptionalFirebaseAnalytics(): Promise<Analytics | null> {
  if (
    typeof window === 'undefined' ||
    !app ||
    !isFirebaseAuthReady(firebaseConfig) ||
    !firebaseConfig.measurementId
  ) {
    return null;
  }
  if (analytics) return analytics;
  try {
    const supported = await isAnalyticsSupported();
    if (supported) {
      analytics = getAnalytics(app);
      return analytics;
    }
  } catch {
    // Analytics is optional and must never block app execution
  }
  return null;
}

/**
 * Safely initializes Firebase Cloud Messaging (FCM) only when supported by the browser
 * (HTTPS / localhost + Service Worker + PushManager + Notification API).
 * Never interferes with existing PostgreSQL in-app notifications.
 */
export async function initOptionalFirebaseMessaging(): Promise<Messaging | null> {
  if (
    typeof window === 'undefined' ||
    !app ||
    !isFirebaseAuthReady(firebaseConfig) ||
    !firebaseConfig.messagingSenderId
  ) {
    return null;
  }
  if (messaging) return messaging;
  try {
    const supported = await isMessagingSupported();
    if (supported) {
      messaging = getMessaging(app);
      return messaging;
    }
  } catch {
    // FCM is optional and must never break in-app notifications
  }
  return null;
}

/**
 * Requests an optional FCM push token if VITE_FIREBASE_VAPID_KEY is configured and
 * browser notification permission is granted. Falls back gracefully to null.
 */
export async function requestOptionalFcmPushToken(
  vapidKeyOverride?: string
): Promise<string | null> {
  try {
    const msg = await initOptionalFirebaseMessaging();
    if (!msg) return null;
    if (typeof Notification === 'undefined') return null;

    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
    if (permission !== 'granted') return null;

    const metaEnv = (import.meta as any).env;
    const vapidKey =
      vapidKeyOverride ||
      metaEnv?.VITE_FIREBASE_VAPID_KEY ||
      (typeof process !== 'undefined' ? process.env?.VITE_FIREBASE_VAPID_KEY : undefined);

    if (!vapidKey || !String(vapidKey).trim()) {
      return null;
    }
    return await getToken(msg, { vapidKey: String(vapidKey).trim() });
  } catch {
    return null;
  }
}

/**
 * Subscribes to foreground FCM messages if FCM is active, returning a safe no-op
 * unsubscribe callback when FCM is unconfigured or unsupported.
 */
export function subscribeOptionalForegroundPushMessages(
  onPayload: (payload: MessagePayload) => void
): () => void {
  let unsubscribe: (() => void) | null = null;
  let cancelled = false;

  void initOptionalFirebaseMessaging().then((msg) => {
    if (!cancelled && msg) {
      try {
        unsubscribe = onMessage(msg, onPayload);
      } catch {
        // Ignore if messaging listener fails
      }
    }
  });

  return () => {
    cancelled = true;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
}

if (typeof window !== 'undefined' && firebaseConfigValidation.isValid && app) {
  void ensureFirebaseBrowserPersistence(auth);
  void initOptionalFirebaseAnalytics();
  void initOptionalFirebaseMessaging();
}
