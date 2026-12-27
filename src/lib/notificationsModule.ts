import { buildCsvDocument } from './csv.ts';
import { isModuleVisibleInNav, isValidModuleDestination } from './appShell.ts';
import { NEXORA_MODULES } from '../config/modules.ts';
import type { ModuleId, RoleType } from '../types/nexora.ts';

// ============================================================================
// 1. TYPES & VERIFIED BACKEND CAPABILITY MATRIX
// ============================================================================

export type NotificationCategoryKey =
  | 'sales_orders'
  | 'crm_leads'
  | 'finance_payments'
  | 'employees_hr'
  | 'attendance_leave'
  | 'projects_tasks'
  | 'marketing'
  | 'whatsapp'
  | 'ai_automation'
  | 'system_security'
  | 'general';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';

export type NotificationStatusFilter = 'all' | 'unread' | 'read';

export type NotificationSortKey = 'newest' | 'oldest' | 'unread_first' | 'title_asc';

export type NotificationChannelKey = 'in_app' | 'email';

export interface NotificationPermissionRecord {
  role?: string;
  moduleKey: string;
  canView?: boolean;
  canCreate?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
}

export interface NotificationPermissions {
  canView: boolean;
  canManage: boolean;
  canManageOwnInbox: boolean;
  canSaveOwnPreferences: boolean;
  canExport: boolean;
  canViewAuditActivity: boolean;
  allowedModules: Set<ModuleId>;
  effectiveRole: RoleType;
}

export interface RawNotificationRecord {
  id?: number | string | null;
  organizationId?: number | null;
  userId?: number | null;
  title?: string | null;
  message?: string | null;
  isRead?: boolean | null;
  createdAt?: string | Date | null;
  // Optional forward-compatible fields if future backend payloads add them
  type?: string | null;
  category?: string | null;
  priority?: string | null;
  severity?: string | null;
  entityType?: string | null;
  entityId?: string | number | null;
  actionUrl?: string | null;
  targetModule?: string | null;
  deliveryStatus?: string | null;
}

export interface RawNotificationPreferenceRecord {
  id?: number | null;
  organizationId?: number | null;
  userId?: number | null;
  notificationType?: string | null;
  channel?: string | null;
  isEnabled?: boolean | null;
}

export interface ParsedNotification {
  id: number;
  organizationId: number;
  userId: number | null;
  scope: 'personal' | 'workspace';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
  timestampMs: number;
  category: NotificationCategoryKey;
  categoryLabel: string;
  rawType: string | null;
  priority: NotificationPriority | null;
  relatedRecordLabel: string | null;
  candidateModule: ModuleId | null;
  rawActionUrl: string | null;
}

export interface DeepLinkResolution {
  allowed: boolean;
  targetModule: ModuleId | null;
  targetLabel: string | null;
  reason: string | null;
}

export interface NotificationCategoryCount {
  category: NotificationCategoryKey;
  label: string;
  total: number;
  unread: number;
  read: number;
  percentage: number;
}

export interface NotificationDailyTrendPoint {
  dateKey: string;
  label: string;
  total: number;
  unread: number;
}

export interface NotificationAnalyticsSummary {
  total: number;
  unread: number;
  read: number;
  readRatePercent: number;
  recent24hCount: number;
  recent7dCount: number;
  activeCategoriesCount: number;
  categoryBreakdown: NotificationCategoryCount[];
  hasSufficientTrendData: boolean;
  dailyTrend: NotificationDailyTrendPoint[];
}

export interface NotificationFilterOptions {
  status: NotificationStatusFilter;
  category: 'all' | NotificationCategoryKey;
  search: string;
  sortBy: NotificationSortKey;
}

