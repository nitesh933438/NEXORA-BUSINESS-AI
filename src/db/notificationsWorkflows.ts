import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from './index.ts';
import { notificationPreferences, notifications } from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { recordAuditEvent } from './auditService.ts';
import {
  classifyNotificationCategory,
  EDITABLE_PREFERENCE_TYPE_KEYS,
  filterAndSortNotifications,
  NOTIFICATION_CATEGORY_ORDER,
  parseNotificationPreferences,
  parseNotificationRecord,
  type NotificationCategoryKey,
  type NotificationSortKey,
  type NotificationStatusFilter,
  type ParsedNotification,
} from '../lib/notificationsModule.ts';

export const MAX_NOTIFICATIONS_PAGE_SIZE = 100;
export const DEFAULT_NOTIFICATIONS_PAGE_SIZE = 20;
export const MAX_BULK_DISMISS_IDS = 100;
export const MAX_PREFERENCE_UPDATES_BATCH = 50;

const FORBIDDEN_NOTIFICATION_PAYLOAD_FIELDS = [
  'organizationId',
  'organization_id',
  'orgId',
  'org_id',
  'userId',
  'user_id',
  'actorUserId',
  'actor_user_id',
  'ownerId',
  'owner_id',
  'role',
  'actualRole',
  'effectiveRole',
  'permissions',
  'isSuperAdmin',
  'is_super_admin',
  'createdAt',
  'created_at',
  'updatedAt',
  'updated_at',
  'id',
] as const;

const VALID_STATUS_FILTERS = new Set<NotificationStatusFilter>(['all', 'unread', 'read']);
const VALID_CATEGORY_FILTERS = new Set<string>(['all', ...NOTIFICATION_CATEGORY_ORDER]);
const VALID_SORT_KEYS = new Set<NotificationSortKey>([
  'newest',
  'oldest',
  'unread_first',
  'title_asc',
]);
const EDITABLE_PREFERENCE_TYPE_SET = new Set<string>(EDITABLE_PREFERENCE_TYPE_KEYS);

export interface NotificationActorAuditContext {
  actorUid?: string | null;
  actorEmail?: string | null;
  ip?: string | null;
  path?: string | null;
}

export interface ApiNotificationRecord extends ParsedNotification {
  canMarkRead: boolean;
  canMarkUnread: boolean;
  canDismiss: boolean;
}

export interface NotificationsSummary {
  total: number;
  unread: number;
  read: number;
  personalTotal: number;
  personalUnread: number;
  personalRead: number;
  broadcastTotal: number;
  broadcastUnread: number;
}

