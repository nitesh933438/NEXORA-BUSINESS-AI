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
  'Growth OS': '79.00',
  'Enterprise OS': '199.00',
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

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  const requestedTier = sanitizeText(body?.tier || 'Growth OS', 40);
  const tier = Object.prototype.hasOwnProperty.call(ALLOWED_TIERS, requestedTier)
    ? requestedTier
    : 'Growth OS';

  // Server-authoritative subscription price — never trust client-supplied prices
  const authoritativeAmount = ALLOWED_TIERS[tier];

  return {
    name,
    industry,
    currency,
    timezone,
    tier,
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
  if (payload.organizationId !== undefined || payload.organization_id !== undefined) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not specify organizationId.'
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
    const clientName = sanitizeText(payload.clientName, 140);
    if (clientName.length < 2) {
      throw new AppSecurityError(400, 'INVALID_INVOICE', 'Client name is required for invoices.');
    }
    const status = ['draft', 'sent', 'paid', 'overdue'].includes(payload.status)
      ? payload.status
      : 'sent';
    const customerId =
      payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
        ? Number(payload.customerId)
        : null;
    const orderId =
      payload.orderId !== undefined && payload.orderId !== null && payload.orderId !== ''
        ? Number(payload.orderId)
        : null;
    if (customerId !== null && (Number.isNaN(customerId) || customerId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_CUSTOMER_ID', 'Invalid customerId reference.');
    }
    if (orderId !== null && (Number.isNaN(orderId) || orderId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_ORDER_ID', 'Invalid orderId reference.');
    }
    return {
      customerId,
      orderId,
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
    return {
      employeeCode: sanitizeText(
        payload.employeeCode || `EMP-${Date.now().toString().slice(-4)}-${Math.floor(10 + Math.random() * 89)}`,
        40
      ),
      fullName,
      email: sanitizeText(payload.email, 160) || null,
      phone: sanitizeText(payload.phone, 40) || null,
      departmentId: payload.departmentId ? Number(payload.departmentId) : null,
      designation,
      reportingManagerId: payload.reportingManagerId ? Number(payload.reportingManagerId) : null,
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
    if (projectId !== null && (Number.isNaN(projectId) || projectId <= 0)) {
      throw new AppSecurityError(400, 'INVALID_PROJECT_ID', 'Invalid projectId reference.');
    }
    const priority = ['low', 'medium', 'high', 'urgent'].includes(payload.priority)
      ? payload.priority
      : 'medium';
    const status = ['todo', 'in_progress', 'review', 'done'].includes(payload.status)
      ? payload.status
      : 'todo';
    return {
      projectId,
      title,
      description: sanitizeText(payload.description, 1000) || null,
      assigneeId: payload.assigneeId ? Number(payload.assigneeId) : null,
      assigneeName: sanitizeText(payload.assigneeName || 'Workspace Member', 120),
      priority,
      status,
      dueDate: sanitizeText(payload.dueDate, 32) || null,
      estimatedMinutes: Math.floor(Number(payload.estimatedMinutes ?? 0)),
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
    return {
      name,
      date: sanitizeText(payload.date || new Date().toISOString().split('T')[0], 32),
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
    return {
      employeeId: Number(payload.employeeId),
      leaveTypeId: Number(payload.leaveTypeId),
      startDate: sanitizeText(payload.startDate, 32),
      endDate: sanitizeText(payload.endDate, 32),
      totalDays: Math.floor(Number(payload.totalDays ?? 1)),
      reason,
      status: 'pending',
    };
  }

  if (entityType === 'invitation') {
    const email = sanitizeText(payload.email, 160).toLowerCase();
    if (!EMAIL_REGEX.test(email)) {
      throw new AppSecurityError(400, 'INVALID_EMAIL', 'A valid invitation email is required.');
    }
    return {
      email,
      role: ['admin', 'manager', 'employee'].includes(payload.role) ? payload.role : 'employee',
    };
  }

  throw new AppSecurityError(400, 'UNSUPPORTED_ENTITY', `Unsupported entity type '${entityType}'.`);
}
