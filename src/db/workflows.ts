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
} from './schema.ts';
import { AppSecurityError, sanitizeText, validatePositiveAmount } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { sendSystemNotificationWorkflow } from './phase6Workflows.ts';
import { publishBusinessEvent } from './phase7AutomationEngine.ts';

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

      createdForEvent = created;
      return created;
    }
  });

  if (createdForEvent) {
    const created = createdForEvent as typeof customers.$inferSelect;
    // Dispatch Phase 7 Business Event after transaction commits so root db queries do not run inside tx
    publishBusinessEvent({
      organizationId,
      eventType: 'customer.created',
      sourceId: created.id,
      payload: {
        id: created.id,
        name: created.name,
        email: created.email,
        company: created.company,
        phone: created.phone,
        entityType: 'customer',
      },
    }).catch((e) => console.error('Failed to dispatch customer.created event:', e));
  }

  return customerResult;
}

export async function getCustomerProfile360(organizationId: number, customerId: number) {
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
    db
      .select()
      .from(leads)
      .where(
        and(eq(leads.organizationId, organizationId), eq(leads.convertedCustomerId, customerId))
      ),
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

  return {
    customer,
    orders: custOrders,
    quotations: custQuotations,
    invoices: custInvoices,
    payments: custPayments,
    convertedLeads: custLeads,
    activityLogs: custAuditLogs,
    activities: custAuditLogs,
  };
}

