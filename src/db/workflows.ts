import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  customers,
  employees,
  inventoryTransactions,
  invoiceItems,
  invoices,
  leads,
  orderItems,
  orders,
  organizations,
  payments,
  products,
  quotationItems,
  quotations,
  warehouses,
  warehouseStock,
} from './schema.ts';
import { AppSecurityError, sanitizeText, validatePositiveAmount } from '../lib/validation.ts';
import { addDaysToIsoDate, sanitizeCustomerNotesForLeadAccess } from '../lib/crmModule.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { sendSystemNotificationWorkflow } from './phase6Workflows.ts';
import { maybeEmitInventoryLowStockEvent, publishBusinessEvent } from './phase7AutomationEngine.ts';

export function toCents(val: number | string | null | undefined): number {
  const num = typeof val === 'number' ? val : Number(val ?? 0);
  if (Number.isNaN(num) || !Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents: number): string {
  return (Math.round(cents) / 100).toFixed(2);
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface LineItemInput {
  productId?: number | null;
  sku?: string;
  description?: string;
  productName?: string;
  quantity: number;
  unitPrice: number | string;
  discountAmount?: number | string;
  taxRate?: number | string;
}

export interface ComputedLineItem {
  productId: number | null;
  sku: string | null;
  nameOrDescription: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
}

export interface ComputedDocumentTotals {
  items: ComputedLineItem[];
  subtotalAmount: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  totalAmount: string;
}

/**
 * Server-authoritative calculation of line items, subtotals, discounts, GST/tax, and grand total.
 * Never trusts client-supplied totals.
 */
export function computeServerLineItems(
  rawItems: LineItemInput[],
  defaultTaxRate = 0
): ComputedDocumentTotals {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppSecurityError(
      400,
      'EMPTY_LINE_ITEMS',
      'At least one line item is required.'
    );
  }

  let subtotalCents = 0;
  let totalDiscountCents = 0;
  let totalTaxCents = 0;
  let grandTotalCents = 0;
  let effectiveHeaderTaxRate = Number(defaultTaxRate) || 0;

  const computedItems: ComputedLineItem[] = rawItems.map((raw, idx) => {
    const label = sanitizeText(raw.description || raw.productName || '', 200);
    if (!label) {
      throw new AppSecurityError(
        400,
        'INVALID_LINE_ITEM',
        `Line item #${idx + 1} requires a product name or description.`
      );
    }

    const quantity = Math.floor(Number(raw.quantity ?? 0));
    if (Number.isNaN(quantity) || quantity < 1 || quantity > 1_000_000) {
      throw new AppSecurityError(
        400,
        'INVALID_QUANTITY',
        `Line item '${label}' must have a whole quantity of at least 1.`
      );
    }

    const unitPriceStr = validatePositiveAmount(raw.unitPrice ?? 0, 'Unit price', true);
    const discountStr = validatePositiveAmount(raw.discountAmount ?? 0, 'Discount amount', true);
    const unitPriceCents = toCents(unitPriceStr);
    const discountCents = toCents(discountStr);

    const taxRateNum =
      raw.taxRate !== undefined && raw.taxRate !== null && raw.taxRate !== ''
        ? Number(raw.taxRate)
        : effectiveHeaderTaxRate;

    if (Number.isNaN(taxRateNum) || taxRateNum < 0 || taxRateNum > 100) {
      throw new AppSecurityError(
        400,
        'INVALID_TAX_RATE',
        `Tax rate for '${label}' must be between 0% and 100%.`
      );
    }

    effectiveHeaderTaxRate = taxRateNum;

    const grossLineCents = quantity * unitPriceCents;
    if (discountCents > grossLineCents) {
      throw new AppSecurityError(
        400,
        'EXCESSIVE_DISCOUNT',
        `Discount on '${label}' cannot exceed line subtotal.`
      );
    }

    const taxableLineCents = grossLineCents - discountCents;
    const lineTaxCents = Math.round((taxableLineCents * taxRateNum) / 100);
    const lineTotalCents = taxableLineCents + lineTaxCents;

    subtotalCents += grossLineCents;
    totalDiscountCents += discountCents;
    totalTaxCents += lineTaxCents;
    grandTotalCents += lineTotalCents;

    const productId =
      raw.productId !== undefined && raw.productId !== null && Number(raw.productId) > 0
        ? Number(raw.productId)
        : null;

    return {
      productId,
      sku: sanitizeText(raw.sku || '', 64) || null,
      nameOrDescription: label,
      quantity,
      unitPrice: fromCents(unitPriceCents),
      discountAmount: fromCents(discountCents),
      taxRate: taxRateNum.toFixed(2),
      taxAmount: fromCents(lineTaxCents),
      lineTotal: fromCents(lineTotalCents),
    };
  });

  return {
    items: computedItems,
    subtotalAmount: fromCents(subtotalCents),
    discountAmount: fromCents(totalDiscountCents),
    taxRate: effectiveHeaderTaxRate.toFixed(2),
    taxAmount: fromCents(totalTaxCents),
    totalAmount: fromCents(grandTotalCents),
  };
}

function generateDocNumber(prefix: string): string {
  const now = new Date();
  const ymd =
    now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${ymd}-${rand}`;
}

// ============================================================================
// MODULE 1: CRM & CUSTOMER MANAGEMENT
// ============================================================================

export async function upsertCustomerWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  customerId?: number
) {
  const name = sanitizeText(payload.name, 140);
  const email = sanitizeText(payload.email, 160).toLowerCase();
  if (name.length < 2) {
    throw new AppSecurityError(400, 'INVALID_CUSTOMER_NAME', 'Customer name must be at least 2 characters.');
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new AppSecurityError(400, 'INVALID_EMAIL', 'A valid customer email address is required.');
  }

  const phone = sanitizeText(payload.phone, 40) || null;
  const company = sanitizeText(payload.company, 140) || null;
  const address = sanitizeText(payload.address, 400) || null;
  const taxId = sanitizeText(payload.taxId, 64) || null;
  const notes = sanitizeText(payload.notes, 2000) || null;
  const followUpDate = sanitizeText(payload.followUpDate, 32) || null;
  const status = ['active', 'onboarding', 'churn_risk', 'archived'].includes(payload.status)
    ? payload.status
    : 'active';
  const isArchived = Boolean(payload.isArchived || status === 'archived');
  const lifetimeValue = validatePositiveAmount(payload.lifetimeValue ?? 0, 'Lifetime value', true);

  let createdForEvent: typeof customers.$inferSelect | null = null;

  const customerResult = await db.transaction(async (tx) => {
    // Duplicate Customer Detection within the same organization
    const existingWithEmail = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.organizationId, organizationId), eq(customers.email, email)));

    const conflict = existingWithEmail.find((c) => c.id !== customerId);
    if (conflict && !payload.allowDuplicate) {
      throw new AppSecurityError(
        409,
        'DUPLICATE_CUSTOMER',
        `A customer with email '${email}' (${conflict.name}) already exists in this workspace.`
      );
    }

    if (customerId) {
      const existing = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));

      if (existing.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_ACCESS_DENIED',
          actorEmail,
          organizationId,
          details: `Attempted to update customer #${customerId} not belonging to organization #${organizationId}.`,
        });
        throw new AppSecurityError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found in this organization.');
      }

      const [updated] = await tx
        .update(customers)
        .set({
          name,
          email,
          phone,
          company,
          address,
          taxId,
          notes,
          followUpDate,
          status: isArchived ? 'archived' : status,
          isArchived,
          lifetimeValue,
          updatedAt: new Date(),
        })
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: isArchived ? 'CUSTOMER_ARCHIVED' : 'CUSTOMER_UPDATED',
        entityType: 'customer',
        entityId: String(customerId),
        metadataJson: JSON.stringify({ name, email, status: updated.status }),
      });

      return updated;
    } else {
      const [created] = await tx
        .insert(customers)
        .values({
          organizationId,
          name,
          email,
          phone,
          company,
          address,
          taxId,
          notes,
          followUpDate,
          status,
          isArchived: false,
          lifetimeValue,
        })
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'CUSTOMER_CREATED',
        entityType: 'customer',
        entityId: String(created.id),
        metadataJson: JSON.stringify({ name, email, company, taxId }),
      });

      await publishBusinessEvent({
        organizationId,
        eventType: 'customer.created',
        sourceId: created.id,
        idempotencySalt: 'created',
        tx,
        executeImmediately: false,
        payload: {
          id: created.id,
          name: created.name,
          email: created.email,
          company: created.company,
          phone: created.phone,
          entityType: 'customer',
        },
      });

      return created;
    }
  });

  return customerResult;
}

export async function getCustomerProfile360(
  organizationId: number,
  customerId: number,
  options?: { includeConvertedLeads?: boolean }
) {
  const includeConvertedLeads = options?.includeConvertedLeads === true;
  const custRows = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));

  if (custRows.length === 0) {
    throw new AppSecurityError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found in this organization.');
  }

  const customer = custRows[0];

  const [custOrders, custQuotations, custInvoices, custLeads, custAuditLogs] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(and(eq(orders.organizationId, organizationId), eq(orders.customerId, customerId)))
      .orderBy(desc(orders.createdAt)),
    db
      .select()
      .from(quotations)
      .where(
        and(eq(quotations.organizationId, organizationId), eq(quotations.customerId, customerId))
      )
      .orderBy(desc(quotations.createdAt)),
    db
      .select()
      .from(invoices)
      .where(and(eq(invoices.organizationId, organizationId), eq(invoices.customerId, customerId)))
      .orderBy(desc(invoices.createdAt)),
    includeConvertedLeads
      ? db
          .select()
          .from(leads)
          .where(
            and(eq(leads.organizationId, organizationId), eq(leads.convertedCustomerId, customerId))
          )
      : Promise.resolve([]),
    db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, organizationId),
          eq(auditLogs.entityType, 'customer'),
          eq(auditLogs.entityId, String(customerId))
        )
      )
      .orderBy(desc(auditLogs.createdAt)),
  ]);

  const invoiceIds = new Set(custInvoices.map((i) => i.id));
  const allOrgPayments = await db
    .select()
    .from(payments)
    .where(eq(payments.organizationId, organizationId))
    .orderBy(desc(payments.paidAt));

  const custPayments = allOrgPayments.filter(
    (p) => p.invoiceId !== null && invoiceIds.has(p.invoiceId)
  );

  const sanitizedCustomer = {
    ...customer,
    notes: sanitizeCustomerNotesForLeadAccess(customer.notes, includeConvertedLeads),
  };

  return {
    customer: sanitizedCustomer,
    orders: custOrders,
    quotations: custQuotations,
    invoices: custInvoices,
    payments: custPayments,
    convertedLeads: includeConvertedLeads ? custLeads : [],
    activityLogs: custAuditLogs,
    activities: custAuditLogs,
  };
}

