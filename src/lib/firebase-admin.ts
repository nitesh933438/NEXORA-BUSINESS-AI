import { initializeApp, getApps, getApp, cert, App } from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const DEFAULT_FIREBASE_ADMIN_PROJECT_ID = 'nexora-business-ai-28f3d';

export interface FirebaseAdminConfigResolution {
  projectId: string;
  credentialSource: 'service_account_json' | 'service_account_env' | 'application_default_or_project_id';
  clientEmail?: string;
  privateKey?: string;
}

export function normalizeFirebasePrivateKey(rawKey: string | undefined): string | undefined {
  if (!rawKey || typeof rawKey !== 'string') return undefined;
  let cleaned = rawKey.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.replace(/\\n/g, '\n').trim() || undefined;
}

export function resolveFirebaseAdminConfig(
  env: Record<string, string | undefined> = process.env
): FirebaseAdminConfigResolution {
  const fallbackProjectId =
    (env.FIREBASE_PROJECT_ID && env.FIREBASE_PROJECT_ID.trim()) ||
    (env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_PROJECT_ID.trim()) ||
    (firebaseConfig.projectId && firebaseConfig.projectId.trim()) ||
    DEFAULT_FIREBASE_ADMIN_PROJECT_ID;

  // 1. Check FIREBASE_SERVICE_ACCOUNT_JSON (inline JSON string)
  const rawJson = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      const parsedProjectId =
        typeof parsed.project_id === 'string' && parsed.project_id.trim()
          ? parsed.project_id.trim()
          : fallbackProjectId;
      const parsedClientEmail =
        typeof parsed.client_email === 'string' && parsed.client_email.trim()
          ? parsed.client_email.trim()
          : undefined;
      const parsedPrivateKey = normalizeFirebasePrivateKey(parsed.private_key);

      if (parsedClientEmail && parsedPrivateKey) {
        return {
          projectId: parsedProjectId,
          credentialSource: 'service_account_json',
          clientEmail: parsedClientEmail,
          privateKey: parsedPrivateKey,
        };
      }
    } catch {
      console.warn(
        '[Firebase Admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON; falling back to discrete env vars or project ID.'
      );
    }
  }

  // 2. Check discrete FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = normalizeFirebasePrivateKey(env.FIREBASE_PRIVATE_KEY);
  if (clientEmail && privateKey) {
    return {
      projectId: fallbackProjectId,
      credentialSource: 'service_account_env',
      clientEmail,
      privateKey,
    };
  }

  // 3. Default to Project ID + Application Default Credentials (verifyIdToken works with projectId alone)
  return {
    projectId: fallbackProjectId,
    credentialSource: 'application_default_or_project_id',
  };
}

const resolvedAdminConfig = resolveFirebaseAdminConfig(process.env);

function getOrInitializeAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  if (
    (resolvedAdminConfig.credentialSource === 'service_account_json' ||
      resolvedAdminConfig.credentialSource === 'service_account_env') &&
    resolvedAdminConfig.clientEmail &&
    resolvedAdminConfig.privateKey
  ) {
    try {
      return initializeApp({
        credential: cert({
          projectId: resolvedAdminConfig.projectId,
          clientEmail: resolvedAdminConfig.clientEmail,
          privateKey: resolvedAdminConfig.privateKey,
        }),
        projectId: resolvedAdminConfig.projectId,
      });
    } catch (err) {
      console.warn(
        '[Firebase Admin] Service account credential initialization failed, falling back to projectId-only verification:',
        err instanceof Error ? err.message : err
      );
    }
  }

  return initializeApp({
    projectId: resolvedAdminConfig.projectId,
  });
}

export const adminApp: App = getOrInitializeAdminApp();
export const adminAuth: Auth = getAuth(adminApp);
export const activeFirebaseProjectId: string = resolvedAdminConfig.projectId;
export const activeFirebaseCredentialSource = resolvedAdminConfig.credentialSource;
