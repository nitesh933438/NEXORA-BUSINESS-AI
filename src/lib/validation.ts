export class AppSecurityError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AppSecurityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const ALLOWED_CURRENCIES = ['USD', 'INR', 'EUR', 'GBP'] as const;
const ALLOWED_TIERS: Record<string, string> = {
  Free: '0.00',
  Starter: '0.00',
  'Beta Trial': '0.00',
  Growth: '0.00',
  'Growth OS': '0.00',
  Professional: '0.00',
  Enterprise: '0.00',
  'Enterprise OS': '0.00',
};
const ALLOWED_ENTITY_TYPES = [
  'customer',
  'lead',
  'product',
  'order',
  'invoice',
  'expense',
  'employee',
  'task',
  'attendance',
  'payment',
  'department',
  'shift',
  'holiday',
  'leave_type',
  'leave_application',
  'project',
  'invitation',
] as const;

export const ALLOWED_INVITATION_ROLES = ['admin', 'manager', 'employee'] as const;
export type AllowedInvitationRole = (typeof ALLOWED_INVITATION_ROLES)[number];

export const ALLOWED_TASK_STATUSES = [
  'todo',
  'in_progress',
  'review',
  'testing',
  'done',
  'blocked',
] as const;
export type AllowedTaskStatus = (typeof ALLOWED_TASK_STATUSES)[number];

export const ALLOWED_TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type AllowedTaskPriority = (typeof ALLOWED_TASK_PRIORITIES)[number];

export function validateTaskStatusInput(status: unknown): AllowedTaskStatus {
  if (typeof status !== 'string' || !status.trim()) {
    throw new AppSecurityError(
      400,
      'INVALID_TASK_STATUS',
      `Invalid task status. Allowed statuses are: ${ALLOWED_TASK_STATUSES.join(', ')}.`
    );
  }
  const normalized = status.trim();
  if (!ALLOWED_TASK_STATUSES.includes(normalized as AllowedTaskStatus)) {
    throw new AppSecurityError(
      400,
      'INVALID_TASK_STATUS',
      `Invalid task status '${normalized}'. Allowed statuses are: ${ALLOWED_TASK_STATUSES.join(', ')}.`
    );
  }
  return normalized as AllowedTaskStatus;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email);
}

export function sanitizeText(value: unknown, maxLength = 255): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function validatePositiveAmount(
  value: unknown,
  fieldName: string,
  allowZero = true
): string {
  if (
    value === undefined ||
    value === null ||
    typeof value === 'boolean' ||
    (typeof value !== 'number' && typeof value !== 'string')
  ) {
    throw new AppSecurityError(400, 'INVALID_AMOUNT', `${fieldName} must be a valid number.`);
  }
  if (typeof value === 'string' && value.trim() === '') {
    throw new AppSecurityError(400, 'INVALID_AMOUNT', `${fieldName} must be a valid number.`);
  }
  const num = typeof value === 'number' ? value : Number(value.trim());
  if (Number.isNaN(num) || !Number.isFinite(num)) {
    throw new AppSecurityError(400, 'INVALID_AMOUNT', `${fieldName} must be a valid number.`);
  }
  if (allowZero ? num < 0 : num <= 0) {
    throw new AppSecurityError(
      400,
      'NEGATIVE_AMOUNT',
      `${fieldName} cannot be ${allowZero ? 'negative' : 'zero or negative'}.`
    );
  }
  if (num > 999999999.99) {
    throw new AppSecurityError(400, 'AMOUNT_OUT_OF_RANGE', `${fieldName} exceeds maximum limit.`);
  }
  return num.toFixed(2);
}