export async function importCustomersBatchWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  rows: Array<Record<string, any>>,
  options?: { onBeforeInsertRow?: (index: number, row: Record<string, any>) => void | Promise<void> }
) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AppSecurityError(400, 'EMPTY_IMPORT', 'No customer rows provided for import.');
  }
  if (rows.length > 500) {
    throw new AppSecurityError(400, 'IMPORT_LIMIT_EXCEEDED', 'Maximum 500 rows per CSV import batch.');
  }

  const normalizedRows: Array<{
    name: string;
    email: string;
    phone: string | null;
    company: string | null;
    address: string | null;
    taxId: string | null;
    notes: string | null;
    status: string;
    isArchived: boolean;
    followUpDate: string | null;
    lifetimeValue: string;
  }> = [];
  const validationErrors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r !== 'object' || Array.isArray(r)) {
      validationErrors.push(`Row ${i + 1}: Must be a valid customer object.`);
      continue;
    }

    const name = sanitizeText(r.name, 140);
    const email = sanitizeText(r.email, 160).toLowerCase();

    if (name.length < 2 || !EMAIL_REGEX.test(email)) {
      validationErrors.push(`Row ${i + 1}: Invalid name or email ('${name}', '${email}')`);
      continue;
    }

    let lifetimeValue = '0.00';
    try {
      lifetimeValue = validatePositiveAmount(r.lifetimeValue ?? 0, 'Lifetime value', true);
    } catch (err: any) {
      validationErrors.push(`Row ${i + 1}: ${err?.message || 'Invalid lifetimeValue'}`);
      continue;
    }

    const rawStatus = r.status !== undefined && r.status !== null ? sanitizeText(r.status, 32).toLowerCase() : '';
    const allowedStatuses = new Set(['active', 'onboarding', 'churn_risk', 'archived']);
    if (rawStatus && !allowedStatuses.has(rawStatus)) {
      validationErrors.push(`Row ${i + 1}: Unsupported customer status '${rawStatus}'.`);
      continue;
    }
    const status = rawStatus || 'active';

    let followUpDate: string | null = null;
    if (r.followUpDate !== undefined && r.followUpDate !== null && String(r.followUpDate).trim() !== '') {
      const rawDate = sanitizeText(r.followUpDate, 20);
      try {
        followUpDate = addDaysToIsoDate(rawDate, 0);
      } catch {
        validationErrors.push(`Row ${i + 1}: Invalid followUpDate '${rawDate}'. Expected valid YYYY-MM-DD.`);
        continue;
      }
    }

    normalizedRows.push({
      name,
      email,
      phone: sanitizeText(r.phone, 40) || null,
      company: sanitizeText(r.company, 140) || null,
      address: sanitizeText(r.address, 400) || null,
      taxId: sanitizeText(r.taxId, 64) || null,
      notes: sanitizeText(r.notes, 500) || null,
      status,
      isArchived: status === 'archived',
      followUpDate,
      lifetimeValue,
    });
  }

  // Atomic pre-validation: reject the entire batch before opening any DB transaction
  // if ANY row fails validation, ensuring zero partial inserts.
  if (validationErrors.length > 0) {
    const preview = validationErrors.slice(0, 5).join('; ');
    const suffix = validationErrors.length > 5 ? ` (+${validationErrors.length - 5} more)` : '';
    throw new AppSecurityError(
      400,
      'CSV_VALIDATION_FAILED',
      `CSV batch validation failed (${validationErrors.length} invalid row${validationErrors.length === 1 ? '' : 's'}): ${preview}${suffix}`
    );
  }

  return await db.transaction(async (tx) => {
    const existingCustomers = await tx
      .select({ email: customers.email })
      .from(customers)
      .where(eq(customers.organizationId, organizationId));

    const seenEmails = new Set(existingCustomers.map((c) => c.email.toLowerCase()));
    const imported: any[] = [];
    const skippedDuplicates: string[] = [];

    for (let i = 0; i < normalizedRows.length; i++) {
      const rowData = normalizedRows[i];
      if (seenEmails.has(rowData.email)) {
        skippedDuplicates.push(rowData.email);
        continue;
      }

      seenEmails.add(rowData.email);
      await options?.onBeforeInsertRow?.(i, rowData);

      const [created] = await tx
        .insert(customers)
        .values({
          organizationId,
          ...rowData,
        })
        .returning();

      imported.push(created);
    }

    if (imported.length > 0) {
      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'CUSTOMERS_CSV_IMPORTED',
        entityType: 'customer',
        entityId: `batch-${imported.length}`,
        metadataJson: JSON.stringify({
          importedCount: imported.length,
          skippedDuplicatesCount: skippedDuplicates.length,
        }),
      });
    }

    return {
      importedCount: imported.length,
      skippedDuplicates,
      validationErrors: [],
      customers: imported,
    };
  });
}

// ============================================================================
// MODULE 2: LEAD MANAGEMENT & CONVERSION
// ============================================================================

export async function upsertLeadWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  leadId?: number
) {
  const title = sanitizeText(payload.title, 150);
  const contactName = sanitizeText(payload.contactName, 140);
  const email = sanitizeText(payload.email, 160).toLowerCase();

  if (title.length < 2 || contactName.length < 2) {
    throw new AppSecurityError(400, 'INVALID_LEAD', 'Lead title and contact name are required.');
  }
  if (!EMAIL_REGEX.test(email)) {
    throw new AppSecurityError(400, 'INVALID_EMAIL', 'A valid lead email address is required.');
  }

  const stage = ['new', 'qualified', 'proposal', 'negotiation', 'won', 'lost'].includes(
    payload.stage
  )
    ? payload.stage
    : 'qualified';
  const priority = ['low', 'medium', 'high', 'urgent'].includes(payload.priority)
    ? payload.priority
    : 'medium';
  const estimatedValue = validatePositiveAmount(
    payload.estimatedValue ?? 0,
    'Estimated value',
    true
  );

  const assignedEmployeeId =
    payload.assignedEmployeeId !== undefined &&
    payload.assignedEmployeeId !== null &&
    payload.assignedEmployeeId !== ''
      ? Number(payload.assignedEmployeeId)
      : null;

  return await db.transaction(async (tx) => {
    let assignedToName = sanitizeText(payload.assignedToName, 120) || null;

    if (assignedEmployeeId !== null) {
      const empRows = await tx
        .select()
        .from(employees)
        .where(
          and(
            eq(employees.id, assignedEmployeeId),
            eq(employees.organizationId, organizationId)
          )
        );
      if (empRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked lead assignment to employee #${assignedEmployeeId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Assigned employee does not belong to this organization.'
        );
      }
      assignedToName = empRows[0].fullName;
    }

    if (leadId) {
      await tx.execute(
        sql`SELECT id FROM leads WHERE id = ${leadId} AND organization_id = ${organizationId} FOR UPDATE`
      );
      const existingRows = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));

      if (existingRows.length === 0) {
        throw new AppSecurityError(404, 'LEAD_NOT_FOUND', 'Lead not found in this organization.');
      }

      const existing = existingRows[0];
      const stageChanged = existing.stage !== stage;
      let timeline: any[] = [];
      try {
        timeline = JSON.parse(existing.activityTimelineJson || '[]');
      } catch {
        timeline = [];
      }

      if (existing.stage !== stage) {
        timeline.unshift({
          timestamp: new Date().toISOString(),
          actorEmail,
          event: 'STAGE_CHANGED',
          detail: `Stage moved from ${existing.stage.toUpperCase()} to ${stage.toUpperCase()}`,
        });
      }
      if (payload.activityNote) {
        timeline.unshift({
          timestamp: new Date().toISOString(),
          actorEmail,
          event: 'FOLLOW_UP_NOTE',
          detail: sanitizeText(payload.activityNote, 500),
        });
      }

      const [updated] = await tx
        .update(leads)
        .set({
          title,
          contactName,
          email,
          phone:
            payload.phone !== undefined
              ? sanitizeText(payload.phone, 40) || null
              : existing.phone,
          company:
            payload.company !== undefined
              ? sanitizeText(payload.company, 140) || null
              : existing.company,
          source:
            payload.source !== undefined
              ? sanitizeText(payload.source, 80) || existing.source
              : existing.source,
          stage,
          priority,
          estimatedValue,
          assignedEmployeeId,
          assignedToName,
          followUpDate:
            payload.followUpDate !== undefined
              ? sanitizeText(payload.followUpDate, 32) || null
              : existing.followUpDate,
          notes:
            payload.notes !== undefined ? sanitizeText(payload.notes, 2000) || null : existing.notes,
          activityTimelineJson: JSON.stringify(timeline),
          updatedAt: new Date(),
        })
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'LEAD_UPDATED',
        entityType: 'lead',
        entityId: String(leadId),
        metadataJson: JSON.stringify({ title, stage, priority, assignedToName }),
      });

      if (stageChanged) {
        await publishBusinessEvent({
          organizationId,
          eventType: 'lead.stage_changed',
          sourceId: String(updated.id),
          idempotencySalt: `from:${existing.stage}:to:${updated.stage}:seq:${timeline.length}`,
          tx,
          executeImmediately: false,
          payload: {
            entityType: 'lead',
            id: updated.id,
            leadId: updated.id,
            title: updated.title,
            name: updated.contactName,
            company: updated.company,
            stage: updated.stage,
            previousStage: existing.stage,
            estimatedValue: Number(updated.estimatedValue || 0),
            assignedEmployeeId: updated.assignedEmployeeId ?? null,
            assignedToName: updated.assignedToName ?? null,
          },
        });
      }

      return updated;
    } else {
      const initialTimeline = [
        {
          timestamp: new Date().toISOString(),
          actorEmail,
          event: 'LEAD_CREATED',
          detail: `Lead created in stage ${stage.toUpperCase()} (${priority.toUpperCase()} priority)`,
        },
      ];

      const [created] = await tx
        .insert(leads)
        .values({
          organizationId,
          title,
          contactName,
          email,
          phone: sanitizeText(payload.phone, 40) || null,
          company: sanitizeText(payload.company, 140) || null,
          source: sanitizeText(payload.source || 'Inbound Web', 80),
          stage,
          priority,
          estimatedValue,
          assignedEmployeeId,
          assignedToName,
          followUpDate: sanitizeText(payload.followUpDate, 32) || null,
          notes: sanitizeText(payload.notes, 2000) || null,
          activityTimelineJson: JSON.stringify(initialTimeline),
        })
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'LEAD_CREATED',
        entityType: 'lead',
        entityId: String(created.id),
        metadataJson: JSON.stringify({ title, stage, estimatedValue }),
      });

      await publishBusinessEvent({
        organizationId,
        eventType: 'lead.created',
        sourceId: String(created.id),
        idempotencySalt: 'created',
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'lead',
          id: created.id,
          leadId: created.id,
          title: created.title,
          name: created.contactName,
          contactName: created.contactName,
          email: created.email,
          company: created.company,
          stage: created.stage,
          priority: created.priority,
          source: created.source,
          estimatedValue: Number(created.estimatedValue || 0),
          assignedEmployeeId: created.assignedEmployeeId ?? null,
          assignedToName: created.assignedToName ?? null,
        },
      });

      return created;
    }
  });
}

