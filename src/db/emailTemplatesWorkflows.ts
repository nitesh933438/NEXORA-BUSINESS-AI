import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { auditLogs, emailTemplates } from './schema.ts';
import { AppSecurityError } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import {
  DEFAULT_EMAIL_TEMPLATES_PAGE_SIZE,
  EMAIL_TEMPLATE_CATEGORIES,
  EmailTemplateCategory,
  extractTemplateVariables,
  interpolateSafeEmailTemplate,
  MAX_EMAIL_TEMPLATE_BODY_LENGTH,
  MAX_EMAIL_TEMPLATE_NAME_LENGTH,
  MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH,
  MAX_EMAIL_TEMPLATES_PAGE_SIZE,
  normalizeEmailTemplateCategory,
  sanitizeEmailTemplateHtml,
  sanitizeEmailTemplateText,
  SUPPORTED_EMAIL_TEMPLATE_VARIABLES,
  validateEmailTemplateVariables,
} from '../lib/emailTemplates.ts';

const FORBIDDEN_EMAIL_TEMPLATE_PAYLOAD_FIELDS = [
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
  'createdBy',
  'created_by',
  'updatedBy',
  'updated_by',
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

export interface EmailTemplateActorContext {
  userId?: number | null;
  actorUid?: string | null;
  actorEmail?: string | null;
  ip?: string | null;
  path?: string | null;
}

export interface EmailTemplateRecordDto {
  id: number;
  organizationId: number;
  name: string;
  subject: string;
  bodyHtml: string;
  category: EmailTemplateCategory;
  variables: string[];
  createdAt: string | Date;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseStrictPositiveEmailTemplateInt(
  raw: unknown,
  label = 'email template ID',
  errorCode = 'INVALID_EMAIL_TEMPLATE_ID'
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

export function assertNoForbiddenEmailTemplatePayloadFields(
  payload: unknown,
  actorContext?: EmailTemplateActorContext,
  organizationId?: number
): asserts payload is Record<string, any> {
  if (!isPlainObject(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Request body must be a valid JSON object.');
  }

  for (const field of FORBIDDEN_EMAIL_TEMPLATE_PAYLOAD_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field) && payload[field] !== undefined) {
      logSecurityEvent({
        event: 'VALIDATION_FAILURE',
        actorUid: actorContext?.actorUid || undefined,
        actorEmail: actorContext?.actorEmail || undefined,
        organizationId,
        ip: actorContext?.ip || undefined,
        path: actorContext?.path || undefined,
        details: `Rejected forbidden email template field '${field}'.`,
      });
      throw new AppSecurityError(
        400,
        'FORBIDDEN_PAYLOAD_FIELD',
        `Client payload must not include protected or server-controlled field '${field}'.`
      );
    }
  }
}

export function validateEmailTemplateInput(
  payload: Record<string, any>,
  options: {
    partial?: boolean;
    existing?: {
      name: string;
      subject: string;
      bodyHtml: string;
      category: string;
    };
  } = {}
): {
  name: string;
  subject: string;
  bodyHtml: string;
  category: EmailTemplateCategory;
  variables: string[];
  sanitizedChanged: boolean;
} {
  const isPartial = Boolean(options.partial && options.existing);

  const hasName = Object.prototype.hasOwnProperty.call(payload, 'name');
  const hasSubject = Object.prototype.hasOwnProperty.call(payload, 'subject');
  const hasBodyHtml = Object.prototype.hasOwnProperty.call(payload, 'bodyHtml');
  const hasCategory = Object.prototype.hasOwnProperty.call(payload, 'category');

  if (isPartial && !hasName && !hasSubject && !hasBodyHtml && !hasCategory) {
    throw new AppSecurityError(
      400,
      'EMPTY_UPDATE_PAYLOAD',
      'At least one editable field (name, subject, bodyHtml, category) is required.'
    );
  }

  const rawName = hasName ? payload.name : options.existing?.name;
  const rawSubject = hasSubject ? payload.subject : options.existing?.subject;
  const rawBody = hasBodyHtml ? payload.bodyHtml : options.existing?.bodyHtml;
  const rawCategory = hasCategory ? payload.category : options.existing?.category;

  if (typeof rawName !== 'string' || rawName.length > MAX_EMAIL_TEMPLATE_NAME_LENGTH * 2) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_NAME',
      `Template name must be a string up to ${MAX_EMAIL_TEMPLATE_NAME_LENGTH} characters.`
    );
  }
  const cleanName = sanitizeEmailTemplateText(rawName, MAX_EMAIL_TEMPLATE_NAME_LENGTH);
  if (cleanName.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_NAME',
      'Template name must contain at least 2 valid characters.'
    );
  }

  if (typeof rawSubject !== 'string' || rawSubject.length > MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH * 2) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_SUBJECT',
      `Email subject must be a string up to ${MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH} characters.`
    );
  }
  const cleanSubject = sanitizeEmailTemplateText(rawSubject, MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH);
  if (cleanSubject.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_SUBJECT',
      'Email subject must contain at least 2 valid characters.'
    );
  }

  if (typeof rawBody !== 'string' || !rawBody.trim()) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_BODY',
      'Template HTML body is required.'
    );
  }
  if (rawBody.length > MAX_EMAIL_TEMPLATE_BODY_LENGTH) {
    throw new AppSecurityError(
      400,
      'TEMPLATE_BODY_TOO_LARGE',
      `Template HTML body must not exceed ${MAX_EMAIL_TEMPLATE_BODY_LENGTH} characters.`
    );
  }

  const category = normalizeEmailTemplateCategory(rawCategory);

  const varCheck = validateEmailTemplateVariables(cleanSubject, rawBody);
  if (!varCheck.valid) {
    throw new AppSecurityError(
      400,
      'INVALID_TEMPLATE_VARIABLE',
      `Unsupported or malformed template variable(s): ${varCheck.invalidExpressions.slice(0, 5).join(', ')}.`
    );
  }

  const sanitizedBody = sanitizeEmailTemplateHtml(rawBody, { allowVariablesInUrls: true });
  if (!sanitizedBody.trim()) {
    throw new AppSecurityError(
      400,
      'UNSAFE_OR_EMPTY_TEMPLATE_BODY',
      'Template HTML body does not contain any safe HTML content after sanitization.'
    );
  }

  const finalVariables = extractTemplateVariables(cleanSubject, sanitizedBody);
  const sanitizedChanged = sanitizedBody !== rawBody.trim();

  return {
    name: cleanName,
    subject: cleanSubject,
    bodyHtml: sanitizedBody,
    category,
    variables: finalVariables,
    sanitizedChanged,
  };
}