export interface ListNotificationsQuery {
  page?: unknown;
  limit?: unknown;
  status?: unknown;
  category?: unknown;
  type?: unknown;
  search?: unknown;
  sortBy?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertNoForbiddenNotificationPayloadFields(
  payload: unknown,
  options: { allowUndefined?: boolean; extraForbidden?: string[] } = {}
) {
  if (payload === undefined) {
    if (options.allowUndefined) return;
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Request body must be a valid JSON object.');
  }

  if (!isPlainObject(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Request body must be a valid JSON object.');
  }

  const forbidden = [
    ...FORBIDDEN_NOTIFICATION_PAYLOAD_FIELDS,
    ...(options.extraForbidden || []),
  ];
  for (const field of forbidden) {
    if (Object.prototype.hasOwnProperty.call(payload, field) && payload[field] !== undefined) {
      throw new AppSecurityError(
        400,
        'FORBIDDEN_PAYLOAD_FIELD',
        `Client payload must not include protected or server-controlled field '${field}'.`
      );
    }
  }
}

export function parseStrictPositiveIntegerId(
  raw: unknown,
  label = 'notification ID',
  errorCode = 'INVALID_NOTIFICATION_ID'
): number {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw <= 0) {
      throw new AppSecurityError(400, errorCode, `Valid ${label} is required.`);
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[1-9]\d{0,15}$/.test(trimmed)) {
      throw new AppSecurityError(400, errorCode, `Valid ${label} is required.`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new AppSecurityError(400, errorCode, `Valid ${label} is required.`);
    }
    return parsed;
  }
  throw new AppSecurityError(400, errorCode, `Valid ${label} is required.`);
}

export function parseSafeNotificationsPagination(query: Record<string, any> = {}) {
  let page = 1;
  let limit = DEFAULT_NOTIFICATIONS_PAGE_SIZE;

  if (query.page !== undefined && query.page !== '') {
    const rawPage = typeof query.page === 'string' ? query.page.trim() : query.page;
    const parsedPage = Number(rawPage);
    if (
      typeof rawPage === 'boolean' ||
      !Number.isInteger(parsedPage) ||
      parsedPage < 1 ||
      parsedPage > 10000
    ) {
      throw new AppSecurityError(
        400,
        'INVALID_PAGINATION',
        'Pagination parameter "page" must be an integer between 1 and 10000.'
      );
    }
    page = parsedPage;
  }

  if (query.limit !== undefined && query.limit !== '') {
    const rawLimit = typeof query.limit === 'string' ? query.limit.trim() : query.limit;
    const parsedLimit = Number(rawLimit);
    if (
      typeof rawLimit === 'boolean' ||
      !Number.isInteger(parsedLimit) ||
      parsedLimit < 1 ||
      parsedLimit > MAX_NOTIFICATIONS_PAGE_SIZE
    ) {
      throw new AppSecurityError(
        400,
        'INVALID_PAGINATION',
        `Pagination parameter "limit" must be an integer between 1 and ${MAX_NOTIFICATIONS_PAGE_SIZE}.`
      );
    }
    limit = parsedLimit;
  }

  return { page, limit };
}

function parseNotificationListFilters(query: ListNotificationsQuery = {}) {
  let status: NotificationStatusFilter = 'all';
  if (query.status !== undefined && query.status !== '') {
    const rawStatus = String(query.status).trim().toLowerCase();
    if (!VALID_STATUS_FILTERS.has(rawStatus as NotificationStatusFilter)) {
      throw new AppSecurityError(
        400,
        'INVALID_STATUS_FILTER',
        'Invalid status filter. Allowed values are: all, unread, read.'
      );
    }
    status = rawStatus as NotificationStatusFilter;
  }

  let category: 'all' | NotificationCategoryKey = 'all';
  if (query.category !== undefined && query.category !== '') {
    const rawCategory = String(query.category).trim().toLowerCase();
    if (!VALID_CATEGORY_FILTERS.has(rawCategory)) {
      throw new AppSecurityError(
        400,
        'INVALID_CATEGORY_FILTER',
        `Invalid category filter. Allowed categories: all, ${NOTIFICATION_CATEGORY_ORDER.join(', ')}.`
      );
    }
    category = rawCategory as 'all' | NotificationCategoryKey;
  }

  let typeFilter: string | null = null;
  if (query.type !== undefined && query.type !== '' && query.type !== 'all') {
    const rawType = String(query.type).trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,64}$/.test(rawType)) {
      throw new AppSecurityError(
        400,
        'INVALID_TYPE_FILTER',
        'Invalid notification type filter format.'
      );
    }
    typeFilter = rawType;
  }

  let sortBy: NotificationSortKey = 'newest';
  if (query.sortBy !== undefined && query.sortBy !== '') {
    const rawSort = String(query.sortBy).trim().toLowerCase();
    if (!VALID_SORT_KEYS.has(rawSort as NotificationSortKey)) {
      throw new AppSecurityError(
        400,
        'INVALID_SORT_FILTER',
        'Invalid sortBy parameter. Allowed values are: newest, oldest, unread_first, title_asc.'
      );
    }
    sortBy = rawSort as NotificationSortKey;
  }

  const search =
    typeof query.search === 'string' && query.search.trim().length > 0
      ? sanitizeText(query.search.trim(), 120)
      : '';

  return { status, category, typeFilter, sortBy, search };
}