export async function convertLeadToCustomerWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  leadId: number
) {
  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM leads WHERE id = ${leadId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const leadRows = await tx
      .select()
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));

    if (leadRows.length === 0) {
      throw new AppSecurityError(404, 'LEAD_NOT_FOUND', 'Lead not found in this organization.');
    }

    const lead = leadRows[0];
    if (lead.convertedCustomerId) {
      throw new AppSecurityError(
        409,
        'LEAD_ALREADY_CONVERTED',
        `This lead has already been converted to Customer #${lead.convertedCustomerId}.`
      );
    }

    // Check if customer with same email already exists in this organization
    const existingCusts = await tx
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, organizationId),
          eq(customers.email, lead.email.toLowerCase())
        )
      );

    let customerRecord = existingCusts[0];
    if (!customerRecord) {
      const [createdCustomer] = await tx
        .insert(customers)
        .values({
          organizationId,
          name: lead.contactName,
          email: lead.email.toLowerCase(),
          phone: lead.phone,
          company: lead.company || lead.title,
          notes: lead.notes
            ? `Converted from Lead #${lead.id}: ${lead.notes}`
            : `Converted from Lead #${lead.id} (${lead.title})`,
          followUpDate: lead.followUpDate,
          status: 'active',
          isArchived: false,
          lifetimeValue: lead.estimatedValue,
        })
        .returning();
      customerRecord = createdCustomer;
    }

    let timeline: any[] = [];
    try {
      timeline = JSON.parse(lead.activityTimelineJson || '[]');
    } catch {
      timeline = [];
    }
    timeline.unshift({
      timestamp: new Date().toISOString(),
      actorEmail,
      event: 'CONVERTED_TO_CUSTOMER',
      detail: `Converted into Customer #${customerRecord.id} (${customerRecord.name})`,
    });

    const [updatedLead] = await tx
      .update(leads)
      .set({
        stage: 'won',
        convertedCustomerId: customerRecord.id,
        convertedAt: new Date(),
        activityTimelineJson: JSON.stringify(timeline),
        updatedAt: new Date(),
      })
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'LEAD_CONVERTED_TO_CUSTOMER',
      entityType: 'lead',
      entityId: String(leadId),
      metadataJson: JSON.stringify({
        leadId,
        customerId: customerRecord.id,
        customerName: customerRecord.name,
      }),
    });

    if (lead.stage !== 'won') {
      await publishBusinessEvent({
        organizationId,
        eventType: 'lead.stage_changed',
        sourceId: String(updatedLead.id),
        idempotencySalt: `from:${lead.stage}:to:won:seq:${timeline.length}`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'lead',
          id: updatedLead.id,
          leadId: updatedLead.id,
          title: updatedLead.title,
          name: updatedLead.contactName,
          company: updatedLead.company,
          stage: 'won',
          previousStage: lead.stage,
          estimatedValue: Number(updatedLead.estimatedValue || 0),
          assignedEmployeeId: updatedLead.assignedEmployeeId ?? null,
          assignedToName: updatedLead.assignedToName ?? null,
        },
      });
    }

    return {
      lead: updatedLead,
      customer: customerRecord,
    };
  });
}

// ============================================================================
// MODULE 3: SALES & ORDERS (Multi-Line Items + Stock Validation)
// ============================================================================