export function hydrateEmailTemplateRecord(row: any): EmailTemplateRecordDto {
  const safeName = sanitizeEmailTemplateText(row?.name || '', MAX_EMAIL_TEMPLATE_NAME_LENGTH);
  const safeSubject = sanitizeEmailTemplateText(row?.subject || '', MAX_EMAIL_TEMPLATE_SUBJECT_LENGTH);
  const safeBodyHtml = sanitizeEmailTemplateHtml(row?.bodyHtml || '', {
    allowVariablesInUrls: true,
  });
  const category = (EMAIL_TEMPLATE_CATEGORIES as readonly string[]).includes(
    String(row?.category || '').toLowerCase()
  )
    ? (String(row.category).toLowerCase() as EmailTemplateCategory)
    : 'transactional';

  return {
    id: Number(row.id),
    organizationId: Number(row.organizationId),
    name: safeName,
    subject: safeSubject,
    bodyHtml: safeBodyHtml,
    category,
    variables: extractTemplateVariables(safeSubject, safeBodyHtml),
    createdAt: row.createdAt,
  };
}

export function parseSafeEmailTemplatesPagination(query: Record<string, any> = {}) {
  let page = 1;
  let limit = DEFAULT_EMAIL_TEMPLATES_PAGE_SIZE;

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
        'page must be a positive integer between 1 and 10000.'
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
      parsedLimit > MAX_EMAIL_TEMPLATES_PAGE_SIZE
    ) {
      throw new AppSecurityError(
        400,
        'INVALID_PAGINATION',
        `limit must be a positive integer between 1 and ${MAX_EMAIL_TEMPLATES_PAGE_SIZE}.`
      );
    }
    limit = parsedLimit;
  }

  return { page, limit };
}