function isBroadcastVisibleToUser(
  rawRow: typeof notifications.$inferSelect,
  moduleViewMap: Record<string, boolean>
): boolean {
  const { candidateModule } = classifyNotificationCategory({
    title: rawRow.title,
    message: rawRow.message,
  });
  if (!candidateModule || candidateModule === 'overview') {
    return true;
  }
  return moduleViewMap[candidateModule] === true;
}

function serializeNotificationRow(
  rawRow: typeof notifications.$inferSelect
): ApiNotificationRecord | null {
  const parsed = parseNotificationRecord(rawRow, rawRow.organizationId);
  if (!parsed) return null;
  const isPersonal = rawRow.userId !== null && rawRow.userId !== undefined;
  return {
    ...parsed,
    canMarkRead: isPersonal,
    canMarkUnread: isPersonal,
    canDismiss: isPersonal,
  };
}

function computeVisibleSummary(items: ApiNotificationRecord[]): NotificationsSummary {
  let unread = 0;
  let personalTotal = 0;
  let personalUnread = 0;
  let broadcastTotal = 0;
  let broadcastUnread = 0;

  for (const item of items) {
    if (!item.isRead) unread += 1;
    if (item.scope === 'personal') {
      personalTotal += 1;
      if (!item.isRead) personalUnread += 1;
    } else {
      broadcastTotal += 1;
      if (!item.isRead) broadcastUnread += 1;
    }
  }

  return {
    total: items.length,
    unread,
    read: items.length - unread,
    personalTotal,
    personalUnread,
    personalRead: personalTotal - personalUnread,
    broadcastTotal,
    broadcastUnread,
  };
}

async function fetchVisibleNotificationsForActor(
  executor: Pick<typeof db, 'select'>,
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>
): Promise<ApiNotificationRecord[]> {
  const rows = await executor
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.organizationId, organizationId),
        or(eq(notifications.userId, actorUserId), isNull(notifications.userId))
      )
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id));

  const visible: ApiNotificationRecord[] = [];
  for (const row of rows) {
    if (row.userId !== null && row.userId !== actorUserId) {
      continue;
    }
    if (row.userId === null && !isBroadcastVisibleToUser(row, moduleViewMap)) {
      continue;
    }
    const serialized = serializeNotificationRow(row);
    if (serialized) {
      visible.push(serialized);
    }
  }

  return visible;
}

export async function listNotificationsWorkflow(
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>,
  query: ListNotificationsQuery = {}
) {
  const { page, limit } = parseSafeNotificationsPagination(query as Record<string, any>);
  const filters = parseNotificationListFilters(query);

  const visibleItems = await fetchVisibleNotificationsForActor(
    db,
    organizationId,
    actorUserId,
    moduleViewMap
  );
  const summary = computeVisibleSummary(visibleItems);

  let filtered = filterAndSortNotifications(visibleItems, {
    status: filters.status,
    category: filters.category,
    search: filters.search,
    sortBy: filters.sortBy,
  }) as ApiNotificationRecord[];

  if (filters.typeFilter) {
    const tf = filters.typeFilter;
    filtered = filtered.filter((item) => {
      if (item.category.toLowerCase() === tf) return true;
      if (item.rawType && item.rawType.toLowerCase() === tf) return true;
      // Support matching preference type keys like sales_order, financial_alert, etc.
      if (tf === 'sales_order' && item.category === 'sales_orders') return true;
      if (tf === 'invoice' && item.category === 'finance_payments') return true;
      if (tf === 'automation' && item.category === 'ai_automation') return true;
      if (tf === 'new_message' && item.category === 'whatsapp') return true;
      if (tf === 'campaign_result' && item.category === 'marketing') return true;
      if (tf === 'financial_alert' && item.category === 'finance_payments') return true;
      return false;
    });
  }

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  const paginated = filtered.slice(offset, offset + limit);

  return {
    notifications: paginated,
    total,
    page,
    limit,
    totalPages,
    summary,
  };
}

