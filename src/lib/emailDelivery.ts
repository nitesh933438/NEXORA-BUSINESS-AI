import { isValidEmail, normalizeEmail, sanitizeText } from './validation.ts';

export interface EmailDeliveryInput {
  to: string;
  subject: string;
  html: string;
  text?: string;
  idempotencyKey: string;
}

export interface EmailDeliveryResult {
  provider: 'resend';
  messageId: string;
}

type EmailFetch = typeof fetch;

export async function sendEmailWithResend(
  input: EmailDeliveryInput,
  fetchImpl: EmailFetch = fetch
): Promise<EmailDeliveryResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();

  if (!apiKey || !from) {
    throw new Error('Email delivery is not configured. Set RESEND_API_KEY and EMAIL_FROM on the server.');
  }

  const to = normalizeEmail(input.to);
  if (!isValidEmail(to)) throw new Error('Email delivery recipient is invalid.');
  if (!isValidEmail(from.replace(/^.*<([^>]+)>$/, '$1').trim())) {
    throw new Error('EMAIL_FROM must contain a valid sender email address.');
  }

  const subject = sanitizeText(input.subject, 150);
  if (!subject) throw new Error('Email subject is required.');
  if (typeof input.html !== 'string' || !input.html.trim() || input.html.length > 200_000) {
    throw new Error('Email HTML body is missing or exceeds the allowed size.');
  }
  if (input.text !== undefined && (typeof input.text !== 'string' || input.text.length > 100_000)) {
    throw new Error('Email text body exceeds the allowed size.');
  }
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) {
    throw new Error('A valid email idempotency key is required.');
  }

  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const responseText = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = responseText ? JSON.parse(responseText) as Record<string, unknown> : {};
  } catch {
    data = {};
  }

  if (!response.ok) {
    const providerMessage = typeof data.message === 'string' ? sanitizeText(data.message, 250) : '';
    throw new Error(`Email provider rejected the request (HTTP ${response.status})${providerMessage ? `: ${providerMessage}` : '.'}`);
  }

  if (typeof data.id !== 'string' || !data.id.trim()) {
    throw new Error('Email provider returned an invalid success response.');
  }

  return { provider: 'resend', messageId: data.id };
}
