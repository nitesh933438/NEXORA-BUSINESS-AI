import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { auditLogs, organizations, users } from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';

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

export const AUDIT_CATEGORIES: readonly AuditActionCategory[] = [
  'auth',
  'team',
  'hr',
  'finance',
  'operations',
  'admin',
  'general',
] as const;

export const DEFAULT_AUDIT_PAGE_SIZE = 25;
export const MAX_AUDIT_PAGE_SIZE = 100;
export const MAX_AUDIT_EXPORT_LIMIT = 1000;

export const FORBIDDEN_AUDIT_QUERY_OVERRIDE_FIELDS = [
  'organizationId',
  'organization_id',
  'orgId',
  'org_id',
  'role',
  'actualRole',
  'effectiveRole',
  'isSuperAdmin',
  'is_super_admin',
  'permissions',
] as const;

// Sensitive key patterns for recursive payload redaction (including financial/personal PII)
const SENSITIVE_KEY_REGEX =
  /password|passwd|secret|token|api[_-]?key|authorization|bearer|cookie|private[_-]?key|webhook[_-]?secret|credential|hash|session[_-]?id|card[_-]?number|cvv|account[_-]?number|routing[_-]?number|pin|ssn|social[_-]?security|aadhaar|pan[_-]?number|bank[_-]?account|iban|swift[_-]?code|salary/i;

const SENSITIVE_VALUE_PATTERNS: readonly RegExp[] = [
  /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"'`]+/gi,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /Basic\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(password|passwd|pwd|secret|token|access_token|refresh_token|api_?key|client_secret|private_key|webhook_?secret|database_url|connection_?string)\s*([:=])\s*([^\s,;}"']+)/gi,
  /\brzp_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bsk_(?:live|test)_[A-Za-z0-9]{8,}\b/g,
  /\bwhsec_[A-Za-z0-9]{8,}\b/g,
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b\d{3}-\d{2}-\d{4}\b/g, // SSN pattern
];

export function redactSensitiveString(value: string): string {
  let result = String(value || '');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[0], '$1://[REDACTED]');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[1], 'Bearer [REDACTED]');
  result = result.replace(SENSITIVE_VALUE_PATTERNS[2], 'Basic [REDACTED]');
  for (let i = 3; i < SENSITIVE_VALUE_PATTERNS.length; i += 1) {
    result = result.replace(SENSITIVE_VALUE_PATTERNS[i], '[REDACTED]');
  }
  return result;
}

export function redactSensitiveData(input: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return redactSensitiveString(input);
  if (typeof input === 'number' || typeof input === 'boolean') return input;

  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item, depth + 1));
  }

  if (typeof input === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_REGEX.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = redactSensitiveData(val, depth + 1);
      }
    }
    return output;
  }

  return String(input);
}

export function inferActionCategory(action: string, entityType?: string): AuditActionCategory {
  const norm = (action + ' ' + (entityType || '')).toUpperCase();
  if (
    norm.includes('LOGIN') ||
    norm.includes('LOGOUT') ||
    norm.includes('AUTH') ||
    norm.includes('SESSION') ||
    norm.includes('PASSWORD') ||
    norm.includes('TOKEN') ||
    norm.includes('SECURITY')
  ) {
    return 'auth';
  }
  if (
    norm.includes('MEMBER') ||
    norm.includes('INVITATION') ||
    norm.includes('TEAM') ||
    norm.includes('ROLE') ||
    norm.includes('PERMISSION')
  ) {
    return 'team';
  }
  if (
    norm.includes('EMPLOYEE') ||
    norm.includes('ATTENDANCE') ||
    norm.includes('LEAVE') ||
    norm.includes('SHIFT') ||
    norm.includes('DEPARTMENT')
  ) {
    return 'hr';
  }
  if (
    norm.includes('INVOICE') ||
    norm.includes('QUOTATION') ||
    norm.includes('PAYMENT') ||
    norm.includes('EXPENSE') ||
    norm.includes('INCOME') ||
    norm.includes('BILLING') ||
    norm.includes('SUBSCRIPTION')
  ) {
    return 'finance';
  }
  if (
    norm.includes('PRODUCT') ||
    norm.includes('STOCK') ||
    norm.includes('TRANSFER') ||
    norm.includes('WAREHOUSE') ||
    norm.includes('SUPPLIER') ||
    norm.includes('PURCHASE') ||
    norm.includes('TASK') ||
    norm.includes('PROJECT') ||
    norm.includes('CUSTOMER') ||
    norm.includes('LEAD') ||
    norm.includes('ORDER') ||
    norm.includes('FILE') ||
    norm.includes('STORAGE')
  ) {
    return 'operations';
  }
  if (
    norm.includes('SUPER_ADMIN') ||
    norm.includes('ORG_SUSPENDED') ||
    norm.includes('ORG_REACTIVATED') ||
    norm.includes('SETTINGS') ||
    norm.includes('PLATFORM') ||
    norm.includes('ORGANIZATION')
  ) {
    return 'admin';
  }
  return 'general';
}