export interface PaginatedNotificationsResult {
  items: ParsedNotification[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  pageSize: number;
  startIndex: number;
  endIndex: number;
}

export interface NotificationPreferenceTypeSpec {
  key: string;
  label: string;
  description: string;
  category: NotificationCategoryKey;
  backendEnforcedInApp: boolean;
}

export interface ResolvedNotificationPreferenceRow {
  typeKey: string;
  label: string;
  description: string;
  category: NotificationCategoryKey;
  backendEnforcedInApp: boolean;
  inAppEnabled: boolean;
  inAppPersisted: boolean;
  emailEnabled: boolean;
  emailPersisted: boolean;
}

export interface NotificationPreferenceDraft {
  notificationType: string;
  channel: string;
  isEnabled: boolean;
}

export interface NotificationPreferenceValidationResult {
  valid: boolean;
  errors: string[];
}

export interface NotificationBackendCapabilities {
  readonly listSource: 'notifications_api' | 'workspace_bundle';
  readonly canList: boolean;
  readonly canMarkRead: boolean;
  readonly canMarkUnread: boolean;
  readonly canMarkAllRead: boolean;
  readonly canDeleteDismiss: boolean;
  readonly canBulkDismiss: boolean;
  readonly canRetryDelivery: boolean;
  readonly canReadPreferences: boolean;
  readonly canSavePreferences: boolean;
  readonly realtimeMode: 'manual_refresh';
  readonly persistedChannels: readonly NotificationChannelKey[];
  readonly unavailableReasons: {
    readonly markRead: string;
    readonly markAllRead: string;
    readonly deleteDismiss: string;
    readonly broadcastMutation: string;
    readonly retryDelivery: string;
    readonly savePreferences: string;
    readonly emailDispatch: string;
    readonly realtime: string;
  };
}

/**
 * Verified backend capability matrix aligned with Phase 4D-2 PostgreSQL-backed
 * notification lifecycle & preferences endpoints in server.ts and src/db/notificationsWorkflows.ts.
 * Delivery retry queues and WebSocket/SSE live push remain disabled in this release.
 */
export const NOTIFICATION_BACKEND_CAPABILITIES: NotificationBackendCapabilities = Object.freeze({
  listSource: 'notifications_api',
  canList: true,
  canMarkRead: true,
  canMarkUnread: true,
  canMarkAllRead: true,
  canDeleteDismiss: true,
  canBulkDismiss: true,
  canRetryDelivery: false,
  canReadPreferences: true,
  canSavePreferences: true,
  realtimeMode: 'manual_refresh',
  persistedChannels: ['in_app', 'email'] as const,
  unavailableReasons: {
    markRead: 'Persisted in PostgreSQL via authenticated notification status API.',
    markAllRead: 'Marks all eligible personal unread notifications as read in PostgreSQL.',
    deleteDismiss: 'Removes personal notifications from PostgreSQL.',
    broadcastMutation:
      'Workspace-wide broadcast notifications are shared across members and cannot be marked read or dismissed per user.',
    retryDelivery: 'Unavailable: backend delivery retry queue endpoint is not enabled.',
    savePreferences:
      'Saves your in_app and email preferences directly to PostgreSQL per workspace.',
    emailDispatch:
      'Email preferences are persisted in PostgreSQL, though an automated email delivery worker is not active yet.',
    realtime:
      'Live push (WebSocket/SSE) is not configured on the server. Use Refresh to fetch latest workspace notifications.',
  },
});

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategoryKey, string> = {
  sales_orders: 'Sales & Orders',
  crm_leads: 'CRM & Leads',
  finance_payments: 'Finance & Payments',
  employees_hr: 'Employees & HR',
  attendance_leave: 'Attendance & Leave',
  projects_tasks: 'Projects & Tasks',
  marketing: 'Marketing',
  whatsapp: 'WhatsApp',
  ai_automation: 'AI Automation',
  system_security: 'System & Security',
  general: 'General',
};

export const NOTIFICATION_CATEGORY_ORDER: readonly NotificationCategoryKey[] = [
  'sales_orders',
  'crm_leads',
  'finance_payments',
  'employees_hr',
  'attendance_leave',
  'projects_tasks',
  'marketing',
  'whatsapp',
  'ai_automation',
  'system_security',
  'general',
];

export const VERIFIED_PREFERENCE_TYPES: readonly NotificationPreferenceTypeSpec[] = [
  {
    key: 'sales_order',
    label: 'Sales & Order Status Updates',
    description: 'Order status transitions triggered by sales order workflows.',
    category: 'sales_orders',
    backendEnforcedInApp: true,
  },
  {
    key: 'invoice',
    label: 'Invoices & Payment Receipts',
    description: 'Customer payment recordings and invoice status transitions.',
    category: 'finance_payments',
    backendEnforcedInApp: true,
  },
  {
    key: 'automation',
    label: 'AI Automation & Workflow Alerts',
    description: 'Automated workflow alerts, follow-up reminders, and payment reminders.',
    category: 'ai_automation',
    backendEnforcedInApp: true,
  },
  {
    key: 'new_message',
    label: 'WhatsApp & Messaging Signals',
    description: 'Schema-supported preference key for incoming messaging notifications.',
    category: 'whatsapp',
    backendEnforcedInApp: false,
  },
  {
    key: 'campaign_result',
    label: 'Marketing Campaign Results',
    description: 'Schema-supported preference key for campaign summary notifications.',
    category: 'marketing',
    backendEnforcedInApp: false,
  },
  {
    key: 'financial_alert',
    label: 'Financial & Billing Alerts',
    description: 'Schema-supported preference key for financial threshold and billing notices.',
    category: 'finance_payments',
    backendEnforcedInApp: false,
  },
];

export const UNSUPPORTED_PREFERENCE_CONTROLS = [
  {
    id: 'whatsapp_channel',
    label: 'WhatsApp Notification Channel',
    reason: 'Not supported by notification_preferences schema (supports in_app and email only) or notification delivery worker.',
  },
  {
    id: 'push_channel',
    label: 'Browser / Mobile Push Notifications',
    reason: 'No web push subscription table, VAPID keys, or push dispatch service exists.',
  },
  {
    id: 'digest_frequency',
    label: 'Email Digest Frequency',
    reason: 'No digest schedule column or background email digest scheduler exists in backend.',
  },
  {
    id: 'quiet_hours',
    label: 'Quiet Hours / Do Not Disturb',
    reason: 'No quiet-hours window columns exist in notification_preferences.',
  },
] as const;

// ============================================================================
// 2. FAIL-CLOSED RBAC & MODULE VISIBILITY
// ============================================================================

export function resolveNotificationPermissions(
  permissions: NotificationPermissionRecord[] | null | undefined,
  effectiveRole: RoleType | string | null | undefined,
  isSuperAdmin = false
): NotificationPermissions {
  const normalizedRole = normalizeRole(effectiveRole);
  const allowedModules = new Set<ModuleId>();

  if (!Array.isArray(permissions) || permissions.length === 0) {
    return {
      canView: false,
      canManage: false,
      canManageOwnInbox: false,
      canSaveOwnPreferences: false,
      canExport: false,
      canViewAuditActivity: false,
      allowedModules,
      effectiveRole: normalizedRole,
    };
  }

  for (const mod of NEXORA_MODULES) {
    if (isModuleVisibleInNav(mod, normalizedRole, Boolean(isSuperAdmin), permissions as any)) {
      allowedModules.add(mod.id);
    }
  }

  const notifPerm = permissions.find(
    (p) =>
      p &&
      p.moduleKey === 'notifications' &&
      (!p.role || String(p.role).toLowerCase() === normalizedRole)
  );
  const profilePerm = permissions.find(
    (p) =>
      p &&
      p.moduleKey === 'profile-settings' &&
      (!p.role || String(p.role).toLowerCase() === normalizedRole)
  );

  const canView = Boolean(notifPerm?.canView);
  const canManage = canView && Boolean(notifPerm?.canEdit);
  const canManageOwnInbox = canView;
  const canSaveOwnPreferences = canView || Boolean(profilePerm?.canView);
  const canViewAuditActivity =
    canView && (normalizedRole === 'owner' || normalizedRole === 'admin' || Boolean(isSuperAdmin));

  return {
    canView,
    canManage,
    canManageOwnInbox,
    canSaveOwnPreferences,
    canExport: canView,
    canViewAuditActivity,
    allowedModules,
    effectiveRole: normalizedRole,
  };
}

function normalizeRole(role: string | null | undefined): RoleType {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'owner' || r === 'admin' || r === 'manager' || r === 'employee') {
    return r;
  }
  return 'employee';
}