export async function listEmailTemplatesWorkflow(
  rawOrgId: unknown,
  query: Record<string, any> = {}
) {
  const organizationId = parseStrictPositiveEmailTemplateInt(
    rawOrgId,
    'organization ID',
    'INVALID_ORG_ID'
  );
  const { page, limit } = parseSafeEmailTemplatesPagination(query);

  let categoryFilter: 'all' | EmailTemplateCategory = 'all';
  if (query.category !== undefined && query.category !== '' && query.category !== 'all') {
    categoryFilter = normalizeEmailTemplateCategory(query.category);
  }

  const search =
    typeof query.search === 'string'
      ? sanitizeEmailTemplateText(query.search, 120).toLowerCase()
      : '';

  const rows = await db
    .select()
    .from(emailTemplates)
    .where(eq(emailTemplates.organizationId, organizationId))
    .orderBy(desc(emailTemplates.createdAt), desc(emailTemplates.id));

  const hydratedAll = rows.map(hydrateEmailTemplateRecord);

  const summary = {
    total: hydratedAll.length,
    byCategory: {
      transactional: hydratedAll.filter((t) => t.category === 'transactional').length,
      campaign: hydratedAll.filter((t) => t.category === 'campaign').length,
      financial: hydratedAll.filter((t) => t.category === 'financial').length,
      security: hydratedAll.filter((t) => t.category === 'security').length,
    },
  };

  const filtered = hydratedAll.filter((t) => {
    if (categoryFilter !== 'all' && t.category !== categoryFilter) {
      return false;
    }
    if (search) {
      const hay = `${t.name} ${t.subject} ${t.category}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;
  const pagedTemplates = filtered.slice(start, start + limit);

  return {
    templates: pagedTemplates,
    pagination: {
      page: safePage,
      limit,
      totalItems,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPreviousPage: safePage > 1,
    },
    summary,
    filters: {
      category: categoryFilter,
      search,
    },
    supportedVariables: SUPPORTED_EMAIL_TEMPLATE_VARIABLES,
  };
}

export async function getEmailTemplateDetailWorkflow(
  rawOrgId: unknown,
  rawTemplateId: unknown
) {
  const organizationId = parseStrictPositiveEmailTemplateInt(
    rawOrgId,
    'organization ID',
    'INVALID_ORG_ID'
  );
  const templateId = parseStrictPositiveEmailTemplateInt(rawTemplateId);

  const [row] = await db
    .select()
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.id, templateId),
        eq(emailTemplates.organizationId, organizationId)
      )
    );

  if (!row) {
    throw new AppSecurityError(404, 'EMAIL_TEMPLATE_NOT_FOUND', 'Email template not found.');
  }

  return {
    template: hydrateEmailTemplateRecord(row),
    supportedVariables: SUPPORTED_EMAIL_TEMPLATE_VARIABLES,
  };
}

export async function createEmailTemplateWorkflow(
  rawOrgId: unknown,
  actorContext: EmailTemplateActorContext,
  payload: unknown
) {
  const organizationId = parseStrictPositiveEmailTemplateInt(
    rawOrgId,
    'organization ID',
    'INVALID_ORG_ID'
  );
  assertNoForbiddenEmailTemplatePayloadFields(payload, actorContext, organizationId);

  const validated = validateEmailTemplateInput(payload, { partial: false });

  return await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(emailTemplates)
      .values({
        organizationId,
        name: validated.name,
        subject: validated.subject,
        bodyHtml: validated.bodyHtml,
        category: validated.category,
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId: actorContext.userId ?? null,
      actorEmail: actorContext.actorEmail || 'system@nexora-os.io',
      action: 'EMAIL_TEMPLATE_CREATED',
      entityType: 'email_template',
      entityId: String(created.id),
      metadataJson: JSON.stringify({
        name: validated.name,
        category: validated.category,
        variables: validated.variables,
        sanitizedChanged: validated.sanitizedChanged,
      }),
    });

    return {
      template: hydrateEmailTemplateRecord(created),
      sanitizedChanged: validated.sanitizedChanged,
    };
  });
}

export async function updateEmailTemplateWorkflow(
  rawOrgId: unknown,
  rawTemplateId: unknown,
  actorContext: EmailTemplateActorContext,
  payload: unknown
) {
  const organizationId = parseStrictPositiveEmailTemplateInt(
    rawOrgId,
    'organization ID',
    'INVALID_ORG_ID'
  );
  const templateId = parseStrictPositiveEmailTemplateInt(rawTemplateId);
  assertNoForbiddenEmailTemplatePayloadFields(payload, actorContext, organizationId);

  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.id, templateId),
          eq(emailTemplates.organizationId, organizationId)
        )
      );

    if (!existing) {
      throw new AppSecurityError(404, 'EMAIL_TEMPLATE_NOT_FOUND', 'Email template not found.');
    }

    const validated = validateEmailTemplateInput(payload, {
      partial: true,
      existing: {
        name: existing.name,
        subject: existing.subject,
        bodyHtml: existing.bodyHtml,
        category: existing.category,
      },
    });

    const [updated] = await tx
      .update(emailTemplates)
      .set({
        name: validated.name,
        subject: validated.subject,
        bodyHtml: validated.bodyHtml,
        category: validated.category,
      })
      .where(
        and(
          eq(emailTemplates.id, templateId),
          eq(emailTemplates.organizationId, organizationId)
        )
      )
      .returning();

    if (!updated) {
      throw new AppSecurityError(404, 'EMAIL_TEMPLATE_NOT_FOUND', 'Email template not found.');
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId: actorContext.userId ?? null,
      actorEmail: actorContext.actorEmail || 'system@nexora-os.io',
      action: 'EMAIL_TEMPLATE_UPDATED',
      entityType: 'email_template',
      entityId: String(updated.id),
      metadataJson: JSON.stringify({
        name: validated.name,
        category: validated.category,
        variables: validated.variables,
        sanitizedChanged: validated.sanitizedChanged,
      }),
    });

    return {
      template: hydrateEmailTemplateRecord(updated),
      sanitizedChanged: validated.sanitizedChanged,
    };
  });
}

export async function deleteEmailTemplateWorkflow(
  rawOrgId: unknown,
  rawTemplateId: unknown,
  actorContext: EmailTemplateActorContext
) {
  const organizationId = parseStrictPositiveEmailTemplateInt(
    rawOrgId,
    'organization ID',
    'INVALID_ORG_ID'
  );
  const templateId = parseStrictPositiveEmailTemplateInt(rawTemplateId);

  return await db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(emailTemplates)
      .where(
        and(
          eq(emailTemplates.id, templateId),
          eq(emailTemplates.organizationId, organizationId)
        )
      )
      .returning({
        id: emailTemplates.id,
        name: emailTemplates.name,
        category: emailTemplates.category,
      });

    if (!deleted) {
      throw new AppSecurityError(404, 'EMAIL_TEMPLATE_NOT_FOUND', 'Email template not found.');
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId: actorContext.userId ?? null,
      actorEmail: actorContext.actorEmail || 'system@nexora-os.io',
      action: 'EMAIL_TEMPLATE_DELETED',
      entityType: 'email_template',
      entityId: String(deleted.id),
      metadataJson: JSON.stringify({
        name: deleted.name,
        category: deleted.category,
      }),
    });

    return { success: true, deletedId: deleted.id };
  });
}

export async function previewEmailTemplateWorkflow(
  rawOrgId: unknown,
  payload: unknown,
  rawTemplateId?: unknown
) {
  const organizationId = parseStrictPositiveEmailTemplateInt(
    rawOrgId,
    'organization ID',
    'INVALID_ORG_ID'
  );

  if (payload !== undefined && !isPlainObject(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Preview payload must be a valid JSON object.');
  }

  const body = (payload as Record<string, any>) || {};
  const variables = body.variables;
  if (variables !== undefined && (!isPlainObject(variables) || Object.keys(variables).length > 50)) {
    throw new AppSecurityError(
      400,
      'INVALID_PREVIEW_VARIABLES',
      'Preview variables must be a JSON object with at most 50 entries.'
    );
  }

  let subjectSource = typeof body.subject === 'string' ? body.subject : '';
  let bodyHtmlSource = typeof body.bodyHtml === 'string' ? body.bodyHtml : '';

  if (rawTemplateId !== undefined) {
    const templateId = parseStrictPositiveEmailTemplateInt(rawTemplateId);
    const [row] = await db
      .select()
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.id, templateId),
          eq(emailTemplates.organizationId, organizationId)
        )
      );

    if (!row) {
      throw new AppSecurityError(404, 'EMAIL_TEMPLATE_NOT_FOUND', 'Email template not found.');
    }

    if (!subjectSource) subjectSource = row.subject;
    if (!bodyHtmlSource) bodyHtmlSource = row.bodyHtml;
  }

  if (bodyHtmlSource.length > MAX_EMAIL_TEMPLATE_BODY_LENGTH) {
    throw new AppSecurityError(
      400,
      'TEMPLATE_BODY_TOO_LARGE',
      `Template HTML body must not exceed ${MAX_EMAIL_TEMPLATE_BODY_LENGTH} characters.`
    );
  }

  const preview = interpolateSafeEmailTemplate({
    subject: subjectSource,
    bodyHtml: bodyHtmlSource,
    variables: (variables as Record<string, unknown>) || {},
    fallbackToSamples: body.fallbackToSamples !== false,
  });

  return {
    preview,
  };
}