export interface RecordAuditEventInput {
  organizationId: number;
  action: string;
  actionCategory?: AuditActionCategory;
  entityType: string;
  entityId?: string | number | null;
  description?: string | null;
  actorUserId?: number | null;
  actorEmail?: string | null;
  actorName?: string | null;
  oldValues?: Record<string, any> | null;
  newValues?: Record<string, any> | null;
  requestId?: string | null;
  source?: AuditSource;
  ipAddress?: string | null;
  userAgent?: string | null;
  status?: AuditStatus;
  idempotencyKey?: string | null;
  metadata?: Record<string, any> | null;
}

export interface AuditRecordDto {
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

/**
 * Normalizes and redacts a database audit_logs row into an AuditRecordDto,
 * Backfilling oldValues/newValues/description from legacy metadataJson if not present.
 */
export function mapAuditLogRowToDto(r: typeof auditLogs.$inferSelect): AuditRecordDto {
  let parsedMeta: Record<string, any> | null = null;
  if (r.metadataJson) {
    try {
      const parsed = JSON.parse(r.metadataJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedMeta = redactSensitiveData(parsed) as Record<string, any>;
      }
    } catch {
      parsedMeta = null;
    }
  }

  const rawOld = (r.oldValues as Record<string, any>) || parsedMeta?.oldValues || null;
  let rawNew = (r.newValues as Record<string, any>) || parsedMeta?.newValues || null;
  if (!rawNew && !rawOld && parsedMeta) {
    const { description: _d, source: _s, status: _st, requestId: _req, ...rest } = parsedMeta;
    if (Object.keys(rest).length > 0) {
      rawNew = rest;
    }
  }

  const rawDesc =
    r.description ||
    (typeof parsedMeta?.description === 'string' ? parsedMeta.description : null) ||
    null;

  const inferredCat =
    r.actionCategory && r.actionCategory !== 'general'
      ? (r.actionCategory as AuditActionCategory)
      : inferActionCategory(r.action, r.entityType);

  return {
    id: r.id,
    organizationId: r.organizationId,
    actorUserId: r.actorUserId,
    actorEmail: r.actorEmail,
    actorName: r.actorName,
    action: r.action,
    actionCategory: inferredCat,
    entityType: r.entityType,
    entityId: r.entityId,
    description: rawDesc ? redactSensitiveString(rawDesc) : null,
    oldValues: rawOld ? (redactSensitiveData(rawOld) as Record<string, any>) : null,
    newValues: rawNew ? (redactSensitiveData(rawNew) as Record<string, any>) : null,
    requestId: r.requestId || (typeof parsedMeta?.requestId === 'string' ? parsedMeta.requestId : null),
    source: ((r.source || parsedMeta?.source || 'user') as AuditSource),
    ipAddress: r.ipAddress,
    userAgent: r.userAgent,
    status: ((r.status || parsedMeta?.status || 'success') as AuditStatus),
    createdAt: r.createdAt ? r.createdAt.toISOString() : new Date().toISOString(),
  };
}

/**
 * Validates that client query parameters do not attempt to override server-controlled tenant or role context.
 */
export function assertNoForbiddenAuditQueryParams(query: Record<string, any> = {}) {
  for (const field of FORBIDDEN_AUDIT_QUERY_OVERRIDE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(query, field) && query[field] !== undefined) {
      throw new AppSecurityError(
        400,
        'FORBIDDEN_AUDIT_QUERY_OVERRIDE',
        `Client query parameter '${field}' is not allowed on audit log requests.`
      );
    }
  }
}

