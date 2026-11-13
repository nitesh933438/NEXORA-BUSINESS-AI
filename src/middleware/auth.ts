import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { DecodedIdToken } from 'firebase-admin/auth';
import { logSecurityEvent } from '../lib/securityLogger.ts';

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
    const verifier: TokenVerifierFn =
      process.env.NODE_ENV === 'test' && customTestTokenVerifier
        ? customTestTokenVerifier
        : (t) => adminAuth.verifyIdToken(t);

    const decodedToken = await verifier(token);
    if (!decodedToken || !decodedToken.uid) {
      throw new Error('Decoded token missing uid');
    }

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
  } catch (error) {
    logSecurityEvent({
      event: 'AUTH_INVALID_TOKEN',
      ip: req.socket.remoteAddress,
      path: req.originalUrl,
      details: 'Firebase ID token verification failed.',
    });
    return res.status(401).json({
      error: 'Unauthorized: Invalid or expired Firebase authentication token.',
    });
  }
};
