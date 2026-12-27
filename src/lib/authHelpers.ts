export interface FirebaseAuthErrorLike {
  code?: unknown;
  message?: unknown;
}

export interface FirebaseAuthUserLike {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  emailVerified: boolean;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  reload: () => Promise<void>;
}

export interface FirebaseCredentialLike {
  user: FirebaseAuthUserLike;
}

export const EMAIL_ADDRESS_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PASSWORD_RESET_GENERIC_SUCCESS =
  'If an account exists with this email address, a password reset link has been sent.';

/**
 * Platform Super Admin accounts restricted exclusively to verified Google Sign-In
 * on both client and server (must stay synchronized with src/middleware/auth.ts).
 */
export const GOOGLE_ONLY_ADMIN_EMAILS = [
  'nitesh933438@gmail.com',
  'niteshkumarbaliyakothi@gmail.com',
] as const;

export const GOOGLE_ONLY_ADMIN_ERROR_MESSAGE =
  'This privileged administrator account is restricted to verified Google Sign-In only. Please use "Continue with Google".';

export function isGoogleOnlyAdminEmail(email: string | null | undefined): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  return (GOOGLE_ONLY_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

/**
 * Determines whether the current runtime is a production build/environment.
 */
export function isProductionRuntime(envOverride?: {
  mode?: string;
  prod?: boolean;
  nodeEnv?: string;
}): boolean {
  if (envOverride) {
    if (typeof envOverride.prod === 'boolean') return envOverride.prod;
    if (typeof envOverride.mode === 'string') return envOverride.mode === 'production';
    if (typeof envOverride.nodeEnv === 'string') return envOverride.nodeEnv === 'production';
  }
  const metaEnv = typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined;
  if (metaEnv) {
    if (typeof metaEnv.PROD === 'boolean') return metaEnv.PROD;
    if (typeof metaEnv.MODE === 'string') return metaEnv.MODE === 'production';
  }
  if (typeof process !== 'undefined' && process.env?.NODE_ENV) {
    return process.env.NODE_ENV === 'production';
  }
  return false;
}

/**
 * Guest/Sandbox Super Admin shortcuts are strictly prohibited in production (and never grant
 * elevated access in any environment).
 */
export function isGuestSandboxShortcutAllowed(envOverride?: {
  mode?: string;
  prod?: boolean;
  nodeEnv?: string;
}): boolean {
  // Always disabled in production; even outside production we do not expose a misleading
  // "Guest Super Admin" shortcut on the authentication screen.
  if (isProductionRuntime(envOverride)) {
    return false;
  }
  return false;
}

export function extractErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as FirebaseAuthErrorLike).code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim();
    }
  }
  if (err instanceof Error && typeof err.message === 'string') {
    const match = err.message.match(/\((auth\/[^)]+)\)/);
    if (match) return match[1];
  }
  if (typeof err === 'string') {
    const match = err.match(/\((auth\/[^)]+)\)/);
    if (match) return match[1];
  }
  return '';
}

export const extractFirebaseErrorCode = (err: unknown): string | null => {
  const code = extractErrorCode(err);
  return code || null;
};

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error && typeof err.message === 'string') {
    return err.message.trim();
  }
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = (err as FirebaseAuthErrorLike).message;
    return typeof msg === 'string' ? msg.trim() : '';
  }
  if (typeof err === 'string') {
    return err.trim();
  }
  return '';
}

export function redactSensitiveAuthText(input: string): string {
  return String(input || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_API_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(/(password\s*[:=]\s*)([^\s,;]+)/gi, '$1[REDACTED]');
}

export interface SafeAuthDiagnosticRecord {
  stage: string;
  code: string;
  message: string;
  hostname?: string;
}

export function sanitizeAuthDiagnosticError(
  stage: string,
  err: unknown,
  hostname?: string
): SafeAuthDiagnosticRecord {
  const code = extractErrorCode(err) || 'unknown';
  const rawMessage = extractErrorMessage(err) || 'Authentication error';
  return {
    stage,
    code,
    message: redactSensitiveAuthText(rawMessage).slice(0, 300),
    ...(hostname ? { hostname } : {}),
  };
}

export function logSafeAuthDiagnostic(stage: string, err: unknown, hostname?: string): void {
  const safeRecord = sanitizeAuthDiagnosticError(stage, err, hostname);
  console.error('[NEXORA Auth Diagnostic]', safeRecord);
}

export function isValidEmailAddress(email: string): boolean {
  return EMAIL_ADDRESS_REGEX.test(email.trim());
}

export function validateSignInInput(email: string, password: string): string | null {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    return 'Please enter your email address.';
  }
  if (!isValidEmailAddress(cleanEmail)) {
    return 'Please enter a valid email address format.';
  }
  if (!password) {
    return 'Please enter your password.';
  }
  return null;
}