export function isValidStrictIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function validateOrganizationInput(body: Record<string, any>) {
  const name = sanitizeText(body?.name, 100);
  if (name.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_ORG_NAME',
      'Organization name must be between 2 and 100 characters.'
    );
  }

  const industry = sanitizeText(body?.industry || 'Technology & Services', 100);
  const currency = sanitizeText(body?.currency || 'USD', 10).toUpperCase();
  if (!ALLOWED_CURRENCIES.includes(currency as any)) {
    throw new AppSecurityError(
      400,
      'INVALID_CURRENCY',
      `Unsupported currency. Allowed currencies: ${ALLOWED_CURRENCIES.join(', ')}`
    );
  }

  const timezone = sanitizeText(body?.timezone || 'UTC', 64) || 'UTC';
  const requestedTier = sanitizeText(body?.tier || 'Free', 40);
  const tier = Object.prototype.hasOwnProperty.call(ALLOWED_TIERS, requestedTier)
    ? requestedTier
    : 'Free';

  const businessAddress = sanitizeText(body?.businessAddress || '', 400);
  const taxId = sanitizeText(body?.taxId || '', 60);
  const contactPhone = sanitizeText(body?.contactPhone || '', 32);

  let contactEmail = '';
  if (body?.contactEmail !== undefined && body?.contactEmail !== null && String(body.contactEmail).trim() !== '') {
    const normalizedContactEmail = normalizeEmail(body.contactEmail);
    if (!isValidEmail(normalizedContactEmail)) {
      throw new AppSecurityError(
        400,
        'INVALID_CONTACT_EMAIL',
        'Business contact email must be a valid email address.'
      );
    }
    contactEmail = normalizedContactEmail.slice(0, 160);
  }

  const startTrial = Boolean(body?.startTrial === true);

  // Server-authoritative starting amount is always 0.00 (Free or Trial); paid upgrades are resolved server-side from saas_plans
  const authoritativeAmount = ALLOWED_TIERS[tier] ?? '0.00';

  return {
    name,
    industry,
    currency,
    timezone,
    tier,
    businessAddress,
    taxId,
    contactEmail,
    contactPhone,
    startTrial,
    authoritativeAmount,
  };
}

export function validateOrgSettingsInput(body: Record<string, any>) {
  // Reject attempts to modify protected subscription or tenant ID fields through settings
  if (
    body?.id !== undefined ||
    body?.organizationId !== undefined ||
    body?.tier !== undefined ||
    body?.slug !== undefined ||
    body?.isSuperAdmin !== undefined
  ) {
    throw new AppSecurityError(
      400,
      'PROTECTED_FIELD_MODIFICATION',
      'Cannot modify protected organization identity, slug, or subscription tier fields via settings.'
    );
  }

  const updates: {
    name?: string;
    industry?: string;
    currency?: string;
    timezone?: string;
    businessAddress?: string;
    taxId?: string;
    logoUrl?: string;
    defaultTaxRate?: string;
    allowNegativeStock?: boolean;
    costingMethod?: string;
  } = {};

  if (body?.name !== undefined) {
    const name = sanitizeText(body.name, 100);
    if (name.length < 2) {
      throw new AppSecurityError(
        400,
        'INVALID_ORG_NAME',
        'Organization name must be at least 2 characters.'
      );
    }
    updates.name = name;
  }

  if (body?.industry !== undefined) {
    const industry = sanitizeText(body.industry, 100);
    if (!industry) {
      throw new AppSecurityError(400, 'INVALID_INDUSTRY', 'Industry cannot be empty.');
    }
    updates.industry = industry;
  }

  if (body?.currency !== undefined) {
    const currency = sanitizeText(body.currency, 10).toUpperCase();
    if (!ALLOWED_CURRENCIES.includes(currency as any)) {
      throw new AppSecurityError(
        400,
        'INVALID_CURRENCY',
        `Unsupported currency. Allowed: ${ALLOWED_CURRENCIES.join(', ')}`
      );
    }
    updates.currency = currency;
  }

  if (body?.timezone !== undefined) {
    const timezone = sanitizeText(body.timezone, 64);
    if (!timezone) {
      throw new AppSecurityError(400, 'INVALID_TIMEZONE', 'Timezone cannot be empty.');
    }
    updates.timezone = timezone;
  }

  if (body?.businessAddress !== undefined) {
    updates.businessAddress = sanitizeText(body.businessAddress, 400);
  }

  if (body?.taxId !== undefined) {
    updates.taxId = sanitizeText(body.taxId, 80);
  }

  if (body?.logoUrl !== undefined) {
    updates.logoUrl = sanitizeText(body.logoUrl, 400);
  }

  if (body?.defaultTaxRate !== undefined) {
    const taxRateNum = Number(body.defaultTaxRate);
    if (Number.isNaN(taxRateNum) || taxRateNum < 0 || taxRateNum > 100) {
      throw new AppSecurityError(
        400,
        'INVALID_TAX_RATE',
        'Default tax rate must be between 0 and 100.'
      );
    }
    updates.defaultTaxRate = taxRateNum.toFixed(2);
  }

  if (body?.allowNegativeStock !== undefined) {
    updates.allowNegativeStock = Boolean(body.allowNegativeStock);
  }

  if (body?.costingMethod !== undefined) {
    const method = sanitizeText(body.costingMethod, 40).toUpperCase();
    if (!['WEIGHTED_AVERAGE', 'FIFO', 'STANDARD_COST'].includes(method)) {
      throw new AppSecurityError(
        400,
        'INVALID_COSTING_METHOD',
        'Costing method must be WEIGHTED_AVERAGE, FIFO, or STANDARD_COST.'
      );
    }
    updates.costingMethod = method;
  }

  return updates;
}