// ============================================================================
// 3. STRICT TENANT & USER ISOLATION
// ============================================================================

/**
 * Strictly scopes notifications to:
 * 1) Active organizationId (prevents cross-workspace leakage)
 * 2) Current user's userId OR workspace-wide broadcast (userId == null)
 * Fails closed to [] if activeOrgId or currentUserId is missing/invalid.
 */
export function scopeNotificationsForUserAndOrg(
  rawNotifications: RawNotificationRecord[] | null | undefined,
  activeOrganizationId: number | null | undefined,
  currentUserId: number | null | undefined
): ParsedNotification[] {
  if (
    !Array.isArray(rawNotifications) ||
    !activeOrganizationId ||
    !Number.isSafeInteger(activeOrganizationId) ||
    activeOrganizationId <= 0 ||
    !currentUserId ||
    !Number.isSafeInteger(currentUserId) ||
    currentUserId <= 0
  ) {
    return [];
  }

  const scoped: ParsedNotification[] = [];
  for (const raw of rawNotifications) {
    if (!raw || typeof raw !== 'object') continue;
    const orgId = Number(raw.organizationId);
    if (!Number.isSafeInteger(orgId) || orgId !== activeOrganizationId) {
      continue;
    }

    // Strict user isolation: never expose User B's private notifications to User A
    if (raw.userId !== null && raw.userId !== undefined) {
      const targetUserId = Number(raw.userId);
      if (!Number.isSafeInteger(targetUserId) || targetUserId !== currentUserId) {
        continue;
      }
    }

    const parsed = parseNotificationRecord(raw, activeOrganizationId);
    if (parsed) {
      scoped.push(parsed);
    }
  }

  // Default deterministic newest-first ordering
  scoped.sort((a, b) => b.timestampMs - a.timestampMs || b.id - a.id);
  return scoped;
}