export async function createSalesOrderWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  options: { tx?: any } = {}
) {
  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;

  const status = ['draft', 'confirmed', 'processing', 'completed', 'cancelled'].includes(
    payload.status
  )
    ? payload.status
    : 'confirmed';

  const rawItems: LineItemInput[] =
    Array.isArray(payload.items) && payload.items.length > 0
      ? payload.items
      : [
          {
            productId: payload.productId || null,
            productName: payload.productName || payload.customerName || 'Standard Order Item',
            quantity: Number(payload.quantity ?? 1),
            unitPrice: payload.totalAmount ?? payload.unitPrice ?? 0,
            discountAmount: payload.discountAmount ?? 0,
            taxRate: payload.taxRate ?? 0,
          },
        ];

  const computed = computeServerLineItems(rawItems, Number(payload.taxRate ?? 0));

  const runInTx = options.tx
    ? (cb: (tx: any) => Promise<any>) => cb(options.tx)
    : (cb: (tx: any) => Promise<any>) => db.transaction(cb);

  return await runInTx(async (tx) => {
    let resolvedCustomerName = sanitizeText(payload.customerName, 140);

    if (customerId !== null) {
      const custRows = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));

      if (custRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked order creation referencing customer #${customerId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Cross-tenant reference blocked: Customer does not belong to this organization.'
        );
      }
      if (!resolvedCustomerName) {
        resolvedCustomerName = custRows[0].name;
      }
    }

    if (!resolvedCustomerName || resolvedCustomerName.length < 2) {
      throw new AppSecurityError(400, 'INVALID_ORDER', 'Customer name is required.');
    }

    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    const shouldDeductStock = ['confirmed', 'processing', 'completed'].includes(status);

    let explicitWarehouseId: number | null = null;
    if (
      payload.warehouseId !== undefined &&
      payload.warehouseId !== null &&
      payload.warehouseId !== ''
    ) {
      const parsedWh = Number(payload.warehouseId);
      if (!Number.isFinite(parsedWh) || !Number.isInteger(parsedWh) || parsedWh <= 0) {
        throw new AppSecurityError(400, 'INVALID_WAREHOUSE', 'Warehouse ID must be a valid positive integer.');
      }
      const whRows = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, parsedWh), eq(warehouses.organizationId, organizationId)));
      if (whRows.length === 0) {
        throw new AppSecurityError(403, 'CROSS_TENANT_REFERENCE', 'Warehouse does not belong to this organization.');
      }
      if (whRows[0].status !== 'active') {
        throw new AppSecurityError(
          400,
          'WAREHOUSE_INACTIVE',
          `Warehouse '${whRows[0].name}' is ${whRows[0].status} and cannot fulfill orders.`
        );
      }
      explicitWarehouseId = parsedWh;
    }

    const orgWarehouses = await tx
      .select({ id: warehouses.id, status: warehouses.status })
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));

    // Aggregate quantities per productId and lock product rows in deterministic order (SELECT ... FOR UPDATE)
    const requestedByProduct = new Map<number, number>();
    for (const item of computed.items) {
      if (item.productId !== null) {
        requestedByProduct.set(
          item.productId,
          (requestedByProduct.get(item.productId) || 0) + item.quantity
        );
      }
    }

    const sortedProductIds = Array.from(requestedByProduct.keys()).sort((a, b) => a - b);
    if (shouldDeductStock && sortedProductIds.length > 0 && explicitWarehouseId === null && orgWarehouses.length > 0) {
      throw new AppSecurityError(
        400,
        'WAREHOUSE_REQUIRED_FOR_FULFILLMENT',
        'Fulfillment warehouse is required when confirming a sales order with catalog products.'
      );
    }

    const lockedProducts = new Map<number, typeof products.$inferSelect>();
    const afterDeductedProducts = new Map<number, typeof products.$inferSelect>();

    for (const pid of sortedProductIds) {
      await tx.execute(
        sql`SELECT id FROM products WHERE id = ${pid} AND organization_id = ${organizationId} FOR UPDATE`
      );
      const prodRows = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, pid), eq(products.organizationId, organizationId)));

      if (prodRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked order item referencing product #${pid} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          `Cross-tenant reference blocked: Product #${pid} does not belong to this organization.`
        );
      }

      const prod = prodRows[0];
      if (prod.isArchived && shouldDeductStock) {
        throw new AppSecurityError(
          400,
          'PRODUCT_ARCHIVED',
          `Product '${prod.name}' (${prod.sku}) is archived and cannot be ordered.`
        );
      }

      const totalReqQty = requestedByProduct.get(pid) || 0;
      const availableQty = prod.stockQuantity - (prod.reservedQuantity || 0);
      if (shouldDeductStock && !allowNegativeStock && availableQty < totalReqQty) {
        throw new AppSecurityError(
          400,
          'INSUFFICIENT_STOCK',
          `Insufficient available stock for '${prod.name}' (${prod.sku}): available ${availableQty}, requested ${totalReqQty}.`
        );
      }

      if (shouldDeductStock && explicitWarehouseId !== null) {
        await tx.execute(
          sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${explicitWarehouseId} AND product_id = ${pid} FOR UPDATE`
        );
        const [whStock] = await tx
          .select()
          .from(warehouseStock)
          .where(
            and(
              eq(warehouseStock.organizationId, organizationId),
              eq(warehouseStock.warehouseId, explicitWarehouseId),
              eq(warehouseStock.productId, pid)
            )
          );
        const whAvailable = (whStock?.quantity ?? 0) - (whStock?.reservedQuantity ?? 0);
        if (!allowNegativeStock && whAvailable < totalReqQty) {
          throw new AppSecurityError(
            400,
            'INSUFFICIENT_WAREHOUSE_STOCK',
            `Insufficient available warehouse stock for '${prod.name}' (${prod.sku}): available ${whAvailable}, requested ${totalReqQty}.`
          );
        }
      }

      lockedProducts.set(pid, prod);
    }

    for (const item of computed.items) {
      if (item.productId !== null && !item.sku) {
        item.sku = lockedProducts.get(item.productId)?.sku || null;
      }
    }

    const orderNumber = sanitizeText(
      payload.orderNumber || generateDocNumber('ORD'),
      64
    );

    const statusHistory = [
      {
        timestamp: new Date().toISOString(),
        actorEmail,
        status,
        note: 'Sales order created',
      },
    ];

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        organizationId,
        customerId,
        orderNumber,
        customerName: resolvedCustomerName,
        status,
        subtotalAmount: computed.subtotalAmount,
        discountAmount: computed.discountAmount,
        taxRate: computed.taxRate,
        taxAmount: computed.taxAmount,
        totalAmount: computed.totalAmount,
        notes: sanitizeText(payload.notes, 1000) || null,
        stockDeducted: shouldDeductStock,
        statusHistoryJson: JSON.stringify(statusHistory),
      })
      .returning();

    for (const item of computed.items) {
      await tx.insert(orderItems).values({
        organizationId,
        orderId: createdOrder.id,
        productId: item.productId,
        sku: item.sku,
        productName: item.nameOrDescription,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountAmount: item.discountAmount,
        taxRate: item.taxRate,
        taxAmount: item.taxAmount,
        lineTotal: item.lineTotal,
      });

      if (shouldDeductStock && item.productId !== null) {
        const [prod] = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.id, item.productId),
              eq(products.organizationId, organizationId)
            )
          );

        const [updatedProd] = await tx
          .update(products)
          .set({
            stockQuantity: prod.stockQuantity - item.quantity,
            updatedAt: new Date(),
          })
          .where(eq(products.id, prod.id))
          .returning();
        if (updatedProd) {
          afterDeductedProducts.set(prod.id, updatedProd);
        }

        if (explicitWarehouseId !== null) {
          const [whStock] = await tx
            .select()
            .from(warehouseStock)
            .where(
              and(
                eq(warehouseStock.organizationId, organizationId),
                eq(warehouseStock.warehouseId, explicitWarehouseId),
                eq(warehouseStock.productId, prod.id)
              )
            );
          if (whStock) {
            await tx
              .update(warehouseStock)
              .set({
                quantity: whStock.quantity - item.quantity,
                updatedAt: new Date(),
              })
              .where(eq(warehouseStock.id, whStock.id));
          } else {
            await tx.insert(warehouseStock).values({
              organizationId,
              warehouseId: explicitWarehouseId,
              productId: prod.id,
              quantity: -item.quantity,
              reservedQuantity: 0,
            });
          }
        }

        await tx.insert(inventoryTransactions).values({
          organizationId,
          productId: prod.id,
          warehouseId: explicitWarehouseId,
          type: 'out',
          quantity: item.quantity,
          unitCost: prod.purchasePrice || '0.00',
          reason: 'Sales Order Fulfillment',
          referenceType: 'sales_order',
          referenceId: String(createdOrder.id),
          referenceNote: `Sales Order ${orderNumber}`,
          actorEmail,
        });
      }
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'SALES_ORDER_CREATED',
      entityType: 'order',
      entityId: String(createdOrder.id),
      metadataJson: JSON.stringify({
        orderNumber,
        customerName: resolvedCustomerName,
        totalAmount: computed.totalAmount,
        itemCount: computed.items.length,
        stockDeducted: shouldDeductStock,
      }),
    });

    await publishBusinessEvent({
      organizationId,
      eventType: 'order.created',
      sourceId: String(createdOrder.id),
      idempotencySalt: 'created',
      tx,
      executeImmediately: false,
      payload: {
        entityType: 'order',
        id: createdOrder.id,
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber,
        customerId: createdOrder.customerId ?? null,
        customerName: createdOrder.customerName,
        status: createdOrder.status,
        subtotalAmount: Number(createdOrder.subtotalAmount || 0),
        discountAmount: Number(createdOrder.discountAmount || 0),
        taxAmount: Number(createdOrder.taxAmount || 0),
        totalAmount: Number(createdOrder.totalAmount || 0),
        itemCount: computed.items.length,
      },
    });

    if (shouldDeductStock) {
      for (const pid of sortedProductIds) {
        const beforeProd = lockedProducts.get(pid);
        const afterProd = afterDeductedProducts.get(pid);
        if (beforeProd && afterProd) {
          await maybeEmitInventoryLowStockEvent({
            organizationId,
            beforeProduct: beforeProd,
            afterProduct: afterProd,
            idempotencySalt: `order:${createdOrder.id}`,
            movementType: 'sales_order',
            tx,
          });
        }
      }
    }

    return createdOrder;
  });
}

export async function updateSalesOrderStatusWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  orderId: number,
  newStatus: string,
  note?: string,
  warehouseIdRaw?: number | string | null
) {
  if (!['draft', 'confirmed', 'processing', 'completed', 'cancelled'].includes(newStatus)) {
    throw new AppSecurityError(400, 'INVALID_ORDER_STATUS', `Invalid order status '${newStatus}'.`);
  }

  return await db.transaction(async (tx) => {
    // Lock the sales order row to prevent duplicate concurrent status transitions
    await tx.execute(
      sql`SELECT id FROM orders WHERE id = ${orderId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const ordRows = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.organizationId, organizationId)));

    if (ordRows.length === 0) {
      throw new AppSecurityError(404, 'ORDER_NOT_FOUND', 'Sales order not found in this organization.');
    }

    const order = ordRows[0];
    if (order.status === newStatus) {
      throw new AppSecurityError(
        409,
        'DUPLICATE_STATUS_OPERATION',
        `Order ${order.orderNumber} is already in '${newStatus}' state.`
      );
    }

    const allowedTransitions: Record<string, string[]> = {
      draft: ['confirmed', 'cancelled'],
      confirmed: ['processing', 'completed', 'cancelled'],
      processing: ['completed', 'cancelled'],
      completed: [],
      cancelled: [],
    };

    const allowed = allowedTransitions[order.status] || [];
    if (!allowed.includes(newStatus)) {
      throw new AppSecurityError(
        400,
        'INVALID_STATUS_TRANSITION',
        `Invalid status transition from '${order.status}' to '${newStatus}'.`
      );
    }

    let explicitWarehouseId: number | null = null;
    if (
      newStatus !== 'cancelled' &&
      warehouseIdRaw !== undefined &&
      warehouseIdRaw !== null &&
      warehouseIdRaw !== ''
    ) {
      const parsedWh = Number(warehouseIdRaw);
      if (!Number.isFinite(parsedWh) || !Number.isInteger(parsedWh) || parsedWh <= 0) {
        throw new AppSecurityError(400, 'INVALID_WAREHOUSE', 'Warehouse ID must be a valid positive integer.');
      }
      const whRows = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, parsedWh), eq(warehouses.organizationId, organizationId)));
      if (whRows.length === 0) {
        throw new AppSecurityError(403, 'CROSS_TENANT_REFERENCE', 'Warehouse does not belong to this organization.');
      }
      if (whRows[0].status !== 'active') {
        throw new AppSecurityError(
          400,
          'WAREHOUSE_INACTIVE',
          `Warehouse '${whRows[0].name}' is ${whRows[0].status} and cannot fulfill orders.`
        );
      }
      explicitWarehouseId = parsedWh;
    }

    const orgWarehouses = await tx
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));

    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    const items = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.orderId, orderId), eq(orderItems.organizationId, organizationId)));

    let stockDeducted = order.stockDeducted;
    const requiresStock = ['confirmed', 'processing', 'completed'].includes(newStatus);

    // Deduct stock if transitioning from draft to confirmed/processing/completed
    if (requiresStock && !stockDeducted) {
      const requestedByProduct = new Map<number, number>();
      for (const item of items) {
        if (item.productId !== null) {
          requestedByProduct.set(
            item.productId,
            (requestedByProduct.get(item.productId) || 0) + item.quantity
          );
        }
      }

      const sortedPids = Array.from(requestedByProduct.keys()).sort((a, b) => a - b);
      if (sortedPids.length > 0 && explicitWarehouseId === null && orgWarehouses.length > 0) {
        throw new AppSecurityError(
          400,
          'WAREHOUSE_REQUIRED_FOR_FULFILLMENT',
          'Fulfillment warehouse is required when confirming a sales order with catalog products.'
        );
      }

      const lockedProductsBefore = new Map<number, typeof products.$inferSelect>();
      const afterDeductedProducts = new Map<number, typeof products.$inferSelect>();

      for (const pid of sortedPids) {
        await tx.execute(
          sql`SELECT id FROM products WHERE id = ${pid} AND organization_id = ${organizationId} FOR UPDATE`
        );
        const [prod] = await tx
          .select()
          .from(products)
          .where(and(eq(products.id, pid), eq(products.organizationId, organizationId)));

        if (!prod) {
          throw new AppSecurityError(
            404,
            'PRODUCT_NOT_FOUND',
            `Catalog product #${pid} referenced by this order no longer exists.`
          );
        }
        if (prod.isArchived) {
          throw new AppSecurityError(
            400,
            'PRODUCT_ARCHIVED',
            `Product '${prod.name}' (${prod.sku}) is archived and cannot be fulfilled.`
          );
        }
        lockedProductsBefore.set(pid, prod);

        const reqQty = requestedByProduct.get(pid) || 0;
        const availableQty = (prod.stockQuantity ?? 0) - (prod.reservedQuantity ?? 0);
        if (!allowNegativeStock && availableQty < reqQty) {
          throw new AppSecurityError(
            400,
            'INSUFFICIENT_STOCK',
            `Insufficient available stock to confirm order for '${prod?.name || 'Product'}'.`
          );
        }

        if (explicitWarehouseId !== null) {
          await tx.execute(
            sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${explicitWarehouseId} AND product_id = ${pid} FOR UPDATE`
          );
          const [whStock] = await tx
            .select()
            .from(warehouseStock)
            .where(
              and(
                eq(warehouseStock.organizationId, organizationId),
                eq(warehouseStock.warehouseId, explicitWarehouseId),
                eq(warehouseStock.productId, pid)
              )
            );
          const whAvailable = (whStock?.quantity ?? 0) - (whStock?.reservedQuantity ?? 0);
          if (!allowNegativeStock && whAvailable < reqQty) {
            throw new AppSecurityError(
              400,
              'INSUFFICIENT_WAREHOUSE_STOCK',
              `Insufficient available warehouse stock to confirm order for '${prod.name}'.`
            );
          }
        }
      }

      for (const item of items) {
        if (item.productId !== null) {
          const [prod] = await tx
            .select()
            .from(products)
            .where(
              and(
                eq(products.id, item.productId),
                eq(products.organizationId, organizationId)
              )
            );
          const [updatedProd] = await tx
            .update(products)
            .set({
              stockQuantity: prod.stockQuantity - item.quantity,
              updatedAt: new Date(),
            })
            .where(eq(products.id, prod.id))
            .returning();
          if (updatedProd) {
            afterDeductedProducts.set(prod.id, updatedProd);
          }

          if (explicitWarehouseId !== null) {
            const [whStock] = await tx
              .select()
              .from(warehouseStock)
              .where(
                and(
                  eq(warehouseStock.organizationId, organizationId),
                  eq(warehouseStock.warehouseId, explicitWarehouseId),
                  eq(warehouseStock.productId, prod.id)
                )
              );
            if (whStock) {
              await tx
                .update(warehouseStock)
                .set({
                  quantity: whStock.quantity - item.quantity,
                  updatedAt: new Date(),
                })
                .where(eq(warehouseStock.id, whStock.id));
            } else {
              await tx.insert(warehouseStock).values({
                organizationId,
                warehouseId: explicitWarehouseId,
                productId: prod.id,
                quantity: -item.quantity,
                reservedQuantity: 0,
              });
            }
          }

          await tx.insert(inventoryTransactions).values({
            organizationId,
            productId: prod.id,
            warehouseId: explicitWarehouseId,
            type: 'out',
            quantity: item.quantity,
            unitCost: prod.purchasePrice || '0.00',
            reason: 'Sales Order Confirmed',
            referenceType: 'sales_order',
            referenceId: String(order.id),
            referenceNote: `Order ${order.orderNumber} confirmed`,
            actorEmail,
          });
        }
      }
      for (const pid of sortedPids) {
        const beforeProd = lockedProductsBefore.get(pid);
        const afterProd = afterDeductedProducts.get(pid);
        if (beforeProd && afterProd) {
          await maybeEmitInventoryLowStockEvent({
            organizationId,
            beforeProduct: beforeProd,
            afterProduct: afterProd,
            idempotencySalt: `order:${order.id}`,
            movementType: 'sales_order',
            tx,
          });
        }
      }
      stockDeducted = true;
    }

    // Restore stock if cancelling an order that already deducted stock
    if (newStatus === 'cancelled' && stockDeducted) {
      const sortedPids = Array.from(
        new Set(items.filter((i) => i.productId !== null).map((i) => i.productId as number))
      ).sort((a, b) => a - b);

      for (const pid of sortedPids) {
        await tx.execute(
          sql`SELECT id FROM products WHERE id = ${pid} AND organization_id = ${organizationId} FOR UPDATE`
        );
      }

      // Inspect original fulfillment ledger entries to verify exact warehouse provenance before restoring
      const fulfillmentLogs = await tx
        .select()
        .from(inventoryTransactions)
        .where(
          and(
            eq(inventoryTransactions.organizationId, organizationId),
            eq(inventoryTransactions.referenceType, 'sales_order'),
            eq(inventoryTransactions.referenceId, String(order.id)),
            eq(inventoryTransactions.type, 'out')
          )
        );
      const warehousesSetByProduct = new Map<number, Set<number | null>>();
      for (const log of fulfillmentLogs) {
        const existingSet = warehousesSetByProduct.get(log.productId) || new Set<number | null>();
        existingSet.add(log.warehouseId ?? null);
        warehousesSetByProduct.set(log.productId, existingSet);
      }

      const warehouseByProduct = new Map<number, number | null>();
      for (const pid of sortedPids) {
        const whSet = warehousesSetByProduct.get(pid);
        if (!whSet || whSet.size === 0 || whSet.size > 1) {
          throw new AppSecurityError(
            409,
            'AMBIGUOUS_WAREHOUSE_PROVENANCE',
            `Cannot restore stock on cancellation for product #${pid}: fulfillment warehouse provenance is missing or ambiguous.`
          );
        }
        const recordedWhId = Array.from(whSet)[0];
        if (recordedWhId === null) {
          const existingWhStock = await tx
            .select({ id: warehouseStock.id })
            .from(warehouseStock)
            .where(
              and(
                eq(warehouseStock.organizationId, organizationId),
                eq(warehouseStock.productId, pid)
              )
            );
          if (orgWarehouses.length > 0 || existingWhStock.length > 0) {
            throw new AppSecurityError(
              409,
              'AMBIGUOUS_WAREHOUSE_PROVENANCE',
              `Cannot restore stock on cancellation for product #${pid}: fulfillment ledger is missing warehouse provenance.`
            );
          }
        } else {
          const [whRow] = await tx
            .select({ id: warehouses.id })
            .from(warehouses)
            .where(and(eq(warehouses.id, recordedWhId), eq(warehouses.organizationId, organizationId)));
          if (!whRow) {
            throw new AppSecurityError(
              409,
              'AMBIGUOUS_WAREHOUSE_PROVENANCE',
              `Cannot restore stock on cancellation for product #${pid}: original warehouse #${recordedWhId} no longer exists in this organization.`
            );
          }
        }
        warehouseByProduct.set(pid, recordedWhId);
      }

      for (const item of items) {
        if (item.productId !== null) {
          const [prod] = await tx
            .select()
            .from(products)
            .where(
              and(
                eq(products.id, item.productId),
                eq(products.organizationId, organizationId)
              )
            );
          if (prod) {
            await tx
              .update(products)
              .set({
                stockQuantity: prod.stockQuantity + item.quantity,
                updatedAt: new Date(),
              })
              .where(eq(products.id, prod.id));

            const restoreWarehouseId = warehouseByProduct.get(prod.id) ?? null;
            if (restoreWarehouseId !== null) {
              await tx.execute(
                sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${restoreWarehouseId} AND product_id = ${prod.id} FOR UPDATE`
              );
              const [whStock] = await tx
                .select()
                .from(warehouseStock)
                .where(
                  and(
                    eq(warehouseStock.organizationId, organizationId),
                    eq(warehouseStock.warehouseId, restoreWarehouseId),
                    eq(warehouseStock.productId, prod.id)
                  )
                );
              if (whStock) {
                await tx
                  .update(warehouseStock)
                  .set({
                    quantity: whStock.quantity + item.quantity,
                    updatedAt: new Date(),
                  })
                  .where(eq(warehouseStock.id, whStock.id));
              } else {
                await tx.insert(warehouseStock).values({
                  organizationId,
                  warehouseId: restoreWarehouseId,
                  productId: prod.id,
                  quantity: item.quantity,
                  reservedQuantity: 0,
                });
              }
            }

            await tx.insert(inventoryTransactions).values({
              organizationId,
              productId: prod.id,
              warehouseId: restoreWarehouseId,
              type: 'in',
              quantity: item.quantity,
              unitCost: prod.purchasePrice || '0.00',
              reason: 'Sales Order Cancelled (Stock Restored)',
              referenceType: 'sales_order_cancel',
              referenceId: String(order.id),
              referenceNote: `Order ${order.orderNumber} cancelled (stock restored)`,
              actorEmail,
            });
          }
        }
      }
      stockDeducted = false;
    }

    let history: any[] = [];
    try {
      history = JSON.parse(order.statusHistoryJson || '[]');
    } catch {
      history = [];
    }
    history.unshift({
      timestamp: new Date().toISOString(),
      actorEmail,
      status: newStatus,
      note: sanitizeText(note || `Order moved from ${order.status} to ${newStatus}`, 300),
    });

    const [updated] = await tx
      .update(orders)
      .set({
        status: newStatus,
        stockDeducted,
        statusHistoryJson: JSON.stringify(history),
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, orderId), eq(orders.organizationId, organizationId)))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'SALES_ORDER_STATUS_UPDATED',
      entityType: 'order',
      entityId: String(orderId),
      metadataJson: JSON.stringify({
        orderNumber: order.orderNumber,
        previousStatus: order.status,
        newStatus,
        stockDeducted,
      }),
    });

    // Send notification about status update using the open transaction handle
    await sendSystemNotificationWorkflow(
      organizationId,
      actorUserId,
      'Order Status Updated',
      `Order ${order.orderNumber} is now ${newStatus.toUpperCase()}.`,
      'sales_order',
      tx
    );

    if (order.status !== 'confirmed' && newStatus === 'confirmed') {
      await publishBusinessEvent({
        organizationId,
        eventType: 'order.confirmed',
        sourceId: String(updated.id),
        idempotencySalt: `from:${order.status}:to:confirmed`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'order',
          id: updated.id,
          orderId: updated.id,
          orderNumber: updated.orderNumber,
          customerId: updated.customerId ?? null,
          customerName: updated.customerName,
          status: 'confirmed',
          previousStatus: order.status,
          totalAmount: Number(updated.totalAmount || 0),
          stockDeducted: Boolean(updated.stockDeducted),
          paymentStatus: 'pending',
        },
      });
    } else if (order.status !== 'cancelled' && newStatus === 'cancelled') {
      await publishBusinessEvent({
        organizationId,
        eventType: 'order.cancelled',
        sourceId: String(updated.id),
        idempotencySalt: `from:${order.status}:to:cancelled`,
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'order',
          id: updated.id,
          orderId: updated.id,
          orderNumber: updated.orderNumber,
          customerId: updated.customerId ?? null,
          customerName: updated.customerName,
          status: 'cancelled',
          previousStatus: order.status,
          totalAmount: Number(updated.totalAmount || 0),
          stockRestored: Boolean(order.stockDeducted && !updated.stockDeducted),
          reason: sanitizeText(note || 'Order cancelled', 300),
        },
      });
    }

    return updated;
  });
}

// ============================================================================
// MODULE 4: QUOTATIONS & INVOICES ENGINE
// ============================================================================

export async function createQuotationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(
      400,
      'INVALID_PAYLOAD',
      'Quotation payload must be a valid JSON object.'
    );
  }
  if (
    payload.organizationId !== undefined ||
    payload.organization_id !== undefined ||
    payload.orgId !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not specify organizationId.'
    );
  }
  if (
    payload.role !== undefined ||
    payload.permissions !== undefined ||
    payload.isSuperAdmin !== undefined ||
    payload.is_super_admin !== undefined ||
    payload.ownerId !== undefined ||
    payload.createdBy !== undefined ||
    payload.convertedOrderId !== undefined ||
    payload.convertedInvoiceId !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'PRIVILEGE_ESCALATION_FORBIDDEN',
      'Client payload cannot specify role, permission, ownership, or conversion linkage fields.'
    );
  }

  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;
  if (customerId !== null && (!Number.isInteger(customerId) || customerId <= 0)) {
    throw new AppSecurityError(400, 'INVALID_CUSTOMER_ID', 'Invalid customerId reference.');
  }

  let status = 'sent';
  if (payload.status !== undefined && payload.status !== null && payload.status !== '') {
    if (
      typeof payload.status !== 'string' ||
      !['draft', 'sent', 'accepted', 'rejected'].includes(payload.status.trim())
    ) {
      throw new AppSecurityError(
        400,
        'INVALID_QUOTATION_STATUS',
        'Quotation status must be draft, sent, accepted, or rejected.'
      );
    }
    status = payload.status.trim();
  }

  const computed = computeServerLineItems(payload.items || [], Number(payload.taxRate ?? 0));

  return await db.transaction(async (tx) => {
    let clientName = sanitizeText(payload.clientName || payload.customerName, 140);
    let clientEmail = sanitizeText(payload.clientEmail || payload.customerEmail, 160) || null;
    let clientAddress = sanitizeText(payload.clientAddress || payload.customerAddress, 400) || null;
    let clientTaxId = sanitizeText(payload.clientTaxId || payload.customerTaxId, 64) || null;

    if (customerId !== null) {
      const custRows = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
      if (custRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked quotation referencing customer #${customerId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Cross-tenant reference blocked: Customer does not belong to this organization.'
        );
      }
      const c = custRows[0];
      if (!clientName) clientName = c.name;
      if (!clientEmail) clientEmail = c.email;
      if (!clientAddress) clientAddress = c.address;
      if (!clientTaxId) clientTaxId = c.taxId;
    }

    if (!clientName || clientName.length < 2) {
      throw new AppSecurityError(400, 'INVALID_QUOTATION', 'Client name is required.');
    }

    for (const item of computed.items) {
      if (item.productId !== null) {
        const prodRows = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.id, item.productId),
              eq(products.organizationId, organizationId)
            )
          );
        if (prodRows.length === 0) {
          throw new AppSecurityError(
            403,
            'CROSS_TENANT_REFERENCE',
            `Product #${item.productId} does not belong to this organization.`
          );
        }
      }
    }

    const quotationNumber = sanitizeText(
      payload.quotationNumber || generateDocNumber('QTN'),
      64
    );

    const [createdQuotation] = await tx
      .insert(quotations)
      .values({
        organizationId,
        customerId,
        quotationNumber,
        clientName,
        clientEmail,
        clientAddress,
        clientTaxId,
        status,
        validUntil: sanitizeText(payload.validUntil || '2026-12-15', 32),
        subtotalAmount: computed.subtotalAmount,
        discountAmount: computed.discountAmount,
        taxRate: computed.taxRate,
        taxAmount: computed.taxAmount,
        totalAmount: computed.totalAmount,
        notes: sanitizeText(payload.notes, 1000) || null,
      })
      .returning();

    for (const item of computed.items) {
      await tx.insert(quotationItems).values({
        organizationId,
        quotationId: createdQuotation.id,
        productId: item.productId,
        sku: item.sku,
        description: item.nameOrDescription,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountAmount: item.discountAmount,
        taxRate: item.taxRate,
        taxAmount: item.taxAmount,
        lineTotal: item.lineTotal,
      });
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'QUOTATION_CREATED',
      entityType: 'quotation',
      entityId: String(createdQuotation.id),
      metadataJson: JSON.stringify({
        quotationNumber,
        clientName,
        totalAmount: computed.totalAmount,
      }),
    });

    return createdQuotation;
  });
}