export function validateRecordPayload(entityType: string, payload: Record<string, any>) {
  if (!ALLOWED_ENTITY_TYPES.includes(entityType as any)) {
    throw new AppSecurityError(
      400,
      'UNSUPPORTED_ENTITY',
      `Unsupported entity type '${entityType}'.`
    );
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppSecurityError(400, 'INVALID_PAYLOAD', 'Payload must be a valid JSON object.');
  }

  // Never allow client payload to override organizationId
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
    entityType !== 'invitation' &&
    (payload.role !== undefined ||
      payload.permissions !== undefined ||
      payload.isSuperAdmin !== undefined ||
      payload.is_super_admin !== undefined)
  ) {
    throw new AppSecurityError(
      400,
      'PRIVILEGE_ESCALATION_FORBIDDEN',
      'Client payload must not specify role or permission override fields.'
    );
  }

  if (entityType === 'payment') {
    throw new AppSecurityError(
      400,
      'DIRECT_PAYMENT_RECORD_FORBIDDEN',
      'Invoice payments must be recorded through /api/organizations/:orgId/invoices/:invoiceId/payments.'
    );
  }

  if (entityType === 'customer') {
    const name = sanitizeText(payload.name, 120);
    const email = sanitizeText(payload.email, 160).toLowerCase();
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_CUSTOMER_NAME', 'Customer name is required.');
    }
    if (!EMAIL_REGEX.test(email)) {
      throw new AppSecurityError(400, 'INVALID_EMAIL', 'A valid customer email is required.');
    }
    const status = ['active', 'onboarding', 'churn_risk'].includes(payload.status)
      ? payload.status
      : 'active';
    return {
      name,
      email,
      phone: sanitizeText(payload.phone, 40) || null,
      company: sanitizeText(payload.company, 120) || null,
      status,
      lifetimeValue: validatePositiveAmount(payload.lifetimeValue ?? 0, 'Lifetime value', true),
    };
  }

  if (entityType === 'lead') {
    const title = sanitizeText(payload.title, 150);
    const contactName = sanitizeText(payload.contactName, 120);
    const email = sanitizeText(payload.email, 160).toLowerCase();
    if (title.length < 2 || contactName.length < 2) {
      throw new AppSecurityError(
        400,
        'INVALID_LEAD',
        'Lead title and contact name are required.'
      );
    }
    if (!EMAIL_REGEX.test(email)) {
      throw new AppSecurityError(400, 'INVALID_EMAIL', 'A valid lead contact email is required.');
    }
    const stage = ['new', 'qualified', 'proposal', 'won', 'lost'].includes(payload.stage)
      ? payload.stage
      : 'qualified';
    return {
      title,
      contactName,
      email,
      source: sanitizeText(payload.source || 'Inbound Web', 80),
      stage,
      estimatedValue: validatePositiveAmount(payload.estimatedValue ?? 0, 'Estimated value', true),
    };
  }

  if (entityType === 'product') {
    const name = sanitizeText(payload.name, 140);
    const sku = sanitizeText(
      payload.sku || `SKU-${Math.floor(10000 + Math.random() * 90000)}`,
      64
    ).toUpperCase();
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_PRODUCT', 'Product name is required.');
    }
    const rawStock = payload.stockQuantity ?? 0;
    const stockQuantity = typeof rawStock === 'boolean' ? NaN : Number(rawStock);
    if (!Number.isFinite(stockQuantity) || !Number.isInteger(stockQuantity)) {
      throw new AppSecurityError(400, 'INVALID_STOCK', 'Stock quantity must be a whole integer.');
    }
    const rawReorder = payload.reorderLevel ?? 10;
    const reorderLevel = typeof rawReorder === 'boolean' ? NaN : Number(rawReorder);
    if (!Number.isFinite(reorderLevel) || !Number.isInteger(reorderLevel) || reorderLevel < 0) {
      throw new AppSecurityError(400, 'INVALID_REORDER_LEVEL', 'Reorder level must be a non-negative integer.');
    }
    return {
      name,
      sku,
      category: sanitizeText(payload.category || 'General', 80),
      unitPrice: validatePositiveAmount(payload.unitPrice ?? 0, 'Unit price', true),
      stockQuantity,
      reorderLevel,
    };
  }

  if (entityType === 'order') {
    const customerName = sanitizeText(payload.customerName, 140);
    if (customerName.length < 2) {
      throw new AppSecurityError(400, 'INVALID_ORDER', 'Customer name is required for orders.');
    }
    const status = ['pending', 'confirmed', 'fulfilled', 'cancelled'].includes(payload.status)
      ? payload.status
      : 'confirmed';
    const customerId =
      payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
        ? Number(payload.customerId)
        : null;
    if (customerId !== null && (Number.isNaN(customerId) || customerId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_CUSTOMER_ID', 'Invalid customerId reference.');
    }
    return {
      customerId,
      orderNumber: sanitizeText(
        payload.orderNumber || `ORD-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`,
        64
      ),
      customerName,
      status,
      totalAmount: validatePositiveAmount(payload.totalAmount ?? 0, 'Order total', false),
    };
  }

  if (entityType === 'invoice') {
    if (
      payload.amountPaid !== undefined ||
      payload.amount_paid !== undefined ||
      payload.balanceDue !== undefined ||
      payload.balance_due !== undefined ||
      payload.ownerId !== undefined ||
      payload.createdBy !== undefined
    ) {
      throw new AppSecurityError(
        400,
        'PROTECTED_INVOICE_FIELD_FORBIDDEN',
        'Client payload cannot directly specify amountPaid, balanceDue, or ownership fields.'
      );
    }

    const clientName = sanitizeText(payload.clientName, 140);
    if (clientName.length < 2) {
      throw new AppSecurityError(400, 'INVALID_INVOICE', 'Client name is required for invoices.');
    }
    let status = 'sent';
    if (payload.status !== undefined && payload.status !== null && payload.status !== '') {
      if (typeof payload.status !== 'string') {
        throw new AppSecurityError(
          400,
          'INVALID_INVOICE_STATUS',
          'Invoice status must be draft, issued, sent, overdue, or paid.'
        );
      }
      const rawStatus = payload.status.trim();
      if (rawStatus === 'pending') {
        status = 'sent';
      } else if (['draft', 'issued', 'sent', 'paid', 'overdue'].includes(rawStatus)) {
        status = rawStatus;
      } else {
        throw new AppSecurityError(
          400,
          'INVALID_INVOICE_STATUS',
          `Invalid initial invoice status '${rawStatus}'. Allowed: draft, issued, sent, overdue, paid.`
        );
      }
    }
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
    if (customerId !== null && (!Number.isInteger(customerId) || customerId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_CUSTOMER_ID', 'Invalid customerId reference.');
    }
    if (orderId !== null && (!Number.isInteger(orderId) || orderId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_ORDER_ID', 'Invalid orderId reference.');
    }
    if (quotationId !== null && (!Number.isInteger(quotationId) || quotationId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_QUOTATION_ID', 'Invalid quotationId reference.');
    }
    return {
      customerId,
      orderId,
      quotationId,
      invoiceNumber: sanitizeText(
        payload.invoiceNumber || `INV-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`,
        64
      ),
      clientName,
      status,
      dueDate: sanitizeText(payload.dueDate || '2026-12-01', 32),
      totalAmount: validatePositiveAmount(payload.totalAmount ?? 0, 'Invoice total', false),
    };
  }

  if (entityType === 'expense') {
    const vendor = sanitizeText(payload.vendor, 140);
    if (vendor.length < 2) {
      throw new AppSecurityError(400, 'INVALID_EXPENSE', 'Expense vendor is required.');
    }
    const status = ['pending', 'approved', 'reimbursed'].includes(payload.status)
      ? payload.status
      : 'approved';
    return {
      category: sanitizeText(payload.category || 'Operations & Cloud', 80),
      vendor,
      amount: validatePositiveAmount(payload.amount ?? 0, 'Expense amount', false),
      status,
    };
  }

  if (entityType === 'employee') {
    const fullName = sanitizeText(payload.fullName, 140);
    const designation = sanitizeText(payload.designation, 120);
    if (fullName.length < 2 || designation.length < 2) {
      throw new AppSecurityError(
        400,
        'INVALID_EMPLOYEE',
        'Employee full name and designation are required.'
      );
    }
    const departmentId =
      payload.departmentId !== undefined && payload.departmentId !== null && payload.departmentId !== ''
        ? Number(payload.departmentId)
        : null;
    if (departmentId !== null && (!Number.isInteger(departmentId) || departmentId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_DEPARTMENT_ID', 'Invalid departmentId reference.');
    }
    const reportingManagerId =
      payload.reportingManagerId !== undefined && payload.reportingManagerId !== null && payload.reportingManagerId !== ''
        ? Number(payload.reportingManagerId)
        : null;
    if (reportingManagerId !== null && (!Number.isInteger(reportingManagerId) || reportingManagerId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_MANAGER_ID', 'Invalid reportingManagerId reference.');
    }
    const shiftId =
      payload.shiftId !== undefined && payload.shiftId !== null && payload.shiftId !== ''
        ? Number(payload.shiftId)
        : null;
    if (shiftId !== null && (!Number.isInteger(shiftId) || shiftId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_SHIFT_ID', 'Invalid shiftId reference.');
    }
    return {
      employeeCode: sanitizeText(
        payload.employeeCode || `EMP-${Date.now().toString().slice(-4)}-${Math.floor(10 + Math.random() * 89)}`,
        40
      ),
      fullName,
      email: sanitizeText(payload.email, 160) || null,
      phone: sanitizeText(payload.phone, 40) || null,
      departmentId,
      designation,
      reportingManagerId,
      shiftId,
      employmentType: sanitizeText(payload.employmentType || 'full_time', 40),
      workLocation: sanitizeText(payload.workLocation, 120) || null,
      joiningDate: sanitizeText(payload.joiningDate || new Date().toISOString().split('T')[0], 32),
      status: sanitizeText(payload.status || 'active', 40),
      salary: validatePositiveAmount(payload.salary ?? 0, 'Salary', true),
    };
  }

  if (entityType === 'task') {
    const title = sanitizeText(payload.title, 160);
    if (title.length < 2) {
      throw new AppSecurityError(400, 'INVALID_TASK', 'Task title is required.');
    }
    const projectId =
      payload.projectId !== undefined && payload.projectId !== null && payload.projectId !== ''
        ? Number(payload.projectId)
        : null;
    if (projectId !== null && (!Number.isInteger(projectId) || projectId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_PROJECT_ID', 'Invalid projectId reference.');
    }
    const assigneeId =
      payload.assigneeId !== undefined && payload.assigneeId !== null && payload.assigneeId !== ''
        ? Number(payload.assigneeId)
        : null;
    if (assigneeId !== null && (!Number.isInteger(assigneeId) || assigneeId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_ASSIGNEE_ID', 'Invalid assigneeId reference.');
    }
    let priority: AllowedTaskPriority = 'medium';
    if (payload.priority !== undefined && payload.priority !== null && payload.priority !== '') {
      if (
        typeof payload.priority !== 'string' ||
        !ALLOWED_TASK_PRIORITIES.includes(payload.priority.trim() as AllowedTaskPriority)
      ) {
        throw new AppSecurityError(
          400,
          'INVALID_TASK_PRIORITY',
          'Task priority must be low, medium, high, or urgent.'
        );
      }
      priority = payload.priority.trim() as AllowedTaskPriority;
    }
    const status: AllowedTaskStatus =
      payload.status === undefined || payload.status === null || payload.status === ''
        ? 'todo'
        : validateTaskStatusInput(payload.status);
    return {
      projectId,
      title,
      description: sanitizeText(payload.description, 1000) || null,
      assigneeId,
      assigneeName: sanitizeText(payload.assigneeName || 'Workspace Member', 120),
      priority,
      status,
      dueDate: sanitizeText(payload.dueDate, 32) || null,
      estimatedMinutes: Math.max(0, Math.floor(Number(payload.estimatedMinutes ?? 0) || 0)),
    };
  }

  if (entityType === 'department') {
    const name = sanitizeText(payload.name, 100);
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_DEPARTMENT', 'Department name is required.');
    }
    return {
      name,
      description: sanitizeText(payload.description, 400) || null,
      managerId: payload.managerId ? Number(payload.managerId) : null,
    };
  }

  if (entityType === 'shift') {
    const name = sanitizeText(payload.name, 100);
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_SHIFT', 'Shift name is required.');
    }
    return {
      name,
      startTime: sanitizeText(payload.startTime || '09:00', 10),
      endTime: sanitizeText(payload.endTime || '18:00', 10),
      gracePeriodMinutes: Math.floor(Number(payload.gracePeriodMinutes ?? 15)),
      workDaysJson: JSON.stringify(payload.workDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']),
    };
  }

  if (entityType === 'project') {
    const name = sanitizeText(payload.name, 150);
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_PROJECT', 'Project name is required.');
    }
    return {
      name,
      description: sanitizeText(payload.description, 2000) || null,
      clientName: sanitizeText(payload.clientName, 140) || null,
      ownerId: payload.ownerId ? Number(payload.ownerId) : null,
      status: sanitizeText(payload.status || 'planning', 40),
      priority: sanitizeText(payload.priority || 'medium', 40),
      budget: validatePositiveAmount(payload.budget ?? 0, 'Project budget', true),
      startDate: sanitizeText(payload.startDate, 32) || null,
      dueDate: sanitizeText(payload.dueDate, 32) || null,
    };
  }

  if (entityType === 'holiday') {
    const name = sanitizeText(payload.name, 150);
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_HOLIDAY', 'Holiday name is required.');
    }
    const rawDate = sanitizeText(payload.date || new Date().toISOString().split('T')[0], 32);
    if (!isValidStrictIsoCalendarDate(rawDate)) {
      throw new AppSecurityError(400, 'INVALID_DATE', 'Holiday date must be a valid YYYY-MM-DD calendar date.');
    }
    return {
      name,
      date: rawDate,
      isOptional: Boolean(payload.isOptional),
    };
  }

  if (entityType === 'leave_type') {
    const name = sanitizeText(payload.name, 100);
    if (name.length < 2) {
      throw new AppSecurityError(400, 'INVALID_LEAVE_TYPE', 'Leave type name is required.');
    }
    return {
      name,
      description: sanitizeText(payload.description, 400) || null,
      annualLimit: Math.floor(Number(payload.annualLimit ?? 12)),
      isPaid: Boolean(payload.isPaid ?? true),
    };
  }

  if (entityType === 'leave_application') {
    const reason = sanitizeText(payload.reason, 1000);
    if (reason.length < 5) {
      throw new AppSecurityError(400, 'INVALID_LEAVE_APP', 'Leave reason must be at least 5 chars.');
    }
    const startDate = sanitizeText(payload.startDate, 32);
    const endDate = sanitizeText(payload.endDate || payload.startDate, 32);
    if (!isValidStrictIsoCalendarDate(startDate) || !isValidStrictIsoCalendarDate(endDate)) {
      throw new AppSecurityError(400, 'INVALID_DATE', 'Leave startDate and endDate must be valid YYYY-MM-DD calendar dates.');
    }
    if (endDate < startDate) {
      throw new AppSecurityError(400, 'INVALID_DATE_RANGE', 'Leave end date cannot be earlier than start date.');
    }
    return {
      employeeId: Number(payload.employeeId),
      leaveTypeId: Number(payload.leaveTypeId),
      startDate,
      endDate,
      totalDays: Math.max(1, Math.floor(Number(payload.totalDays ?? 1))),
      reason,
      status: 'pending',
    };
  }

  if (entityType === 'invitation') {
    const forbiddenFields = [
      'status',
      'token',
      'invitedByEmail',
      'invited_by_email',
      'expiresAt',
      'expires_at',
      'isSuperAdmin',
      'is_super_admin',
      'permissions',
    ];
    for (const field of forbiddenFields) {
      if (payload[field] !== undefined) {
        throw new AppSecurityError(
          400,
          'INVITATION_OVERRIDE_FORBIDDEN',
          `Invitation payload must not specify '${field}'.`
        );
      }
    }

    const email = normalizeEmail(sanitizeText(payload.email, 160));
    if (!EMAIL_REGEX.test(email)) {
      throw new AppSecurityError(400, 'INVALID_EMAIL', 'A valid invitation email is required.');
    }

    let role: AllowedInvitationRole = 'employee';
    if (payload.role !== undefined && payload.role !== null && payload.role !== '') {
      if (typeof payload.role !== 'string') {
        throw new AppSecurityError(
          400,
          'INVALID_INVITATION_ROLE',
          'Invitation role must be admin, manager, or employee.'
        );
      }
      const normalizedRole = payload.role.trim().toLowerCase();
      if (!ALLOWED_INVITATION_ROLES.includes(normalizedRole as AllowedInvitationRole)) {
        throw new AppSecurityError(
          400,
          'INVALID_INVITATION_ROLE',
          'Invitation role must be admin, manager, or employee.'
        );
      }
      role = normalizedRole as AllowedInvitationRole;
    }

    return {
      email,
      role,
    };
  }

  throw new AppSecurityError(400, 'UNSUPPORTED_ENTITY', `Unsupported entity type '${entityType}'.`);
}
