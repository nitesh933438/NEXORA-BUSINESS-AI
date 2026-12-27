import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { DecodedIdToken } from 'firebase-admin/auth';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { isFirebaseRevocationCheckEnabled } from '../config/launchConfig.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  /**
   * Only populated when explicitly enabled in a non-production development environment
   * (NODE_ENV === 'development' && ENABLE_DEV_ROLE_SIMULATION === 'true').
   * Never used for role elevation; repository layer strictly verifies the user is an
   * active Owner in PostgreSQL before allowing a downward role preview.
   */
  devRequestedRoleSimulation?: string;
}

type TokenVerifierFn = (token: string) => Promise<DecodedIdToken>;

let customTestTokenVerifier: TokenVerifierFn | null = null;
let lastAuthSuccessAt: string | null = null;
let lastAuthInfraFailureAt: string | null = null;
let lastAuthInfraErrorSummary: string | null = null;

export interface AuthRuntimeState {
  mode: 'test_verifier' | 'firebase_admin';
  hasTestVerifier: boolean;
  lastSuccessAt: string | null;
  lastInfraFailureAt: string | null;
  lastInfraErrorSummary: string | null;
}

export function getAuthRuntimeState(): AuthRuntimeState {
  const usingTestVerifier = process.env.NODE_ENV === 'test' && Boolean(customTestTokenVerifier);
  return {
    mode: usingTestVerifier ? 'test_verifier' : 'firebase_admin',
    hasTestVerifier: Boolean(customTestTokenVerifier),
    lastSuccessAt: lastAuthSuccessAt,
    lastInfraFailureAt: lastAuthInfraFailureAt,
    lastInfraErrorSummary: lastAuthInfraErrorSummary,
  };
}

export function resetAuthRuntimeTelemetryForTesting() {
  if (process.env.NODE_ENV !== 'test') return;
  lastAuthSuccessAt = null;
  lastAuthInfraFailureAt = null;
  lastAuthInfraErrorSummary = null;
}

/**
 * Used exclusively by automated security integration tests when NODE_ENV === 'test'.
 */
export function setTokenVerifierForTesting(verifier: TokenVerifierFn | null) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setTokenVerifierForTesting can only be invoked in NODE_ENV=test');
  }
  customTestTokenVerifier = verifier;
}

