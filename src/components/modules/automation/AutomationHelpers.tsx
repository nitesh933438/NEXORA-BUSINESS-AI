import React from 'react';
import { StatusBadge } from '../../ui/index.ts';
import { BadgeTone } from '../../../lib/uiComponents.ts';
import {
  ExecutionStatusId,
  WorkflowLifecycleStatus,
} from '../../../lib/automationModule.ts';

export const WorkflowStatusBadge: React.FC<{ status: WorkflowLifecycleStatus | string }> = ({
  status,
}) => {
  const normalized = String(status || 'draft').toLowerCase();
  const tone: BadgeTone =
    normalized === 'active'
      ? 'success'
      : normalized === 'paused'
        ? 'warning'
        : normalized === 'archived'
          ? 'neutral'
          : 'info';

  return <StatusBadge tone={tone}>{normalized.toUpperCase()}</StatusBadge>;
};

export const ExecutionStatusBadge: React.FC<{ status: ExecutionStatusId | string }> = ({
  status,
}) => {
  const normalized = String(status || 'pending').toLowerCase();
  const tone: BadgeTone =
    normalized === 'completed'
      ? 'success'
      : normalized === 'failed'
        ? 'error'
        : normalized === 'waiting_approval' || normalized === 'delayed'
          ? 'warning'
          : normalized === 'running' || normalized === 'pending'
            ? 'info'
            : 'neutral';

  const label = normalized.replace(/_/g, ' ').toUpperCase();
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
};

export const ApprovalStatusBadge: React.FC<{ status: 'pending' | 'approved' | 'rejected' | string }> = ({
  status,
}) => {
  const normalized = String(status || 'pending').toLowerCase();
  const tone: BadgeTone =
    normalized === 'approved'
      ? 'success'
      : normalized === 'rejected'
        ? 'error'
        : 'warning';

  return <StatusBadge tone={tone}>{normalized.toUpperCase()}</StatusBadge>;
};

export const DlqStatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const normalized = String(status || 'dead_letter').toLowerCase();
  const tone: BadgeTone =
    normalized === 'resolved'
      ? 'success'
      : normalized === 'requeued'
        ? 'info'
        : 'error';

  return <StatusBadge tone={tone}>{normalized.replace(/_/g, ' ').toUpperCase()}</StatusBadge>;
};

export function formatDurationMs(ms: number | null | undefined): string {
  const val = Math.max(0, Number(ms || 0));
  if (val >= 1000) {
    return `${(val / 1000).toFixed(2)}s`;
  }
  return `${val}ms`;
}

export function formatTimestampShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function triggerCsvDownload(filename: string, csvContent: string): boolean {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return true;
}