export async function getNotificationDetailWorkflow(
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>,
  rawNotificationId: unknown,
  auditContext: NotificationActorAuditContext = {}
) {
  const notificationId = parseStrictPositiveIntegerId(rawNotificationId);

  const [row] = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!row) {
    throw new AppSecurityError(
      404,
      'NOTIFICATION_NOT_FOUND',
      'Notification not found in this workspace.'
    );
  }

  if (row.userId !== null && row.userId !== actorUserId) {
    logSecurityEvent({
      event: 'NOTIFICATION_ACCESS_DENIED',
      actorUid: auditContext.actorUid || undefined,
      actorEmail: auditContext.actorEmail || undefined,
      organizationId,
      ip: auditContext.ip || undefined,
      path: auditContext.path || undefined,
      details: `User #${actorUserId} attempted to read notification #${notificationId} owned by user #${row.userId}.`,
    });
    throw new AppSecurityError(
      403,
      'NOTIFICATION_ACCESS_DENIED',
      'Access denied: you can only view your own personal notifications.'
    );
  }

  if (row.userId === null && !isBroadcastVisibleToUser(row, moduleViewMap)) {
    logSecurityEvent({
      event: 'NOTIFICATION_BROADCAST_RBAC_DENIED',
      actorUid: auditContext.actorUid || undefined,
      actorEmail: auditContext.actorEmail || undefined,
      organizationId,
      ip: auditContext.ip || undefined,
      path: auditContext.path || undefined,
      details: `User #${actorUserId} attempted to read restricted module broadcast notification #${notificationId}.`,
    });
    throw new AppSecurityError(
      403,
      'NOTIFICATION_MODULE_ACCESS_DENIED',
      'Access denied: your workspace role cannot view notifications for this restricted module.'
    );
  }

  const serialized = serializeNotificationRow(row);
  if (!serialized) {
    throw new AppSecurityError(
      404,
      'NOTIFICATION_NOT_FOUND',
      'Notification record is invalid or unavailable.'
    );
  }

  return { notification: serialized };
}

export async function markNotificationReadStateWorkflow(
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>,
  rawNotificationId: unknown,
  targetIsRead: boolean,
  auditContext: NotificationActorAuditContext = {}
) {
  const notificationId = parseStrictPositiveIntegerId(rawNotificationId);

  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.organizationId, organizationId)
        )
      )
      .limit(1);

    if (!row) {
      throw new AppSecurityError(
        404,
        'NOTIFICATION_NOT_FOUND',
        'Notification not found in this workspace.'
      );
    }

    if (row.userId === null) {
      throw new AppSecurityError(
        403,
        'BROADCAST_MUTATION_UNSUPPORTED',
        'Workspace-wide broadcast notifications are shared across members and cannot be marked read or unread per user.'
      );
    }

    if (row.userId !== actorUserId) {
      logSecurityEvent({
        event: 'NOTIFICATION_MUTATION_DENIED',
        actorUid: auditContext.actorUid || undefined,
        actorEmail: auditContext.actorEmail || undefined,
        organizationId,
        ip: auditContext.ip || undefined,
        path: auditContext.path || undefined,
        details: `User #${actorUserId} attempted to mutate notification #${notificationId} owned by user #${row.userId}.`,
      });
      throw new AppSecurityError(
        403,
        'NOTIFICATION_ACCESS_DENIED',
        'Access denied: you can only update your own personal notifications.'
      );
    }

    let finalRow = row;
    let changed = false;

    if (Boolean(row.isRead) !== targetIsRead) {
      const [updated] = await tx
        .update(notifications)
        .set({ isRead: targetIsRead })
        .where(
          and(
            eq(notifications.id, notificationId),
            eq(notifications.organizationId, organizationId),
            eq(notifications.userId, actorUserId)
          )
        )
        .returning();

      if (updated) {
        finalRow = updated;
        changed = true;
      }
    }

    const visibleAfter = await fetchVisibleNotificationsForActor(
      tx,
      organizationId,
      actorUserId,
      moduleViewMap
    );
    const summary = computeVisibleSummary(visibleAfter);

    return {
      notification: serializeNotificationRow(finalRow)!,
      changed,
      summary,
    };
  });
}