export async function updateQuotationStatusWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  quotationId: number,
  status: string
) {
  if (typeof status !== 'string' || !['draft', 'sent', 'accepted', 'rejected'].includes(status)) {
    throw new AppSecurityError(400, 'INVALID_QUOTATION_STATUS', 'Invalid quotation status.');
  }

  return await db.transaction(async (tx) => {
    const qRows = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.organizationId, organizationId)));

    if (qRows.length === 0) {
      throw new AppSecurityError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found in this organization.');
    }

    const existing = qRows[0];
    if (
      existing.status === 'converted' ||
      existing.convertedOrderId !== null ||
      existing.convertedInvoiceId !== null
    ) {
      throw new AppSecurityError(
        400,
        'QUOTATION_ALREADY_CONVERTED',
        'Converted quotations are locked and their status cannot be modified.'
      );
    }

    const currentStatus = String(existing.status || 'draft').toLowerCase();
    const allowedByCurrent: Record<string, string[]> = {
      draft: ['draft', 'sent', 'accepted', 'rejected'],
      sent: ['sent', 'accepted', 'rejected', 'draft'],
      accepted: ['accepted', 'sent', 'rejected'],
      rejected: ['rejected', 'draft', 'sent'],
    };
    const allowedTargets = allowedByCurrent[currentStatus] || ['draft', 'sent', 'accepted', 'rejected'];
    if (!allowedTargets.includes(status)) {
      throw new AppSecurityError(
        400,
        'INVALID_QUOTATION_TRANSITION',
        `Cannot transition quotation from '${currentStatus}' to '${status}'.`
      );
    }

    const [updated] = await tx
      .update(quotations)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(quotations.id, quotationId), eq(quotations.organizationId, organizationId)))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'QUOTATION_STATUS_UPDATED',
      entityType: 'quotation',
      entityId: String(quotationId),
      metadataJson: JSON.stringify({ quotationNumber: updated.quotationNumber, status }),
    });

    return updated;
  });
}

