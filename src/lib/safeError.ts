const BEARER_OR_BASIC_REGEX = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const CONNECTION_STRING_REGEX = /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"'`]+/gi;
const SECRET_PARAM_REGEX =
  /\b(password|passwd|pwd|secret|token|access_token|refresh_token|api_?key|client_secret|private_key|webhook_?secret|signature)\s*([:=])\s*([^\s,;}"']+)/gi;
const PROVIDER_KEY_REGEX =
  /\b(rzp_(?:live|test)_[A-Za-z0-9]+|sk_(?:live|test)_[A-Za-z0-9]+|pk_(?:live|test)_[A-Za-z0-9]+|whsec_[A-Za-z0-9]+|AIza[0-9A-Za-z_-]{16,})\b/g;
const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

export function redactSensitiveText(input: unknown, maxLength = 500): string {
  if (input === null || input === undefined) return '';
  let text = typeof input === 'string' ? input : String(input);
  text = text
    .replace(CONNECTION_STRING_REGEX, '$1://[REDACTED]')
    .replace(BEARER_OR_BASIC_REGEX, '$1 [REDACTED]')
    .replace(SECRET_PARAM_REGEX, '$1$2[REDACTED]')
    .replace(PROVIDER_KEY_REGEX, '[REDACTED_KEY]')
    .replace(JWT_REGEX, '[REDACTED_JWT]');
  if (text.length > maxLength) {
    return `${text.slice(0, maxLength)}...`;
  }
  return text;
}

function sanitizeContextValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return redactSensitiveText(value, 240);
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => sanitizeContextValue(item));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 15)) {
      const lower = k.toLowerCase();
      if (
        lower.includes('password') ||
        lower.includes('secret') ||
        lower.includes('token') ||
        lower.includes('authorization') ||
        lower.includes('apikey') ||
        lower.includes('api_key')
      ) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeContextValue(v);
      }
    }
    return out;
  }
  return redactSensitiveText(value, 240);
}

export interface SafeErrorLogPayload {
  name: string;
  message: string;
  code?: string;
  pgCode?: string;
  statusCode?: number;
  context?: Record<string, unknown>;
}

export function formatSafeErrorForLog(
  error: unknown,
  context?: Record<string, unknown>
): SafeErrorLogPayload {
  const errObj = error as any;
  const rawName =
    error instanceof Error
      ? error.name
      : typeof errObj?.name === 'string'
        ? errObj.name
        : 'UnknownError';
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof errObj?.message === 'string'
          ? errObj.message
          : 'Unexpected error';

  const code =
    typeof errObj?.code === 'string' && errObj.code.trim() ? errObj.code.trim() : undefined;
  const pgCode =
    typeof errObj?.cause?.code === 'string' && errObj.cause.code.trim()
      ? errObj.cause.code.trim()
      : undefined;
  const statusCode =
    typeof errObj?.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj?.status === 'number'
        ? errObj.status
        : undefined;

  return {
    name: redactSensitiveText(rawName, 80) || 'Error',
    message: redactSensitiveText(rawMessage, 500) || 'Unexpected error',
    ...(code ? { code } : {}),
    ...(pgCode ? { pgCode } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...(context ? { context: sanitizeContextValue(context) as Record<string, unknown> } : {}),
  };
}

export function getSafeClientErrorMessage(error: unknown, fallbackMessage: string): string {
  const errObj = error as any;
  if (errObj?.name === 'AppSecurityError' || errObj?.name === 'StorageError') {
    const msg = typeof errObj.message === 'string' ? redactSensitiveText(errObj.message, 320) : '';
    return msg || fallbackMessage;
  }
  return fallbackMessage;
}

const DIAGNOSTIC_SECRET_ENV_KEYS = [
  'DATABASE_URL',
  'SQL_PASSWORD',
  'SQL_HOST',
  'SQL_USER',
  'GEMINI_API_KEY',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'R2_SECRET_ACCESS_KEY',
  'R2_ACCESS_KEY_ID',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  'META_APP_SECRET',
  'WORKER_CRON_SECRET',
  'WHATSAPP_TOKEN_ENCRYPTION_KEY',
] as const;

const EXTRA_SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{12,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(database_url|connection_?string|dsn|sql_password|r2_secret_access_key|worker_cron_secret|gemini_api_key)\s*([:=])\s*([^\s,;}"']+)/gi,
  /(?:\/app\/|\/Users\/|\/home\/|[A-Za-z]:\\)[^\s:)"']+/g,
];

export function sanitizeDiagnosticErrorSummary(
  error: unknown,
  fallbackMessage = 'Diagnostic check failed.',
  maxLength = 220
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : error && typeof error === 'object' && typeof (error as any).message === 'string'
          ? (error as any).message
          : '';

  if (!raw || !raw.trim()) {
    return fallbackMessage;
  }

  // Strip stack traces if any embedded newlines exist
  let text = raw.split(/\r?\n/)[0].replace(/\s+at\s+.*$/, '').trim();
  text = redactSensitiveText(text, maxLength * 2);

  for (const pattern of EXTRA_SECRET_PATTERNS) {
    text = text.replace(pattern, (match: string, key?: string, sep?: string) => {
      if (key && sep) return `${key}${sep}[REDACTED]`;
      return '[REDACTED]';
    });
  }

  // Scrub literal configured secret values if they happen to appear verbatim in an error string
  if (typeof process !== 'undefined' && process.env) {
    for (const envKey of DIAGNOSTIC_SECRET_ENV_KEYS) {
      const val = process.env[envKey]?.trim();
      if (val && val.length >= 6 && text.includes(val)) {
        text = text.split(val).join('[REDACTED]');
      }
    }
  }

  text = text.trim();
  if (!text) return fallbackMessage;
  if (text.length > maxLength) {
    return `${text.slice(0, maxLength - 3)}...`;
  }
  return text;
}

