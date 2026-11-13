export type SecurityEventType =
  | 'AUTH_MISSING_TOKEN'
  | 'AUTH_INVALID_TOKEN'
  | 'AUTH_BYPASS_ATTEMPT_BLOCKED'
  | 'ROLE_ELEVATION_ATTEMPT_BLOCKED'
  | 'CROSS_TENANT_ACCESS_DENIED'
  | 'CROSS_TENANT_REFERENCE_BLOCKED'
  | 'INACTIVE_MEMBERSHIP_REJECTED'
  | 'SUPER_ADMIN_ACCESS_DENIED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'VALIDATION_FAILURE'
  | 'SUSPENDED_USER_ACCESS_BLOCKED'
  | 'SUSPENDED_ORGANIZATION_ACCESS_BLOCKED';

export interface SecurityLogEntry {
  timestamp: string;
  event: SecurityEventType;
  actorUid?: string;
  actorEmail?: string;
  organizationId?: number;
  ip?: string;
  path?: string;
  details: string;
}

const recentSecurityEvents: SecurityLogEntry[] = [];

export function logSecurityEvent(entry: Omit<SecurityLogEntry, 'timestamp'>): SecurityLogEntry {
  const fullEntry: SecurityLogEntry = {
    timestamp: new Date().toISOString(),
    ...entry,
  };

  recentSecurityEvents.unshift(fullEntry);
  if (recentSecurityEvents.length > 200) {
    recentSecurityEvents.pop();
  }

  console.warn(
    `[NEXORA_SECURITY_AUDIT] ${fullEntry.timestamp} | ${fullEntry.event} | uid=${
      fullEntry.actorUid || 'anonymous'
    } | org=${fullEntry.organizationId ?? 'none'} | ${fullEntry.details}`
  );

  return fullEntry;
}

export function getRecentSecurityEvents(): SecurityLogEntry[] {
  return [...recentSecurityEvents];
}