export async function markAllNotificationsReadWorkflow(
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>
) {
  return await db.transaction(async (tx) => {
    const updatedRows = await tx
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, actorUserId),
          eq(notifications.isRead, false)
        )
      )
      .returning({ id: notifications.id });

    const visibleAfter = await fetchVisibleNotificationsForActor(
      tx,
      organizationId,
      actorUserId,
      moduleViewMap
    );
    const summary = computeVisibleSummary(visibleAfter);

    return {
      updatedCount: updatedRows.length,
      summary,
    };
  });
}

export async function dismissNotificationWorkflow(
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>,
  rawNotificationId: unknown,
  auditContext: NotificationActorAuditContext = {}
) {
  const notificationId = parseStrictPositiveIntegerId(rawNotificationId);

  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.organizationId, organizationId)
        )
      )
      .limit(1);

    if (!row) {
      throw new AppSecurityError(
        404,
        'NOTIFICATION_NOT_FOUND',
        'Notification not found in this workspace.'
      );
    }

    if (row.userId === null) {
      throw new AppSecurityError(
        403,
        'BROADCAST_MUTATION_UNSUPPORTED',
        'Workspace-wide broadcast notifications are shared across members and cannot be dismissed individually.'
      );
    }

    if (row.userId !== actorUserId) {
      logSecurityEvent({
        event: 'NOTIFICATION_DELETE_DENIED',
        actorUid: auditContext.actorUid || undefined,
        actorEmail: auditContext.actorEmail || undefined,
        organizationId,
        ip: auditContext.ip || undefined,
        path: auditContext.path || undefined,
        details: `User #${actorUserId} attempted to dismiss notification #${notificationId} owned by user #${row.userId}.`,
      });
      throw new AppSecurityError(
        403,
        'NOTIFICATION_ACCESS_DENIED',
        'Access denied: you can only dismiss your own personal notifications.'
      );
    }

    await tx
      .delete(notifications)
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, actorUserId)
        )
      );

    const visibleAfter = await fetchVisibleNotificationsForActor(
      tx,
      organizationId,
      actorUserId,
      moduleViewMap
    );
    const summary = computeVisibleSummary(visibleAfter);

    return {
      dismissedId: notificationId,
      summary,
    };
  });
}

