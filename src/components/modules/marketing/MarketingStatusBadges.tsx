import React from 'react';
import { Mail, MessageSquare, Radio, Smartphone } from 'lucide-react';
import { BadgeTone } from '../../../lib/uiComponents.ts';
import { normalizeCampaignStatus } from '../../../lib/marketingModule.ts';

export function getCampaignStatusTone(status: string): BadgeTone {
  switch (normalizeCampaignStatus(status)) {
    case 'running':
      return 'success';
    case 'scheduled':
      return 'info';
    case 'paused':
      return 'warning';
    case 'failed':
      return 'error';
    case 'completed':
    case 'draft':
    default:
      return 'neutral';
  }
}

export function getChannelTone(channel: string): BadgeTone {
  switch (String(channel || '').toLowerCase()) {
    case 'whatsapp':
      return 'success';
    case 'email':
      return 'info';
    case 'sms':
      return 'warning';
    default:
      return 'neutral';
  }
}

export const ChannelIcon: React.FC<{ channel: string; className?: string }> = ({
  channel,
  className = 'w-4 h-4',
}) => {
  switch (String(channel || '').toLowerCase()) {
    case 'email':
      return <Mail className={className} />;
    case 'whatsapp':
      return <MessageSquare className={className} />;
    case 'sms':
      return <Smartphone className={className} />;
    default:
      return <Radio className={className} />;
  }
};

export function formatMarketingDate(raw: string | null | undefined): string {
  if (!raw) return 'Unscheduled';
  const clean = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) {
    const [y, m, d] = clean.slice(0, 10).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (Number.isFinite(dt.getTime())) {
      return dt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  const ts = Date.parse(clean);
  if (!Number.isNaN(ts)) {
    return new Date(ts).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return clean;
}

export function formatMarketingTimestamp(raw: string | null | undefined): string {
  if (!raw) return 'Recently';
  const ts = Date.parse(String(raw));
  if (Number.isNaN(ts)) return String(raw);
  return new Date(ts).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