/**
 * Centralized audit event recording with transaction-safety, secret redaction,
 * and idempotency deduplication.
 */
export async function recordAuditEvent(
  input: RecordAuditEventInput,
  options: { tx?: any } = {}
): Promise<AuditRecordDto> {
  const orgId = Number(input.organizationId);
  if (!Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Valid organization ID is required for audit event.');
  }

  const action = sanitizeText(input.action, 80);
  if (!action) {
    throw new AppSecurityError(400, 'INVALID_ACTION', 'Action name is required for audit event.');
  }

  const entityType = sanitizeText(input.entityType, 60);
  if (!entityType) {
    throw new AppSecurityError(400, 'INVALID_ENTITY_TYPE', 'Entity type is required for audit event.');
  }

  const category = input.actionCategory || inferActionCategory(action, entityType);
  const actorEmail = input.actorEmail ? sanitizeText(input.actorEmail, 160) : 'system@nexora.internal';
  const actorName = input.actorName ? sanitizeText(input.actorName, 120) : null;
  const entityId = input.entityId !== undefined && input.entityId !== null ? String(input.entityId).slice(0, 64) : null;
  const rawDescription = input.description ? redactSensitiveString(String(input.description)) : null;
  const description = rawDescription ? sanitizeText(rawDescription, 500) : null;
  const requestId = input.requestId ? sanitizeText(input.requestId, 80) : null;
  const source: AuditSource = input.source === 'automation' ? 'automation' : input.source === 'system' ? 'system' : 'user';
  const status: AuditStatus = input.status === 'failure' ? 'failure' : 'success';
  const ipAddress = input.ipAddress ? sanitizeText(input.ipAddress, 64) : null;
  const userAgent = input.userAgent ? sanitizeText(input.userAgent, 255) : null;
  const idempotencyKey = input.idempotencyKey ? sanitizeText(input.idempotencyKey, 120) : null;

  // Redact old and new values recursively
  const sanitizedOldValues = input.oldValues ? (redactSensitiveData(input.oldValues) as Record<string, any>) : null;
  const sanitizedNewValues = input.newValues ? (redactSensitiveData(input.newValues) as Record<string, any>) : null;

  // Build combined metadata for backward compatibility
  const metadataPayload = {
    ...(input.metadata ? (redactSensitiveData(input.metadata) as Record<string, any>) : {}),
    description,
    source,
    status,
    requestId,
  };

  const client = options.tx || db;

  // Idempotency check: if key provided, check if already recorded
  if (idempotencyKey) {
    const existing = await client
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, orgId),
          eq(auditLogs.idempotencyKey, idempotencyKey)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      return mapAuditLogRowToDto(existing[0]);
    }
  }

  try {
    const inserted = await client
      .insert(auditLogs)
      .values({
        organizationId: orgId,
        actorUserId: input.actorUserId ? Number(input.actorUserId) : null,
        actorEmail,
        actorName,
        action,
        actionCategory: category,
        entityType,
        entityId,
        description,
        oldValues: sanitizedOldValues,
        newValues: sanitizedNewValues,
        requestId,
        source,
        ipAddress,
        userAgent,
        status,
        idempotencyKey,
        metadataJson: JSON.stringify(metadataPayload),
      })
      .onConflictDoNothing({
        target: [auditLogs.organizationId, auditLogs.idempotencyKey],
      })
      .returning();

    if (inserted.length > 0) {
      return mapAuditLogRowToDto(inserted[0]);
    }

    // Conflict occurred on idempotencyKey: fetch and return existing row
    if (idempotencyKey) {
      const existing = await client
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.organizationId, orgId),
            eq(auditLogs.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);

      if (existing.length > 0) {
        return mapAuditLogRowToDto(existing[0]);
      }
    }

    throw new Error('Failed to persist or retrieve idempotent audit record.');
  } catch (err: any) {
    if (idempotencyKey && String(err?.code || '') === '23505') {
      const existing = await client
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.organizationId, orgId),
            eq(auditLogs.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);

      if (existing.length > 0) {
        return mapAuditLogRowToDto(existing[0]);
      }
    }
    throw err;
  }
}