export async function bulkDismissNotificationsWorkflow(
  organizationId: number,
  actorUserId: number,
  moduleViewMap: Record<string, boolean>,
  rawPayload: unknown,
  auditContext: NotificationActorAuditContext = {}
) {
  assertNoForbiddenNotificationPayloadFields(rawPayload);

  const payload = rawPayload as Record<string, any>;
  for (const key of Object.keys(payload)) {
    if (key !== 'notificationIds' && key !== 'ids') {
      throw new AppSecurityError(
        400,
        'INVALID_PAYLOAD',
        `Unsupported field '${key}' in bulk dismiss request.`
      );
    }
  }

  const rawIds = payload.notificationIds !== undefined ? payload.notificationIds : payload.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new AppSecurityError(
      400,
      'INVALID_BULK_DISMISS_IDS',
      'At least one notification ID must be provided for bulk dismiss.'
    );
  }
  if (rawIds.length > MAX_BULK_DISMISS_IDS) {
    throw new AppSecurityError(
      400,
      'BULK_DISMISS_LIMIT_EXCEEDED',
      `Cannot dismiss more than ${MAX_BULK_DISMISS_IDS} notifications in a single request.`
    );
  }

  const uniqueIds: number[] = [];
  const seen = new Set<number>();
  for (const item of rawIds) {
    const id = parseStrictPositiveIntegerId(item, 'notification ID', 'INVALID_BULK_DISMISS_IDS');
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }

  return await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          inArray(notifications.id, uniqueIds)
        )
      );

    const byId = new Map<number, typeof notifications.$inferSelect>();
    for (const row of rows) {
      byId.set(row.id, row);
    }

    // All-or-nothing ownership & broadcast validation before mutating any row
    for (const targetId of uniqueIds) {
      const row = byId.get(targetId);
      if (!row) {
        throw new AppSecurityError(
          404,
          'NOTIFICATION_NOT_FOUND',
          `Notification #${targetId} was not found in this workspace.`
        );
      }
      if (row.userId === null) {
        throw new AppSecurityError(
          403,
          'BROADCAST_MUTATION_UNSUPPORTED',
          'Bulk dismiss rejected: workspace-wide broadcast notifications cannot be dismissed.'
        );
      }
      if (row.userId !== actorUserId) {
        logSecurityEvent({
          event: 'NOTIFICATION_BULK_DELETE_DENIED',
          actorUid: auditContext.actorUid || undefined,
          actorEmail: auditContext.actorEmail || undefined,
          organizationId,
          ip: auditContext.ip || undefined,
          path: auditContext.path || undefined,
          details: `User #${actorUserId} attempted bulk dismiss including notification #${targetId} owned by user #${row.userId}.`,
        });
        throw new AppSecurityError(
          403,
          'NOTIFICATION_ACCESS_DENIED',
          'Bulk dismiss rejected: one or more notifications belong to another user.'
        );
      }
    }

    await tx
      .delete(notifications)
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          eq(notifications.userId, actorUserId),
          inArray(notifications.id, uniqueIds)
        )
      );

    const visibleAfter = await fetchVisibleNotificationsForActor(
      tx,
      organizationId,
      actorUserId,
      moduleViewMap
    );
    const summary = computeVisibleSummary(visibleAfter);

    return {
      dismissedIds: uniqueIds,
      dismissedCount: uniqueIds.length,
      summary,
    };
  });
}

export async function getNotificationPreferencesWorkflow(
  organizationId: number,
  actorUserId: number
) {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.organizationId, organizationId),
        eq(notificationPreferences.userId, actorUserId)
      )
    );

  const parsed = parseNotificationPreferences(rows);

  return {
    preferences: parsed.rows,
    persistedRows: rows,
    persistedCount: parsed.persistedCount,
    unknownPersistedRows: parsed.unknownPersistedRows,
    emailDeliveryActive: false,
    pushDeliveryActive: false,
  };
}

interface ValidatedPreferenceUpdate {
  notificationType: string;
  channel: 'in_app' | 'email';
  isEnabled: boolean;
}

