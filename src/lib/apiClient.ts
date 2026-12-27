export type ApiErrorKind =
  | 'backend_unavailable'
  | 'api_misconfigured'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'validation_error'
  | 'server_error'
  | 'unknown_error';

export interface ApiClientErrorInit {
  message: string;
  statusCode: number;
  code: string;
  kind: ApiErrorKind;
  endpoint: string;
  isHtmlResponse?: boolean;
  details?: Record<string, any>;
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly kind: ApiErrorKind;
  public readonly endpoint: string;
  public readonly isHtmlResponse: boolean;
  public readonly details?: Record<string, any>;

  constructor(init: ApiClientErrorInit) {
    super(init.message);
    this.name = 'ApiClientError';
    this.statusCode = init.statusCode;
    this.code = init.code;
    this.kind = init.kind;
    this.endpoint = init.endpoint;
    this.isHtmlResponse = Boolean(init.isHtmlResponse);
    this.details = init.details;
  }
}

export function isApiClientError(err: unknown): err is ApiClientError {
  return err instanceof ApiClientError || (err as any)?.name === 'ApiClientError';
}

/**
 * Resolves the configured API base URL from explicit override, Vite runtime env, or Node process.env.
 * Returns an empty string for same-origin requests.
 */
export function resolveApiBaseUrl(explicitBaseUrl?: string): string {
  const raw =
    explicitBaseUrl !== undefined
      ? explicitBaseUrl
      : ((typeof import.meta !== 'undefined' && import.meta.env
          ? import.meta.env.VITE_API_BASE_URL
          : undefined) ??
        (typeof process !== 'undefined' ? process.env?.VITE_API_BASE_URL : '') ??
        '');

  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === '/') {
    return '';
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * Normalizes an API subPath into a canonical `/api/...` path.
 */
export function normalizeApiPath(subPath: string, activeOrgId?: number | null): string {
  const raw = String(subPath || '').trim();
  if (!raw) {
    throw new ApiClientError({
      message: 'API request path cannot be empty.',
      statusCode: 400,
      code: 'INVALID_API_PATH',
      kind: 'validation_error',
      endpoint: '',
    });
  }

  // Collapse multiple consecutive slashes while preserving query strings
  const [pathPart, queryPart] = raw.split('?');
  const cleanPath = ('/' + pathPart.replace(/^\/+/, '')).replace(/\/{2,}/g, '/');
  const suffix = queryPart !== undefined ? `?${queryPart}` : '';

  if (
    cleanPath === '/api' ||
    cleanPath.startsWith('/api/') ||
    cleanPath === '/healthz' ||
    cleanPath === '/readyz'
  ) {
    return `${cleanPath}${suffix}`;
  }

  if (
    cleanPath === '/me' ||
    cleanPath.startsWith('/organizations') ||
    cleanPath.startsWith('/workspaces') ||
    cleanPath.startsWith('/invitations') ||
    cleanPath.startsWith('/super-admin') ||
    cleanPath.startsWith('/billing')
  ) {
    return `/api${cleanPath}${suffix}`;
  }

  if (!activeOrgId) {
    throw new ApiClientError({
      message: 'No active organization selected',
      statusCode: 400,
      code: 'NO_ACTIVE_ORGANIZATION',
      kind: 'validation_error',
      endpoint: cleanPath,
    });
  }

  return `/api/organizations/${activeOrgId}${cleanPath}${suffix}`;
}

/**
 * Builds the full URL for an API request, combining VITE_API_BASE_URL (when configured) and normalized path.
 */
export function buildApiUrl(
  subPath: string,
  options?: {
    activeOrgId?: number | null;
    baseUrl?: string;
  }
): string {
  const normalizedPath = normalizeApiPath(subPath, options?.activeOrgId);
  const baseUrl = resolveApiBaseUrl(options?.baseUrl);
  if (!baseUrl) {
    return normalizedPath;
  }
  // If baseUrl already ends with /api and normalizedPath starts with /api/, deduplicate the /api prefix
  if (baseUrl.endsWith('/api') && normalizedPath.startsWith('/api/')) {
    return `${baseUrl}${normalizedPath.slice(4)}`;
  }
  return `${baseUrl}${normalizedPath}`;
}

/**
 * Detects whether a response body or Content-Type header represents an HTML document
 * (such as a Cloudflare Pages SPA index.html fallback or a 502/503 gateway error page).
 */
export function looksLikeHtmlPayload(rawText: string, contentType?: string | null): boolean {
  const normalizedCt = String(contentType || '').toLowerCase();
  if (normalizedCt.includes('text/html') || normalizedCt.includes('application/xhtml+xml')) {
    return true;
  }
  const sample = String(rawText || '').trimStart().slice(0, 256).toLowerCase();
  if (!sample) return false;
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    /^<!--[\s\S]*?-->\s*<!doctype html/i.test(sample) ||
    /^<!--[\s\S]*?-->\s*<html/i.test(sample)
  );
}