export async function convertQuotationWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  quotationId: number,
  targetType: 'order' | 'invoice'
) {
  if (targetType !== 'order' && targetType !== 'invoice') {
    throw new AppSecurityError(
      400,
      'INVALID_CONVERSION_TARGET',
      "Conversion targetType must be 'order' or 'invoice'."
    );
  }

  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM quotations WHERE id = ${quotationId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const qRows = await tx
      .select()
      .from(quotations)
      .where(and(eq(quotations.id, quotationId), eq(quotations.organizationId, organizationId)));

    if (qRows.length === 0) {
      throw new AppSecurityError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found in this organization.');
    }

    const q = qRows[0];
    if (q.status === 'rejected') {
      throw new AppSecurityError(400, 'QUOTATION_REJECTED', 'Rejected quotations cannot be converted.');
    }

    const qItems = await tx
      .select()
      .from(quotationItems)
      .where(
        and(
          eq(quotationItems.quotationId, quotationId),
          eq(quotationItems.organizationId, organizationId)
        )
      );

    const lineItemsInput: LineItemInput[] =
      qItems.length > 0
        ? qItems.map((i) => ({
            productId: i.productId,
            sku: i.sku || undefined,
            description: i.description,
            productName: i.description,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            discountAmount: i.discountAmount,
            taxRate: i.taxRate,
          }))
        : [
            {
              description: `Quotation ${q.quotationNumber}`,
              productName: `Quotation ${q.quotationNumber}`,
              quantity: 1,
              unitPrice: q.subtotalAmount,
              discountAmount: q.discountAmount,
              taxRate: q.taxRate,
            },
          ];

    if (targetType === 'order') {
      if (q.convertedOrderId) {
        throw new AppSecurityError(
          409,
          'ALREADY_CONVERTED',
          `Quotation ${q.quotationNumber} was already converted to Order #${q.convertedOrderId}.`
        );
      }

      const order = await createSalesOrderWorkflow(
        organizationId,
        actorUserId,
        actorEmail,
        {
          customerId: q.customerId,
          customerName: q.clientName,
          status: 'confirmed',
          taxRate: q.taxRate,
          notes: `Converted from Quotation ${q.quotationNumber}`,
          items: lineItemsInput,
        },
        { tx }
      );

      await tx
        .update(quotations)
        .set({
          status: 'converted',
          convertedOrderId: order.id,
          updatedAt: new Date(),
        })
        .where(and(eq(quotations.id, quotationId), eq(quotations.organizationId, organizationId)));

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'QUOTATION_CONVERTED',
        actionCategory: 'finance',
        entityType: 'quotation',
        entityId: String(quotationId),
        description: `Converted Quotation ${q.quotationNumber} into Sales Order ${order.orderNumber}.`,
        oldValues: {
          status: q.status,
          convertedOrderId: q.convertedOrderId,
        },
        newValues: {
          status: 'converted',
          targetType: 'order',
          convertedOrderId: order.id,
          orderNumber: order.orderNumber,
        },
        metadataJson: JSON.stringify({
          quotationNumber: q.quotationNumber,
          targetType: 'order',
          convertedOrderId: order.id,
          orderNumber: order.orderNumber,
        }),
      });

      return { targetType: 'order', order, created: { order } };
    } else {
      if (q.convertedInvoiceId) {
        throw new AppSecurityError(
          409,
          'ALREADY_CONVERTED',
          `Quotation ${q.quotationNumber} was already converted to Invoice #${q.convertedInvoiceId}.`
        );
      }

      const invoice = await createInvoiceWorkflow(
        organizationId,
        actorUserId,
        actorEmail,
        {
          customerId: q.customerId,
          quotationId: q.id,
          clientName: q.clientName,
          clientEmail: q.clientEmail,
          clientAddress: q.clientAddress,
          clientTaxId: q.clientTaxId,
          status: 'issued',
          dueDate: q.validUntil,
          taxRate: q.taxRate,
          notes: `Converted from Quotation ${q.quotationNumber}`,
          items: lineItemsInput,
        },
        { tx }
      );

      await tx
        .update(quotations)
        .set({
          status: 'converted',
          convertedInvoiceId: invoice.id,
          updatedAt: new Date(),
        })
        .where(and(eq(quotations.id, quotationId), eq(quotations.organizationId, organizationId)));

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'QUOTATION_CONVERTED',
        actionCategory: 'finance',
        entityType: 'quotation',
        entityId: String(quotationId),
        description: `Converted Quotation ${q.quotationNumber} into Invoice ${invoice.invoiceNumber}.`,
        oldValues: {
          status: q.status,
          convertedInvoiceId: q.convertedInvoiceId,
        },
        newValues: {
          status: 'converted',
          targetType: 'invoice',
          convertedInvoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
        },
        metadataJson: JSON.stringify({
          quotationNumber: q.quotationNumber,
          targetType: 'invoice',
          convertedInvoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
        }),
      });

      return { targetType: 'invoice', invoice, created: { invoice } };
    }
  });
}