export async function updateNotificationPreferencesWorkflow(
  organizationId: number,
  actorUserId: number,
  rawPayload: unknown
) {
  assertNoForbiddenNotificationPayloadFields(rawPayload);

  const payload = rawPayload as Record<string, any>;
  const topKeys = Object.keys(payload);

  let rawEntries: unknown[];
  if (Object.prototype.hasOwnProperty.call(payload, 'preferences')) {
    if (topKeys.length !== 1) {
      throw new AppSecurityError(
        400,
        'INVALID_PREFERENCE_PAYLOAD',
        'Preference update payload may only contain the "preferences" array.'
      );
    }
    if (!Array.isArray(payload.preferences)) {
      throw new AppSecurityError(
        400,
        'INVALID_PREFERENCE_PAYLOAD',
        '"preferences" must be an array of preference updates.'
      );
    }
    rawEntries = payload.preferences;
  } else {
    const allowedSingleKeys = new Set(['notificationType', 'channel', 'isEnabled']);
    for (const k of topKeys) {
      if (!allowedSingleKeys.has(k)) {
        throw new AppSecurityError(
          400,
          'INVALID_PREFERENCE_PAYLOAD',
          `Unsupported field '${k}' in notification preferences payload.`
        );
      }
    }
    rawEntries = [payload];
  }

  if (rawEntries.length === 0 || rawEntries.length > MAX_PREFERENCE_UPDATES_BATCH) {
    throw new AppSecurityError(
      400,
      'INVALID_PREFERENCE_PAYLOAD',
      `Between 1 and ${MAX_PREFERENCE_UPDATES_BATCH} preference updates must be submitted.`
    );
  }

  const allowedEntryKeys = new Set(['notificationType', 'channel', 'isEnabled']);
  const validatedEntries: ValidatedPreferenceUpdate[] = [];
  const seenPairs = new Set<string>();

  for (const item of rawEntries) {
    assertNoForbiddenNotificationPayloadFields(item);
    const entry = item as Record<string, any>;
    for (const k of Object.keys(entry)) {
      if (!allowedEntryKeys.has(k)) {
        throw new AppSecurityError(
          400,
          'INVALID_PREFERENCE_PAYLOAD',
          `Unsupported preference field '${k}'.`
        );
      }
    }

    const notificationType =
      typeof entry.notificationType === 'string' ? entry.notificationType.trim() : '';
    if (!EDITABLE_PREFERENCE_TYPE_SET.has(notificationType)) {
      throw new AppSecurityError(
        400,
        'INVALID_PREFERENCE_TYPE',
        `Unsupported notificationType '${notificationType || '(empty)'}'. Supported types: ${EDITABLE_PREFERENCE_TYPE_KEYS.join(', ')}.`
      );
    }

    const channel = typeof entry.channel === 'string' ? entry.channel.trim().toLowerCase() : '';
    if (channel !== 'in_app' && channel !== 'email') {
      throw new AppSecurityError(
        400,
        'INVALID_PREFERENCE_CHANNEL',
        `Unsupported channel '${channel || '(empty)'}'. Only "in_app" and "email" channels are supported.`
      );
    }

    if (typeof entry.isEnabled !== 'boolean') {
      throw new AppSecurityError(
        400,
        'INVALID_PREFERENCE_VALUE',
        'Preference "isEnabled" must be a boolean.'
      );
    }

    const pairKey = `${notificationType}::${channel}`;
    if (seenPairs.has(pairKey)) {
      throw new AppSecurityError(
        400,
        'DUPLICATE_PREFERENCE_ENTRY',
        `Duplicate preference update for ${notificationType} (${channel}).`
      );
    }
    seenPairs.add(pairKey);

    validatedEntries.push({
      notificationType,
      channel,
      isEnabled: entry.isEnabled,
    });
  }

  return await db.transaction(async (tx) => {
    for (const entry of validatedEntries) {
      await tx
        .insert(notificationPreferences)
        .values({
          organizationId,
          userId: actorUserId,
          notificationType: entry.notificationType,
          channel: entry.channel,
          isEnabled: entry.isEnabled,
        })
        .onConflictDoUpdate({
          target: [
            notificationPreferences.organizationId,
            notificationPreferences.userId,
            notificationPreferences.notificationType,
            notificationPreferences.channel,
          ],
          set: {
            isEnabled: entry.isEnabled,
          },
        });
    }

    const rows = await tx
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, organizationId),
          eq(notificationPreferences.userId, actorUserId)
        )
      );

    const parsed = parseNotificationPreferences(rows);

    await recordAuditEvent(
      {
        organizationId,
        actorUserId,
        action: 'NOTIFICATION_PREFERENCES_UPDATED',
        actionCategory: 'general',
        entityType: 'notification_preferences',
        entityId: String(actorUserId),
        description: `Updated ${validatedEntries.length} notification preference(s).`,
        newValues: {
          updatedCount: validatedEntries.length,
          updates: validatedEntries,
        },
      },
      { tx }
    );

    return {
      preferences: parsed.rows,
      persistedRows: rows,
      persistedCount: parsed.persistedCount,
      unknownPersistedRows: parsed.unknownPersistedRows,
      updatedCount: validatedEntries.length,
      emailDeliveryActive: false,
      pushDeliveryActive: false,
    };
  });
}