/**
 * Strictly scopes notification_preferences rows to activeOrganizationId AND currentUserId.
 * Fails closed to [] if either identifier is missing or invalid.
 */
export function scopeNotificationPreferencesForUserAndOrg(
  rawPrefs: RawNotificationPreferenceRecord[] | null | undefined,
  activeOrganizationId: number | null | undefined,
  currentUserId: number | null | undefined
): RawNotificationPreferenceRecord[] {
  if (
    !Array.isArray(rawPrefs) ||
    !activeOrganizationId ||
    !Number.isSafeInteger(activeOrganizationId) ||
    activeOrganizationId <= 0 ||
    !currentUserId ||
    !Number.isSafeInteger(currentUserId) ||
    currentUserId <= 0
  ) {
    return [];
  }

  return rawPrefs.filter((pref) => {
    if (!pref || typeof pref !== 'object') return false;
    const orgId = Number(pref.organizationId);
    const uid = Number(pref.userId);
    return orgId === activeOrganizationId && uid === currentUserId;
  });
}

// ============================================================================
// 4. NOTIFICATION PARSING, SANITIZATION & CATEGORY MAPPING
// ============================================================================

export function sanitizePlainNotificationText(
  value: unknown,
  fallback = '',
  maxLength = 600
): string {
  if (typeof value !== 'string') return fallback;
  // Strip ASCII control characters (except standard whitespace) and normalize line noise
  const cleaned = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

export function classifyNotificationCategory(input: {
  type?: string | null;
  category?: string | null;
  title?: string | null;
  message?: string | null;
}): { category: NotificationCategoryKey; candidateModule: ModuleId | null } {
  const explicit = `${input.category || ''} ${input.type || ''}`.trim().toLowerCase();
  const combined = `${explicit} ${input.title || ''} ${input.message || ''}`.toLowerCase();

  // 1. Explicit type/category matches first
  if (explicit) {
    if (/(whatsapp|new_message|wa_)/.test(explicit)) {
      return { category: 'whatsapp', candidateModule: 'whatsapp' };
    }
    if (/(campaign|marketing|segment)/.test(explicit)) {
      return { category: 'marketing', candidateModule: 'marketing-campaigns' };
    }
    if (/(sales_order|order)/.test(explicit)) {
      return { category: 'sales_orders', candidateModule: 'sales-orders' };
    }
    if (/(crm|lead|customer)/.test(explicit)) {
      return {
        category: 'crm_leads',
        candidateModule: /lead/.test(explicit) ? 'leads' : 'crm',
      };
    }
    if (/(invoice|payment|financial|billing|subscription|expense|income|quotation)/.test(explicit)) {
      return {
        category: 'finance_payments',
        candidateModule: /subscription|billing|plan/.test(explicit)
          ? 'subscription-billing'
          : /expense|income/.test(explicit)
          ? 'income-expenses'
          : 'quotations-invoices',
      };
    }
    if (/(leave|attendance|shift|holiday|check_in|check_out)/.test(explicit)) {
      return { category: 'attendance_leave', candidateModule: 'attendance' };
    }
    if (/(employee|hr|onboard|payroll|department|designation)/.test(explicit)) {
      return { category: 'employees_hr', candidateModule: 'employees-hr' };
    }
    if (/(project|task|milestone|kanban)/.test(explicit)) {
      return { category: 'projects_tasks', candidateModule: 'projects-tasks' };
    }
    if (/(automation|workflow|rule|trigger|approval)/.test(explicit)) {
      return { category: 'ai_automation', candidateModule: 'automation' };
    }
    if (/(security|system|workspace|rbac|team|invite|permission|auth)/.test(explicit)) {
      return {
        category: 'system_security',
        candidateModule: /team|invite|member|role/.test(explicit) ? 'team' : 'overview',
      };
    }
  }

  // 2. Content-based mapping for verified PostgreSQL notifications (which store title + message)
  if (/(whatsapp|wa template|inbound message|conversation)/.test(combined)) {
    return { category: 'whatsapp', candidateModule: 'whatsapp' };
  }
  if (/(leave request|on leave|attendance|check-in|check-out|shift|holiday)/.test(combined)) {
    return { category: 'attendance_leave', candidateModule: 'attendance' };
  }
  if (/(employee|onboarding|payroll|department|designation|hr team)/.test(combined)) {
    return { category: 'employees_hr', candidateModule: 'employees-hr' };
  }
  if (/(payment received|payment reminder|invoice|quotation|overdue|subscription|razorpay|billing|expense|income|finance team)/.test(combined)) {
    const target: ModuleId = /(subscription|razorpay|plan renewal|trial)/.test(combined)
      ? 'subscription-billing'
      : /(expense|income|cashflow)/.test(combined)
      ? 'income-expenses'
      : 'quotations-invoices';
    return { category: 'finance_payments', candidateModule: target };
  }
  if (/(order status|sales order|order ord-|fulfillment|purchase order|low stock|inventory|restock)/.test(combined)) {
    const target: ModuleId = /(low stock|inventory|restock|warehouse|purchase order)/.test(combined)
      ? 'products-inventory'
      : 'sales-orders';
    return { category: 'sales_orders', candidateModule: target };
  }
  if (/(lead|follow-up|customer|crm|pipeline|deal)/.test(combined)) {
    return {
      category: 'crm_leads',
      candidateModule: /\blead\b|follow-up/.test(combined) ? 'leads' : 'crm',
    };
  }
  if (/(project|task|milestone|deadline|sprint|kanban)/.test(combined)) {
    return { category: 'projects_tasks', candidateModule: 'projects-tasks' };
  }
  if (/(campaign|marketing|segment|audience|broadcast)/.test(combined)) {
    return { category: 'marketing', candidateModule: 'marketing-campaigns' };
  }
  if (/(automation|workflow|scheduled reminder|trigger|ai insight)/.test(combined)) {
    return { category: 'ai_automation', candidateModule: 'automation' };
  }
  if (/(workspace provisioned|security|role-based|rbac|invitation|member|permission|suspended|password)/.test(combined)) {
    return {
      category: 'system_security',
      candidateModule: /(invitation|member|team)/.test(combined) ? 'team' : 'overview',
    };
  }

  return { category: 'general', candidateModule: null };
}

export function normalizeNotificationPriority(
  priority: unknown,
  severity?: unknown
): NotificationPriority | null {
  const raw = String(priority ?? severity ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (raw === 'urgent' || raw === 'critical') return 'urgent';
  if (raw === 'high' || raw === 'warning' || raw === 'error') return 'high';
  if (raw === 'normal' || raw === 'medium' || raw === 'info') return 'normal';
  if (raw === 'low') return 'low';
  return null;
}

export function extractVerifiedRecordReference(raw: RawNotificationRecord): string | null {
  if (raw.entityType && raw.entityId !== undefined && raw.entityId !== null) {
    const cleanType = sanitizePlainNotificationText(String(raw.entityType), '', 40);
    const cleanId = sanitizePlainNotificationText(String(raw.entityId), '', 40);
    if (cleanType && cleanId) {
      return `${cleanType.replace(/_/g, ' ')} #${cleanId}`;
    }
  }

  const text = `${raw.title || ''} ${raw.message || ''}`;
  // Match canonical NEXORA reference numbers only when explicitly present in message text
  const codeMatch = text.match(/\b((?:ORD|INV|QT|PO|EMP|EXP|INC|PRJ|TSK)-[A-Z0-9-]{2,24})\b/i);
  if (codeMatch) {
    return codeMatch[1].toUpperCase();
  }
  return null;
}

export function parseNotificationRecord(
  raw: RawNotificationRecord,
  fallbackOrgId = 0
): ParsedNotification | null {
  const id = Number(raw.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;

  const orgId = Number(raw.organizationId ?? fallbackOrgId);
  if (!Number.isSafeInteger(orgId) || orgId <= 0) return null;

  const userId =
    raw.userId === null || raw.userId === undefined
      ? null
      : Number.isSafeInteger(Number(raw.userId)) && Number(raw.userId) > 0
      ? Number(raw.userId)
      : null;

  const title = sanitizePlainNotificationText(raw.title, 'Workspace Notification', 160);
  const message = sanitizePlainNotificationText(raw.message, 'No additional details provided.', 1000);

  let createdAtIso = '';
  let timestampMs = 0;
  if (raw.createdAt instanceof Date) {
    const ms = raw.createdAt.getTime();
    if (!Number.isNaN(ms)) {
      timestampMs = ms;
      createdAtIso = raw.createdAt.toISOString();
    }
  } else if (typeof raw.createdAt === 'string' && raw.createdAt.trim()) {
    const d = new Date(raw.createdAt);
    if (!Number.isNaN(d.getTime())) {
      timestampMs = d.getTime();
      createdAtIso = d.toISOString();
    }
  }

  const { category, candidateModule } = classifyNotificationCategory({
    type: raw.type,
    category: raw.category,
    title,
    message,
  });

  const explicitModule =
    typeof raw.targetModule === 'string' && isValidModuleDestination(raw.targetModule.trim())
      ? (raw.targetModule.trim() as ModuleId)
      : null;

  const rawActionUrl =
    typeof raw.actionUrl === 'string' && raw.actionUrl.trim() ? raw.actionUrl.trim() : null;

  return {
    id,
    organizationId: orgId,
    userId,
    scope: userId === null ? 'workspace' : 'personal',
    title,
    message,
    isRead: Boolean(raw.isRead),
    createdAt: createdAtIso,
    timestampMs,
    category,
    categoryLabel: NOTIFICATION_CATEGORY_LABELS[category],
    rawType:
      typeof raw.type === 'string' && raw.type.trim()
        ? sanitizePlainNotificationText(raw.type, '', 64)
        : null,
    priority: normalizeNotificationPriority(raw.priority, raw.severity),
    relatedRecordLabel: extractVerifiedRecordReference(raw),
    candidateModule: explicitModule || candidateModule,
    rawActionUrl,
  };
}

// ============================================================================
// 5. DEEP-LINK VALIDATION (RBAC-ENFORCED & SAFE URL ONLY)
// ============================================================================

const SAFE_INTERNAL_ROUTE_PREFIXES = ['/app/', '/modules/', '/'];

/**
 * Validates a notification's navigation target strictly against:
 * 1) Unsafe schemes (blocks javascript:, data:, vbscript:, external domains, protocol-relative URLs)
 * 2) Registered NEXORA module IDs
 * 3) Active user's permitted modules (never navigates to unauthorized modules)
 */
export function validateNotificationDeepLink(
  notification: ParsedNotification,
  permissions: NotificationPermissions
): DeepLinkResolution {
  let targetModule: ModuleId | null = null;

  if (notification.rawActionUrl) {
    const trimmed = notification.rawActionUrl.trim();
    const lower = trimmed.toLowerCase();

    // Reject dangerous URI schemes, protocol-relative URLs, external origins, or traversal
    if (
      lower.startsWith('javascript:') ||
      lower.startsWith('data:') ||
      lower.startsWith('vbscript:') ||
      lower.startsWith('http://') ||
      lower.startsWith('https://') ||
      lower.startsWith('//') ||
      trimmed.includes('..') ||
      trimmed.includes('\\')
    ) {
      return {
        allowed: false,
        targetModule: null,
        targetLabel: null,
        reason: 'Blocked unsafe or external notification link.',
      };
    }

    const stripped = trimmed
      .replace(/^\/+(app|modules)\//i, '')
      .replace(/^\/+/, '')
      .split(/[/?#]/)[0]
      .trim();

    if (stripped && isValidModuleDestination(stripped)) {
      targetModule = stripped as ModuleId;
    } else if (SAFE_INTERNAL_ROUTE_PREFIXES.some((p) => trimmed.startsWith(p))) {
      return {
        allowed: false,
        targetModule: null,
        targetLabel: null,
        reason: 'Notification link does not match a valid workspace module.',
      };
    } else {
      return {
        allowed: false,
        targetModule: null,
        targetLabel: null,
        reason: 'Invalid notification destination.',
      };
    }
  } else if (notification.candidateModule && isValidModuleDestination(notification.candidateModule)) {
    targetModule = notification.candidateModule;
  }

  if (!targetModule) {
    return {
      allowed: false,
      targetModule: null,
      targetLabel: null,
      reason: 'No linked workspace module for this notification.',
    };
  }

  const modConfig = NEXORA_MODULES.find((m) => m.id === targetModule);
  if (!modConfig) {
    return {
      allowed: false,
      targetModule: null,
      targetLabel: null,
      reason: 'Target module is not registered.',
    };
  }

  if (!permissions.allowedModules.has(targetModule)) {
    return {
      allowed: false,
      targetModule: null,
      targetLabel: modConfig.shortTitle,
      reason: `Access restricted: your role does not have permission to open ${modConfig.shortTitle}.`,
    };
  }

  return {
    allowed: true,
    targetModule,
    targetLabel: modConfig.shortTitle,
    reason: null,
  };
}

// ============================================================================
// 6. FILTERING, SEARCH, SORTING & PAGINATION
// ============================================================================

export function filterAndSortNotifications(
  items: ParsedNotification[],
  options: NotificationFilterOptions
): ParsedNotification[] {
  const q = options.search.trim().toLowerCase();

  const filtered = items.filter((item) => {
    if (options.status === 'unread' && item.isRead) return false;
    if (options.status === 'read' && !item.isRead) return false;
    if (options.category !== 'all' && item.category !== options.category) return false;

    if (q) {
      const haystack = [
        item.title,
        item.message,
        item.categoryLabel,
        item.relatedRecordLabel || '',
        item.rawType || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (options.sortBy) {
      case 'oldest':
        return a.timestampMs - b.timestampMs || a.id - b.id;
      case 'unread_first':
        if (a.isRead !== b.isRead) return a.isRead ? 1 : -1;
        return b.timestampMs - a.timestampMs || b.id - a.id;
      case 'title_asc':
        return a.title.localeCompare(b.title) || b.timestampMs - a.timestampMs;
      case 'newest':
      default:
        return b.timestampMs - a.timestampMs || b.id - a.id;
    }
  });

  return sorted;
}

export function paginateNotifications(
  items: ParsedNotification[],
  page: number,
  pageSize = 10
): PaginatedNotificationsResult {
  const safeSize = Math.max(1, Math.min(100, Math.floor(pageSize) || 10));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const currentPage = Math.max(1, Math.min(totalPages, Math.floor(page) || 1));
  const startIndex = (currentPage - 1) * safeSize;
  const endIndex = Math.min(totalItems, startIndex + safeSize);

  return {
    items: items.slice(startIndex, endIndex),
    totalItems,
    totalPages,
    currentPage,
    pageSize: safeSize,
    startIndex,
    endIndex,
  };
}

// ============================================================================
// 7. REAL-DATA ANALYTICS & KPI CALCULATIONS
// ============================================================================

export function computeNotificationAnalytics(
  items: ParsedNotification[],
  referenceNowMs = Date.now()
): NotificationAnalyticsSummary {
  const total = items.length;
  let unread = 0;
  let recent24hCount = 0;
  let recent7dCount = 0;

  const dayMs = 24 * 60 * 60 * 1000;
  const catMap = new Map<NotificationCategoryKey, { total: number; unread: number }>();
  const dayMap = new Map<string, { total: number; unread: number }>();

  for (const item of items) {
    if (!item.isRead) unread += 1;

    if (item.timestampMs > 0) {
      const age = referenceNowMs - item.timestampMs;
      if (age >= 0 && age <= dayMs) recent24hCount += 1;
      if (age >= 0 && age <= 7 * dayMs) recent7dCount += 1;

      const dateKey = new Date(item.timestampMs).toISOString().slice(0, 10);
      const dayEntry = dayMap.get(dateKey) || { total: 0, unread: 0 };
      dayEntry.total += 1;
      if (!item.isRead) dayEntry.unread += 1;
      dayMap.set(dateKey, dayEntry);
    }

    const catEntry = catMap.get(item.category) || { total: 0, unread: 0 };
    catEntry.total += 1;
    if (!item.isRead) catEntry.unread += 1;
    catMap.set(item.category, catEntry);
  }

  const read = total - unread;
  const readRatePercent = total > 0 ? Math.round((read / total) * 100) : 0;

  const categoryBreakdown: NotificationCategoryCount[] = Array.from(catMap.entries())
    .map(([category, counts]) => ({
      category,
      label: NOTIFICATION_CATEGORY_LABELS[category],
      total: counts.total,
      unread: counts.unread,
      read: counts.total - counts.unread,
      percentage: total > 0 ? Math.round((counts.total / total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));

  const sortedDayKeys = Array.from(dayMap.keys()).sort();
  const hasSufficientTrendData = sortedDayKeys.length >= 2;
  const dailyTrend: NotificationDailyTrendPoint[] = hasSufficientTrendData
    ? sortedDayKeys.slice(-14).map((dateKey) => {
        const entry = dayMap.get(dateKey)!;
        const d = new Date(`${dateKey}T00:00:00.000Z`);
        const label = Number.isNaN(d.getTime())
          ? dateKey
          : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
        return {
          dateKey,
          label,
          total: entry.total,
          unread: entry.unread,
        };
      })
    : [];

  return {
    total,
    unread,
    read,
    readRatePercent,
    recent24hCount,
    recent7dCount,
    activeCategoriesCount: categoryBreakdown.length,
    categoryBreakdown,
    hasSufficientTrendData,
    dailyTrend,
  };
}

// ============================================================================
// 8. PREFERENCES PARSING & VALIDATION (PERSISTED FIELDS ONLY)
// ============================================================================

export function parseNotificationPreferences(
  scopedPrefs: RawNotificationPreferenceRecord[]
): {
  rows: ResolvedNotificationPreferenceRow[];
  persistedCount: number;
  unknownPersistedRows: RawNotificationPreferenceRecord[];
} {
  const prefLookup = new Map<string, boolean>();
  const knownKeys = new Set(VERIFIED_PREFERENCE_TYPES.map((t) => t.key));
  const unknownPersistedRows: RawNotificationPreferenceRecord[] = [];

  for (const pref of scopedPrefs) {
    if (!pref || typeof pref !== 'object') continue;
    const typeKey = String(pref.notificationType || '').trim();
    const channel = String(pref.channel || '').trim().toLowerCase();
    if (!typeKey || !channel) continue;

    prefLookup.set(`${typeKey}::${channel}`, Boolean(pref.isEnabled));
    if (!knownKeys.has(typeKey) || (channel !== 'in_app' && channel !== 'email')) {
      unknownPersistedRows.push(pref);
    }
  }

  const rows: ResolvedNotificationPreferenceRow[] = VERIFIED_PREFERENCE_TYPES.map((spec) => {
    const inAppKey = `${spec.key}::in_app`;
    const emailKey = `${spec.key}::email`;
    const inAppPersisted = prefLookup.has(inAppKey);
    const emailPersisted = prefLookup.has(emailKey);

    return {
      typeKey: spec.key,
      label: spec.label,
      description: spec.description,
      category: spec.category,
      backendEnforcedInApp: spec.backendEnforcedInApp,
      // Matches sendSystemNotificationWorkflow: enabled by default unless a persisted row sets isEnabled = false
      inAppEnabled: inAppPersisted ? Boolean(prefLookup.get(inAppKey)) : true,
      inAppPersisted,
      emailEnabled: emailPersisted ? Boolean(prefLookup.get(emailKey)) : false,
      emailPersisted,
    };
  });

  return {
    rows,
    persistedCount: scopedPrefs.length,
    unknownPersistedRows,
  };
}

export const EDITABLE_PREFERENCE_TYPE_KEYS: readonly string[] = Object.freeze(
  VERIFIED_PREFERENCE_TYPES.map((t) => t.key)
);

export function isSupportedPreferenceTypeKey(typeKey: string): boolean {
  return EDITABLE_PREFERENCE_TYPE_KEYS.includes(typeKey);
}

export function validateNotificationPreferenceDraft(
  draft: NotificationPreferenceDraft
): NotificationPreferenceValidationResult {
  const errors: string[] = [];
  const typeKey = String(draft.notificationType || '').trim();
  const channel = String(draft.channel || '').trim().toLowerCase();

  if (!typeKey || !/^[a-z0-9_]{2,64}$/.test(typeKey) || !isSupportedPreferenceTypeKey(typeKey)) {
    errors.push(
      `Notification type must be one of the supported preference types: ${EDITABLE_PREFERENCE_TYPE_KEYS.join(', ')}.`
    );
  }
  if (channel !== 'in_app' && channel !== 'email') {
    errors.push('Channel must be either "in_app" or "email" per backend schema.');
  }
  if (typeof draft.isEnabled !== 'boolean') {
    errors.push('Preference enabled state must be a boolean.');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// ============================================================================
// 9. FORMULA-SAFE CSV EXPORT
// ============================================================================

export function buildNotificationsCsv(
  items: ParsedNotification[],
  organizationName: string
): string {
  const headers = [
    'Notification ID',
    'Workspace',
    'Category',
    'Title',
    'Message',
    'Status',
    'Scope',
    'Priority',
    'Related Record',
    'Created At (ISO)',
  ];

  const rows = items.map((n) => [
    String(n.id),
    organizationName || `Org #${n.organizationId}`,
    n.categoryLabel,
    n.title,
    n.message,
    n.isRead ? 'Read' : 'Unread',
    n.scope === 'workspace' ? 'Workspace-wide' : 'Personal',
    n.priority ? n.priority.toUpperCase() : 'Not set',
    n.relatedRecordLabel || '',
    n.createdAt || '',
  ]);

  return buildCsvDocument(headers, rows);
}
