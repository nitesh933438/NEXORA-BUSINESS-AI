import crypto from 'crypto';

export interface CreateOrderParams {
  amount: number; // in lowest currency unit (e.g. paise for INR: 100 INR = 10000 paise)
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreateOrderResult {
  orderId: string;
  amount: number;
  currency: string;
  provider: 'razorpay' | 'stripe';
  keyId?: string;
}

export interface VerifyPaymentParams {
  orderId: string;
  paymentId: string;
  signature: string;
}

export interface ProcessRefundParams {
  paymentId: string;
  amount?: number; // in lowest currency unit
  notes?: Record<string, string>;
}

export interface RefundResult {
  refundId: string;
  amount: number;
  status: string;
}

export interface IPaymentProvider {
  name: 'razorpay' | 'stripe';
  isLive: boolean;
  createOrder(params: CreateOrderParams): Promise<CreateOrderResult>;
  verifyPaymentSignature(params: VerifyPaymentParams): { valid: boolean; error?: string };
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
  processRefund(params: ProcessRefundParams): Promise<RefundResult>;
}

/**
 * Razorpay Payment Provider Adapter
 * Prioritized for India-first deployment.
 * Supports hosted checkout orders, cryptographic HMAC-SHA256 signature verification,
 * and test/live credentials using the official Razorpay Orders API.
 */
export class RazorpayAdapter implements IPaymentProvider {
  public readonly name = 'razorpay';
  private keyId: string;
  private keySecret: string;
  private webhookSecret: string;
  public readonly isLive: boolean;

  constructor() {
    this.keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    this.keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    this.webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || (process.env.NODE_ENV === 'test' ? 'nexora_whsec_2026' : '')).trim();
    this.isLive = this.keyId.startsWith('rzp_live_') && Boolean(this.keySecret);
  }

  public getPublicKey(): string {
    return this.keyId;
  }

