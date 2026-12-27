import React from 'react';
import {
  Bell,
  Briefcase,
  CalendarClock,
  CreditCard,
  Megaphone,
  MessageSquare,
  Shield,
  ShoppingCart,
  Users,
  Workflow,
  Info,
} from 'lucide-react';
import { StatusBadge } from '../../ui/Card.tsx';
import type { BadgeTone } from '../../../lib/uiComponents.ts';
import type {
  NotificationCategoryKey,
  NotificationPriority,
} from '../../../lib/notificationsModule.ts';

export function getNotificationCategoryIcon(
  category: NotificationCategoryKey
): React.FC<{ className?: string }> {
  switch (category) {
    case 'sales_orders':
      return ShoppingCart;
    case 'crm_leads':
      return Users;
    case 'finance_payments':
      return CreditCard;
    case 'employees_hr':
      return Users;
    case 'attendance_leave':
      return CalendarClock;
    case 'projects_tasks':
      return Briefcase;
    case 'marketing':
      return Megaphone;
    case 'whatsapp':
      return MessageSquare;
    case 'ai_automation':
      return Workflow;
    case 'system_security':
      return Shield;
    case 'general':
    default:
      return Info;
  }
}

export const NotificationReadStatusBadge: React.FC<{ isRead: boolean }> = ({ isRead }) => (
  <StatusBadge tone={isRead ? 'neutral' : 'info'}>
    {isRead ? 'Read' : 'Unread'}
  </StatusBadge>
);

export const NotificationPriorityBadge: React.FC<{ priority: NotificationPriority | null }> = ({
  priority,
}) => {
  if (!priority) return null;
  const map: Record<NotificationPriority, { label: string; tone: BadgeTone }> = {
    urgent: { label: 'Urgent', tone: 'error' },
    high: { label: 'High', tone: 'warning' },
    normal: { label: 'Normal', tone: 'info' },
    low: { label: 'Low', tone: 'neutral' },
  };
  const meta = map[priority];
  return <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>;
};

export function formatNotificationRelativeTime(
  iso: string | null | undefined,
  referenceNowMs = Date.now()
): string {
  if (!iso) return 'Timestamp unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Timestamp unavailable';

  const diffMs = referenceNowMs - d.getTime();
  if (diffMs < 0) {
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatNotificationFullTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Timestamp unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Timestamp unavailable';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function triggerNotificationsCsvDownload(filename: string, csvText: string): void {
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

export { Bell };