export function classifyHttpStatus(status: number): {
  kind: ApiErrorKind;
  defaultCode: string;
  defaultMessage: string;
} {
  if (status === 401) {
    return {
      kind: 'unauthorized',
      defaultCode: 'AUTH_UNAUTHORIZED',
      defaultMessage: 'Authentication required or session expired. Please sign in again.',
    };
  }
  if (status === 403) {
    return {
      kind: 'forbidden',
      defaultCode: 'ACCESS_FORBIDDEN',
      defaultMessage: 'You do not have permission to perform this action in this workspace.',
    };
  }
  if (status === 404) {
    return {
      kind: 'not_found',
      defaultCode: 'RESOURCE_NOT_FOUND',
      defaultMessage: 'The requested API resource or endpoint was not found.',
    };
  }
  if (status === 429) {
    return {
      kind: 'rate_limited',
      defaultCode: 'RATE_LIMITED',
      defaultMessage: 'Too many requests. Please wait a moment and try again.',
    };
  }
  if (status === 502 || status === 503 || status === 504) {
    return {
      kind: 'backend_unavailable',
      defaultCode: 'BACKEND_UNAVAILABLE',
      defaultMessage:
        'The NEXORA backend service is temporarily unavailable or unreachable. Please try again shortly.',
    };
  }
  if (status >= 500) {
    return {
      kind: 'server_error',
      defaultCode: 'INTERNAL_SERVER_ERROR',
      defaultMessage: 'The NEXORA server encountered an unexpected error.',
    };
  }
  if (status === 400 || status === 409 || status === 413 || status === 422) {
    return {
      kind: 'validation_error',
      defaultCode: 'REQUEST_VALIDATION_ERROR',
      defaultMessage: 'The request could not be processed due to invalid data.',
    };
  }
  return {
    kind: 'unknown_error',
    defaultCode: `HTTP_${status || 0}`,
    defaultMessage: `Request failed with status ${status || 'unknown'}.`,
  };
}

/**
 * Safely parses a fetch Response, detecting HTML SPA fallbacks and gateway errors
 * before attempting JSON parsing, and converting non-2xx statuses into structured ApiClientErrors.
 */
