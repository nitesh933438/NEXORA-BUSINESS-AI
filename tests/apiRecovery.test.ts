import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {
  ApiClientError,
  buildApiUrl,
  executeApiRequest,
  isApiClientError,
  looksLikeHtmlPayload,
  normalizeApiPath,
  parseApiResponse,
  resolveApiBaseUrl,
} from '../src/lib/apiClient.ts';
import { createApp } from '../server.ts';

function createMockResponse(options: {
  status: number;
  body: string;
  contentType?: string;
}): Response {
  const headers = new Headers();
  if (options.contentType) {
    headers.set('content-type', options.contentType);
  }
  return new Response(options.body, {
    status: options.status,
    headers,
  });
}

describe('Phase 1 & Phase 2: API Recovery, Express Routing & Workspace Synchronization Tests', () => {
  it('1. Detects 200 OK HTML SPA fallback responses and throws structured api_misconfigured error instead of raw JSON SyntaxError', async () => {
    const htmlFallback = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>NEXORA BUSINESS AI</title></head>
  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
</html>`;

    assert.equal(looksLikeHtmlPayload(htmlFallback, 'text/html; charset=utf-8'), true);
    assert.equal(looksLikeHtmlPayload(htmlFallback, 'application/octet-stream'), true);

    const mockFetch: typeof fetch = async () =>
      createMockResponse({
        status: 200,
        body: htmlFallback,
        contentType: 'text/html; charset=utf-8',
      });

    await assert.rejects(
      async () => {
        await executeApiRequest('/api/me', {
          fetchImpl: mockFetch,
          token: 'test-firebase-jwt',
        });
      },
      (err: unknown) => {
        assert.equal(isApiClientError(err), true);
        const apiErr = err as ApiClientError;
        assert.equal(apiErr.kind, 'api_misconfigured');
        assert.equal(apiErr.code, 'HTML_RESPONSE_INSTEAD_OF_JSON');
        assert.equal(apiErr.statusCode, 200);
        assert.equal(apiErr.isHtmlResponse, true);
        assert.equal(apiErr.endpoint, '/api/me');
        assert.equal(apiErr.message.includes('Unexpected token'), false);
        assert.equal(apiErr.message.includes('frontend HTML instead of JSON'), true);
        return true;
      }
    );
  });

  it('2. Detects 502 and 503 HTML gateway responses and classifies them as backend_unavailable', async () => {
    const badGatewayHtml = `<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><p>Render service suspended</p></body></html>`;
    const serviceUnavailableHtml = `<!DOCTYPE html><html><head><title>503 Service Unavailable</title></head><body>Service temporarily unavailable</body></html>`;

    for (const [status, body] of [
      [502, badGatewayHtml],
      [503, serviceUnavailableHtml],
    ] as const) {
      const res = createMockResponse({
        status,
        body,
        contentType: 'text/html',
      });

      await assert.rejects(
        async () => {
          await parseApiResponse(res, '/api/me');
        },
        (err: unknown) => {
          assert.equal(isApiClientError(err), true);
          const apiErr = err as ApiClientError;
          assert.equal(apiErr.kind, 'backend_unavailable');
          assert.equal(apiErr.code, 'BACKEND_GATEWAY_HTML');
          assert.equal(apiErr.statusCode, status);
          assert.equal(apiErr.isHtmlResponse, true);
          return true;
        }
      );
    }
  });

  it('3. Parses valid JSON responses and supports VITE_API_BASE_URL and same-origin path normalization', async () => {
    assert.equal(resolveApiBaseUrl(''), '');
    assert.equal(resolveApiBaseUrl('   '), '');
    assert.equal(resolveApiBaseUrl('/'), '');
    assert.equal(
      resolveApiBaseUrl('https://api.nexora-business-ai.workers.dev/'),
      'https://api.nexora-business-ai.workers.dev'
    );

    const prevApiBaseUrl = process.env.VITE_API_BASE_URL;
    try {
      process.env.VITE_API_BASE_URL = 'https://nexora-business-ai-api.onrender.com/';
      assert.equal(
        resolveApiBaseUrl(),
        'https://nexora-business-ai-api.onrender.com'
      );
      assert.equal(
        buildApiUrl('/api/me'),
        'https://nexora-business-ai-api.onrender.com/api/me'
      );
    } finally {
      if (prevApiBaseUrl === undefined) {
        delete process.env.VITE_API_BASE_URL;
      } else {
        process.env.VITE_API_BASE_URL = prevApiBaseUrl;
      }
    }

    assert.equal(normalizeApiPath('/api/me'), '/api/me');
    assert.equal(normalizeApiPath('me'), '/api/me');
    assert.equal(normalizeApiPath('/healthz'), '/healthz');
    assert.equal(normalizeApiPath('/readyz'), '/readyz');
    assert.equal(normalizeApiPath('/organizations/42/bundle'), '/api/organizations/42/bundle');
    assert.equal(normalizeApiPath('/customers', 42), '/api/organizations/42/customers');
    assert.equal(normalizeApiPath('analytics/summary?range=30d', 15), '/api/organizations/15/analytics/summary?range=30d');

    assert.equal(
      buildApiUrl('/api/me', { baseUrl: '' }),
      '/api/me'
    );
    assert.equal(
      buildApiUrl('/customers', {
        activeOrgId: 7,
        baseUrl: 'https://nexora-api.example.com/',
      }),
      'https://nexora-api.example.com/api/organizations/7/customers'
    );
    assert.equal(
      buildApiUrl('/api/me', {
        baseUrl: 'https://nexora-api.example.com/api/',
      }),
      'https://nexora-api.example.com/api/me'
    );

    const payload = {
      user: { id: 1, uid: 'u1', email: 'founder@nexora.ai', fullName: 'Founder', isSuperAdmin: false },
      workspaces: [],
    };

    const result = await executeApiRequest<typeof payload>('/api/me', {
      baseUrl: 'https://nexora-api.example.com',
      token: 'valid-token',
      fetchImpl: async (input) => {
        assert.equal(String(input), 'https://nexora-api.example.com/api/me');
        return createMockResponse({
          status: 200,
          body: JSON.stringify(payload),
          contentType: 'application/json; charset=utf-8',
        });
      },
    });

    assert.deepEqual(result, payload);
  });

  it('4. Preserves Firebase Authorization Bearer tokens and retries once with force-refreshed token on 401', async () => {
    const capturedHeaders: Record<string, string>[] = [];
    const refreshCalls: boolean[] = [];

    const data = await executeApiRequest<{ ok: boolean }>('/api/organizations/10/bundle', {
      devSimulatedRole: 'manager',
      getAuthToken: async (forceRefresh = false) => {
        refreshCalls.push(forceRefresh);
        return forceRefresh ? 'fresh-firebase-token-v2' : 'expired-firebase-token-v1';
      },
      fetchImpl: async (_url, init) => {
        const hdrs = (init?.headers || {}) as Record<string, string>;
        capturedHeaders.push(hdrs);
        if (capturedHeaders.length === 1) {
          return createMockResponse({
            status: 401,
            body: JSON.stringify({ error: 'Token expired', code: 'TOKEN_EXPIRED' }),
            contentType: 'application/json',
          });
        }
        return createMockResponse({
          status: 200,
          body: JSON.stringify({ ok: true }),
          contentType: 'application/json',
        });
      },
    });

    assert.deepEqual(data, { ok: true });
    assert.deepEqual(refreshCalls, [false, true]);
    assert.equal(capturedHeaders.length, 2);
    assert.equal(capturedHeaders[0].Authorization, 'Bearer expired-firebase-token-v1');
    assert.equal(capturedHeaders[1].Authorization, 'Bearer fresh-firebase-token-v2');
    assert.equal(capturedHeaders[1]['X-Nexora-Dev-Role-Simulation'], 'manager');
  });

  it('5. Classifies 401, 403, 404, 429, 500, and network errors into structured ApiClientError instances', async () => {
    const statusMatrix: Array<{
      status: number;
      body: Record<string, any>;
      expectedKind: string;
      expectedCode: string;
    }> = [
      {
        status: 401,
        body: { error: 'Invalid Firebase ID token', code: 'AUTH_INVALID_TOKEN' },
        expectedKind: 'unauthorized',
        expectedCode: 'AUTH_INVALID_TOKEN',
      },
      {
        status: 403,
        body: { error: 'Insufficient role permissions', code: 'RBAC_FORBIDDEN' },
        expectedKind: 'forbidden',
        expectedCode: 'RBAC_FORBIDDEN',
      },
      {
        status: 404,
        body: { error: 'Customer not found', code: 'NOT_FOUND' },
        expectedKind: 'not_found',
        expectedCode: 'NOT_FOUND',
      },
      {
        status: 429,
        body: { error: 'Rate limit exceeded', code: 'RATE_LIMIT_EXCEEDED' },
        expectedKind: 'rate_limited',
        expectedCode: 'RATE_LIMIT_EXCEEDED',
      },
      {
        status: 500,
        body: { error: 'Database query failed', code: 'DB_ERROR' },
        expectedKind: 'server_error',
        expectedCode: 'DB_ERROR',
      },
    ];

    for (const item of statusMatrix) {
      await assert.rejects(
        async () => {
          await executeApiRequest('/api/test', {
            retryOnUnauthorized: false,
            fetchImpl: async () =>
              createMockResponse({
                status: item.status,
                body: JSON.stringify(item.body),
                contentType: 'application/json',
              }),
          });
        },
        (err: unknown) => {
          assert.equal(isApiClientError(err), true);
          const apiErr = err as ApiClientError;
          assert.equal(apiErr.statusCode, item.status);
          assert.equal(apiErr.kind, item.expectedKind);
          assert.equal(apiErr.code, item.expectedCode);
          assert.equal(apiErr.message, item.body.error);
          return true;
        }
      );
    }

    // Network connection error (e.g. fetch TypeError: Failed to fetch)
    await assert.rejects(
      async () => {
        await executeApiRequest('/api/me', {
          fetchImpl: async () => {
            throw new TypeError('Failed to fetch');
          },
        });
      },
      (err: unknown) => {
        assert.equal(isApiClientError(err), true);
        const apiErr = err as ApiClientError;
        assert.equal(apiErr.kind, 'backend_unavailable');
        assert.equal(apiErr.code, 'NETWORK_REQUEST_FAILED');
        assert.equal(apiErr.statusCode, 0);
        return true;
      }
    );
  });

  describe('Express Server API 404 Isolation & Configurable CORS', () => {
    let server: http.Server;
    let baseUrl = '';
    const originalCors = process.env.CORS_ALLOWED_ORIGINS;

    after(async () => {
      process.env.CORS_ALLOWED_ORIGINS = originalCors;
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('6. Returns JSON 404 for unmatched /api/* routes and supports CORS_ALLOWED_ORIGINS preflight and headers', async () => {
      process.env.CORS_ALLOWED_ORIGINS = 'https://nexora-business-ai.pages.dev, http://localhost:3000';
      const app = createApp();

      // Simulate production SPA fallback mounted after createApp() routes
      app.get('*', (_req, res) => {
        res.status(200).type('text/html').send('<!doctype html><html><body>SPA Fallback</body></html>');
      });

      server = await new Promise<http.Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const address = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${address.port}`;

      // 1) Unknown GET /api/* route MUST return JSON 404, NOT the SPA HTML fallback
      const unknownGetRes = await fetch(`${baseUrl}/api/unknown-endpoint-xyz`, {
        headers: {
          Origin: 'https://nexora-business-ai.pages.dev',
          Authorization: 'Bearer test-token-123',
        },
      });
      assert.equal(unknownGetRes.status, 404);
      assert.equal(
        (unknownGetRes.headers.get('content-type') || '').includes('application/json'),
        true
      );
      assert.equal(
        unknownGetRes.headers.get('access-control-allow-origin'),
        'https://nexora-business-ai.pages.dev'
      );
      const unknownGetBody = await unknownGetRes.json();
      assert.equal(unknownGetBody.code, 'API_ENDPOINT_NOT_FOUND');
      assert.equal(typeof unknownGetBody.error, 'string');

      // 2) Unknown POST /api/* route MUST also return JSON 404
      const unknownPostRes = await fetch(`${baseUrl}/api/organizations/1/nonexistent-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ test: true }),
      });
      assert.equal(unknownPostRes.status, 404);
      const unknownPostBody = await unknownPostRes.json();
      assert.equal(unknownPostBody.code, 'API_ENDPOINT_NOT_FOUND');

      // 3) CORS preflight OPTIONS on /api/* returns 204 with allowed headers
      const preflightRes = await fetch(`${baseUrl}/api/me`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://nexora-business-ai.pages.dev',
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'Authorization, Content-Type',
        },
      });
      assert.equal(preflightRes.status, 204);
      assert.equal(
        preflightRes.headers.get('access-control-allow-origin'),
        'https://nexora-business-ai.pages.dev'
      );
      assert.equal(
        (preflightRes.headers.get('access-control-allow-headers') || '').includes('Authorization'),
        true
      );

      // 4) Non-API frontend route still falls through to the SPA index.html
      const spaRouteRes = await fetch(`${baseUrl}/dashboard/overview`);
      assert.equal(spaRouteRes.status, 200);
      assert.equal((spaRouteRes.headers.get('content-type') || '').includes('text/html'), true);
      const spaHtml = await spaRouteRes.text();
      assert.equal(spaHtml.includes('<!doctype html>'), true);
    });
  });

  it('7. Verifies WorkspaceContext, AppShell, AnalyticsDashboardView, and ReportBuilderView integrate with apiClient and Phase 2 recovery states', () => {
    const apiClientSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/apiClient.ts'),
      'utf8'
    );
    assert.equal(apiClientSrc.includes('import.meta.env.VITE_API_BASE_URL'), true);
    assert.equal(
      /import\.meta(?:\s+as\s+\w+)?\s*\)?\s*\?\.\s*env|import\.meta\.env\s*\?\.\s*VITE_API_BASE_URL/.test(
        apiClientSrc
      ),
      false
    );

    const workspaceCtxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/WorkspaceContext.tsx'),
      'utf8'
    );
    const appShellSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
      'utf8'
    );
    const analyticsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AnalyticsDashboardView.tsx'),
      'utf8'
    );
    const reportBuilderSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ReportBuilderView.tsx'),
      'utf8'
    );

    // WorkspaceContext uses executeApiRequest, defines all 6 sync states, and exposes apiRequest delegating to executeApiRequest
    assert.equal(workspaceCtxSrc.includes('executeApiRequest'), true);
    assert.match(
      workspaceCtxSrc,
      /const\s+apiRequest\s*=\s*useCallback\([\s\S]*?executeApiRequest/
    );
    assert.match(workspaceCtxSrc, /<WorkspaceContext\.Provider[\s\S]*?\bapiRequest\b/);
    assert.equal(workspaceCtxSrc.includes("'auth_loading'"), true);
    assert.equal(workspaceCtxSrc.includes("'backend_unavailable'"), true);
    assert.equal(workspaceCtxSrc.includes("'api_misconfigured'"), true);
    assert.equal(workspaceCtxSrc.includes("'zero_organizations'"), true);
    assert.equal(workspaceCtxSrc.includes("'ready'"), true);
    assert.equal(workspaceCtxSrc.includes("'sync_error'"), true);

    // AppShell implements Connection Recovery screen and Create Your First Business Workspace screen
    assert.equal(appShellSrc.includes('NEXORA CONNECTION RECOVERY'), true);
    assert.equal(appShellSrc.includes('Retry Connection'), true);
    assert.equal(appShellSrc.includes('Create Your First Business Workspace'), true);
    assert.equal(appShellSrc.includes('firstOrgInFlightRef'), true);

    // AnalyticsDashboardView uses executeApiRequest directly, and ReportBuilderView delegates via useWorkspace().apiRequest -> executeApiRequest; neither uses raw fetch()
    assert.equal(analyticsSrc.includes('executeApiRequest'), true);
    assert.equal(/\bfetch\s*\(/.test(analyticsSrc), false);
    assert.equal(reportBuilderSrc.includes('useWorkspace()'), true);
    assert.match(reportBuilderSrc, /\bapiRequest\s*(?:<[^>]*>)?\s*\(/);
    assert.equal(/\bfetch\s*\(/.test(reportBuilderSrc), false);
  });
});