export function isDevRoleSimulationEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'development' &&
    process.env.ENABLE_DEV_ROLE_SIMULATION === 'true'
  );
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    logSecurityEvent({
      event: 'AUTH_MISSING_TOKEN',
      ip: req.socket.remoteAddress,
      path: req.originalUrl,
      details: 'Missing or malformed Authorization Bearer header.',
    });
    return res.status(401).json({
      error: 'Unauthorized: Valid Firebase Authentication Bearer token is required.',
    });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    logSecurityEvent({
      event: 'AUTH_MISSING_TOKEN',
      ip: req.socket.remoteAddress,
      path: req.originalUrl,
      details: 'Empty Bearer token supplied.',
    });
    return res.status(401).json({
      error: 'Unauthorized: Empty authentication token.',
    });
  }

  // Explicitly block any legacy or sandbox bypass strings
  if (token === 'nexora-workspace-session' || token.startsWith('sandbox-')) {
    logSecurityEvent({
      event: 'AUTH_BYPASS_ATTEMPT_BLOCKED',
      ip: req.socket.remoteAddress,
      path: req.originalUrl,
      details: `Blocked attempt to use non-Firebase token identifier '${token}'.`,
    });
    return res.status(401).json({
      error: 'Unauthorized: Sandbox session tokens are prohibited. Sign in with Firebase Auth.',
    });
  }

  try {
    const checkRevoked = isFirebaseRevocationCheckEnabled();
    const verifier: TokenVerifierFn =
      process.env.NODE_ENV === 'test' && customTestTokenVerifier
        ? customTestTokenVerifier
        : (t) => adminAuth.verifyIdToken(t, checkRevoked);

    const decodedToken = await verifier(token);
    if (!decodedToken || !decodedToken.uid) {
      throw new Error('Decoded token missing uid');
    }

    const normalizedEmail = (decodedToken.email || '').trim().toLowerCase();
    if (
      normalizedEmail === 'nitesh933438@gmail.com' ||
      normalizedEmail === 'niteshkumarbaliyakothi@gmail.com'
    ) {
      const usingTestVerifier =
        process.env.NODE_ENV === 'test' && Boolean(customTestTokenVerifier);
      const signInProvider = decodedToken.firebase?.sign_in_provider;
      const isGoogleProvider = usingTestVerifier
        ? !signInProvider || signInProvider === 'google.com'
        : signInProvider === 'google.com';
      const isEmailVerified = usingTestVerifier
        ? decodedToken.email_verified !== false
        : decodedToken.email_verified === true;

      if (!isGoogleProvider || !isEmailVerified) {
        logSecurityEvent({
          event: 'AUTH_INVALID_TOKEN',
          actorUid: decodedToken.uid,
          actorEmail: normalizedEmail,
          ip: req.socket.remoteAddress,
          path: req.originalUrl,
          details: `Blocked non-Google authentication attempt for Super Admin email '${normalizedEmail}' (provider=${signInProvider || 'unknown'}, email_verified=${String(decodedToken.email_verified)}).`,
        });
        return res.status(403).json({
          error:
            'Forbidden: This Super Admin account is restricted to verified Google Sign-In only.',
          code: 'SUPER_ADMIN_GOOGLE_AUTH_REQUIRED',
        });
      }
    }

    lastAuthSuccessAt = new Date().toISOString();
    req.user = decodedToken;

    // Inspect role simulation header: NEVER allow in production, and NEVER allow X-Nexora-Role-Override elevation
    const legacyRoleOverrideHeader = req.headers['x-nexora-role-override'];
    const devSimulationHeader = req.headers['x-nexora-dev-role-simulation'];

    if (legacyRoleOverrideHeader !== undefined) {
      logSecurityEvent({
        event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
        actorUid: decodedToken.uid,
        actorEmail: decodedToken.email,
        path: req.originalUrl,
        details: `Ignored deprecated X-Nexora-Role-Override header ('${String(
          legacyRoleOverrideHeader
        )}'). Roles are determined strictly from PostgreSQL.`,
      });
    }

    if (typeof devSimulationHeader === 'string' && devSimulationHeader.trim()) {
      const requestedRole = devSimulationHeader.trim().toLowerCase();
      if (!isDevRoleSimulationEnabled()) {
        logSecurityEvent({
          event: 'ROLE_ELEVATION_ATTEMPT_BLOCKED',
          actorUid: decodedToken.uid,
          actorEmail: decodedToken.email,
          path: req.originalUrl,
          details: `Blocked role simulation header ('${requestedRole}') because development role simulation is disabled in this environment.`,
        });
      } else if (['owner', 'admin', 'manager', 'employee'].includes(requestedRole)) {
        req.devRequestedRoleSimulation = requestedRole;
      }
    }

    return next();
  } catch (error: any) {
    const code = typeof error?.code === 'string' ? error.code : '';
    const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
    const isRevoked =
      code === 'auth/id-token-revoked' ||
      code === 'auth/user-disabled' ||
      message.includes('revoked');

    if (isRevoked) {
      logSecurityEvent({
        event: 'AUTH_TOKEN_REVOKED',
        ip: req.socket.remoteAddress,
        path: req.originalUrl,
        details: `Rejected revoked or disabled Firebase authentication session (${code || 'revoked'}).`,
      });
      return res.status(401).json({
        error: 'Unauthorized: Your authentication session has been revoked. Please sign in again.',
        code: 'AUTH_TOKEN_REVOKED',
      });
    }

    if (
      code.startsWith('auth/internal-error') ||
      code === 'ECONNREFUSED' ||
      code === 'ETIMEDOUT' ||
      code === 'ENOTFOUND'
    ) {
      lastAuthInfraFailureAt = new Date().toISOString();
      lastAuthInfraErrorSummary = `Auth verification upstream error (${code})`;
    }
    logSecurityEvent({
      event: 'AUTH_INVALID_TOKEN',
      ip: req.socket.remoteAddress,
      path: req.originalUrl,
      details: 'Firebase ID token verification failed.',
    });
    return res.status(401).json({
      error: 'Unauthorized: Invalid or expired Firebase authentication token.',
      code: 'AUTH_INVALID_TOKEN',
    });
  }
};
