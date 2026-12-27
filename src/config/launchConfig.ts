/**
 * Configurable Commercial Beta Launch & Legal Settings.
 *
 * All commercial parameters (trial duration, support contact, legal operator identity,
 * data retention window, payment checkout gate) are configurable via environment variables
 * so no commercial pricing, certifications, or legal approvals are hardcoded.
 */

function readRuntimeEnv(key: string): string {
  // Browser Vite env
  try {
    const metaEnv = (import.meta as any)?.env;
    if (metaEnv && typeof metaEnv[key] === 'string') {
      return metaEnv[key].trim();
    }
  } catch {
    // Ignore when running outside Vite
  }
  // Node.js server env
  if (typeof process !== 'undefined' && process.env && typeof process.env[key] === 'string') {
    return (process.env[key] || '').trim();
  }
  return '';
}

export function resolveDefaultTrialDays(): number {
  const raw =
    readRuntimeEnv('DEFAULT_TRIAL_DAYS') || readRuntimeEnv('VITE_DEFAULT_TRIAL_DAYS') || '14';
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 14;
  return Math.min(parsed, 90);
}

export function isPaidCheckoutEnabled(
  envOverrides?: Record<string, string | undefined>
): boolean {
  const readKey = (k: string): string => {
    if (envOverrides && Object.prototype.hasOwnProperty.call(envOverrides, k)) {
      return String(envOverrides[k] ?? '').trim();
    }
    return readRuntimeEnv(k);
  };

  const flag = readKey('ENABLE_PAID_CHECKOUT').toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') {
    return false;
  }
  if (flag === 'true' || flag === '1' || flag === 'on') {
    return true;
  }
  // Default behavior: allow in test mode when payment flows are under unit/integration test;
  // in production/controlled-beta without explicit ENABLE_PAID_CHECKOUT=true, fail closed (disabled)
  const nodeEnv = readKey('NODE_ENV');
  if (nodeEnv === 'test') {
    return true;
  }
  return false;
}

export function isFirebaseRevocationCheckEnabled(): boolean {
  return readRuntimeEnv('FIREBASE_CHECK_REVOKED').toLowerCase() === 'true';
}

export interface LaunchLegalConfig {
  productName: string;
  launchStage: string;
  legalEntityName: string;
  supportEmail: string;
  privacyEmail: string;
  supportUrl: string;
  dataRetentionDays: number;
  deletionReviewDays: number;
  defaultTrialDays: number;
  jurisdictionPlaceholder: string;
  paidCheckoutEnabled: boolean;
}

export function getLaunchLegalConfig(): LaunchLegalConfig {
  const retentionRaw = Number.parseInt(
    readRuntimeEnv('VITE_DATA_RETENTION_DAYS') || readRuntimeEnv('DATA_RETENTION_DAYS') || '90',
    10
  );
  const deletionRaw = Number.parseInt(
    readRuntimeEnv('VITE_DELETION_REVIEW_DAYS') || readRuntimeEnv('DELETION_REVIEW_DAYS') || '30',
    10
  );

  return {
    productName: 'NEXORA BUSINESS AI',
    launchStage: readRuntimeEnv('VITE_LAUNCH_STAGE') || 'Controlled Commercial Beta',
    legalEntityName:
      readRuntimeEnv('VITE_LEGAL_ENTITY_NAME') ||
      'NEXORA BUSINESS AI Operator (Configure VITE_LEGAL_ENTITY_NAME before commercial launch)',
    supportEmail:
      readRuntimeEnv('VITE_SUPPORT_EMAIL') || 'support@nexora-beta.example',
    privacyEmail:
      readRuntimeEnv('VITE_PRIVACY_EMAIL') ||
      readRuntimeEnv('VITE_SUPPORT_EMAIL') ||
      'privacy@nexora-beta.example',
    supportUrl: readRuntimeEnv('VITE_SUPPORT_URL') || '',
    dataRetentionDays:
      Number.isFinite(retentionRaw) && retentionRaw >= 7 && retentionRaw <= 3650
        ? retentionRaw
        : 90,
    deletionReviewDays:
      Number.isFinite(deletionRaw) && deletionRaw >= 1 && deletionRaw <= 90
        ? deletionRaw
        : 30,
    defaultTrialDays: resolveDefaultTrialDays(),
    jurisdictionPlaceholder:
      readRuntimeEnv('VITE_LEGAL_JURISDICTION') ||
      '[Configurable Jurisdiction — Complete with legal counsel prior to public commercial launch]',
    paidCheckoutEnabled: isPaidCheckoutEnabled(),
  };
}