export async function parseApiResponse<T = any>(res: Response, endpoint: string): Promise<T> {
  const contentType = res.headers?.get?.('content-type') || '';
  const rawText = await res.text();

  if (looksLikeHtmlPayload(rawText, contentType)) {
    if (res.status === 502 || res.status === 503 || res.status === 504 || res.status >= 500) {
      throw new ApiClientError({
        message: `The NEXORA backend service is currently unavailable (HTTP ${res.status} gateway response). Please verify the backend service is online and retry.`,
        statusCode: res.status,
        code: 'BACKEND_GATEWAY_HTML',
        kind: 'backend_unavailable',
        isHtmlResponse: true,
        endpoint,
      });
    }

    throw new ApiClientError({
      message:
        'API request returned frontend HTML instead of JSON. Ensure /api/* routing or VITE_API_BASE_URL points to the NEXORA backend API rather than the static SPA fallback.',
      statusCode: res.status || 200,
      code: 'HTML_RESPONSE_INSTEAD_OF_JSON',
      kind: 'api_misconfigured',
      isHtmlResponse: true,
      endpoint,
    });
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    if (!res.ok) {
      const classified = classifyHttpStatus(res.status);
      throw new ApiClientError({
        message: classified.defaultMessage,
        statusCode: res.status,
        code: classified.defaultCode,
        kind: classified.kind,
        isHtmlResponse: false,
        endpoint,
      });
    }
    return {} as T;
  }

  let parsed: any;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    if (res.status === 502 || res.status === 503 || res.status === 504 || res.status >= 500) {
      throw new ApiClientError({
        message: `The NEXORA backend service is unavailable or returned an invalid response (HTTP ${res.status}).`,
        statusCode: res.status,
        code: 'BACKEND_NON_JSON_ERROR',
        kind: 'backend_unavailable',
        isHtmlResponse: false,
        endpoint,
      });
    }
    throw new ApiClientError({
      message: `Received a malformed non-JSON response from ${endpoint} (HTTP ${res.status}).`,
      statusCode: res.status || 200,
      code: 'INVALID_JSON_RESPONSE',
      kind: 'api_misconfigured',
      isHtmlResponse: false,
      endpoint,
    });
  }

  if (!res.ok) {
    const classified = classifyHttpStatus(res.status);
    const serverMessage =
      typeof parsed?.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : typeof parsed?.message === 'string' && parsed.message.trim()
          ? parsed.message.trim()
          : classified.defaultMessage;
    const serverCode =
      typeof parsed?.code === 'string' && parsed.code.trim()
        ? parsed.code.trim()
        : classified.defaultCode;

    throw new ApiClientError({
      message: serverMessage,
      statusCode: res.status,
      code: serverCode,
      kind: classified.kind,
      isHtmlResponse: false,
      endpoint,
      details: typeof parsed === 'object' && parsed !== null ? parsed : undefined,
    });
  }

  return parsed as T;
}

export interface ExecuteApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: Record<string, any> | string;
  headers?: Record<string, string>;
  token?: string | null;
  getAuthToken?: (forceRefresh?: boolean) => Promise<string | null>;
  devSimulatedRole?: string | null;
  activeOrgId?: number | null;
  baseUrl?: string;
  signal?: AbortSignal;
  retryOnUnauthorized?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Centralized authenticated API request helper for NEXORA BUSINESS AI.
 * - Normalizes paths and prepends VITE_API_BASE_URL when configured.
 * - Preserves Firebase Authorization Bearer tokens and supports safe token refresh on 401.
 * - Validates Content-Type and detects HTML SPA fallback responses.
 */
