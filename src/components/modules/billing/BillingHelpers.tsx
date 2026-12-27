import React from 'react';
import { StatusBadge } from '../../ui/Card.tsx';
import type { BadgeTone } from '../../../lib/uiComponents.ts';
import {
  getInvoiceStatusMeta,
  getSubscriptionStatusMeta,
  getTransactionStatusMeta,
  safeParseNumber,
  type SemanticTone,
  type UsageLimitState,
} from '../../../lib/billingModule.ts';
import type {
  InvoiceStatus,
  PaymentTransactionStatus,
  SubscriptionStatus,
} from '../../../types/billing.ts';

function toBadgeTone(tone: SemanticTone): BadgeTone {
  return tone === 'danger' ? 'error' : tone;
}

export const SubscriptionStatusBadge: React.FC<{
  status: SubscriptionStatus | string | null | undefined;
}> = ({ status }) => {
  const meta = getSubscriptionStatusMeta(status);
  return <StatusBadge tone={toBadgeTone(meta.tone)}>{meta.label}</StatusBadge>;
};

export const InvoiceStatusBadge: React.FC<{
  status: InvoiceStatus | string | null | undefined;
}> = ({ status }) => {
  const meta = getInvoiceStatusMeta(status);
  return <StatusBadge tone={toBadgeTone(meta.tone)}>{meta.label}</StatusBadge>;
};

export const TransactionStatusBadge: React.FC<{
  status: PaymentTransactionStatus | string | null | undefined;
}> = ({ status }) => {
  const meta = getTransactionStatusMeta(status);
  return <StatusBadge tone={toBadgeTone(meta.tone)}>{meta.label}</StatusBadge>;
};

export const UsageLimitBadge: React.FC<{ state: UsageLimitState; label: string }> = ({
  state,
  label,
}) => {
  const tone: BadgeTone =
    state === 'limit_reached'
      ? 'error'
      : state === 'near_limit'
      ? 'warning'
      : state === 'available' || state === 'unlimited'
      ? 'success'
      : 'neutral';
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
};

export function formatMoneyAmount(
  amount: string | number | null | undefined,
  currency = 'INR'
): string {
  const num = safeParseNumber(amount);
  const code = (currency || 'INR').toUpperCase();
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${code} ${num.toFixed(2)}`;
  }
}

export function formatBillingDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatBillingDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function triggerBillingCsvDownload(filename: string, csvText: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