export interface LegalReviewChecklistItem {
  field: 'legalEntityName' | 'jurisdiction' | 'supportEmail' | 'privacyEmail';
  configuredValue: string;
  isPlaceholder: boolean;
  requiresProfessionalLegalReview: boolean;
  remediation: string;
}

export function getLegalReviewChecklist(
  config: LaunchLegalConfig = getLaunchLegalConfig()
): LegalReviewChecklistItem[] {
  const entityIsPlaceholder =
    config.legalEntityName.includes('Configure VITE_LEGAL_ENTITY_NAME') ||
    config.legalEntityName.trim().length === 0;
  const jurisdictionIsPlaceholder =
    config.jurisdictionPlaceholder.includes('Configurable Jurisdiction') ||
    config.jurisdictionPlaceholder.trim().length === 0;
  const supportIsPlaceholder =
    config.supportEmail.endsWith('.example') || config.supportEmail.trim().length === 0;
  const privacyIsPlaceholder =
    config.privacyEmail.endsWith('.example') || config.privacyEmail.trim().length === 0;

  return [
    {
      field: 'legalEntityName',
      configuredValue: config.legalEntityName,
      isPlaceholder: entityIsPlaceholder,
      requiresProfessionalLegalReview: true,
      remediation:
        'Set VITE_LEGAL_ENTITY_NAME to your registered company name and have legal counsel verify contracting party disclosures.',
    },
    {
      field: 'jurisdiction',
      configuredValue: config.jurisdictionPlaceholder,
      isPlaceholder: jurisdictionIsPlaceholder,
      requiresProfessionalLegalReview: true,
      remediation:
        'Set VITE_LEGAL_JURISDICTION to your governing law and dispute-resolution venue after review by qualified legal counsel.',
    },
    {
      field: 'supportEmail',
      configuredValue: config.supportEmail,
      isPlaceholder: supportIsPlaceholder,
      requiresProfessionalLegalReview: false,
      remediation:
        'Set VITE_SUPPORT_EMAIL to an actively monitored customer support inbox prior to onboarding external beta businesses.',
    },
    {
      field: 'privacyEmail',
      configuredValue: config.privacyEmail,
      isPlaceholder: privacyIsPlaceholder,
      requiresProfessionalLegalReview: true,
      remediation:
        'Set VITE_PRIVACY_EMAIL to an actively monitored privacy/data-protection inbox for account deletion and data subject requests.',
    },
  ];
}

export interface BetaEnvValidationCheck {
  id: string;
  target: 'cloudflare_pages_frontend' | 'render_backend' | 'payment_safety' | 'legal_compliance';
  status: 'pass' | 'warn' | 'fail';
  summary: string;
  remediation?: string;
}

export interface BetaDeploymentReadinessReport {
  readyForControlledBeta: boolean;
  paidCheckoutDisabled: boolean;
  checks: BetaEnvValidationCheck[];
  legalChecklist: LegalReviewChecklistItem[];
}

