export type AuditActionCategory =
  | 'auth'
  | 'team'
  | 'hr'
  | 'finance'
  | 'operations'
  | 'admin'
  | 'general';

export type AuditSource = 'user' | 'system' | 'automation';
export type AuditStatus = 'success' | 'failure';

export interface AuditRecord {
  id: number;
  organizationId: number;
  actorUserId: number | null;
  actorEmail: string;
  actorName: string | null;
  action: string;
  actionCategory: AuditActionCategory;
  entityType: string;
  entityId: string | null;
  description: string | null;
  oldValues: Record<string, any> | null;
  newValues: Record<string, any> | null;
  requestId: string | null;
  source: AuditSource;
  ipAddress: string | null;
  userAgent: string | null;
  status: AuditStatus;
  createdAt: string;
}

export interface ValueDiffField {
  key: string;
  label: string;
  oldValue: any;
  newValue: any;
  isModified: boolean;
}

export const CATEGORY_BADGE_CONFIG: Record<
  AuditActionCategory,
  { label: string; tone: 'info' | 'success' | 'warning' | 'error' | 'neutral' }
> = {
  auth: { label: 'Auth & Security', tone: 'warning' },
  team: { label: 'Team & RBAC', tone: 'info' },
  hr: { label: 'HR & Attendance', tone: 'success' },
  finance: { label: 'Finance & Invoicing', tone: 'success' },
  operations: { label: 'Operations & Stock', tone: 'info' },
  admin: { label: 'Governance & Admin', tone: 'warning' },
  general: { label: 'General Activity', tone: 'neutral' },
};

export function formatAuditActionTitle(action: string): string {
  if (!action) return 'Unknown Action';
  return action
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function formatAuditDateTime(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return '—';
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

export function formatAuditRelativeTime(dateInput: string | Date | null | undefined): string {
  if (!dateInput) return 'just now';
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return 'just now';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 45) return 'just now';
  if (diffSec < 90) return '1m ago';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function getAuditActorDisplayName(log: {
  actorName?: string | null;
  actorEmail?: string | null;
}): string {
  if (log.actorName && log.actorName.trim()) return log.actorName.trim();
  if (log.actorEmail && log.actorEmail.trim()) {
    const prefix = log.actorEmail.split('@')[0];
    return prefix
      .split(/[._-]/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return 'System';
}

export function getAuditActorInitials(nameOrEmail?: string | null): string {
  if (!nameOrEmail) return 'SY';
  const clean = nameOrEmail.split('@')[0].trim();
  const parts = clean.split(/[._\s-]+/);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'US';
}

const CLIENT_SENSITIVE_KEY_REGEX =
  /password|passwd|secret|token|api[_-]?key|authorization|bearer|cookie|private[_-]?key|webhook[_-]?secret|credential|hash|session[_-]?id|card[_-]?number|cvv|account[_-]?number|routing[_-]?number|pin|ssn|social[_-]?security|aadhaar|pan[_-]?number|bank[_-]?account|iban|swift[_-]?code|salary/i;

/**
 * Computes deep diff between old and new JSON objects for audit inspection,
 * enforcing defense-in-depth sensitive field redaction on the client.
 */
export function computeValueDiff(
  oldVals: Record<string, any> | null | undefined,
  newVals: Record<string, any> | null | undefined
): ValueDiffField[] {
  const oldObj = (oldVals && typeof oldVals === 'object' && !Array.isArray(oldVals)) ? oldVals : {};
  const newObj = (newVals && typeof newVals === 'object' && !Array.isArray(newVals)) ? newVals : {};

  const allKeys = Array.from(new Set([...Object.keys(oldObj), ...Object.keys(newObj)])).sort();

  return allKeys.map((key) => {
    const isSensitive = CLIENT_SENSITIVE_KEY_REGEX.test(key);
    const oldValue =
      oldObj[key] === undefined ? undefined : isSensitive ? '[REDACTED]' : oldObj[key];
    const newValue =
      newObj[key] === undefined ? undefined : isSensitive ? '[REDACTED]' : newObj[key];
    const isModified = JSON.stringify(oldObj[key]) !== JSON.stringify(newObj[key]);

    const label = key
      .replace(/([A-Z])/g, ' $1')
      .replace(/_/g, ' ')
      .replace(/^\w/, (c) => c.toUpperCase())
      .trim();

    return {
      key,
      label,
      oldValue,
      newValue,
      isModified,
    };
  });
}

/**
 * Groups audit records by calendar date for timeline rendering.
 */
export function groupLogsByDate(logs: AuditRecord[]): Record<string, AuditRecord[]> {
  const groups: Record<string, AuditRecord[]> = {};

  for (const log of logs) {
    const d = new Date(log.createdAt);
    const dateKey = isNaN(d.getTime())
      ? 'Unknown Date'
      : d.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });

    if (!groups[dateKey]) {
      groups[dateKey] = [];
    }
    groups[dateKey].push(log);
  }

  return groups;
}

/**
 * Filters audit records by entity type, ID, and optional organizationId for entity detail timelines.
 */
export function filterLogsByEntity(
  logs: any[],
  entityType: string,
  entityId: string | number,
  organizationId?: number | null
): AuditRecord[] {
  if (!Array.isArray(logs) || !entityType || entityId === undefined || entityId === null) {
    return [];
  }
  const targetIdStr = String(entityId);
  const targetTypeNorm = entityType.trim().toLowerCase();

  return logs
    .filter((log) => {
      if (organizationId !== undefined && organizationId !== null) {
        if (Number(log.organizationId) !== Number(organizationId)) {
          return false;
        }
      }
      const logType = String(log.entityType || '').trim().toLowerCase();
      const logId = String(log.entityId || '').trim();
      return logType === targetTypeNorm && logId === targetIdStr;
    })
    .map((raw) => ({
      id: Number(raw.id),
      organizationId: Number(raw.organizationId),
      actorUserId: raw.actorUserId ? Number(raw.actorUserId) : null,
      actorEmail: String(raw.actorEmail || 'system@nexora.internal'),
      actorName: raw.actorName || null,
      action: String(raw.action || 'ACTIVITY'),
      actionCategory: (raw.actionCategory as AuditActionCategory) || 'general',
      entityType: String(raw.entityType || entityType),
      entityId: String(raw.entityId || entityId),
      description: raw.description || null,
      oldValues: raw.oldValues || null,
      newValues: raw.newValues || null,
      requestId: raw.requestId || null,
      source: (raw.source as AuditSource) || 'user',
      ipAddress: raw.ipAddress || null,
      userAgent: raw.userAgent || null,
      status: (raw.status as AuditStatus) || 'success',
      createdAt: raw.createdAt ? new Date(raw.createdAt).toISOString() : new Date().toISOString(),
    }));
}
