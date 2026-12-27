export type SecurityEventType =
  | 'AUTH_MISSING_TOKEN'
  | 'AUTH_INVALID_TOKEN'
  | 'AUTH_TOKEN_REVOKED'
  | 'AUTH_SESSIONS_REVOKED'
  | 'AUTH_BYPASS_ATTEMPT_BLOCKED'
  | 'ROLE_ELEVATION_ATTEMPT_BLOCKED'
  | 'CROSS_TENANT_ACCESS_DENIED'
  | 'CROSS_TENANT_REFERENCE_BLOCKED'
  | 'INACTIVE_MEMBERSHIP_REJECTED'
  | 'SUPER_ADMIN_ACCESS_DENIED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'RATE_LIMIT_BACKEND_FAILURE'
  | 'VALIDATION_FAILURE'
  | 'SUSPENDED_USER_ACCESS_BLOCKED'
  | 'SUSPENDED_ORGANIZATION_ACCESS_BLOCKED'
  | 'ACCOUNT_DELETION_REQUESTED'
  | 'ACCOUNT_DELETION_REVIEWED'
  | 'ACCOUNT_DELETION_EXECUTED'
  | 'ACCOUNT_DELETION_FAILED'
  | 'WORKER_EXECUTION_FAILED'
  | 'DATABASE_OPERATION_FAILED'
  | 'INVITATION_PRIVILEGE_BLOCKED'
  | 'INVITATION_EMAIL_MISMATCH'
  | 'INVITATION_IDENTITY_REJECTED'
  | 'NOTIFICATION_ACCESS_DENIED'
  | 'NOTIFICATION_BROADCAST_RBAC_DENIED'
  | 'NOTIFICATION_MUTATION_DENIED'
  | 'NOTIFICATION_DELETE_DENIED'
  | 'NOTIFICATION_BULK_DELETE_DENIED';

export interface SecurityLogEntry {
  timestamp: string;
  event: SecurityEventType;
  actorUid?: string;
  actorEmail?: string;
  organizationId?: number;
  ip?: string;
  path?: string;
  details: string;
}

export type OperationalAlertCategory =
  | 'repeated_auth_failures'
  | 'worker_failure'
  | 'database_failure'
  | 'rate_limit_backend_failure';

export type OperationalAlertSeverity = 'warning' | 'critical';

export interface OperationalAlertRecord {
  id: string;
  category: OperationalAlertCategory;
  severity: OperationalAlertSeverity;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  summary: string;
  remediation: string;
  context?: Record<string, string | number | boolean>;
}

const recentSecurityEvents: SecurityLogEntry[] = [];
const operationalAlerts = new Map<string, OperationalAlertRecord>();

// Track repeated auth failures per client IP over a 10-minute rolling window
const AUTH_FAILURE_WINDOW_MS = 10 * 60 * 1000;
const AUTH_FAILURE_ALERT_THRESHOLD = 5;
const authFailuresByIp = new Map<string, number[]>();

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|private[_-]?key|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|cookie|credit[_-]?card|card[_-]?number|cvv|cvc|ssn|tax[_-]?secret|client[_-]?secret|webhook[_-]?secret)/i;

/**
 * Redacts Bearer tokens, JWTs, PEM private keys, API keys, database URLs with credentials,
 * payment card numbers, and inline password/secret fields so production logs never expose
 * sensitive credentials or payment data.
 */
export function redactSensitiveText(input: string): string {
  if (!input || typeof input !== 'string') return '';
  return input
    // PEM private keys
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi,
      '[REDACTED_PRIVATE_KEY]'
    )
    // Bearer tokens
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED_TOKEN]')
    // JWTs (header.payload.signature)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
    // Google / Firebase API keys
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_API_KEY]')
    // Stripe / Razorpay live or test keys
    .replace(/\b(?:sk_live|sk_test|rk_live|rzp_live|rzp_test)_[0-9A-Za-z]{8,}\b/g, '[REDACTED_PAYMENT_KEY]')
    // Postgres/URL embedded credentials
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1[REDACTED_DB_PASS]$2')
    // Potential 13-19 digit payment card sequences
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, (match) => {
      const digitsOnly = match.replace(/[^0-9]/g, '');
      return digitsOnly.length >= 13 && digitsOnly.length <= 19 ? '[REDACTED_CARD_NUMBER]' : match;
    })
    // Key-value secrets (password=..., secret=..., token=..., private_key=...)
    .replace(
      /\b(password|passwd|secret|private_key|api_key|apikey|access_token|refresh_token|id_token|client_secret|webhook_secret|cvv|cvc)\b\s*[:=]\s*["']?[^\s,"'&}]+["']?/gi,
      '$1=[REDACTED]'
    );
}

/**
 * Recursively strips/redacts sensitive fields from structured objects before logging or caching.
 */
export function sanitizeStructuredPayload<T>(value: T, depth = 0): T {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactSensitiveText(value) as unknown as T;
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeStructuredPayload(item, depth + 1)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [key, entryVal] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = sanitizeStructuredPayload(entryVal, depth + 1);
    }
  }
  return out as T;
}

export function maskEmailForLogs(email?: string): string | undefined {
  if (!email || typeof email !== 'string') return undefined;
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 1) return '***';
  return `${trimmed.slice(0, 2)}***${trimmed.slice(atIndex)}`;
}