export function validateRegistrationInput(
  fullName: string,
  email: string,
  password: string,
  confirmPassword: string
): string | null {
  const cleanName = fullName.trim();
  if (!cleanName || cleanName.length < 2) {
    return 'Please enter your full name (at least 2 characters).';
  }
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    return 'Please enter your email address.';
  }
  if (!isValidEmailAddress(cleanEmail)) {
    return 'Please enter a valid email address format.';
  }
  if (!password || password.length < 6) {
    return 'Password must be at least 6 characters long.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match. Please re-enter.';
  }
  return null;
}

export function validatePasswordResetInput(email: string): string | null {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    return 'Please enter your email address.';
  }
  if (!isValidEmailAddress(cleanEmail)) {
    return 'Please enter a valid email address format.';
  }
  return null;
}

export interface UnauthorizedDomainGuidance {
  hostname: string;
  projectId: string;
  consolePath: string;
  summary: string;
  steps: string[];
}

export function buildUnauthorizedDomainGuidance(
  hostname?: string | null,
  projectId = 'nexora-business-ai-28f3d'
): UnauthorizedDomainGuidance {
  const cleanHost = String(hostname || '').trim() || 'nexora-business-ai.pages.dev';
  const consolePath = `Firebase Console → Project "${projectId}" → Authentication → Settings → Authorized domains`;
  return {
    hostname: cleanHost,
    projectId,
    consolePath,
    summary: `Domain "${cleanHost}" is not authorized for Firebase OAuth sign-in in project ${projectId}.`,
    steps: [
      `Open ${consolePath}.`,
      `Click "Add domain" and add "${cleanHost}".`,
      'Save changes, wait a few seconds, then retry Google Sign-In.',
    ],
  };
}

export interface MapFirebaseAuthErrorOptions {
  hostname?: string | null;
  projectId?: string;
}

export function mapFirebaseAuthError(
  err: unknown,
  options?: MapFirebaseAuthErrorOptions
): string {
  const code = extractErrorCode(err);

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Please sign in instead.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address format.';
    case 'auth/too-many-requests':
      return 'Too many requests. Access is temporarily limited — please wait a moment and try again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled before completion. Please try again.';
    case 'auth/popup-blocked':
      return 'The Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Unable to reach the authentication service. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is currently disabled. Please contact your administrator or use another sign-in option.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support for assistance.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/unauthorized-domain': {
      const host = options?.hostname?.trim();
      const projectId = options?.projectId?.trim() || 'nexora-business-ai-28f3d';
      if (host) {
        return `Domain "${host}" is not authorized for Google Sign-In in Firebase project ${projectId}. Add "${host}" in Firebase Console (Authentication > Settings > Authorized domains) and retry.`;
      }
      return 'This app domain is not authorized for Google Sign-In in Firebase. Please complete Firebase Setup or add this domain in Firebase Console (Authentication > Settings > Authorized domains).';
    }
    case 'auth/api-key-not-valid':
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
      return 'Firebase Web API key (VITE_FIREBASE_API_KEY) is not configured or is invalid. Please set VITE_FIREBASE_API_KEY for project nexora-business-ai-28f3d.';
    case 'auth/configuration-not-found':
    case 'auth/app-not-authorized':
      return 'Firebase Authentication is not properly configured for this project or app ID. Verify VITE_FIREBASE_* environment settings and Firebase Console Authentication configuration.';
    case 'auth/admin-google-only':
      return GOOGLE_ONLY_ADMIN_ERROR_MESSAGE;
    case 'auth/internal-error':
      return 'The authentication provider encountered a temporary internal error. Please try again shortly.';
    default: {
      const msg = redactSensitiveAuthText(extractErrorMessage(err));
      if (msg && !msg.startsWith('Firebase:') && !msg.includes('(auth/')) {
        return msg;
      }
      return 'An authentication error occurred. Please try again.';
    }
  }
}

export type AuthErrorCategory =
  | 'credentials'
  | 'domain'
  | 'config'
  | 'provider'
  | 'network'
  | 'rate_limit'
  | 'popup'
  | 'account'
  | 'admin_restriction'
  | 'unknown';

export interface ClassifiedAuthError {
  code: string;
  category: AuthErrorCategory;
  title: string;
  message: string;
  isUnauthorizedDomain: boolean;
  isConfigurationError: boolean;
  isPopupBlocked: boolean;
  domainGuidance?: UnauthorizedDomainGuidance;
}