export async function importCustomersBatchWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  rows: Array<Record<string, any>>
) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AppSecurityError(400, 'EMPTY_IMPORT', 'No customer rows provided for import.');
  }
  if (rows.length > 500) {
    throw new AppSecurityError(400, 'IMPORT_LIMIT_EXCEEDED', 'Maximum 500 rows per CSV import batch.');
  }

  return await db.transaction(async (tx) => {
    const existingCustomers = await tx
      .select({ email: customers.email })
      .from(customers)
      .where(eq(customers.organizationId, organizationId));

    const seenEmails = new Set(existingCustomers.map((c) => c.email.toLowerCase()));
    const imported: any[] = [];
    const skippedDuplicates: string[] = [];
    const validationErrors: string[] = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const name = sanitizeText(r.name, 140);
      const email = sanitizeText(r.email, 160).toLowerCase();

      if (name.length < 2 || !EMAIL_REGEX.test(email)) {
        validationErrors.push(`Row ${i + 1}: Invalid name or email ('${name}', '${email}')`);
        continue;
      }

      if (seenEmails.has(email)) {
        skippedDuplicates.push(email);
        continue;
      }

      seenEmails.add(email);
      const [created] = await tx
        .insert(customers)
        .values({
          organizationId,
          name,
          email,
          phone: sanitizeText(r.phone, 40) || null,
          company: sanitizeText(r.company, 140) || null,
          address: sanitizeText(r.address, 400) || null,
          taxId: sanitizeText(r.taxId, 64) || null,
          notes: sanitizeText(r.notes, 500) || null,
          status: 'active',
          isArchived: false,
          lifetimeValue: validatePositiveAmount(r.lifetimeValue ?? 0, 'Lifetime value', true),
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
      validationErrors,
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
      const existingRows = await tx
        .select()
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));

      if (existingRows.length === 0) {
        throw new AppSecurityError(404, 'LEAD_NOT_FOUND', 'Lead not found in this organization.');
      }

      const existing = existingRows[0];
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
          phone: sanitizeText(payload.phone, 40) || existing.phone,
          company: sanitizeText(payload.company, 140) || existing.company,
          source: sanitizeText(payload.source || existing.source, 80),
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
  payload: Record<string, any>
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

  return await db.transaction(async (tx) => {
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
    const lockedProducts = new Map<number, typeof products.$inferSelect>();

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
      if (prod.isArchived) {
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

        await tx
          .update(products)
          .set({
            stockQuantity: prod.stockQuantity - item.quantity,
            updatedAt: new Date(),
          })
          .where(eq(products.id, prod.id));

        await tx.insert(inventoryTransactions).values({
          organizationId,
          productId: prod.id,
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

    return createdOrder;
  });
}

export async function updateSalesOrderStatusWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  orderId: number,
  newStatus: string,
  note?: string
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

    if (order.status === 'cancelled' && newStatus !== 'cancelled') {
      throw new AppSecurityError(
        400,
        'INVALID_STATUS_TRANSITION',
        'Cancelled orders cannot be reopened directly. Create a new order instead.'
      );
    }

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
      for (const pid of sortedPids) {
        await tx.execute(
          sql`SELECT id FROM products WHERE id = ${pid} AND organization_id = ${organizationId} FOR UPDATE`
        );
        const [prod] = await tx
          .select()
          .from(products)
          .where(and(eq(products.id, pid), eq(products.organizationId, organizationId)));

        const reqQty = requestedByProduct.get(pid) || 0;
        const availableQty = (prod?.stockQuantity ?? 0) - (prod?.reservedQuantity ?? 0);
        if (!prod || (!allowNegativeStock && availableQty < reqQty)) {
          throw new AppSecurityError(
            400,
            'INSUFFICIENT_STOCK',
            `Insufficient available stock to confirm order for '${prod?.name || 'Product'}'.`
          );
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
          await tx
            .update(products)
            .set({
              stockQuantity: prod.stockQuantity - item.quantity,
              updatedAt: new Date(),
            })
            .where(eq(products.id, prod.id));

          await tx.insert(inventoryTransactions).values({
            organizationId,
            productId: prod.id,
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

            await tx.insert(inventoryTransactions).values({
              organizationId,
              productId: prod.id,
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
  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;

  const status = ['draft', 'sent', 'accepted', 'rejected'].includes(payload.status)
    ? payload.status
    : 'sent';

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
  if (!['draft', 'sent', 'accepted', 'rejected'].includes(status)) {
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
  const qRows = await db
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

  const qItems = await db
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

    const order = await createSalesOrderWorkflow(organizationId, actorUserId, actorEmail, {
      customerId: q.customerId,
      customerName: q.clientName,
      status: 'confirmed',
      taxRate: q.taxRate,
      notes: `Converted from Quotation ${q.quotationNumber}`,
      items: lineItemsInput,
    });

    await db
      .update(quotations)
      .set({
        status: 'converted',
        convertedOrderId: order.id,
        updatedAt: new Date(),
      })
      .where(eq(quotations.id, quotationId));

    return { targetType: 'order', order, created: { order } };
  } else {
    if (q.convertedInvoiceId) {
      throw new AppSecurityError(
        409,
        'ALREADY_CONVERTED',
        `Quotation ${q.quotationNumber} was already converted to Invoice #${q.convertedInvoiceId}.`
      );
    }

    const invoice = await createInvoiceWorkflow(organizationId, actorUserId, actorEmail, {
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
    });

    await db
      .update(quotations)
      .set({
        status: 'converted',
        convertedInvoiceId: invoice.id,
        updatedAt: new Date(),
      })
      .where(eq(quotations.id, quotationId));

    return { targetType: 'invoice', invoice, created: { invoice } };
  }
}

export async function createInvoiceWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;

  const orderId =
    payload.orderId !== undefined && payload.orderId !== null && payload.orderId !== ''
      ? Number(payload.orderId)
      : null;

  const quotationId =
    payload.quotationId !== undefined && payload.quotationId !== null && payload.quotationId !== ''
      ? Number(payload.quotationId)
      : null;

  return await db.transaction(async (tx) => {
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
        rawItems = ordItems.map((oi) => ({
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

    const requestedStatus = ['draft', 'issued', 'sent', 'paid', 'overdue', 'cancelled'].includes(
      payload.status
    )
      ? payload.status
      : 'issued';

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

    if (isImmediatePaid && totalNum > 0) {
      await tx.insert(payments).values({
        organizationId,
        invoiceId: createdInvoice.id,
        amount: computed.totalAmount,
        method: sanitizeText(payload.paymentMethod || 'Bank Transfer / ACH', 64),
        referenceNumber: sanitizeText(payload.referenceNumber || `PAY-${invoiceNumber}`, 64),
        notes: 'Settled upon invoice issuance',
      });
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
  const paymentAmountStr = validatePositiveAmount(payload.amount, 'Payment amount', false);
  const paymentAmount = Number(paymentAmountStr);
  const method = sanitizeText(payload.method || 'Bank Transfer', 64);
  const referenceNumber = sanitizeText(payload.referenceNumber, 80) || null;
  const notes = sanitizeText(payload.notes, 500) || null;

  return await db.transaction(async (tx) => {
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
      .where(eq(invoices.id, inv.id))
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
          .where(eq(customers.id, inv.customerId));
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
  if (!['draft', 'issued', 'sent', 'overdue', 'cancelled'].includes(status)) {
    throw new AppSecurityError(
      400,
      'INVALID_INVOICE_STATUS',
      'Use the payment recording endpoint to mark an invoice as paid or partially_paid.'
    );
  }

  return await db.transaction(async (tx) => {
    const invRows = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, organizationId)));

    if (invRows.length === 0) {
      throw new AppSecurityError(404, 'INVOICE_NOT_FOUND', 'Invoice not found in this organization.');
    }

    const [updated] = await tx
      .update(invoices)
      .set({
        status,
        ...(status === 'cancelled' ? { balanceDue: '0.00' } : {}),
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, invoiceId))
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

    return updated;
  });
}