export function recordOperationalAlert(params: {
  id: string;
  category: OperationalAlertCategory;
  severity: OperationalAlertSeverity;
  summary: string;
  remediation: string;
  context?: Record<string, string | number | boolean>;
}): OperationalAlertRecord {
  const nowIso = new Date().toISOString();
  const safeSummary = redactSensitiveText(params.summary).slice(0, 300);
  const safeRemediation = redactSensitiveText(params.remediation).slice(0, 300);
  const safeContext = params.context
    ? sanitizeStructuredPayload(params.context)
    : undefined;

  const existing = operationalAlerts.get(params.id);
  const record: OperationalAlertRecord = existing
    ? {
        ...existing,
        severity:
          params.severity === 'critical' || existing.severity === 'critical'
            ? 'critical'
            : 'warning',
        count: existing.count + 1,
        lastSeenAt: nowIso,
        summary: safeSummary,
        remediation: safeRemediation,
        ...(safeContext ? { context: safeContext } : {}),
      }
    : {
        id: params.id,
        category: params.category,
        severity: params.severity,
        count: 1,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        summary: safeSummary,
        remediation: safeRemediation,
        ...(safeContext ? { context: safeContext } : {}),
      };

  operationalAlerts.set(params.id, record);
  if (operationalAlerts.size > 100) {
    const oldestKey = operationalAlerts.keys().next().value;
    if (oldestKey) operationalAlerts.delete(oldestKey);
  }

  console.error(
    JSON.stringify({
      channel: 'NEXORA_OPERATIONAL_ALERT',
      timestamp: nowIso,
      alertId: record.id,
      category: record.category,
      severity: record.severity,
      count: record.count,
      summary: record.summary,
      remediation: record.remediation,
      ...(record.context ? { context: record.context } : {}),
    })
  );

  return record;
}

export function getActiveOperationalAlerts(maxAgeMs = 60 * 60 * 1000): OperationalAlertRecord[] {
  const cutoff = Date.now() - maxAgeMs;
  const active: OperationalAlertRecord[] = [];
  for (const [id, alert] of operationalAlerts.entries()) {
    const lastMs = Date.parse(alert.lastSeenAt);
    if (Number.isFinite(lastMs) && lastMs >= cutoff) {
      active.push({ ...alert });
    } else {
      operationalAlerts.delete(id);
    }
  }
  return active.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
}

export function resetOperationalMonitoringForTesting(): void {
  if (process.env.NODE_ENV !== 'test') return;
  operationalAlerts.clear();
  authFailuresByIp.clear();
  recentSecurityEvents.length = 0;
}

function trackRepeatedAuthFailure(ip: string | undefined, event: SecurityEventType, path?: string): void {
  const key = (ip || 'unknown-ip').trim();
  const now = Date.now();
  const existing = authFailuresByIp.get(key) ?? [];
  const withinWindow = existing.filter((ts) => now - ts <= AUTH_FAILURE_WINDOW_MS);
  withinWindow.push(now);
  authFailuresByIp.set(key, withinWindow);

  if (authFailuresByIp.size > 500) {
    const oldestKey = authFailuresByIp.keys().next().value;
    if (oldestKey) authFailuresByIp.delete(oldestKey);
  }

  if (withinWindow.length >= AUTH_FAILURE_ALERT_THRESHOLD) {
    recordOperationalAlert({
      id: `repeated-auth-failure:${key}`,
      category: 'repeated_auth_failures',
      severity: withinWindow.length >= AUTH_FAILURE_ALERT_THRESHOLD * 2 ? 'critical' : 'warning',
      summary: `Repeated authentication failures detected (${withinWindow.length} failed attempts in 10m; latest=${event}).`,
      remediation:
        'Inspect Firebase Auth status, review rate limiting logs, and verify whether traffic is a brute-force or misconfigured client.',
      context: {
        attemptsInWindow: withinWindow.length,
        latestEvent: event,
        ...(path ? { path: path.slice(0, 120) } : {}),
      },
    });
  }
}

export function logSecurityEvent(entry: Omit<SecurityLogEntry, 'timestamp'>): SecurityLogEntry {
  const safeDetails = redactSensitiveText(entry.details || '');
  const fullEntry: SecurityLogEntry = {
    timestamp: new Date().toISOString(),
    ...entry,
    details: safeDetails,
  };

  recentSecurityEvents.unshift(fullEntry);
  if (recentSecurityEvents.length > 200) {
    recentSecurityEvents.pop();
  }

  // Never log raw email addresses in plain server stdout; keep fullEntry in memory audit buffer
  const maskedEmail = maskEmailForLogs(fullEntry.actorEmail);
  console.warn(
    JSON.stringify({
      channel: 'NEXORA_SECURITY_AUDIT',
      timestamp: fullEntry.timestamp,
      event: fullEntry.event,
      actorUid: fullEntry.actorUid || 'anonymous',
      ...(maskedEmail ? { actorEmailMasked: maskedEmail } : {}),
      organizationId: fullEntry.organizationId ?? null,
      ...(fullEntry.path ? { path: fullEntry.path } : {}),
      details: fullEntry.details,
    })
  );

  if (
    entry.event === 'AUTH_INVALID_TOKEN' ||
    entry.event === 'AUTH_TOKEN_REVOKED' ||
    entry.event === 'AUTH_BYPASS_ATTEMPT_BLOCKED'
  ) {
    trackRepeatedAuthFailure(entry.ip, entry.event, entry.path);
  }

  return fullEntry;
}

export function getRecentSecurityEvents(): SecurityLogEntry[] {
  return [...recentSecurityEvents];
}