export async function createInvoiceWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  options: { tx?: any } = {}
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(
      400,
      'INVALID_PAYLOAD',
      'Invoice payload must be a valid JSON object.'
    );
  }
  if (
    payload.organizationId !== undefined ||
    payload.organization_id !== undefined ||
    payload.orgId !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not specify organizationId.'
    );
  }
  if (
    payload.role !== undefined ||
    payload.permissions !== undefined ||
    payload.isSuperAdmin !== undefined ||
    payload.is_super_admin !== undefined ||
    payload.ownerId !== undefined ||
    payload.createdBy !== undefined ||
    payload.amountPaid !== undefined ||
    payload.amount_paid !== undefined ||
    payload.balanceDue !== undefined ||
    payload.balance_due !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'PROTECTED_INVOICE_FIELD_FORBIDDEN',
      'Client payload cannot directly specify role, permission, ownership, amountPaid, or balanceDue fields.'
    );
  }

  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;
  if (customerId !== null && (!Number.isInteger(customerId) || customerId <= 0)) {
    throw new AppSecurityError(400, 'INVALID_CUSTOMER_ID', 'Invalid customerId reference.');
  }

  const orderId =
    payload.orderId !== undefined && payload.orderId !== null && payload.orderId !== ''
      ? Number(payload.orderId)
      : null;
  if (orderId !== null && (!Number.isInteger(orderId) || orderId <= 0)) {
    throw new AppSecurityError(400, 'INVALID_ORDER_ID', 'Invalid orderId reference.');
  }

  const quotationId =
    payload.quotationId !== undefined && payload.quotationId !== null && payload.quotationId !== ''
      ? Number(payload.quotationId)
      : null;
  if (quotationId !== null && (!Number.isInteger(quotationId) || quotationId <= 0)) {
    throw new AppSecurityError(400, 'INVALID_QUOTATION_ID', 'Invalid quotationId reference.');
  }

  let requestedStatus = 'issued';
  if (payload.status !== undefined && payload.status !== null && payload.status !== '') {
    if (
      typeof payload.status !== 'string' ||
      !['draft', 'issued', 'sent', 'paid', 'overdue'].includes(payload.status.trim())
    ) {
      throw new AppSecurityError(
        400,
        'INVALID_INVOICE_STATUS',
        'Initial invoice status must be draft, issued, sent, overdue, or paid.'
      );
    }
    requestedStatus = payload.status.trim();
  }

  const runInTx = options.tx
    ? (cb: (tx: any) => Promise<any>) => cb(options.tx)
    : (cb: (tx: any) => Promise<any>) => db.transaction(cb);

  return await runInTx(async (tx) => {
    let clientName = sanitizeText(payload.clientName, 140);
    let clientEmail = sanitizeText(payload.clientEmail, 160) || null;
    let clientAddress = sanitizeText(payload.clientAddress, 400) || null;
    let clientTaxId = sanitizeText(payload.clientTaxId, 64) || null;
    let resolvedCustomerId = customerId;

    if (orderId !== null) {
      const ordRows = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.organizationId, organizationId)));
      if (ordRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked invoice creation referencing order #${orderId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Cross-tenant reference blocked: Order does not belong to this organization.'
        );
      }
      if (!clientName) clientName = ordRows[0].customerName;
      if (!resolvedCustomerId && ordRows[0].customerId) {
        resolvedCustomerId = ordRows[0].customerId;
      }
    }

    if (quotationId !== null) {
      const qtRows = await tx
        .select()
        .from(quotations)
        .where(and(eq(quotations.id, quotationId), eq(quotations.organizationId, organizationId)));
      if (qtRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked invoice creation referencing quotation #${quotationId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Cross-tenant reference blocked: Quotation does not belong to this organization.'
        );
      }
      if (!clientName) clientName = qtRows[0].clientName;
      if (!resolvedCustomerId && qtRows[0].customerId) {
        resolvedCustomerId = qtRows[0].customerId;
      }
    }

    if (resolvedCustomerId !== null) {
      const custRows = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, resolvedCustomerId),
            eq(customers.organizationId, organizationId)
          )
        );
      if (custRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_REFERENCE_BLOCKED',
          actorEmail,
          organizationId,
          details: `Blocked invoice creation referencing customer #${resolvedCustomerId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Cross-tenant reference blocked: Customer does not belong to this organization.'
        );
      }
      const c = custRows[0];
      if (!clientName) clientName = c.name;
      if (!clientEmail) clientEmail = c.email;
      if (!clientAddress) clientAddress = c.address;
      if (!clientTaxId) clientTaxId = c.taxId;
    }

    // Build line items from order if orderId is provided and payload.items is empty
    let rawItems: LineItemInput[] = Array.isArray(payload.items) ? payload.items : [];
    if (rawItems.length === 0 && orderId !== null) {
      const ordItems = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.orderId, orderId), eq(orderItems.organizationId, organizationId)));
      if (ordItems.length > 0) {
        rawItems = ordItems.map((oi: typeof orderItems.$inferSelect) => ({
          productId: oi.productId,
          sku: oi.sku || undefined,
          description: oi.productName,
          quantity: oi.quantity,
          unitPrice: oi.unitPrice,
          discountAmount: oi.discountAmount,
          taxRate: oi.taxRate,
        }));
      }
    }

    if (rawItems.length === 0) {
      rawItems = [
        {
          description: payload.description || 'Commercial Services & Deliverables',
          quantity: Number(payload.quantity ?? 1),
          unitPrice: payload.totalAmount ?? payload.unitPrice ?? 0,
          discountAmount: payload.discountAmount ?? 0,
          taxRate: payload.taxRate ?? 0,
        },
      ];
    }

    const computed = computeServerLineItems(rawItems, Number(payload.taxRate ?? 0));

    if (!clientName || clientName.length < 2) {
      throw new AppSecurityError(400, 'INVALID_INVOICE', 'Client name is required.');
    }

    // Verify any productId on line items belongs to organizationId
    for (const item of computed.items) {
      if (item.productId !== null) {
        const prodRows = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.id, item.productId),
              eq(products.organizationId, organizationId)
            )
          );
        if (prodRows.length === 0) {
          throw new AppSecurityError(
            403,
            'CROSS_TENANT_REFERENCE',
            `Product #${item.productId} does not belong to this organization.`
          );
        }
      }
    }

    const totalNum = Number(computed.totalAmount);
    const isImmediatePaid = requestedStatus === 'paid';
    const amountPaid = isImmediatePaid ? totalNum.toFixed(2) : '0.00';
    const balanceDue = isImmediatePaid ? '0.00' : totalNum.toFixed(2);

    const invoiceNumber = sanitizeText(
      payload.invoiceNumber || generateDocNumber('INV'),
      64
    );

    const [createdInvoice] = await tx
      .insert(invoices)
      .values({
        organizationId,
        customerId: resolvedCustomerId,
        orderId,
        quotationId,
        invoiceNumber,
        clientName,
        clientEmail,
        clientAddress,
        clientTaxId,
        status: requestedStatus,
        dueDate: sanitizeText(payload.dueDate || '2026-12-01', 32),
        subtotalAmount: computed.subtotalAmount,
        discountAmount: computed.discountAmount,
        taxRate: computed.taxRate,
        taxAmount: computed.taxAmount,
        totalAmount: computed.totalAmount,
        amountPaid,
        balanceDue,
        notes: sanitizeText(payload.notes, 1000) || null,
      })
      .returning();

    for (const item of computed.items) {
      await tx.insert(invoiceItems).values({
        organizationId,
        invoiceId: createdInvoice.id,
        productId: item.productId,
        sku: item.sku,
        description: item.nameOrDescription,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountAmount: item.discountAmount,
        taxRate: item.taxRate,
        taxAmount: item.taxAmount,
        lineTotal: item.lineTotal,
      });
    }

    let createdImmediatePayment: typeof payments.$inferSelect | null = null;
    if (isImmediatePaid && totalNum > 0) {
      const [paidRow] = await tx
        .insert(payments)
        .values({
          organizationId,
          invoiceId: createdInvoice.id,
          amount: computed.totalAmount,
          method: sanitizeText(payload.paymentMethod || 'Bank Transfer / ACH', 64),
          referenceNumber: sanitizeText(payload.referenceNumber || `PAY-${invoiceNumber}`, 64),
          notes: 'Settled upon invoice issuance',
        })
        .returning();
      createdImmediatePayment = paidRow ?? null;
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'INVOICE_CREATED',
      entityType: 'invoice',
      entityId: String(createdInvoice.id),
      metadataJson: JSON.stringify({
        invoiceNumber,
        clientName,
        totalAmount: computed.totalAmount,
        status: requestedStatus,
      }),
    });

    if (['issued', 'sent', 'paid'].includes(createdInvoice.status)) {
      await publishBusinessEvent({
        organizationId,
        eventType: 'invoice.issued',
        sourceId: String(createdInvoice.id),
        idempotencySalt: 'issued',
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'invoice',
          id: createdInvoice.id,
          invoiceId: createdInvoice.id,
          invoiceNumber: createdInvoice.invoiceNumber,
          customerId: createdInvoice.customerId ?? null,
          customerName: createdInvoice.clientName,
          status: createdInvoice.status,
          totalAmount: Number(createdInvoice.totalAmount || 0),
          amountPaid: Number(createdInvoice.amountPaid || 0),
          amountDue: Number(createdInvoice.balanceDue || 0),
          dueDate: createdInvoice.dueDate,
        },
      });
    }

    if (createdImmediatePayment) {
      await publishBusinessEvent({
        organizationId,
        eventType: 'payment.received',
        sourceId: `inv-pay:${createdImmediatePayment.id}`,
        idempotencySalt: 'recorded',
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'payment',
          id: createdImmediatePayment.id,
          paymentId: createdImmediatePayment.id,
          invoiceId: createdInvoice.id,
          invoiceNumber: createdInvoice.invoiceNumber,
          customerId: createdInvoice.customerId ?? null,
          customerName: createdInvoice.clientName,
          amount: Number(createdImmediatePayment.amount || 0),
          method: createdImmediatePayment.method,
          invoiceStatus: createdInvoice.status,
          amountPaid: Number(createdInvoice.amountPaid || 0),
          amountDue: Number(createdInvoice.balanceDue || 0),
          source: 'invoice_immediate_paid',
        },
      });
    }

    return createdInvoice;
  });
}