export function classifyFirebaseAuthError(
  err: unknown,
  options?: MapFirebaseAuthErrorOptions
): ClassifiedAuthError {
  const code = extractErrorCode(err) || 'unknown';
  const message = mapFirebaseAuthError(err, options);

  if (code === 'auth/unauthorized-domain') {
    const domainGuidance = buildUnauthorizedDomainGuidance(options?.hostname, options?.projectId);
    return {
      code,
      category: 'domain',
      title: 'Firebase Authorized Domain Required',
      message,
      isUnauthorizedDomain: true,
      isConfigurationError: false,
      isPopupBlocked: false,
      domainGuidance,
    };
  }

  if (
    code === 'auth/api-key-not-valid' ||
    code === 'auth/invalid-api-key' ||
    code === 'auth/api-key-not-valid.-please-pass-a-valid-api-key.' ||
    code === 'auth/configuration-not-found' ||
    code === 'auth/app-not-authorized'
  ) {
    return {
      code,
      category: 'config',
      title: 'Firebase Configuration Required',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: true,
      isPopupBlocked: false,
    };
  }

  if (code === 'auth/admin-google-only' || message === GOOGLE_ONLY_ADMIN_ERROR_MESSAGE) {
    return {
      code: 'auth/admin-google-only',
      category: 'admin_restriction',
      title: 'Google Sign-In Required for Administrator',
      message: GOOGLE_ONLY_ADMIN_ERROR_MESSAGE,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      category: 'popup',
      title: 'Browser Popup Blocked',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: true,
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      category: 'popup',
      title: 'Sign-In Cancelled',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      code,
      category: 'credentials',
      title: 'Invalid Credentials',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      category: 'provider',
      title: 'Sign-In Provider Disabled',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      category: 'network',
      title: 'Network Connection Error',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      category: 'rate_limit',
      title: 'Too Many Attempts',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  if (
    code === 'auth/user-disabled' ||
    code === 'auth/email-already-in-use' ||
    code === 'auth/account-exists-with-different-credential'
  ) {
    return {
      code,
      category: 'account',
      title: 'Account Access Notice',
      message,
      isUnauthorizedDomain: false,
      isConfigurationError: false,
      isPopupBlocked: false,
    };
  }

  return {
    code,
    category: 'unknown',
    title: 'Authentication Error',
    message,
    isUnauthorizedDomain: false,
    isConfigurationError: false,
    isPopupBlocked: false,
  };
}

export type PasswordResetOutcome =
  | { ok: true; message: string }
  | { ok: false; error: string };

/**
 * Classifies password reset errors while preserving email enumeration protection:
 * - Only `auth/user-not-found` is masked as the generic success message.
 * - Operational errors (network failure, rate limit, disabled provider, invalid email)
 *   surface friendly errors and never claim an email was sent.
 */
export function classifyPasswordResetError(err: unknown): PasswordResetOutcome {
  const code = extractErrorCode(err);
  if (code === 'auth/user-not-found') {
    return {
      ok: true,
      message: PASSWORD_RESET_GENERIC_SUCCESS,
    };
  }
  return {
    ok: false,
    error: mapFirebaseAuthError(err),
  };
}

export function createCodedAuthError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

/**
 * Executes Email & Password Sign-In with config gating and Google-only admin enforcement.
 * Never automatically creates an account if sign-in fails.
 */
export async function executeEmailSignInFlow(params: {
  email: string;
  password: string;
  isConfigValid: boolean;
  configErrorMessage?: string;
  signInWithEmailAndPasswordFn: (
    email: string,
    password: string
  ) => Promise<FirebaseCredentialLike>;
}): Promise<{ user: FirebaseAuthUserLike; idToken: string }> {
  if (!params.isConfigValid) {
    throw createCodedAuthError(
      'auth/invalid-api-key',
      params.configErrorMessage ||
        'Firebase Web API key (VITE_FIREBASE_API_KEY) is not configured or is invalid. Please set VITE_FIREBASE_API_KEY for project nexora-business-ai-28f3d.'
    );
  }

  const cleanEmail = params.email.trim();
  if (isGoogleOnlyAdminEmail(cleanEmail)) {
    throw createCodedAuthError('auth/admin-google-only', GOOGLE_ONLY_ADMIN_ERROR_MESSAGE);
  }

  const credential = await params.signInWithEmailAndPasswordFn(cleanEmail, params.password);
  const idToken = await credential.user.getIdToken();
  return { user: credential.user, idToken };
}

/**
 * Executes Google OAuth Sign-In with config gating and optional popup-blocked redirect fallback.
 */
export async function executeGoogleSignInFlow(params: {
  isConfigValid: boolean;
  configErrorMessage?: string;
  signInWithPopupFn: () => Promise<FirebaseCredentialLike>;
  signInWithRedirectFn?: () => Promise<void>;
  fallbackToRedirectOnPopupBlocked?: boolean;
}): Promise<
  | { status: 'authenticated'; user: FirebaseAuthUserLike; idToken: string }
  | { status: 'redirect_started' }
> {
  if (!params.isConfigValid) {
    throw createCodedAuthError(
      'auth/invalid-api-key',
      params.configErrorMessage ||
        'Firebase Web API key (VITE_FIREBASE_API_KEY) is not configured or is invalid. Please set VITE_FIREBASE_API_KEY for project nexora-business-ai-28f3d.'
    );
  }

  try {
    const credential = await params.signInWithPopupFn();
    const idToken = await credential.user.getIdToken();
    return { status: 'authenticated', user: credential.user, idToken };
  } catch (err: unknown) {
    const code = extractErrorCode(err);
    if (
      code === 'auth/popup-blocked' &&
      params.fallbackToRedirectOnPopupBlocked &&
      params.signInWithRedirectFn
    ) {
      await params.signInWithRedirectFn();
      return { status: 'redirect_started' };
    }
    throw err;
  }
}

/**
 * Executes password reset safely: blocks unconfigured Firebase, avoids sending password reset
 * for Google-only administrator accounts while preserving non-enumerating success copy.
 */
export async function executePasswordResetFlow(params: {
  email: string;
  isConfigValid: boolean;
  configErrorMessage?: string;
  sendPasswordResetEmailFn: (email: string) => Promise<void>;
}): Promise<PasswordResetOutcome> {
  if (!params.isConfigValid) {
    return {
      ok: false,
      error:
        params.configErrorMessage ||
        'Firebase Web API key (VITE_FIREBASE_API_KEY) is not configured or is invalid. Please set VITE_FIREBASE_API_KEY for project nexora-business-ai-28f3d.',
    };
  }

  const cleanEmail = params.email.trim();
  if (isGoogleOnlyAdminEmail(cleanEmail)) {
    return {
      ok: true,
      message: PASSWORD_RESET_GENERIC_SUCCESS,
    };
  }

  try {
    await params.sendPasswordResetEmailFn(cleanEmail);
    return {
      ok: true,
      message: PASSWORD_RESET_GENERIC_SUCCESS,
    };
  } catch (err: unknown) {
    return classifyPasswordResetError(err);
  }
}

export async function executeEmailRegistrationFlow(params: {
  fullName: string;
  email: string;
  password: string;
  isConfigValid?: boolean;
  configErrorMessage?: string;
  createUser: (email: string, password: string) => Promise<FirebaseCredentialLike>;
  updateUserProfile: (user: FirebaseAuthUserLike, profile: { displayName: string }) => Promise<void>;
  sendVerificationEmail: (user: FirebaseAuthUserLike) => Promise<void>;
}): Promise<{
  user: FirebaseAuthUserLike;
  idToken: string;
  verificationEmailSent: boolean;
}> {
  if (params.isConfigValid === false) {
    throw createCodedAuthError(
      'auth/invalid-api-key',
      params.configErrorMessage ||
        'Firebase Web API key (VITE_FIREBASE_API_KEY) is not configured or is invalid. Please set VITE_FIREBASE_API_KEY for project nexora-business-ai-28f3d.'
    );
  }

  const cleanName = params.fullName.trim();
  const cleanEmail = params.email.trim();

  if (isGoogleOnlyAdminEmail(cleanEmail)) {
    throw createCodedAuthError('auth/admin-google-only', GOOGLE_ONLY_ADMIN_ERROR_MESSAGE);
  }

  const credential = await params.createUser(cleanEmail, params.password);
  if (cleanName) {
    await params.updateUserProfile(credential.user, { displayName: cleanName });
  }

  let verificationEmailSent = false;
  try {
    await params.sendVerificationEmail(credential.user);
    verificationEmailSent = true;
  } catch (verificationErr: unknown) {
    logSafeAuthDiagnostic('registration_verification_email', verificationErr);
  }

  // Force-refresh ID token so the newly updated displayName claim is included for /api/me
  const idToken = await credential.user.getIdToken(true);

  return {
    user: credential.user,
    idToken,
    verificationEmailSent,
  };
}

export async function executeEmailVerificationRefreshFlow(
  user: FirebaseAuthUserLike
): Promise<{ verified: boolean; idToken: string | null }> {
  await user.reload();
  if (!user.emailVerified) {
    return { verified: false, idToken: null };
  }
  // Force-refresh token so backend receives email_verified: true
  const idToken = await user.getIdToken(true);
  return { verified: true, idToken };
}

export interface InvitationAutoJoinDecision {
  action: 'none' | 'require_verification' | 'attempt_accept' | 'already_attempted';
  attemptKey: string | null;
}

/**
 * Determines whether a pending workspace invitation should be accepted, blocked pending
 * email verification, or skipped because it was already attempted for this user/token pair.
 */
export function evaluateInvitationAutoJoin(params: {
  inviteToken: string | null | undefined;
  user: { uid: string; emailVerified: boolean } | null | undefined;
  viewMode: 'landing' | 'app';
  attemptedKeys: ReadonlySet<string>;
}): InvitationAutoJoinDecision {
  const cleanToken = typeof params.inviteToken === 'string' ? params.inviteToken.trim() : '';
  if (!cleanToken || !params.user || params.viewMode !== 'app') {
    return { action: 'none', attemptKey: null };
  }

  if (params.user.emailVerified !== true) {
    return { action: 'require_verification', attemptKey: null };
  }

  const attemptKey = `${params.user.uid}:${cleanToken}`;
  if (params.attemptedKeys.has(attemptKey)) {
    return { action: 'already_attempted', attemptKey };
  }

  return { action: 'attempt_accept', attemptKey };
}

export async function executeLogoutCleanupFlow(params: {
  activeUser: unknown;
  signOutFn: () => Promise<void>;
  clearClientSession: () => void;
}): Promise<{ signedOutRemote: boolean; signOutError: unknown | null }> {
  let signedOutRemote = false;
  let signOutError: unknown | null = null;

  if (params.activeUser) {
    try {
      await params.signOutFn();
      signedOutRemote = true;
    } catch (err: unknown) {
      signOutError = err;
    }
  }

  params.clearClientSession();
  return { signedOutRemote, signOutError };
}

export interface WorkspaceSyncFailureClassification {
  syncState: 'backend_unavailable' | 'api_misconfigured' | 'sync_error';
  code: string;
  statusCode: number;
  message: string;
  endpoint: string;
  shouldForceSignOut: boolean;
  isBackendSyncFailure: true;
}

/**
 * Distinguishes backend /api/me & workspace sync failures from Firebase Authentication failures.
 */
export function classifyWorkspaceSyncFailure(err: unknown): WorkspaceSyncFailureClassification {
  const maybeApiErr = err as {
    name?: string;
    kind?: string;
    code?: string;
    statusCode?: number;
    message?: string;
    endpoint?: string;
  } | null;

  const isStructuredApiErr =
    Boolean(maybeApiErr && typeof maybeApiErr === 'object') &&
    (maybeApiErr?.name === 'ApiClientError' || typeof maybeApiErr?.kind === 'string');

  if (isStructuredApiErr && maybeApiErr) {
    const code = String(maybeApiErr.code || 'WORKSPACE_SYNC_ERROR');
    const statusCode = Number(maybeApiErr.statusCode || 0);
    const endpoint = String(maybeApiErr.endpoint || '/api/me');
    const message = redactSensitiveAuthText(
      String(maybeApiErr.message || 'Unable to synchronize workspace session.')
    );

    if (code === 'SUPER_ADMIN_GOOGLE_AUTH_REQUIRED') {
      return {
        syncState: 'sync_error',
        code,
        statusCode: statusCode || 403,
        message: GOOGLE_ONLY_ADMIN_ERROR_MESSAGE,
        endpoint,
        shouldForceSignOut: true,
        isBackendSyncFailure: true,
      };
    }

    if (maybeApiErr.kind === 'backend_unavailable') {
      return {
        syncState: 'backend_unavailable',
        code,
        statusCode,
        message,
        endpoint,
        shouldForceSignOut: false,
        isBackendSyncFailure: true,
      };
    }

    if (maybeApiErr.kind === 'api_misconfigured') {
      return {
        syncState: 'api_misconfigured',
        code,
        statusCode,
        message,
        endpoint,
        shouldForceSignOut: false,
        isBackendSyncFailure: true,
      };
    }

    return {
      syncState: 'sync_error',
      code,
      statusCode,
      message,
      endpoint,
      shouldForceSignOut: false,
      isBackendSyncFailure: true,
    };
  }

  return {
    syncState: 'sync_error',
    code: 'WORKSPACE_SYNC_ERROR',
    statusCode: 0,
    message: redactSensitiveAuthText(extractErrorMessage(err) || 'Unable to load workspace data.'),
    endpoint: '/api/me',
    shouldForceSignOut: false,
    isBackendSyncFailure: true,
  };
}
