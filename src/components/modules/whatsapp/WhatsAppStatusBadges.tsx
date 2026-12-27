import React from 'react';
import {
  CheckCircle2,
  Clock,
  MessageCircle,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { BadgeTone } from '../../../lib/uiComponents.ts';

export function getConversationStatusTone(status: string): BadgeTone {
  const s = String(status || '').toLowerCase();
  if (s === 'resolved') return 'success';
  if (s === 'pending') return 'warning';
  if (s === 'open') return 'info';
  return 'neutral';
}

export function getTemplateStatusTone(status: string): BadgeTone {
  const s = String(status || '').toLowerCase();
  if (s === 'approved') return 'success';
  if (s === 'rejected') return 'error';
  if (s === 'pending') return 'warning';
  return 'neutral';
}

export function getConsentStatusTone(status: string | null): BadgeTone {
  if (status === 'opt_in') return 'success';
  if (status === 'opt_out') return 'error';
  return 'neutral';
}

export function getAccountStatusTone(status: string | null | undefined): BadgeTone {
  const s = String(status || '').toLowerCase();
  if (s === 'connected') return 'success';
  if (s === 'disconnected') return 'error';
  return 'warning';
}

export const ConversationStatusIcon: React.FC<{ status: string; className?: string }> = ({
  status,
  className = 'w-3 h-3',
}) => {
  const s = String(status || '').toLowerCase();
  if (s === 'resolved') return <CheckCircle2 className={className} />;
  if (s === 'pending') return <Clock className={className} />;
  return <MessageCircle className={className} />;
};

export const TemplateStatusIcon: React.FC<{ status: string; className?: string }> = ({
  status,
  className = 'w-3 h-3',
}) => {
  const s = String(status || '').toLowerCase();
  if (s === 'approved') return <ShieldCheck className={className} />;
  if (s === 'rejected') return <XCircle className={className} />;
  return <Clock className={className} />;
};

export function formatWhatsAppDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatWhatsAppTime(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

export function formatWhatsAppTimestamp(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}