export interface ListAuditLogsQuery {
  page?: unknown;
  limit?: unknown;
  category?: unknown;
  action?: unknown;
  entityType?: unknown;
  entityId?: unknown;
  actorEmail?: unknown;
  actorUserId?: unknown;
  status?: unknown;
  source?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  search?: unknown;
  sortBy?: unknown;
}

export interface ListAuditLogsResult {
  logs: AuditRecordDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export function parseSafeAuditPagination(
  query: Record<string, any> = {},
  maxAllowedLimit = MAX_AUDIT_PAGE_SIZE
) {
  let page = 1;
  let limit = DEFAULT_AUDIT_PAGE_SIZE;

  if (query.page !== undefined && query.page !== '') {
    const parsedPage = Number(query.page);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 10000) {
      throw new AppSecurityError(400, 'INVALID_PAGINATION', 'Pagination parameter "page" must be between 1 and 10000.');
    }
    page = parsedPage;
  }

  if (query.limit !== undefined && query.limit !== '') {
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > maxAllowedLimit) {
      throw new AppSecurityError(400, 'INVALID_PAGINATION', `Pagination parameter "limit" must be between 1 and ${maxAllowedLimit}.`);
    }
    limit = parsedLimit;
  }

  return { page, limit };
}

/**
 * Lists organization audit logs with strict tenant scoping, role-based visibility,
 * filters, search, and pagination.
 */