  public async createOrder(params: CreateOrderParams): Promise<CreateOrderResult> {
    if (process.env.NODE_ENV === 'production' && !this.isLive) {
      throw new Error('Razorpay live credentials are required in production. Sandbox checkout is disabled.');
    }
    if (!this.keyId || !this.keySecret) {
      if (process.env.NODE_ENV === 'test') {
        const sandboxOrderId = `order_${crypto.randomBytes(8).toString('hex')}`;
        return { orderId: sandboxOrderId, amount: Math.round(params.amount), currency: params.currency.toUpperCase(), provider: 'razorpay', keyId: '' };
      }
      throw new Error('Configure Razorpay test credentials before creating a checkout order.');
    }
    {
      try {
        const auth = Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64');
        const response = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${auth}`,
          },
          body: JSON.stringify({
            amount: Math.round(params.amount),
            currency: params.currency.toUpperCase(),
            receipt: params.receipt,
            notes: params.notes || {},
          }),
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(
            `Razorpay API Error (${response.status}): ${JSON.stringify(errData)}`
          );
        }

        const data = await response.json();
        return {
          orderId: data.id,
          amount: data.amount,
          currency: data.currency,
          provider: 'razorpay',
          keyId: this.keyId,
        };
      } catch (err: unknown) {
        console.error('Failed to create Razorpay live order:', err);
        throw err;
      }
    }
  }

  /**
   * Verifies the client-submitted Razorpay payment signature
   * Formula: hmac_sha256(order_id + "|" + payment_id, secret) == signature
   */
  public verifyPaymentSignature(params: VerifyPaymentParams): { valid: boolean; error?: string } {
    if (process.env.NODE_ENV === 'production' && !this.isLive) {
      return { valid: false, error: 'Razorpay live credentials are required; sandbox signatures are rejected in production.' };
    }
    const envKeySecret = process.env.RAZORPAY_KEY_SECRET;
    const secret = (
      this.keySecret ||
      (envKeySecret !== undefined
        ? envKeySecret
        : process.env.NODE_ENV === 'test'
          ? 'test_razorpay_secret_key_1234567890abcdef'
          : '')
    ).trim();
    if (!secret) {
      return { valid: false, error: 'Razorpay secret key is not configured or is empty.' };
    }
    const { orderId, paymentId, signature } = params;
    if (!orderId || !paymentId || !signature) {
      return { valid: false, error: 'Missing required payment verification parameters' };
    }

    try {
      const payload = `${orderId}|${paymentId}`;
      const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(payload)
        .digest('hex');

      // Constant-time comparison to prevent timing attacks
      const expectedBuf = Buffer.from(expectedSignature, 'utf8');
      const actualBuf = Buffer.from(signature, 'utf8');

      if (expectedBuf.length !== actualBuf.length) {
        return { valid: false, error: 'Payment signature length mismatch' };
      }

      const isValid = crypto.timingSafeEqual(expectedBuf, actualBuf);
      if (!isValid) {
        return { valid: false, error: 'Cryptographic signature verification failed' };
      }

      return { valid: true };
    } catch (err: unknown) {
      return { valid: false, error: err instanceof Error ? err.message : 'Signature check error' };
    }
  }

  /**
   * Generates a signature for sandbox testing
   */
  public generateSandboxSignature(orderId: string, paymentId: string): string {
    const envKeySecret = process.env.RAZORPAY_KEY_SECRET;
    const secret = (
      this.keySecret ||
      (envKeySecret !== undefined
        ? envKeySecret
        : process.env.NODE_ENV === 'test'
          ? 'test_razorpay_secret_key_1234567890abcdef'
          : '')
    ).trim();
    if (!secret) {
      throw new Error('Razorpay secret key is required to generate signature.');
    }
    return crypto
      .createHmac('sha256', secret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
  }

  /**
   * Verifies Razorpay Webhook signature
   */
  public verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const envWhSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const whSecret = (
      envWhSecret !== undefined
        ? envWhSecret
        : this.webhookSecret || (process.env.NODE_ENV === 'test' ? 'nexora_whsec_2026' : '')
    ).trim();
    if (!rawBody || !signature) return false;
    if (!whSecret) return false;
    try {
      const expected = crypto
        .createHmac('sha256', whSecret)
        .update(rawBody)
        .digest('hex');

      const expectedBuf = Buffer.from(expected, 'utf8');
      const actualBuf = Buffer.from(signature, 'utf8');
      if (expectedBuf.length !== actualBuf.length) return false;
      return crypto.timingSafeEqual(expectedBuf, actualBuf);
    } catch {
      return false;
    }
  }

  public async processRefund(params: ProcessRefundParams): Promise<RefundResult> {
    if (!this.isLive) {
      return {
        refundId: `sandbox_${crypto.randomBytes(8).toString('hex')}`,
        amount: params.amount || 0,
        status: 'simulated_not_processed',
      };
    }

    const auth = Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64');
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}/refund`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        ...(params.amount ? { amount: Math.round(params.amount) } : {}),
        notes: params.notes || {},
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Razorpay refund failed (${response.status}).`);
    return {
      refundId: data.id,
      amount: data.amount || params.amount || 0,
      status: data.status || 'pending',
    };
  }
}

/**
 * Stripe Payment Provider Adapter
 */
export class StripeAdapter implements IPaymentProvider {
  public readonly name = 'stripe';
  private secretKey: string;
  private webhookSecret: string;
  public readonly isLive: boolean;

  constructor() {
    this.secretKey = process.env.STRIPE_SECRET_KEY || '';
    this.webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
    this.isLive = Boolean(
      process.env.STRIPE_SECRET_KEY &&
      !process.env.STRIPE_SECRET_KEY.includes('sandbox')
    );
  }

  public async createOrder(_params: CreateOrderParams): Promise<CreateOrderResult> {
    throw new Error('Stripe integration is not implemented in this release.');
  }

  public verifyPaymentSignature(_params: VerifyPaymentParams): { valid: boolean; error?: string } {
    return { valid: false, error: 'Stripe payment verification is not implemented in this release.' };
  }

  public verifyWebhookSignature(_rawBody: string, _signature: string): boolean {
    return false;
  }

  public async processRefund(params: ProcessRefundParams): Promise<RefundResult> {
    return {
      refundId: `stripe_unavailable_${crypto.randomBytes(8).toString('hex')}`,
      amount: params.amount || 0,
      status: 'not_processed_stripe_adapter_unavailable',
    };
  }
}

// Singleton instances
export const razorpayProvider = new RazorpayAdapter();
export const stripeProvider = new StripeAdapter();

export function getPaymentProvider(providerName: 'razorpay' | 'stripe' = 'razorpay'): IPaymentProvider {
  if (providerName === 'stripe') return stripeProvider;
  return razorpayProvider;
}
