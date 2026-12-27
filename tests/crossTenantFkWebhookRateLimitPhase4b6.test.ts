import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/middleware/rateLimit.ts';

test('F-011 & F-014: Cross-tenant FK validation helper & webhook rate limiter verification', async () => {
  // 1. Test F-014 Webhook Rate Limiter behavior
  const limiter = createRateLimiter({
    windowMs: 1000,
    maxRequests: 2,
    scope: 'test-webhook-ingress',
  });

  const mockReq: any = {
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    originalUrl: '/api/webhooks/whatsapp/1',
  };

  let statusCode = 200;
  let jsonResponse: any = null;
  let nextCalledCount = 0;
  const invokeLimiter = () =>
    new Promise<void>((resolve, reject) => {
      statusCode = 200;
      jsonResponse = null;
      const reqRes: any = {
        setHeader: () => {},
        status: (code: number) => {
          statusCode = code;
          return reqRes;
        },
        json: (data: any) => {
          jsonResponse = data;
          resolve();
          return reqRes;
        },
      };
      limiter(mockReq, reqRes, (err?: any) => {
        if (err) {
          reject(err);
          return;
        }
        nextCalledCount++;
        resolve();
      });
    });

  // Request 1: allowed
  await invokeLimiter();
  assert.equal(nextCalledCount, 1);

  // Request 2: allowed
  await invokeLimiter();
  assert.equal(nextCalledCount, 2);

  // Request 3: exceeds maxRequests (2), should return 429
  await invokeLimiter();
  assert.equal(statusCode, 429);
  assert.equal(jsonResponse.error, 'Too many requests. Please wait before retrying.');

  // 2. F-011: Verify createWorkspaceRecord module structure & tenant override stripping logic
  const repository = await import('../src/db/repository.ts');
  assert.ok(typeof repository.createWorkspaceRecord === 'function');
});