export async function executeApiRequest<T = any>(
  subPath: string,
  options?: ExecuteApiRequestOptions
): Promise<T> {
  const method = options?.method || 'GET';
  const endpointUrl = buildApiUrl(subPath, {
    activeOrgId: options?.activeOrgId,
    baseUrl: options?.baseUrl,
  });
  const fetchFn = options?.fetchImpl || globalThis.fetch;

  const buildHeaders = async (forceRefreshToken: boolean): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options?.headers || {}),
    };

    if (options?.body !== undefined && !headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] =
        typeof options.body === 'string' ? 'text/plain;charset=UTF-8' : 'application/json';
    }

    let resolvedToken: string | null | undefined = options?.token;
    if (options?.getAuthToken) {
      resolvedToken = await options.getAuthToken(forceRefreshToken);
    }

    if (resolvedToken && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${resolvedToken}`;
    }

    if (options?.devSimulatedRole) {
      headers['X-Nexora-Dev-Role-Simulation'] = options.devSimulatedRole;
    }

    return headers;
  };

  const serializeBody = (): string | undefined => {
    if (options?.body === undefined) return undefined;
    if (typeof options.body === 'string') return options.body;
    return JSON.stringify(options.body);
  };

  const performFetch = async (forceRefreshToken: boolean): Promise<Response> => {
    const headers = await buildHeaders(forceRefreshToken);
    try {
      return await fetchFn(endpointUrl, {
        method,
        headers,
        ...(options?.body !== undefined ? { body: serializeBody() } : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      if (isApiClientError(err)) {
        throw err;
      }
      throw new ApiClientError({
        message:
          'Unable to reach the NEXORA backend server. Please check your network connection or verify that the backend service is running.',
        statusCode: 0,
        code: 'NETWORK_REQUEST_FAILED',
        kind: 'backend_unavailable',
        isHtmlResponse: false,
        endpoint: endpointUrl,
      });
    }
  };

  let response = await performFetch(false);

  // Safe single retry with force-refreshed Firebase ID token on 401 Unauthorized
  if (
    response.status === 401 &&
    options?.getAuthToken &&
    options?.retryOnUnauthorized !== false
  ) {
    try {
      response = await performFetch(true);
    } catch (retryErr) {
      if ((retryErr as any)?.name === 'AbortError') {
        throw retryErr;
      }
      // Fall through to parse or throw the retry error
      throw retryErr;
    }
  }

  return parseApiResponse<T>(response, endpointUrl);
}

/**
 * Centralized authenticated file/artifact download helper for CSV, Excel CSV, and HTML exports.
 * Reuses buildApiUrl, Authorization Bearer tokens, 401 token refresh, and structured error handling.
 */
export async function executeApiBlobRequest(
  subPath: string,
  options?: ExecuteApiRequestOptions
): Promise<{ blob: Blob; filename: string | null; contentType: string }> {
  const method = options?.method || 'GET';
  const endpointUrl = buildApiUrl(subPath, {
    activeOrgId: options?.activeOrgId,
    baseUrl: options?.baseUrl,
  });
  const fetchFn = options?.fetchImpl || globalThis.fetch;

  const buildHeaders = async (forceRefreshToken: boolean): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      ...(options?.headers || {}),
    };

    if (options?.body !== undefined && !headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] =
        typeof options.body === 'string' ? 'text/plain;charset=UTF-8' : 'application/json';
    }

    let resolvedToken: string | null | undefined = options?.token;
    if (options?.getAuthToken) {
      resolvedToken = await options.getAuthToken(forceRefreshToken);
    }

    if (resolvedToken && !headers.Authorization && !headers.authorization) {
      headers.Authorization = `Bearer ${resolvedToken}`;
    }

    if (options?.devSimulatedRole) {
      headers['X-Nexora-Dev-Role-Simulation'] = options.devSimulatedRole;
    }

    return headers;
  };

  const serializeBody = (): string | undefined => {
    if (options?.body === undefined) return undefined;
    if (typeof options.body === 'string') return options.body;
    return JSON.stringify(options.body);
  };

  const performDownload = async (forceRefreshToken: boolean): Promise<Response> => {
    const headers = await buildHeaders(forceRefreshToken);
    try {
      return await fetchFn(endpointUrl, {
        method,
        headers,
        ...(options?.body !== undefined ? { body: serializeBody() } : {}),
        ...(options?.signal ? { signal: options.signal } : {}),
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || isApiClientError(err)) {
        throw err;
      }
      throw new ApiClientError({
        message: 'Unable to reach the NEXORA backend server for report export.',
        statusCode: 0,
        code: 'NETWORK_REQUEST_FAILED',
        kind: 'backend_unavailable',
        isHtmlResponse: false,
        endpoint: endpointUrl,
      });
    }
  };

  let response = await performDownload(false);
  if (
    response.status === 401 &&
    options?.getAuthToken &&
    options?.retryOnUnauthorized !== false
  ) {
    response = await performDownload(true);
  }

  if (!response.ok) {
    const classified = classifyHttpStatus(response.status);
    let serverMessage = classified.defaultMessage;
    let serverCode = classified.defaultCode;
    try {
      const parsed = await response.json();
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        serverMessage = parsed.error.trim();
      }
      if (typeof parsed?.code === 'string' && parsed.code.trim()) {
        serverCode = parsed.code.trim();
      }
    } catch {
      // non-JSON error body; keep classified message
    }
    throw new ApiClientError({
      message: serverMessage,
      statusCode: response.status,
      code: serverCode,
      kind: classified.kind,
      isHtmlResponse: false,
      endpoint: endpointUrl,
    });
  }

  const blob = await response.blob();
  const disposition = response.headers?.get?.('content-disposition') || '';
  const filenameMatch = /filename="([^"]+)"/i.exec(disposition);
  return {
    blob,
    filename: filenameMatch?.[1] || null,
    contentType: response.headers?.get?.('content-type') || 'application/octet-stream',
  };
}