export async function listAuditLogsWorkflow(
  organizationId: number,
  actorUserId: number,
  actorRole: string,
  query: ListAuditLogsQuery = {},
  options: { maxLimit?: number } = {}
): Promise<ListAuditLogsResult> {
  assertNoForbiddenAuditQueryParams(query as Record<string, any>);

  const orgId = Number(organizationId);
  const { page, limit } = parseSafeAuditPagination(query, options.maxLimit || MAX_AUDIT_PAGE_SIZE);
  const offset = (page - 1) * limit;

  const conditions: any[] = [eq(auditLogs.organizationId, orgId)];

  // Role-based scoping: owners, admins, managers see full org logs.
  // Regular employees see only events where they are the actor.
  const isPrivilegedRole = ['owner', 'admin', 'manager'].includes(actorRole);
  if (!isPrivilegedRole) {
    conditions.push(eq(auditLogs.actorUserId, actorUserId));
  }

  // Filter: Category
  if (query.category && String(query.category).trim() !== 'all') {
    const cat = String(query.category).trim().toLowerCase();
    if (AUDIT_CATEGORIES.includes(cat as AuditActionCategory)) {
      conditions.push(eq(auditLogs.actionCategory, cat));
    }
  }

  // Filter: Action
  if (query.action && String(query.action).trim() !== 'all') {
    conditions.push(eq(auditLogs.action, sanitizeText(String(query.action).trim(), 80)));
  }

  // Filter: Entity Type
  if (query.entityType && String(query.entityType).trim() !== 'all') {
    conditions.push(eq(auditLogs.entityType, sanitizeText(String(query.entityType).trim(), 60)));
  }

  // Filter: Entity ID
  if (query.entityId && String(query.entityId).trim() !== '') {
    conditions.push(eq(auditLogs.entityId, sanitizeText(String(query.entityId).trim(), 64)));
  }

  // Filter: Actor Email
  if (query.actorEmail && String(query.actorEmail).trim() !== '') {
    conditions.push(eq(auditLogs.actorEmail, sanitizeText(String(query.actorEmail).trim(), 160)));
  }

  // Filter: Actor User ID
  if (query.actorUserId !== undefined && query.actorUserId !== '') {
    const actorIdNum = Number(query.actorUserId);
    if (Number.isSafeInteger(actorIdNum) && actorIdNum > 0) {
      if (!isPrivilegedRole && actorIdNum !== actorUserId) {
        throw new AppSecurityError(
          403,
          'FORBIDDEN_ACTOR_FILTER',
          'Insufficient permissions to filter audit logs by another user.'
        );
      }
      conditions.push(eq(auditLogs.actorUserId, actorIdNum));
    }
  }

  // Filter: Status (success / failure)
  if (query.status && String(query.status).trim() !== 'all') {
    const st = String(query.status).trim().toLowerCase();
    if (st === 'success' || st === 'failure') {
      conditions.push(eq(auditLogs.status, st));
    }
  }

  // Filter: Source (user / system / automation)
  if (query.source && String(query.source).trim() !== 'all') {
    const src = String(query.source).trim().toLowerCase();
    if (['user', 'system', 'automation'].includes(src)) {
      conditions.push(eq(auditLogs.source, src));
    }
  }

  // Filter: Date range
  if (query.startDate) {
    const parsedStart = new Date(String(query.startDate));
    if (!isNaN(parsedStart.getTime())) {
      conditions.push(gte(auditLogs.createdAt, parsedStart));
    }
  }
  if (query.endDate) {
    const parsedEnd = new Date(String(query.endDate));
    if (!isNaN(parsedEnd.getTime())) {
      conditions.push(lte(auditLogs.createdAt, parsedEnd));
    }
  }

  // Search: action, description, actorEmail, entityId
  if (query.search && String(query.search).trim() !== '') {
    const term = `%${sanitizeText(String(query.search).trim(), 80)}%`;
    conditions.push(
      or(
        ilike(auditLogs.action, term),
        ilike(auditLogs.description, term),
        ilike(auditLogs.actorEmail, term),
        ilike(auditLogs.actorName, term),
        ilike(auditLogs.entityId, term)
      )
    );
  }

  const whereClause = and(...conditions);
  const isOldestSort = String(query.sortBy || '').toLowerCase() === 'oldest';
  const orderClause = isOldestSort ? asc(auditLogs.createdAt) : desc(auditLogs.createdAt);

  const [totalRows, rows] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(auditLogs).where(whereClause),
    db.select().from(auditLogs).where(whereClause).orderBy(orderClause).limit(limit).offset(offset),
  ]);

  const total = Number(totalRows[0]?.count || 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const items: AuditRecordDto[] = rows.map(mapAuditLogRowToDto);

  return {
    logs: items,
    total,
    page,
    limit,
    totalPages,
  };
}

/**
 * Retrieves a single audit log detail with strict tenant validation.
 */
export async function getAuditLogDetailWorkflow(
  organizationId: number,
  auditLogId: number,
  actorUserId: number,
  actorRole: string
): Promise<AuditRecordDto> {
  const orgId = Number(organizationId);
  const logId = Number(auditLogId);

  if (!Number.isSafeInteger(logId) || logId <= 0) {
    throw new AppSecurityError(400, 'INVALID_AUDIT_LOG_ID', 'Valid audit log ID is required.');
  }

  const rows = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.id, logId), eq(auditLogs.organizationId, orgId)))
    .limit(1);

  if (rows.length === 0) {
    throw new AppSecurityError(404, 'AUDIT_LOG_NOT_FOUND', 'Audit record not found in active organization.');
  }

  const r = rows[0];

  // RBAC: Non-privileged users can only view their own audit records
  const isPrivilegedRole = ['owner', 'admin', 'manager'].includes(actorRole);
  if (!isPrivilegedRole && r.actorUserId !== actorUserId) {
    throw new AppSecurityError(403, 'FORBIDDEN', 'Insufficient permissions to inspect this audit record.');
  }

  return mapAuditLogRowToDto(r);
}

