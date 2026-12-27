import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { RazorpayAdapter } from '../src/services/paymentProvider.ts';
import {
  assertProductionDatabaseConfig,
  hasExternalPostgresConfig,
  resolvePoolConfig,
} from '../src/db/index.ts';

test('F-006: Production database configuration requirements & fail-fast helper logic', () => {
  // Test hasExternalPostgresConfig helper behavior across various env states
  assert.equal(hasExternalPostgresConfig({}), false);
  assert.equal(hasExternalPostgresConfig({ DATABASE_URL: '   ' }), false);
  assert.equal(hasExternalPostgresConfig({ SQL_HOST: '   ' }), false);
  assert.equal(hasExternalPostgresConfig({ DATABASE_URL: 'postgres://user:pass@localhost:5432/db' }), true);
  assert.equal(hasExternalPostgresConfig({ SQL_HOST: 'dpg-xyz.oregon-postgres.render.com' }), true);

  // Fail-closed guard in production (case-insensitive & whitespace-trimmed)
  assert.throws(
    () => assertProductionDatabaseConfig({ NODE_ENV: 'production' }),
    /FATAL: External PostgreSQL configuration/
  );
  assert.throws(
    () =>
      assertProductionDatabaseConfig({
        NODE_ENV: '  PRODUCTION ',
        DATABASE_URL: '   ',
        SQL_HOST: '  \t ',
      }),
    /FATAL: External PostgreSQL configuration/
  );
  assert.throws(
    () => resolvePoolConfig({ NODE_ENV: 'production' }),
    /FATAL: External PostgreSQL configuration/
  );

  // Production with dummy external Postgres config passes guard
  assert.doesNotThrow(() =>
    assertProductionDatabaseConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://dummy:dummy@dummy.example.invalid:5432/dummy',
    })
  );
  assert.doesNotThrow(() =>
    assertProductionDatabaseConfig({
      NODE_ENV: 'production',
      SQL_HOST: 'dummy.example.invalid',
    })
  );

  // Development, test, and unset NODE_ENV continue to allow PGlite fallback
  assert.doesNotThrow(() => assertProductionDatabaseConfig({ NODE_ENV: 'development' }));
  assert.doesNotThrow(() => assertProductionDatabaseConfig({ NODE_ENV: 'test' }));
  assert.doesNotThrow(() => assertProductionDatabaseConfig({}));
  assert.equal(resolvePoolConfig({ NODE_ENV: 'development' }), null);
  assert.equal(resolvePoolConfig({ NODE_ENV: 'test' }), null);
  assert.equal(resolvePoolConfig({}), null);
});

test('F-007: Razorpay payment and webhook signature verification hardens against missing or empty secrets', () => {
  // 1. Adapter with empty keySecret / webhookSecret should fail closed
  const origKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const origWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  try {
    process.env.RAZORPAY_KEY_SECRET = '';
    process.env.RAZORPAY_WEBHOOK_SECRET = '   '; // whitespace only

    const adapter = new RazorpayAdapter();

    // Payment signature verification with empty secret must fail closed
    const paymentResult = adapter.verifyPaymentSignature({
      orderId: 'order_123',
      paymentId: 'pay_456',
      signature: 'some_sig',
    });
    assert.equal(paymentResult.valid, false);
    assert.ok(paymentResult.error?.includes('not configured or is empty'));

    // Webhook signature verification with blank secret must fail closed
    const webhookValid = adapter.verifyWebhookSignature('{"event":"payment.captured"}', 'some_sig');
    assert.equal(webhookValid, false);

    // 2. Adapter with valid secret should verify correct signature and reject incorrect signature
    process.env.RAZORPAY_KEY_SECRET = 'test_secret_key_999';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_888';

    const validAdapter = new RazorpayAdapter();
    const validSig = validAdapter.generateSandboxSignature('order_123', 'pay_456');

    const checkSuccess = validAdapter.verifyPaymentSignature({
      orderId: 'order_123',
      paymentId: 'pay_456',
      signature: validSig,
    });
    assert.equal(checkSuccess.valid, true);

    const checkFail = validAdapter.verifyPaymentSignature({
      orderId: 'order_123',
      paymentId: 'pay_456',
      signature: 'forged_signature_string',
    });
    assert.equal(checkFail.valid, false);

    // Webhook verification test
    const webhookBody = JSON.stringify({ event: 'order.paid' });
    const expectedWebhookSig = crypto
      .createHmac('sha256', 'test_webhook_secret_888')
      .update(webhookBody)
      .digest('hex');

    assert.equal(validAdapter.verifyWebhookSignature(webhookBody, expectedWebhookSig), true);
    assert.equal(validAdapter.verifyWebhookSignature(webhookBody, 'invalid_webhook_sig'), false);

  } finally {
    process.env.RAZORPAY_KEY_SECRET = origKeySecret;
    process.env.RAZORPAY_WEBHOOK_SECRET = origWebhookSecret;
  }
});