export function evaluateBetaDeploymentReadiness(
  envOverrides?: Record<string, string | undefined>
): BetaDeploymentReadinessReport {
  const readKey = (k: string): string => {
    if (envOverrides && Object.prototype.hasOwnProperty.call(envOverrides, k)) {
      return String(envOverrides[k] ?? '').trim();
    }
    return readRuntimeEnv(k);
  };

  const checks: BetaEnvValidationCheck[] = [];

  // 1. Frontend Cloudflare Pages Firebase API Key
  const viteApiKey = readKey('VITE_FIREBASE_API_KEY');
  const isValidFirebaseKey =
    viteApiKey.startsWith('AIza') &&
    viteApiKey.length >= 30 &&
    !/placeholder|dummy|your_|example/i.test(viteApiKey);
  checks.push({
    id: 'frontend_firebase_api_key',
    target: 'cloudflare_pages_frontend',
    status: isValidFirebaseKey ? 'pass' : 'fail',
    summary: isValidFirebaseKey
      ? 'VITE_FIREBASE_API_KEY is present and matches Firebase Web API key format.'
      : 'VITE_FIREBASE_API_KEY is missing or invalid for Cloudflare Pages production build.',
    remediation: isValidFirebaseKey
      ? undefined
      : 'Configure VITE_FIREBASE_API_KEY in Cloudflare Pages Environment Variables (Production & Preview) and trigger a new build.',
  });

  // 2. Frontend API Base URL for split Cloudflare Pages -> Render deployment
  const viteApiBaseUrl = readKey('VITE_API_BASE_URL');
  const hasHttpsApiBase = /^https:\/\/[a-z0-9.-]+/i.test(viteApiBaseUrl);
  checks.push({
    id: 'frontend_api_base_url',
    target: 'cloudflare_pages_frontend',
    status: hasHttpsApiBase ? 'pass' : 'warn',
    summary: hasHttpsApiBase
      ? `VITE_API_BASE_URL points to HTTPS backend origin (${viteApiBaseUrl}).`
      : 'VITE_API_BASE_URL is unset (defaults to same-origin /api). Required when frontend is hosted on Cloudflare Pages and API is on Render.',
    remediation: hasHttpsApiBase
      ? undefined
      : 'Set VITE_API_BASE_URL in Cloudflare Pages to the Render backend HTTPS URL (e.g., https://nexora-business-ai-api.onrender.com).',
  });

  // 3. Backend Database URL & TLS
  const databaseUrl = readKey('DATABASE_URL');
  const dbSsl = readKey('DB_SSL').toLowerCase();
  const hasExternalDb =
    /^postgres(ql)?:\/\//i.test(databaseUrl) && !/localhost|127\.0\.0\.1/i.test(databaseUrl);
  const sslEnabled =
    dbSsl === 'true' || dbSsl === '1' || /sslmode=(require|verify-full)/i.test(databaseUrl);
  checks.push({
    id: 'backend_neon_database',
    target: 'render_backend',
    status: hasExternalDb && sslEnabled ? 'pass' : 'fail',
    summary:
      hasExternalDb && sslEnabled
        ? 'External PostgreSQL DATABASE_URL with TLS/SSL enforcement is configured.'
        : 'External PostgreSQL DATABASE_URL or TLS enforcement (DB_SSL=true / sslmode=require) is missing.',
    remediation:
      hasExternalDb && sslEnabled
        ? undefined
        : 'Set DATABASE_URL to the Neon PostgreSQL pooled connection string with ?sslmode=require and DB_SSL=true on Render.',
  });

  // 4. Backend Firebase Admin credentials
  const hasFirebaseAdminCreds = Boolean(
    readKey('FIREBASE_SERVICE_ACCOUNT_JSON') ||
      (readKey('FIREBASE_CLIENT_EMAIL') && readKey('FIREBASE_PRIVATE_KEY')) ||
      readKey('GOOGLE_APPLICATION_CREDENTIALS')
  );
  const firebaseProjectId =
    readKey('FIREBASE_PROJECT_ID') || readKey('VITE_FIREBASE_PROJECT_ID');
  checks.push({
    id: 'backend_firebase_admin',
    target: 'render_backend',
    status: hasFirebaseAdminCreds && Boolean(firebaseProjectId) ? 'pass' : 'fail',
    summary:
      hasFirebaseAdminCreds && Boolean(firebaseProjectId)
        ? `Firebase Admin credentials and project ID (${firebaseProjectId}) are configured.`
        : 'Firebase Admin service account credentials or FIREBASE_PROJECT_ID are missing on backend.',
    remediation:
      hasFirebaseAdminCreds && Boolean(firebaseProjectId)
        ? undefined
        : 'Configure FIREBASE_PROJECT_ID=nexora-business-ai-28f3d and FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY) on Render.',
  });

  // 5. Backend CORS Allowed Origins
  const corsOrigins = readKey('CORS_ALLOWED_ORIGINS');
  const originList = corsOrigins
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const hasWildcard = originList.includes('*');
  const hasExplicitHttpsOrigin =
    originList.length > 0 &&
    !hasWildcard &&
    originList.every((o) => /^https:\/\/[a-z0-9.-]+/i.test(o));
  checks.push({
    id: 'backend_cors_origins',
    target: 'render_backend',
    status: hasExplicitHttpsOrigin ? 'pass' : 'fail',
    summary: hasExplicitHttpsOrigin
      ? `CORS_ALLOWED_ORIGINS restricts cross-origin API access to explicit HTTPS origins (${originList.join(', ')}).`
      : hasWildcard
      ? 'CORS_ALLOWED_ORIGINS contains wildcard (*), which is unsafe for production.'
      : 'CORS_ALLOWED_ORIGINS is empty or missing explicit HTTPS frontend origin.',
    remediation: hasExplicitHttpsOrigin
      ? undefined
      : 'Set CORS_ALLOWED_ORIGINS=https://nexora-business-ai.pages.dev on Render.',
  });

  // 6. Controlled Beta Payment Safety Gate (must be disabled during beta)
  const checkoutEnabled = isPaidCheckoutEnabled({
    NODE_ENV: readKey('NODE_ENV') || 'production',
    ENABLE_PAID_CHECKOUT: readKey('ENABLE_PAID_CHECKOUT'),
  });
  checks.push({
    id: 'beta_paid_checkout_gate',
    target: 'payment_safety',
    status: !checkoutEnabled ? 'pass' : 'fail',
    summary: !checkoutEnabled
      ? 'Paid checkout is disabled (ENABLE_PAID_CHECKOUT=false); beta workspaces run safely in trial/sandbox mode without collecting real payments.'
      : 'Paid checkout is ENABLED (ENABLE_PAID_CHECKOUT=true); controlled beta requires paid checkout to remain disabled.',
    remediation: !checkoutEnabled
      ? undefined
      : 'Set ENABLE_PAID_CHECKOUT=false on Render during controlled beta testing.',
  });

  const legalChecklist = getLegalReviewChecklist({
    ...getLaunchLegalConfig(),
    legalEntityName:
      readKey('VITE_LEGAL_ENTITY_NAME') ||
      'NEXORA BUSINESS AI Operator (Configure VITE_LEGAL_ENTITY_NAME before commercial launch)',
    supportEmail: readKey('VITE_SUPPORT_EMAIL') || 'support@nexora-beta.example',
    privacyEmail:
      readKey('VITE_PRIVACY_EMAIL') ||
      readKey('VITE_SUPPORT_EMAIL') ||
      'privacy@nexora-beta.example',
    jurisdictionPlaceholder:
      readKey('VITE_LEGAL_JURISDICTION') ||
      '[Configurable Jurisdiction — Complete with legal counsel prior to public commercial launch]',
  });

  const hasFailingCheck = checks.some((c) => c.status === 'fail');

  return {
    readyForControlledBeta: !hasFailingCheck && !checkoutEnabled,
    paidCheckoutDisabled: !checkoutEnabled,
    checks,
    legalChecklist,
  };
}