/**
 * Retrieves distinct filter values (categories, entityTypes, actions, actors) for the organization,
 * scoped to the caller's role visibility.
 */
export async function getAuditLogFiltersWorkflow(
  organizationId: number,
  actorUserId?: number,
  actorRole = 'owner'
): Promise<{
  categories: string[];
  entityTypes: string[];
  actions: string[];
  actors: Array<{ userId: number | null; email: string; name: string | null }>;
}> {
  const orgId = Number(organizationId);
  const isPrivilegedRole = ['owner', 'admin', 'manager'].includes(actorRole);
  const baseWhere =
    !isPrivilegedRole && actorUserId
      ? and(eq(auditLogs.organizationId, orgId), eq(auditLogs.actorUserId, actorUserId))
      : eq(auditLogs.organizationId, orgId);

  const [distinctActions, distinctEntityTypes, distinctActors] = await Promise.all([
    db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(baseWhere)
      .groupBy(auditLogs.action)
      .limit(100),
    db
      .select({ entityType: auditLogs.entityType })
      .from(auditLogs)
      .where(baseWhere)
      .groupBy(auditLogs.entityType)
      .limit(50),
    db
      .select({
        userId: auditLogs.actorUserId,
        email: auditLogs.actorEmail,
        name: auditLogs.actorName,
      })
      .from(auditLogs)
      .where(baseWhere)
      .groupBy(auditLogs.actorUserId, auditLogs.actorEmail, auditLogs.actorName)
      .limit(50),
  ]);

  return {
    categories: [...AUDIT_CATEGORIES],
    entityTypes: distinctEntityTypes.map((r) => r.entityType).filter(Boolean).sort(),
    actions: distinctActions.map((r) => r.action).filter(Boolean).sort(),
    actors: distinctActors.map((r) => ({
      userId: r.userId,
      email: r.email,
      name: r.name,
    })),
  };
}

/**
 * Escapes values for safe CSV export, preventing formula injection attack vectors (=, +, -, @, \t, \r).
 */
export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = typeof val === 'object' ? JSON.stringify(val) : String(val);

  // Strip carriage returns
  str = str.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Prevent Spreadsheet formula injection: if starts with =, +, -, @, \t, prepend single quote
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  // Escape double quotes
  str = str.replace(/"/g, '""');
  return `"${str}"`;
}

/**
 * Builds CSV string with formula injection protection from audit records.
 * Restricted to privileged roles (owner, admin, manager).
 */
export async function exportAuditLogsCsvWorkflow(
  organizationId: number,
  actorUserId: number,
  actorRole: string,
  query: ListAuditLogsQuery = {}
): Promise<string> {
  if (!['owner', 'admin', 'manager'].includes(actorRole)) {
    throw new AppSecurityError(
      403,
      'EXPORT_PERMISSION_DENIED',
      'Only workspace owners, administrators, and managers are authorized to export audit logs.'
    );
  }

  const exportQuery = {
    ...query,
    page: 1,
    limit: MAX_AUDIT_EXPORT_LIMIT,
  };

  const { logs } = await listAuditLogsWorkflow(
    organizationId,
    actorUserId,
    actorRole,
    exportQuery,
    { maxLimit: MAX_AUDIT_EXPORT_LIMIT }
  );

  const headers = [
    'Log ID',
    'Timestamp',
    'Category',
    'Action',
    'Entity Type',
    'Entity ID',
    'Description',
    'Actor Email',
    'Actor Name',
    'Source',
    'Status',
    'Request ID',
  ];

  const lines: string[] = [headers.map(escapeCsvField).join(',')];

  for (const log of logs) {
    const row = [
      log.id,
      log.createdAt,
      log.actionCategory,
      log.action,
      log.entityType,
      log.entityId || '',
      log.description || '',
      log.actorEmail,
      log.actorName || '',
      log.source,
      log.status,
      log.requestId || '',
    ];
    lines.push(row.map(escapeCsvField).join(','));
  }

  return lines.join('\n');
}