export async function recordInvoicePaymentWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  invoiceId: number,
  payload: Record<string, any>
) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(
      400,
      'INVALID_PAYLOAD',
      'Payment payload must be a valid JSON object.'
    );
  }
  if (
    payload.organizationId !== undefined ||
    payload.organization_id !== undefined ||
    payload.orgId !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not specify organizationId.'
    );
  }
  if (
    payload.role !== undefined ||
    payload.permissions !== undefined ||
    payload.isSuperAdmin !== undefined ||
    payload.is_super_admin !== undefined ||
    payload.status !== undefined ||
    payload.totalAmount !== undefined ||
    payload.subtotalAmount !== undefined ||
    payload.taxAmount !== undefined ||
    payload.discountAmount !== undefined ||
    payload.amountPaid !== undefined ||
    payload.balanceDue !== undefined ||
    payload.customerId !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'PROTECTED_PAYMENT_FIELD_FORBIDDEN',
      'Payment payload cannot override invoice status, totals, customer, or permissions.'
    );
  }

  const paymentAmountStr = validatePositiveAmount(payload.amount, 'Payment amount', false);
  const paymentAmount = Number(paymentAmountStr);
  const method = sanitizeText(payload.method || 'Bank Transfer', 64);
  const referenceNumber = sanitizeText(payload.referenceNumber, 80) || null;
  const notes = sanitizeText(payload.notes, 500) || null;

  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM invoices WHERE id = ${invoiceId} AND organization_id = ${organizationId} FOR UPDATE`
    );
    const invRows = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, organizationId)));

    if (invRows.length === 0) {
      logSecurityEvent({
        event: 'CROSS_TENANT_ACCESS_DENIED',
        actorEmail,
        organizationId,
        details: `Blocked payment on invoice #${invoiceId} outside organization #${organizationId}.`,
      });
      throw new AppSecurityError(404, 'INVOICE_NOT_FOUND', 'Invoice not found in this organization.');
    }

    const inv = invRows[0];
    if (inv.status === 'cancelled') {
      throw new AppSecurityError(
        400,
        'INVOICE_CANCELLED',
        'Cannot record payment against a cancelled invoice.'
      );
    }

    const totalNum = Number(inv.totalAmount);
    const currentPaid = Number(inv.amountPaid || 0);
    const currentBalance = Number((totalNum - currentPaid).toFixed(2));

    if (currentBalance <= 0 || inv.status === 'paid') {
      throw new AppSecurityError(
        400,
        'INVOICE_ALREADY_PAID',
        `Invoice ${inv.invoiceNumber} is already settled in full.`
      );
    }

    if (paymentAmount > currentBalance + 0.01) {
      throw new AppSecurityError(
        400,
        'PAYMENT_EXCEEDS_BALANCE',
        `Payment amount (${paymentAmount.toFixed(2)}) exceeds outstanding balance (${currentBalance.toFixed(2)}).`
      );
    }

    const [createdPayment] = await tx
      .insert(payments)
      .values({
        organizationId,
        invoiceId: inv.id,
        amount: paymentAmount.toFixed(2),
        method,
        referenceNumber,
        notes,
      })
      .returning();

    const newPaid = Number((currentPaid + paymentAmount).toFixed(2));
    const newBalance = Math.max(0, Number((totalNum - newPaid).toFixed(2)));
    const newStatus = newBalance <= 0.009 ? 'paid' : 'partially_paid';

    const [updatedInvoice] = await tx
      .update(invoices)
      .set({
        amountPaid: newPaid.toFixed(2),
        balanceDue: newBalance.toFixed(2),
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(and(eq(invoices.id, inv.id), eq(invoices.organizationId, organizationId)))
      .returning();

    // Update customer's verified lifetime value if linked
    if (inv.customerId) {
      const custRows = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, inv.customerId),
            eq(customers.organizationId, organizationId)
          )
        );
      if (custRows.length > 0) {
        const currentLtv = Number(custRows[0].lifetimeValue || 0);
        await tx
          .update(customers)
          .set({
            lifetimeValue: (currentLtv + paymentAmount).toFixed(2),
            updatedAt: new Date(),
          })
          .where(and(eq(customers.id, inv.customerId), eq(customers.organizationId, organizationId)));
      }
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'INVOICE_PAYMENT_RECORDED',
      entityType: 'invoice',
      entityId: String(inv.id),
      metadataJson: JSON.stringify({
        invoiceNumber: inv.invoiceNumber,
        paymentId: createdPayment.id,
        paymentAmount: paymentAmount.toFixed(2),
        newBalance: newBalance.toFixed(2),
        newStatus,
      }),
    });

    // Send notification about payment using the open transaction handle
    await sendSystemNotificationWorkflow(
      organizationId,
      actorUserId,
      'Payment Received',
      `Received ${paymentAmount.toFixed(2)} for Invoice ${inv.invoiceNumber}. Status: ${newStatus.toUpperCase()}.`,
      'invoice',
      tx
    );

    await publishBusinessEvent({
      organizationId,
      eventType: 'payment.received',
      sourceId: `inv-pay:${createdPayment.id}`,
      idempotencySalt: 'recorded',
      tx,
      executeImmediately: false,
      payload: {
        entityType: 'payment',
        id: createdPayment.id,
        paymentId: createdPayment.id,
        invoiceId: updatedInvoice.id,
        invoiceNumber: updatedInvoice.invoiceNumber,
        customerId: updatedInvoice.customerId ?? null,
        customerName: updatedInvoice.clientName,
        amount: Number(createdPayment.amount || 0),
        method: createdPayment.method,
        invoiceStatus: updatedInvoice.status,
        amountPaid: Number(updatedInvoice.amountPaid || 0),
        amountDue: Number(updatedInvoice.balanceDue || 0),
        source: 'invoice_payment',
      },
    });

    return {
      invoice: updatedInvoice,
      payment: createdPayment,
    };
  });
}

export async function updateInvoiceStatusWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  invoiceId: number,
  status: string
) {
  if (typeof status !== 'string' || !['draft', 'issued', 'sent', 'overdue', 'cancelled'].includes(status)) {
    throw new AppSecurityError(
      400,
      'INVALID_INVOICE_STATUS',
      'Use the payment recording endpoint to mark an invoice as paid or partially_paid.'
    );
  }

  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM invoices WHERE id = ${invoiceId} AND organization_id = ${organizationId} FOR UPDATE`
    );
    const invRows = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, organizationId)));

    if (invRows.length === 0) {
      throw new AppSecurityError(404, 'INVOICE_NOT_FOUND', 'Invoice not found in this organization.');
    }

    const existing = invRows[0];
    if (existing.status === 'paid' || existing.status === 'cancelled') {
      throw new AppSecurityError(
        400,
        'INVOICE_STATUS_LOCKED',
        `Cannot change status of a ${existing.status} invoice.`
      );
    }

    if (existing.status === 'partially_paid' || Number(existing.amountPaid || 0) > 0) {
      if (!['sent', 'overdue'].includes(status)) {
        throw new AppSecurityError(
          400,
          'INVOICE_HAS_PAYMENTS',
          'Invoices with recorded payments cannot be cancelled or reverted to draft or issued.'
        );
      }
    }

    const [updated] = await tx
      .update(invoices)
      .set({
        status,
        ...(status === 'cancelled' ? { balanceDue: '0.00' } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, organizationId)))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'INVOICE_STATUS_UPDATED',
      entityType: 'invoice',
      entityId: String(invoiceId),
      metadataJson: JSON.stringify({ invoiceNumber: updated.invoiceNumber, status }),
    });

    if (existing.status === 'draft' && (updated.status === 'issued' || updated.status === 'sent')) {
      await publishBusinessEvent({
        organizationId,
        eventType: 'invoice.issued',
        sourceId: String(updated.id),
        idempotencySalt: 'issued',
        tx,
        executeImmediately: false,
        payload: {
          entityType: 'invoice',
          id: updated.id,
          invoiceId: updated.id,
          invoiceNumber: updated.invoiceNumber,
          customerId: updated.customerId ?? null,
          customerName: updated.clientName,
          status: updated.status,
          previousStatus: existing.status,
          totalAmount: Number(updated.totalAmount || 0),
          amountPaid: Number(updated.amountPaid || 0),
          amountDue: Number(updated.balanceDue || 0),
          dueDate: updated.dueDate,
        },
      });
    }

    return updated;
  });
}
