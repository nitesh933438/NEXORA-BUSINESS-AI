import {
  normalizePriority,
  normalizeProjDateIso,
  normalizeProjectStatus,
  normalizeTaskStatus,
} from '../../../lib/projectsModule.ts';
import { BadgeTone } from '../../../lib/uiComponents.ts';

export function getProjectStatusTone(status: unknown): BadgeTone {
  switch (normalizeProjectStatus(status)) {
    case 'active':
      return 'info';
    case 'completed':
      return 'success';
    case 'on_hold':
      return 'warning';
    case 'planning':
    case 'archived':
    default:
      return 'neutral';
  }
}

export function getTaskStatusTone(status: unknown): BadgeTone {
  switch (normalizeTaskStatus(status)) {
    case 'done':
      return 'success';
    case 'in_progress':
      return 'info';
    case 'review':
    case 'testing':
      return 'warning';
    case 'blocked':
      return 'error';
    case 'todo':
    default:
      return 'neutral';
  }
}

export function getPriorityTone(priority: unknown): BadgeTone {
  switch (normalizePriority(priority)) {
    case 'urgent':
      return 'error';
    case 'high':
      return 'warning';
    case 'medium':
      return 'info';
    case 'low':
    default:
      return 'neutral';
  }
}

export function formatProjDate(raw: unknown): string {
  const iso = normalizeProjDateIso(raw);
  if (!iso) return '—';
  const dt = new Date(`${iso}T00:00:00Z`);
  if (!Number.isFinite(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatProjTimestamp(raw: unknown): string {
  if (!raw) return '—';
  const dt = new Date(String(raw));
  if (!Number.isFinite(dt.getTime())) return String(raw);
  return dt.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatEstimatedMinutes(minutes: unknown): string {
  const mins = Number(minutes || 0);
  if (!Number.isFinite(mins) || mins <= 0) return '—';
  const hrs = Math.floor(mins / 60);
  const rem = Math.round(mins % 60);
  if (hrs === 0) return `${rem}m`;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}
