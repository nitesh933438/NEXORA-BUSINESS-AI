import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  attendance,
  customers,
  departments,
  employees,
  expenses,
  incomes,
  inventoryTransactions,
  invoiceItems,
  invoices,
  leaveApplications,
  notifications,
  orderItems,
  orders,
  organizationMemberships,
  organizations,
  payments,
  products,
  projects,
  purchaseOrderItems,
  purchaseOrders,
  quotations,
  reportExecutions,
  reportSchedules,
  rolesPermissions,
  savedReports,
  suppliers,
  tasks,
  users,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { buildCsvDocument } from '../lib/csv.ts';
import { recordAuditEvent, redactSensitiveData } from './auditService.ts';
import type { BiDatePreset } from '../lib/biAnalytics.ts';
import {
  aggregateCanonicalProductCogs,
  buildSalesCostSnapshotIndex,
  cogsCentsToNumber,
  cogsToCents,
  collectCanonicalPeriodSalesLines,
} from './cogsResolver.ts';
import {
  getZonedParts,
  validateIanaTimezone,
  zonedWallClockToUtcDate,
} from './automationScheduleEvaluator.ts';

// ============================================================================
// 1. CONSTANTS & REPORT CATALOG
// ============================================================================

export const REPORT_TYPES = [
  'sales',
  'purchase',
  'revenue_expense',
  'profit_loss',
  'cash_flow',
  'inventory_valuation',
  'customers',
  'suppliers',
  'employees_attendance',
  'leave',
  'invoices_payments',
  'quotation_conversion',
  'tasks_projects',
  'business_performance',
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_CATEGORIES = [
  'financial',
  'sales',
  'inventory',
  'hr',
  'crm',
  'operations',
  'executive',
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_EXPORT_FORMATS = ['csv', 'excel_csv', 'pdf_html'] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

export const SCHEDULE_FREQUENCIES = ['daily', 'weekly', 'monthly', 'custom_days'] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];

export const MAX_REPORT_PREVIEW_ROWS = 500;
export const MAX_REPORT_EXPORT_ROWS = 2500;
export const MAX_REPORT_EXPORT_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_SCHEDULE_RECIPIENTS = 25;
export const REPORT_ARTIFACT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days retention
export const REPORT_STALE_EXECUTION_MS = 5 * 60 * 1000; // 5 minutes stale worker timeout
export const REPORT_EXECUTION_TIMEOUT_MS = 15_000; // 15 seconds max query execution budget
export const RECOGNIZED_EXPENSE_STATUSES = ['approved', 'paid', 'reimbursed'] as const;

export type ReportDatePreset =
  | BiDatePreset
  | 'all_time'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_year';

export const REPORT_TYPE_METADATA: Record<
  ReportType,
  {
    label: string;
    category: ReportCategory;
    description: string;
    defaultColumns: string[];
  }
> = {
  sales: {
    label: 'Sales Report',
    category: 'sales',
    description: 'Orders, billed sales revenue, order fulfillment status, and top line items.',
    defaultColumns: ['reference', 'date', 'customer', 'status', 'itemsCount', 'amount'],
  },
  purchase: {
    label: 'Purchase Report',
    category: 'inventory',
    description: 'Purchase orders, supplier procurement volume, and receiving status.',
    defaultColumns: ['reference', 'date', 'supplier', 'status', 'expectedDate', 'amount'],
  },
  revenue_expense: {
    label: 'Revenue & Expense Report',
    category: 'financial',
    description: 'Collected revenue vs. approved operating expenses across the period.',
    defaultColumns: ['reference', 'date', 'type', 'counterparty', 'category', 'status', 'amount'],
  },
  profit_loss: {
    label: 'Profit & Loss (P&L) Statement',
    category: 'financial',
    description:
      'Billed revenue, collected revenue, canonical COGS (with historical snapshot disclosure), gross profit, and net profit.',
    defaultColumns: ['lineItem', 'category', 'costBasis', 'amount', 'notes'],
  },
  cash_flow: {
    label: 'Cash Flow Report',
    category: 'financial',
    description: 'Inflows from customer payments, outflows from approved expenses, and net cash position.',
    defaultColumns: ['reference', 'date', 'direction', 'counterparty', 'method', 'amount'],
  },
  inventory_valuation: {
    label: 'Inventory Valuation & Stock Movement',
    category: 'inventory',
    description: 'Current on-hand stock quantities, unit cost valuation, low-stock flags, and stock movements.',
    defaultColumns: ['sku', 'productName', 'category', 'stockQuantity', 'unitCost', 'stockValue', 'status'],
  },
  customers: {
    label: 'Customer Performance Report',
    category: 'crm',
    description: 'Customer billed revenue, collected payments, outstanding receivables, and lifetime value.',
    defaultColumns: ['customerName', 'company', 'status', 'invoiceCount', 'billedAmount', 'paidAmount', 'outstandingAmount'],
  },
  suppliers: {
    label: 'Supplier Procurement Report',
    category: 'inventory',
    description: 'Supplier purchase order count, total procurement spend, received orders, and rating.',
    defaultColumns: ['supplierName', 'contactPerson', 'status', 'poCount', 'receivedCount', 'totalSpend', 'rating'],
  },
  employees_attendance: {
    label: 'Employee & Attendance Report',
    category: 'hr',
    description: 'Workforce directory, department allocation, attendance rate, present/late/absent days, and hours worked.',
    defaultColumns: ['employeeCode', 'employeeName', 'department', 'designation', 'status', 'presentDays', 'lateDays', 'absentDays', 'hoursWorked'],
  },
  leave: {
    label: 'Employee Leave Report',
    category: 'hr',
    description: 'Leave applications by employee, leave type, duration in days, and approval status.',
    defaultColumns: ['employeeName', 'leaveType', 'startDate', 'endDate', 'daysCount', 'status'],
  },
  invoices_payments: {
    label: 'Invoices & Payments Report',
    category: 'financial',
    description: 'Customer invoices, payment status, collected payments, due dates, and aging.',
    defaultColumns: ['invoiceNumber', 'clientName', 'issueDate', 'dueDate', 'status', 'totalAmount', 'paidAmount', 'balanceDue'],
  },
  quotation_conversion: {
    label: 'Quotation Conversion Report',
    category: 'sales',
    description: 'Sales quotations, acceptance vs. rejection/expiry status, and pipeline conversion metrics.',
    defaultColumns: ['quotationNumber', 'clientName', 'issueDate', 'validUntil', 'status', 'totalAmount'],
  },
  tasks_projects: {
    label: 'Tasks & Projects Report',
    category: 'operations',
    description: 'Project execution health, task priority breakdown, completion status, and overdue items.',
    defaultColumns: ['taskTitle', 'projectName', 'priority', 'status', 'dueDate', 'isOverdue'],
  },
  business_performance: {
    label: 'Business Performance Summary',
    category: 'executive',
    description: 'Cross-functional executive summary across finance, sales, inventory, HR, and operations.',
    defaultColumns: ['domain', 'metric', 'value', 'status', 'notes'],
  },
};

const FORBIDDEN_PAYLOAD_FIELDS = [
  'organizationId',
  'organization_id',
  'orgId',
  'org_id',
  'userId',
  'user_id',
  'createdByUserId',
  'created_by_user_id',
  'role',
  'actualRole',
  'effectiveRole',
  'isSuperAdmin',
  'is_super_admin',
  'permissions',
] as const;

export function assertNoForbiddenReportPayloadFields(
  payload: unknown,
  depth = 0,
  parentKey?: string
): void {
  if (!payload || typeof payload !== 'object' || depth > 10) return;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      assertNoForbiddenReportPayloadFields(item, depth + 1, parentKey);
    }
    return;
  }
  const obj = payload as Record<string, unknown>;
  for (const field of FORBIDDEN_PAYLOAD_FIELDS) {
    // Allow explicit recipient selection entries such as recipients: [{ userId: 12 }]
    if (parentKey === 'recipients' && field === 'userId') {
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(obj, field) && obj[field] !== undefined) {
      throw new AppSecurityError(
        400,
        'FORBIDDEN_PAYLOAD_FIELD',
        `Client payload must not include protected or server-controlled field '${field}'.`
      );
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') {
      assertNoForbiddenReportPayloadFields(v, depth + 1, k);
    }
  }
}

export interface ReportFilterConfig {
  reportType?: ReportType;
  category?: ReportCategory;
  preset?: ReportDatePreset;
  startDate?: string;
  endDate?: string;
  timezone?: string;
  status?: string;
  search?: string;
  entityCategory?: string;
  minAmount?: number | null;
  maxAmount?: number | null;
  groupBy?: 'none' | 'status' | 'category' | 'date';
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  columns?: string[];
  limit?: number;
}

export interface ReportKpiMetric {
  key: string;
  label: string;
  value: number | string | null;
  formattedValue: string;
  unit?: 'currency' | 'count' | 'percent' | 'text';
  badge?: string;
}

export interface ReportExecutionResult {
  organizationId: number;
  reportType: ReportType;
  reportLabel: string;
  category: ReportCategory;
  description: string;
  dateRange: {
    preset: ReportDatePreset;
    startDate: string;
    endDate: string;
    timezone: string;
    label: string;
  };
  filtersApplied: {
    status: string;
    search: string;
    minAmount: number | null;
    maxAmount: number | null;
    groupBy: 'none' | 'status' | 'category' | 'date';
    sortBy: string;
    sortOrder: 'asc' | 'desc';
  };
  kpis: ReportKpiMetric[];
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, any>>;
  groupedSummary: Array<{ groupKey: string; count: number; totalAmount: number }>;
  totalMatchingRows: number;
  truncated: boolean;
  dataQualityDisclosures: string[];
  generatedAt: string;
}

export interface ReportingActorContext {
  userId: number;
  userEmail: string;
  userName?: string | null;
  effectiveRole: string;
  isSuperAdmin?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

// ============================================================================
// 2. VALIDATION & NORMALIZATION HELPERS
// ============================================================================

export function resolveReportType(
  rawType?: unknown,
  rawCategory?: unknown
): ReportType {
  if (typeof rawType === 'string' && rawType.trim()) {
    const cleaned = rawType.trim().toLowerCase() as ReportType;
    if ((REPORT_TYPES as readonly string[]).includes(cleaned)) {
      return cleaned;
    }
    throw new AppSecurityError(
      400,
      'INVALID_REPORT_TYPE',
      `Unsupported reportType '${rawType}'. Allowed values: ${REPORT_TYPES.join(', ')}.`
    );
  }
  // Backward compatibility with legacy saved reports that only specified category
  if (typeof rawCategory === 'string' && rawCategory.trim()) {
    const cat = rawCategory.trim().toLowerCase();
    if (cat === 'financial') return 'revenue_expense';
    if (cat === 'sales') return 'sales';
    if (cat === 'inventory') return 'inventory_valuation';
    if (cat === 'hr') return 'employees_attendance';
    if (cat === 'crm') return 'customers';
    if (cat === 'operations') return 'tasks_projects';
    if (cat === 'executive') return 'business_performance';
  }
  return 'sales';
}

export function resolveReportCategory(
  rawCategory: unknown,
  reportType: ReportType
): ReportCategory {
  if (typeof rawCategory === 'string' && rawCategory.trim()) {
    const cleaned = rawCategory.trim().toLowerCase() as ReportCategory;
    if ((REPORT_CATEGORIES as readonly string[]).includes(cleaned)) {
      return cleaned;
    }
    throw new AppSecurityError(
      400,
      'INVALID_REPORT_CATEGORY',
      `Unsupported report category '${rawCategory}'. Allowed values: ${REPORT_CATEGORIES.join(', ')}.`
    );
  }
  return REPORT_TYPE_METADATA[reportType].category;
}

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseStrictIsoDateComponents(
  raw: string,
  fieldName: string
): { year: number; month: number; day: number; formatted: string } {
  const trimmed = sanitizeText(raw, 20);
  if (!ISO_DATE_ONLY_RE.test(trimmed)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      `${fieldName} must be formatted as YYYY-MM-DD.`
    );
  }
  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const check = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  if (
    Number.isNaN(check.getTime()) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      `${fieldName} is not a valid calendar date.`
    );
  }
  return { year, month, day, formatted: trimmed };
}

function addCalendarDays(
  parts: { year: number; month: number; day: number },
  deltaDays: number
): { year: number; month: number; day: number } {
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function formatYmd(parts: { year: number; month: number; day: number }): string {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function zonedDayStartMs(
  parts: { year: number; month: number; day: number },
  timezone: string
): number {
  return zonedWallClockToUtcDate(
    {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: 0,
      minute: 0,
      second: 0,
    },
    timezone
  ).getTime();
}

function zonedDayEndMs(
  parts: { year: number; month: number; day: number },
  timezone: string
): number {
  const nextDay = addCalendarDays(parts, 1);
  return zonedDayStartMs(nextDay, timezone) - 1;
}

const ALLOWED_REPORT_PRESETS = new Set<ReportDatePreset>([
  'all_time',
  'today',
  'week',
  'last_7_days',
  'last_30_days',
  'month',
  'this_month',
  'last_month',
  'this_quarter',
  'year',
  'this_year',
  'custom',
]);

export function resolveReportingDateRange(
  params: {
    preset?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    timezone?: string | null;
  } = {},
  nowMs: number = Date.now()
): {
  preset: ReportDatePreset;
  startDate: string;
  endDate: string;
  startMs: number;
  endMs: number;
  timezone: string;
  label: string;
} {
  const tz = assertValidIanaTimezone(params.timezone || 'UTC');
  const rawPreset = params.preset
    ? sanitizeText(params.preset, 24).toLowerCase()
    : params.startDate && params.endDate
      ? 'custom'
      : 'all_time';

  if (!ALLOWED_REPORT_PRESETS.has(rawPreset as ReportDatePreset)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_PRESET',
      `Unsupported date filter preset "${rawPreset}".`
    );
  }

  const preset = rawPreset as ReportDatePreset;
  const nowParts = getZonedParts(nowMs, tz);
  const todayParts = { year: nowParts.year, month: nowParts.month, day: nowParts.day };

  let startParts = todayParts;
  let endParts = todayParts;
  let label = 'All Time';

  if (preset === 'all_time') {
    startParts = params.startDate
      ? parseStrictIsoDateComponents(params.startDate, 'startDate')
      : { year: 2000, month: 1, day: 1 };
    endParts = params.endDate
      ? parseStrictIsoDateComponents(params.endDate, 'endDate')
      : { year: 2099, month: 12, day: 31 };
    label = 'All Time';
  } else if (preset === 'today') {
    startParts = todayParts;
    endParts = todayParts;
    label = 'Today';
  } else if (preset === 'week') {
    // ISO week start (Monday) in organization timezone
    const diffToMonday = nowParts.dayOfWeek === 0 ? 6 : nowParts.dayOfWeek - 1;
    startParts = addCalendarDays(todayParts, -diffToMonday);
    endParts = todayParts;
    label = 'This Week';
  } else if (preset === 'last_7_days') {
    startParts = addCalendarDays(todayParts, -6);
    endParts = todayParts;
    label = 'Last 7 Days';
  } else if (preset === 'last_30_days') {
    startParts = addCalendarDays(todayParts, -29);
    endParts = todayParts;
    label = 'Last 30 Days';
  } else if (preset === 'month' || preset === 'this_month') {
    startParts = { year: todayParts.year, month: todayParts.month, day: 1 };
    endParts = todayParts;
    label = 'This Month';
  } else if (preset === 'last_month') {
    const prevMonthYear = todayParts.month === 1 ? todayParts.year - 1 : todayParts.year;
    const prevMonth = todayParts.month === 1 ? 12 : todayParts.month - 1;
    const lastDayPrevMonth = new Date(Date.UTC(prevMonthYear, prevMonth, 0)).getUTCDate();
    startParts = { year: prevMonthYear, month: prevMonth, day: 1 };
    endParts = { year: prevMonthYear, month: prevMonth, day: lastDayPrevMonth };
    label = 'Last Month';
  } else if (preset === 'this_quarter') {
    const quarterStartMonth = Math.floor((todayParts.month - 1) / 3) * 3 + 1;
    startParts = { year: todayParts.year, month: quarterStartMonth, day: 1 };
    endParts = todayParts;
    label = 'This Quarter';
  } else if (preset === 'year' || preset === 'this_year') {
    startParts = { year: todayParts.year, month: 1, day: 1 };
    endParts = todayParts;
    label = 'This Year';
  } else {
    if (!params.startDate || !params.endDate) {
      throw new AppSecurityError(
        400,
        'INVALID_DATE_RANGE',
        'Custom date range requires both startDate and endDate (YYYY-MM-DD).'
      );
    }
    startParts = parseStrictIsoDateComponents(params.startDate, 'startDate');
    endParts = parseStrictIsoDateComponents(params.endDate, 'endDate');
    label = `${formatYmd(startParts)} to ${formatYmd(endParts)}`;
  }

  const startMs = zonedDayStartMs(startParts, tz);
  const endMs = zonedDayEndMs(endParts, tz);
  if (startMs > endMs) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_RANGE',
      'startDate must be earlier than or equal to endDate.'
    );
  }

  return {
    preset,
    startDate: formatYmd(startParts),
    endDate: formatYmd(endParts),
    startMs,
    endMs,
    timezone: tz,
    label,
  };
}

function parseTsMs(value: Date | string | null | undefined, timezone = 'UTC'): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isNaN(t) ? null : t;
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return zonedWallClockToUtcDate(
      { year: y, month: m, day: d, hour: 12, minute: 0, second: 0 },
      timezone
    ).getTime();
  }
  const t = Date.parse(str);
  return Number.isNaN(t) ? null : t;
}

function isInRange(
  value: Date | string | null | undefined,
  range: { startMs: number; endMs: number; timezone?: string }
): boolean {
  const ms = parseTsMs(value, range.timezone || 'UTC');
  if (ms === null) return false;
  return ms >= range.startMs && ms <= range.endMs;
}

function formatDateIso(value: Date | string | null | undefined, timezone = 'UTC'): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
  const ms = parseTsMs(value, timezone);
  if (ms === null) return '—';
  const parts = getZonedParts(ms, timezone);
  return formatYmd(parts);
}

function formatMoney(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return 'Unavailable';
  return `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) {
    throw new AppSecurityError(400, 'INVALID_NUMERIC_FILTER', `Filter value '${val}' is not a valid number.`);
  }
  return n;
}

function assertValidIanaTimezone(rawTz: unknown): string {
  const res = validateIanaTimezone(rawTz);
  if (!res.valid) {
    throw new AppSecurityError(400, 'INVALID_TIMEZONE', res.message);
  }
  return res.timeZone;
}

export function normalizeReportConfig(input: Record<string, any> = {}): ReportFilterConfig {
  assertNoForbiddenReportPayloadFields(input);
  const nestedFilters =
    input.filters && typeof input.filters === 'object' && !Array.isArray(input.filters)
      ? input.filters
      : {};
  assertNoForbiddenReportPayloadFields(nestedFilters);

  const reportType = resolveReportType(
    input.reportType ?? nestedFilters.reportType,
    input.category ?? nestedFilters.category
  );
  const category = resolveReportCategory(
    input.category ?? nestedFilters.category,
    reportType
  );

  const rawPreset = String(input.preset ?? nestedFilters.preset ?? 'all_time')
    .trim()
    .toLowerCase() as ReportDatePreset;
  if (!ALLOWED_REPORT_PRESETS.has(rawPreset)) {
    throw new AppSecurityError(
      400,
      'INVALID_DATE_PRESET',
      `Unsupported date preset '${rawPreset}'.`
    );
  }

  const startDate =
    typeof (input.startDate ?? nestedFilters.startDate) === 'string'
      ? String(input.startDate ?? nestedFilters.startDate).trim()
      : undefined;
  const endDate =
    typeof (input.endDate ?? nestedFilters.endDate) === 'string'
      ? String(input.endDate ?? nestedFilters.endDate).trim()
      : undefined;
  const timezone =
    typeof (input.timezone ?? nestedFilters.timezone) === 'string' &&
    String(input.timezone ?? nestedFilters.timezone).trim()
      ? assertValidIanaTimezone(String(input.timezone ?? nestedFilters.timezone).trim())
      : undefined;

  const status = sanitizeText(String(input.status ?? nestedFilters.status ?? 'all'), 64) || 'all';
  const search = sanitizeText(String(input.search ?? nestedFilters.search ?? ''), 160);
  const entityCategory = sanitizeText(
    String(input.entityCategory ?? nestedFilters.entityCategory ?? ''),
    80
  );

  const minAmount = toFiniteNumber(input.minAmount ?? nestedFilters.minAmount);
  const maxAmount = toFiniteNumber(input.maxAmount ?? nestedFilters.maxAmount);
  if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
    throw new AppSecurityError(
      400,
      'INVALID_AMOUNT_RANGE',
      'minAmount cannot be greater than maxAmount.'
    );
  }

  const rawGroupBy = String(input.groupBy ?? nestedFilters.groupBy ?? 'none')
    .trim()
    .toLowerCase();
  const groupBy: 'none' | 'status' | 'category' | 'date' =
    rawGroupBy === 'status' || rawGroupBy === 'category' || rawGroupBy === 'date'
      ? rawGroupBy
      : 'none';

  const sortBy = sanitizeText(String(input.sortBy ?? nestedFilters.sortBy ?? 'date'), 64) || 'date';
  const rawSortOrder = String(input.sortOrder ?? nestedFilters.sortOrder ?? 'desc')
    .trim()
    .toLowerCase();
  const sortOrder: 'asc' | 'desc' = rawSortOrder === 'asc' ? 'asc' : 'desc';

  const columns = Array.isArray(input.columns)
    ? input.columns
        .map((c: unknown) => sanitizeText(String(c || ''), 64))
        .filter(Boolean)
        .slice(0, 20)
    : REPORT_TYPE_METADATA[reportType].defaultColumns;

  let limit = MAX_REPORT_PREVIEW_ROWS;
  if (input.limit !== undefined && input.limit !== null && input.limit !== '') {
    const rawLimit = Number(input.limit);
    if (!Number.isFinite(rawLimit) || rawLimit < 1) {
      throw new AppSecurityError(
        400,
        'INVALID_ROW_LIMIT',
        'limit must be a positive integer between 1 and 2500.'
      );
    }
    if (rawLimit > MAX_REPORT_EXPORT_ROWS) {
      throw new AppSecurityError(
        400,
        'EXPORT_ROW_LIMIT_EXCEEDED',
        `Row limit cannot exceed ${MAX_REPORT_EXPORT_ROWS} rows.`
      );
    }
    limit = Math.floor(rawLimit);
  }

  return {
    reportType,
    category,
    preset: rawPreset,
    startDate,
    endDate,
    timezone,
    status,
    search,
    entityCategory,
    minAmount,
    maxAmount,
    groupBy,
    sortBy,
    sortOrder,
    columns,
    limit,
  };
}

// ============================================================================
// 3. REUSABLE REPORTING ENGINE (ALL 14 REPORT TYPES)
// ============================================================================

export async function executeReportQueryWorkflow(
  organizationId: number,
  rawConfig: Record<string, any> = {},
  options?: { maxRows?: number; now?: Date; timeoutMs?: number }
): Promise<ReportExecutionResult> {
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    throw new AppSecurityError(400, 'INVALID_ORG_ID', 'Valid organization ID is required.');
  }

  const timeoutMs = Math.max(10, options?.timeoutMs ?? REPORT_EXECUTION_TIMEOUT_MS);
  const queryStartMs = Date.now();
  const assertWithinQueryBudget = () => {
    if (Date.now() - queryStartMs > timeoutMs) {
      throw new AppSecurityError(
        504,
        'REPORT_EXECUTION_TIMEOUT',
        `Report execution exceeded time budget (${timeoutMs} ms). Please narrow the date range or filters.`
      );
    }
  };

  const config = normalizeReportConfig(rawConfig);
  const reportType = config.reportType!;
  const meta = REPORT_TYPE_METADATA[reportType];

  const [orgRow] = await db
    .select({ id: organizations.id, timezone: organizations.timezone })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!orgRow) {
    throw new AppSecurityError(404, 'ORG_NOT_FOUND', 'Organization not found.');
  }

  const effectiveTimezone = config.timezone || orgRow.timezone || 'UTC';
  const range = resolveReportingDateRange(
    {
      preset: config.preset || 'all_time',
      startDate: config.startDate,
      endDate: config.endDate,
      timezone: effectiveTimezone,
    },
    options?.now ? options.now.getTime() : Date.now()
  );

  const maxRows = Math.min(
    options?.maxRows ?? config.limit ?? MAX_REPORT_PREVIEW_ROWS,
    MAX_REPORT_EXPORT_ROWS
  );

  let kpis: ReportKpiMetric[] = [];
  let columns: Array<{ key: string; label: string }> = [];
  let rawRows: Array<Record<string, any>> = [];
  const dataQualityDisclosures: string[] = [];

  if (reportType === 'sales') {
    const [allOrders, allInvoices, allPayments] = await Promise.all([
      db.select().from(orders).where(eq(orders.organizationId, organizationId)),
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
      db.select().from(payments).where(eq(payments.organizationId, organizationId)),
    ]);
    assertWithinQueryBudget();

    const paymentsByInvoice = new Map<number, number>();
    for (const p of allPayments) {
      if (!p.invoiceId) continue;
      paymentsByInvoice.set(
        p.invoiceId,
        (paymentsByInvoice.get(p.invoiceId) || 0) + cogsToCents(p.amount)
      );
    }

    const ordersInRange = allOrders.filter((o) => isInRange(o.createdAt, range));
    const invoicesInRange = allInvoices.filter((inv) =>
      isInRange(inv.createdAt || inv.dueDate, range)
    );

    const activeOrders = ordersInRange.filter(
      (o) => !['cancelled', 'draft'].includes(String(o.status || '').toLowerCase())
    );
    const activeInvoices = invoicesInRange.filter(
      (inv) => !['cancelled', 'draft'].includes(String(inv.status || '').toLowerCase())
    );
    const invoicedOrderIds = new Set(
      allInvoices
        .filter((inv) => inv.orderId !== null && String(inv.status || '').toLowerCase() !== 'cancelled')
        .map((inv) => inv.orderId as number)
    );
    const uninvoicedOrders = activeOrders.filter((o) => !invoicedOrderIds.has(o.id));
    if (uninvoicedOrders.length > 0 && activeInvoices.length > 0) {
      dataQualityDisclosures.push(
        `Order Volume ($${cogsCentsToNumber(activeOrders.reduce((acc, o) => acc + cogsToCents(o.totalAmount), 0)).toFixed(2)}) and Billed Invoice Revenue are reported separately to prevent double counting order-backed invoices (${uninvoicedOrders.length} uninvoiced active order(s) in range).`
      );
    }

    const orderVolumeCents = activeOrders.reduce((acc, o) => acc + cogsToCents(o.totalAmount), 0);
    const billedRevenueCents = activeInvoices.reduce(
      (acc, inv) => acc + cogsToCents(inv.totalAmount),
      0
    );
    const paidRevenueCents = activeInvoices.reduce((acc, inv) => {
      const invStatus = String(inv.status || '').toLowerCase();
      const totalCents = cogsToCents(inv.totalAmount);
      const ledgerPayCents = paymentsByInvoice.get(inv.id) || 0;
      const fallbackAmountPaid = cogsToCents(inv.amountPaid);
      const collectedForInv = paymentsByInvoice.has(inv.id)
        ? invStatus === 'paid'
          ? Math.max(totalCents, ledgerPayCents)
          : Math.min(totalCents, ledgerPayCents)
        : invStatus === 'paid'
        ? Math.max(totalCents, fallbackAmountPaid)
        : Math.min(totalCents, fallbackAmountPaid);
      return acc + collectedForInv;
    }, 0);

    kpis = [
      {
        key: 'totalOrders',
        label: 'Confirmed Sales Orders',
        value: activeOrders.length,
        formattedValue: String(activeOrders.length),
        unit: 'count',
      },
      {
        key: 'orderVolume',
        label: 'Sales Order Volume',
        value: cogsCentsToNumber(orderVolumeCents),
        formattedValue: formatMoney(cogsCentsToNumber(orderVolumeCents)),
        unit: 'currency',
      },
      {
        key: 'billedRevenue',
        label: 'Billed Invoice Revenue',
        value: cogsCentsToNumber(billedRevenueCents),
        formattedValue: formatMoney(cogsCentsToNumber(billedRevenueCents)),
        unit: 'currency',
      },
      {
        key: 'paidRevenue',
        label: 'Collected Sales Revenue',
        value: cogsCentsToNumber(paidRevenueCents),
        formattedValue: formatMoney(cogsCentsToNumber(paidRevenueCents)),
        unit: 'currency',
      },
    ];

    columns = [
      { key: 'reference', label: 'Reference' },
      { key: 'recordType', label: 'Record Type' },
      { key: 'date', label: 'Date' },
      { key: 'customer', label: 'Customer' },
      { key: 'status', label: 'Status' },
      { key: 'amount', label: 'Amount' },
    ];

    rawRows = [
      ...ordersInRange.map((o) => ({
        id: `ord-${o.id}`,
        reference: o.orderNumber || `ORD-${o.id}`,
        recordType: 'Sales Order',
        date: formatDateIso(o.createdAt, effectiveTimezone),
        customer: o.customerName || 'Customer',
        category: 'Sales Order',
        status: String(o.status || 'pending').toLowerCase(),
        amount: cogsCentsToNumber(cogsToCents(o.totalAmount)),
      })),
      ...invoicesInRange.map((inv) => ({
        id: `inv-${inv.id}`,
        reference: inv.invoiceNumber || `INV-${inv.id}`,
        recordType: 'Sales Invoice',
        date: formatDateIso(inv.createdAt || inv.dueDate, effectiveTimezone),
        customer: inv.clientName || 'Client',
        category: 'Sales Invoice',
        status: String(inv.status || 'draft').toLowerCase(),
        amount: cogsCentsToNumber(cogsToCents(inv.totalAmount)),
      })),
    ];
  } else if (reportType === 'purchase') {
    const [allPos, allSuppliers] = await Promise.all([
      db.select().from(purchaseOrders).where(eq(purchaseOrders.organizationId, organizationId)),
      db.select().from(suppliers).where(eq(suppliers.organizationId, organizationId)),
    ]);
    const supplierMap = new Map(allSuppliers.map((s) => [s.id, s]));
    const posInRange = allPos.filter((po) => isInRange(po.createdAt, range));
    const activePos = posInRange.filter(
      (po) => String(po.status || '').toLowerCase() !== 'cancelled'
    );
    const totalPoCents = activePos.reduce((acc, po) => acc + cogsToCents(po.totalAmount), 0);
    const receivedPos = activePos.filter(
      (po) => String(po.status || '').toLowerCase() === 'received'
    );
    const receivedCents = receivedPos.reduce((acc, po) => acc + cogsToCents(po.totalAmount), 0);

    kpis = [
      {
        key: 'totalPurchaseOrders',
        label: 'Active Purchase Orders',
        value: activePos.length,
        formattedValue: String(activePos.length),
        unit: 'count',
      },
      {
        key: 'totalProcurementSpend',
        label: 'Total Procurement Value',
        value: cogsCentsToNumber(totalPoCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalPoCents)),
        unit: 'currency',
      },
      {
        key: 'receivedPurchaseOrders',
        label: 'Received Orders',
        value: receivedPos.length,
        formattedValue: String(receivedPos.length),
        unit: 'count',
      },
      {
        key: 'receivedValue',
        label: 'Received Inventory Value',
        value: cogsCentsToNumber(receivedCents),
        formattedValue: formatMoney(cogsCentsToNumber(receivedCents)),
        unit: 'currency',
      },
    ];

    columns = [
      { key: 'reference', label: 'PO Number' },
      { key: 'date', label: 'Order Date' },
      { key: 'supplier', label: 'Supplier' },
      { key: 'status', label: 'Status' },
      { key: 'expectedDate', label: 'Expected Delivery' },
      { key: 'amount', label: 'Total Amount' },
    ];

    rawRows = posInRange.map((po) => {
      const sup = po.supplierId ? supplierMap.get(po.supplierId) : null;
      return {
        id: `po-${po.id}`,
        reference: po.poNumber || `PO-${po.id}`,
        date: formatDateIso(po.createdAt),
        supplier: po.supplierName || sup?.name || 'Supplier',
        category: 'Purchase Order',
        status: String(po.status || 'draft').toLowerCase(),
        expectedDate: formatDateIso(po.expectedDate),
        amount: cogsCentsToNumber(cogsToCents(po.totalAmount)),
      };
    });
  } else if (reportType === 'revenue_expense') {
    const [allInvoices, allPayments, allIncomes, allExpenses] = await Promise.all([
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
      db.select().from(payments).where(eq(payments.organizationId, organizationId)),
      db.select().from(incomes).where(eq(incomes.organizationId, organizationId)),
      db.select().from(expenses).where(eq(expenses.organizationId, organizationId)),
    ]);
    assertWithinQueryBudget();

    const paymentsByInvoice = new Map<number, number>();
    for (const p of allPayments) {
      if (!p.invoiceId) continue;
      paymentsByInvoice.set(
        p.invoiceId,
        (paymentsByInvoice.get(p.invoiceId) || 0) + cogsToCents(p.amount)
      );
    }

    const invoicesInRange = allInvoices.filter(
      (inv) =>
        isInRange(inv.createdAt || inv.dueDate, range) &&
        String(inv.status || '').toLowerCase() !== 'cancelled'
    );
    const incomesInRange = allIncomes.filter(
      (inc) =>
        isInRange(inc.incomeDate || inc.createdAt, range) &&
        String(inc.status || '').toLowerCase() !== 'reversed'
    );
    const expensesInRange = allExpenses.filter((exp) =>
      isInRange(exp.expenseDate || exp.incurredAt, range)
    );

    const collectedInvoiceRevenueCents = invoicesInRange.reduce((acc, inv) => {
      const invStatus = String(inv.status || '').toLowerCase();
      if (invStatus === 'draft') return acc;
      const totalCents = cogsToCents(inv.totalAmount);
      const ledgerPayCents = paymentsByInvoice.get(inv.id) || 0;
      const fallbackPaid = cogsToCents(inv.amountPaid);
      const collected = paymentsByInvoice.has(inv.id)
        ? invStatus === 'paid'
          ? Math.max(totalCents, ledgerPayCents)
          : Math.min(totalCents, ledgerPayCents)
        : invStatus === 'paid'
        ? Math.max(totalCents, fallbackPaid)
        : Math.min(totalCents, fallbackPaid);
      return acc + collected;
    }, 0);

    const directPaidIncomes = incomesInRange.filter(
      (inc) => String(inc.status || '').toLowerCase() === 'paid'
    );
    const directIncomeRevenueCents = directPaidIncomes.reduce(
      (acc, inc) => acc + cogsToCents(inc.amount),
      0
    );
    const collectedRevenueCents = collectedInvoiceRevenueCents + directIncomeRevenueCents;

    const recognizedExpenses = expensesInRange.filter((exp) =>
      (RECOGNIZED_EXPENSE_STATUSES as readonly string[]).includes(
        String(exp.status || '').toLowerCase()
      )
    );
    const totalExpenseCents = recognizedExpenses.reduce(
      (acc, exp) => acc + cogsToCents(exp.amount),
      0
    );
    const netOperatingCents = collectedRevenueCents - totalExpenseCents;

    kpis = [
      {
        key: 'collectedRevenue',
        label: 'Collected Revenue (Invoices & Incomes)',
        value: cogsCentsToNumber(collectedRevenueCents),
        formattedValue: formatMoney(cogsCentsToNumber(collectedRevenueCents)),
        unit: 'currency',
      },
      {
        key: 'approvedExpenses',
        label: 'Recognized Operating Expenses',
        value: cogsCentsToNumber(totalExpenseCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalExpenseCents)),
        unit: 'currency',
      },
      {
        key: 'netOperatingBalance',
        label: 'Net Revenue Less Expenses',
        value: cogsCentsToNumber(netOperatingCents),
        formattedValue: formatMoney(cogsCentsToNumber(netOperatingCents)),
        unit: 'currency',
      },
      {
        key: 'expenseRatio',
        label: 'Expense-to-Revenue Ratio',
        value:
          collectedRevenueCents > 0
            ? Number(((totalExpenseCents / collectedRevenueCents) * 100).toFixed(2))
            : null,
        formattedValue:
          collectedRevenueCents > 0
            ? `${((totalExpenseCents / collectedRevenueCents) * 100).toFixed(1)}%`
            : 'N/A',
        unit: 'percent',
      },
    ];

    columns = [
      { key: 'reference', label: 'Reference' },
      { key: 'date', label: 'Date' },
      { key: 'type', label: 'Entry Type' },
      { key: 'counterparty', label: 'Client / Vendor' },
      { key: 'category', label: 'Category' },
      { key: 'status', label: 'Status' },
      { key: 'amount', label: 'Amount' },
    ];

    rawRows = [
      ...invoicesInRange.map((inv) => ({
        id: `rev-${inv.id}`,
        reference: inv.invoiceNumber || `INV-${inv.id}`,
        date: formatDateIso(inv.createdAt || inv.dueDate, effectiveTimezone),
        type: 'Revenue',
        counterparty: inv.clientName || 'Client',
        category: 'Invoice Revenue',
        status: String(inv.status || 'draft').toLowerCase(),
        amount: cogsCentsToNumber(cogsToCents(inv.totalAmount)),
      })),
      ...incomesInRange.map((inc) => ({
        id: `inc-${inc.id}`,
        reference: inc.incomeNumber || `INC-${inc.id}`,
        date: formatDateIso(inc.incomeDate || inc.createdAt, effectiveTimezone),
        type: 'Direct Income',
        counterparty: inc.sourceName || 'Income Source',
        category: inc.category || 'Direct Income',
        status: String(inc.status || 'paid').toLowerCase(),
        amount: cogsCentsToNumber(cogsToCents(inc.amount)),
      })),
      ...expensesInRange.map((exp) => ({
        id: `exp-${exp.id}`,
        reference: `EXP-${exp.id}`,
        date: formatDateIso(exp.expenseDate || exp.incurredAt, effectiveTimezone),
        type: 'Expense',
        counterparty: exp.vendor || 'Vendor',
        category: exp.category || 'Operating Expense',
        status: String(exp.status || 'pending').toLowerCase(),
        amount: cogsCentsToNumber(cogsToCents(exp.amount)),
      })),
    ];
  } else if (reportType === 'profit_loss') {
    const [
      allInvoices,
      allInvoiceItems,
      allOrders,
      allOrderItems,
      allPayments,
      allIncomes,
      allProducts,
      allInventoryTx,
      allExpenses,
    ] = await Promise.all([
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
      db.select().from(invoiceItems).where(eq(invoiceItems.organizationId, organizationId)),
      db.select().from(orders).where(eq(orders.organizationId, organizationId)),
      db.select().from(orderItems).where(eq(orderItems.organizationId, organizationId)),
      db.select().from(payments).where(eq(payments.organizationId, organizationId)),
      db.select().from(incomes).where(eq(incomes.organizationId, organizationId)),
      db.select().from(products).where(eq(products.organizationId, organizationId)),
      db
        .select()
        .from(inventoryTransactions)
        .where(eq(inventoryTransactions.organizationId, organizationId)),
      db.select().from(expenses).where(eq(expenses.organizationId, organizationId)),
    ]);
    assertWithinQueryBudget();

    const productMap = new Map(allProducts.map((p) => [p.id, p]));
    const snapshotIndex = buildSalesCostSnapshotIndex(allInventoryTx);
    const salesLines = collectCanonicalPeriodSalesLines({
      allInvoices,
      allInvoiceItems,
      allOrders,
      allOrderItems,
      productMap,
      range,
      includeUninvoicedOrders: true,
    });
    const cogsAgg = aggregateCanonicalProductCogs({
      lines: salesLines,
      snapshotIndex,
      productMap,
    });

    const invoicesInRange = allInvoices.filter(
      (inv) =>
        isInRange(inv.createdAt || inv.dueDate, range) &&
        !['cancelled', 'draft'].includes(String(inv.status || '').toLowerCase())
    );
    const billedInvoiceRevenueCents = invoicesInRange.reduce((acc, inv) => {
      const subtotalMinusDiscount = Math.max(
        0,
        cogsToCents(inv.subtotalAmount) - cogsToCents(inv.discountAmount)
      );
      const totalCents = cogsToCents(inv.totalAmount);
      return acc + (subtotalMinusDiscount > 0 ? subtotalMinusDiscount : totalCents);
    }, 0);

    const incomesInRange = allIncomes.filter(
      (inc) =>
        isInRange(inc.incomeDate || inc.createdAt, range) &&
        String(inc.status || '').toLowerCase() !== 'reversed'
    );
    const directIncomeNetCents = incomesInRange.reduce(
      (acc, inc) => acc + Math.max(0, cogsToCents(inc.amount) - cogsToCents(inc.taxAmount)),
      0
    );

    // Deduplicated collected cash revenue (payments rows preferred over invoice fallback)
    const paymentsInRange = allPayments.filter((p) => isInRange(p.paidAt, range));
    const invoicesWithAnyPaymentRow = new Set(
      allPayments.filter((p) => p.invoiceId !== null).map((p) => p.invoiceId as number)
    );
    const collectedFromPaymentsCents = paymentsInRange.reduce(
      (acc, p) => acc + cogsToCents(p.amount),
      0
    );
    const collectedFromUnledInvoicesCents = invoicesInRange
      .filter((inv) => !invoicesWithAnyPaymentRow.has(inv.id))
      .reduce((acc, inv) => {
        const st = String(inv.status || '').toLowerCase();
        const totalCents = cogsToCents(inv.totalAmount);
        return acc + (st === 'paid' ? totalCents : Math.min(totalCents, cogsToCents(inv.amountPaid)));
      }, 0);
    const collectedDirectIncomesCents = incomesInRange
      .filter((inc) => String(inc.status || '').toLowerCase() === 'paid')
      .reduce((acc, inc) => acc + cogsToCents(inc.amount), 0);
    const collectedRevenueCents =
      collectedFromPaymentsCents + collectedFromUnledInvoicesCents + collectedDirectIncomesCents;

    const recognizedExpenses = allExpenses.filter(
      (exp) =>
        isInRange(exp.expenseDate || exp.incurredAt, range) &&
        (RECOGNIZED_EXPENSE_STATUSES as readonly string[]).includes(
          String(exp.status || '').toLowerCase()
        )
    );
    const operatingExpensesCents = recognizedExpenses.reduce((acc, exp) => {
      const grossCents = cogsToCents(exp.amount);
      const taxCents = cogsToCents(exp.taxAmount);
      return acc + Math.max(0, grossCents - taxCents);
    }, 0);

    const operatingInvoicePlusIncomeCents = billedInvoiceRevenueCents + directIncomeNetCents;
    const totalRevenueForPnlCents =
      operatingInvoicePlusIncomeCents > 0
        ? operatingInvoicePlusIncomeCents
        : cogsAgg.totalProductRevenueCents;
    const cogsKnownOrComplete = !cogsAgg.summary.hasUnavailableCosts;
    const cogsCents =
      cogsAgg.summary.totalSoldUnits === 0
        ? 0
        : cogsKnownOrComplete
        ? cogsAgg.totalCogsCents
        : null;

    const grossProfitCents =
      cogsCents !== null ? totalRevenueForPnlCents - cogsCents : null;
    const netProfitCents =
      grossProfitCents !== null ? grossProfitCents - operatingExpensesCents : null;

    if (cogsAgg.summary.disclosure) {
      dataQualityDisclosures.push(cogsAgg.summary.disclosure);
    }

    kpis = [
      {
        key: 'totalRevenue',
        label: 'Total Operating Revenue',
        value: cogsCentsToNumber(totalRevenueForPnlCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalRevenueForPnlCents)),
        unit: 'currency',
      },
      {
        key: 'totalCogs',
        label: 'Cost of Goods Sold (COGS)',
        value: cogsCents !== null ? cogsCentsToNumber(cogsCents) : null,
        formattedValue:
          cogsCents !== null ? formatMoney(cogsCentsToNumber(cogsCents)) : 'Unavailable (Missing Cost Basis)',
        unit: 'currency',
        badge: cogsAgg.summary.costBasis,
      },
      {
        key: 'grossProfit',
        label: 'Gross Profit',
        value: grossProfitCents !== null ? cogsCentsToNumber(grossProfitCents) : null,
        formattedValue:
          grossProfitCents !== null
            ? formatMoney(cogsCentsToNumber(grossProfitCents))
            : 'Unavailable',
        unit: 'currency',
      },
      {
        key: 'netProfit',
        label: 'Net Profit (After OpEx)',
        value: netProfitCents !== null ? cogsCentsToNumber(netProfitCents) : null,
        formattedValue:
          netProfitCents !== null
            ? formatMoney(cogsCentsToNumber(netProfitCents))
            : 'Unavailable',
        unit: 'currency',
      },
    ];

    columns = [
      { key: 'lineItem', label: 'P&L Line Item' },
      { key: 'category', label: 'Section' },
      { key: 'costBasis', label: 'Cost / Data Basis' },
      { key: 'status', label: 'Completeness' },
      { key: 'amount', label: 'Amount' },
      { key: 'notes', label: 'Disclosure / Notes' },
    ];

    rawRows = [
      {
        id: 'pnl-billed-rev',
        lineItem: 'Total Operating Revenue (Billed Invoices & Direct Incomes)',
        category: 'Revenue',
        costBasis: 'accrual_invoiced',
        status: 'complete',
        date: range.endDate,
        amount: cogsCentsToNumber(totalRevenueForPnlCents),
        notes: `${invoicesInRange.length} active invoice(s), ${incomesInRange.length} direct income(s) in period`,
      },
      {
        id: 'pnl-collected-rev',
        lineItem: 'Collected Cash Revenue (Deduplicated Payments & Direct Incomes)',
        category: 'Revenue',
        costBasis: 'cash_collected',
        status: 'complete',
        date: range.endDate,
        amount: cogsCentsToNumber(collectedRevenueCents),
        notes: 'Deduplicated settled payments and paid direct income collections',
      },
      {
        id: 'pnl-cogs',
        lineItem: 'Cost of Goods Sold (COGS)',
        category: 'COGS',
        costBasis: cogsAgg.summary.costBasis,
        status: cogsKnownOrComplete ? 'complete' : 'incomplete_cost_basis',
        date: range.endDate,
        amount: cogsCents !== null ? cogsCentsToNumber(cogsCents) : null,
        notes: `Historical units: ${cogsAgg.summary.historicalUnits}, Estimated units: ${cogsAgg.summary.estimatedUnits}, Unavailable units: ${cogsAgg.summary.unavailableUnits}`,
      },
      {
        id: 'pnl-gross-profit',
        lineItem: 'Gross Profit',
        category: 'Profitability',
        costBasis: cogsAgg.summary.costBasis,
        status: grossProfitCents !== null ? 'complete' : 'incomplete_cost_basis',
        date: range.endDate,
        amount: grossProfitCents !== null ? cogsCentsToNumber(grossProfitCents) : null,
        notes:
          grossProfitCents !== null
            ? 'Operating revenue minus verified COGS'
            : 'Withheld because one or more sold items lack historical or current purchase cost',
      },
      {
        id: 'pnl-opex',
        lineItem: 'Recognized Operating Expenses (OpEx)',
        category: 'Operating Expenses',
        costBasis: 'recognized_expenses',
        status: 'complete',
        date: range.endDate,
        amount: cogsCentsToNumber(operatingExpensesCents),
        notes: `${recognizedExpenses.length} recognized expense record(s) (approved/paid/reimbursed)`,
      },
      {
        id: 'pnl-net-profit',
        lineItem: 'Net Operating Profit / (Loss)',
        category: 'Profitability',
        costBasis: cogsAgg.summary.costBasis,
        status: netProfitCents !== null ? 'complete' : 'incomplete_cost_basis',
        date: range.endDate,
        amount: netProfitCents !== null ? cogsCentsToNumber(netProfitCents) : null,
        notes:
          netProfitCents !== null
            ? 'Gross profit minus recognized operating expenses'
            : 'Net profit requires complete COGS data across all sold units',
      },
    ];
  } else if (reportType === 'cash_flow') {
    const [allInvoices, allPayments, allIncomes, allExpenses] = await Promise.all([
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
      db.select().from(payments).where(eq(payments.organizationId, organizationId)),
      db.select().from(incomes).where(eq(incomes.organizationId, organizationId)),
      db.select().from(expenses).where(eq(expenses.organizationId, organizationId)),
    ]);
    assertWithinQueryBudget();

    const invoiceMap = new Map(allInvoices.map((inv) => [inv.id, inv]));
    const invoicesWithAnyPaymentRow = new Set(
      allPayments.filter((p) => p.invoiceId !== null).map((p) => p.invoiceId as number)
    );

    const paymentsInRange = allPayments.filter((p) =>
      isInRange(p.paidAt, range)
    );

    // Strictly deduplicate: invoices that have explicit payment rows in `payments` are NOT added again from `invoices`
    const paidInvoicesWithoutPaymentRows = allInvoices.filter((inv) => {
      if (invoicesWithAnyPaymentRow.has(inv.id)) return false;
      if (!isInRange(inv.createdAt || inv.dueDate, range)) return false;
      const st = String(inv.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'draft') return false;
      return st === 'paid' || cogsToCents(inv.amountPaid) > 0;
    });

    const paidDirectIncomesInRange = allIncomes.filter(
      (inc) =>
        isInRange(inc.incomeDate || inc.createdAt, range) &&
        String(inc.status || '').toLowerCase() === 'paid'
    );

    const recognizedExpensesInRange = allExpenses.filter(
      (exp) =>
        isInRange(exp.expenseDate || exp.incurredAt, range) &&
        (RECOGNIZED_EXPENSE_STATUSES as readonly string[]).includes(
          String(exp.status || '').toLowerCase()
        )
    );

    const inflowFromPaymentsCents = paymentsInRange.reduce(
      (acc, p) => acc + cogsToCents(p.amount),
      0
    );
    const inflowFromUnledgeredInvoicesCents = paidInvoicesWithoutPaymentRows.reduce((acc, inv) => {
      const st = String(inv.status || '').toLowerCase();
      const totalCents = cogsToCents(inv.totalAmount);
      const amtPaidCents = cogsToCents(inv.amountPaid);
      return acc + (st === 'paid' ? Math.max(totalCents, amtPaidCents) : Math.min(totalCents, amtPaidCents));
    }, 0);
    const inflowFromDirectIncomesCents = paidDirectIncomesInRange.reduce(
      (acc, inc) => acc + cogsToCents(inc.amount),
      0
    );

    const totalInflowCents =
      inflowFromPaymentsCents + inflowFromUnledgeredInvoicesCents + inflowFromDirectIncomesCents;
    const totalOutflowCents = recognizedExpensesInRange.reduce(
      (acc, exp) => acc + cogsToCents(exp.amount),
      0
    );
    const netCashFlowCents = totalInflowCents - totalOutflowCents;

    const movementCount =
      paymentsInRange.length +
      paidInvoicesWithoutPaymentRows.length +
      paidDirectIncomesInRange.length +
      recognizedExpensesInRange.length;

    kpis = [
      {
        key: 'cashInflows',
        label: 'Total Cash Inflows',
        value: cogsCentsToNumber(totalInflowCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalInflowCents)),
        unit: 'currency',
      },
      {
        key: 'cashOutflows',
        label: 'Total Cash Outflows',
        value: cogsCentsToNumber(totalOutflowCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalOutflowCents)),
        unit: 'currency',
      },
      {
        key: 'netCashFlow',
        label: 'Net Cash Flow',
        value: cogsCentsToNumber(netCashFlowCents),
        formattedValue: formatMoney(cogsCentsToNumber(netCashFlowCents)),
        unit: 'currency',
      },
      {
        key: 'transactionCount',
        label: 'Cash Movements',
        value: movementCount,
        formattedValue: String(movementCount),
        unit: 'count',
      },
    ];

    columns = [
      { key: 'reference', label: 'Reference' },
      { key: 'date', label: 'Date' },
      { key: 'direction', label: 'Direction' },
      { key: 'counterparty', label: 'Counterparty' },
      { key: 'method', label: 'Method / Category' },
      { key: 'status', label: 'Status' },
      { key: 'amount', label: 'Amount' },
    ];

    rawRows = [
      ...paymentsInRange.map((p) => {
        const inv = p.invoiceId ? invoiceMap.get(p.invoiceId) : null;
        return {
          id: `pay-${p.id}`,
          reference: p.referenceNumber || `PAY-${p.id}`,
          date: formatDateIso(p.paidAt, effectiveTimezone),
          direction: 'Inflow',
          counterparty: inv?.clientName || 'Customer Payment',
          method: p.method || 'Payment',
          category: 'Inflow',
          status: 'settled',
          amount: cogsCentsToNumber(cogsToCents(p.amount)),
        };
      }),
      ...paidInvoicesWithoutPaymentRows.map((inv) => {
        const st = String(inv.status || '').toLowerCase();
        const totalCents = cogsToCents(inv.totalAmount);
        const amtPaidCents = cogsToCents(inv.amountPaid);
        const valCents =
          st === 'paid' ? Math.max(totalCents, amtPaidCents) : Math.min(totalCents, amtPaidCents);
        return {
          id: `inv-paid-${inv.id}`,
          reference: inv.invoiceNumber || `INV-${inv.id}`,
          date: formatDateIso(inv.createdAt || inv.dueDate, effectiveTimezone),
          direction: 'Inflow',
          counterparty: inv.clientName || 'Client',
          method: 'Paid Invoice',
          category: 'Inflow',
          status: st,
          amount: cogsCentsToNumber(valCents),
        };
      }),
      ...paidDirectIncomesInRange.map((inc) => ({
        id: `inc-in-${inc.id}`,
        reference: inc.incomeNumber || `INC-${inc.id}`,
        date: formatDateIso(inc.incomeDate || inc.createdAt, effectiveTimezone),
        direction: 'Inflow',
        counterparty: inc.sourceName || 'Direct Income',
        method: inc.paymentMethod || inc.category || 'Direct Income',
        category: 'Inflow',
        status: 'paid',
        amount: cogsCentsToNumber(cogsToCents(inc.amount)),
      })),
      ...recognizedExpensesInRange.map((exp) => ({
        id: `exp-out-${exp.id}`,
        reference: `EXP-${exp.id}`,
        date: formatDateIso(exp.expenseDate || exp.incurredAt, effectiveTimezone),
        direction: 'Outflow',
        counterparty: exp.vendor || 'Vendor',
        method: exp.category || 'Expense',
        category: 'Outflow',
        status: String(exp.status || 'approved').toLowerCase(),
        amount: cogsCentsToNumber(cogsToCents(exp.amount)),
      })),
    ];
  } else if (reportType === 'inventory_valuation') {
    const [allProducts, allTx] = await Promise.all([
      db.select().from(products).where(eq(products.organizationId, organizationId)),
      db
        .select()
        .from(inventoryTransactions)
        .where(eq(inventoryTransactions.organizationId, organizationId)),
    ]);
    assertWithinQueryBudget();

    const txInRange = allTx.filter((tx) => isInRange(tx.createdAt, range));
    const movementByProduct = new Map<number, { inQty: number; outQty: number }>();
    for (const tx of txInRange) {
      const entry = movementByProduct.get(tx.productId) || { inQty: 0, outQty: 0 };
      if (tx.type === 'in') entry.inQty += Number(tx.quantity || 0);
      if (tx.type === 'out') entry.outQty += Number(tx.quantity || 0);
      movementByProduct.set(tx.productId, entry);
    }

    let totalUnitsOnHand = 0;
    let totalKnownValuationCents = 0;
    let uncostedSkusWithStock = 0;
    let lowStockCount = 0;

    rawRows = allProducts.map((p) => {
      const stockQty = Number(p.stockQuantity ?? 0);
      const reorderLevel = Number(p.reorderLevel ?? 10);
      const purchaseCents = cogsToCents(p.purchasePrice);
      const retailCents = cogsToCents(p.unitPrice);
      const hasKnownCost = purchaseCents > 0;
      const stockValueCents =
        stockQty <= 0 ? 0 : hasKnownCost ? stockQty * purchaseCents : null;

      if (stockQty > 0) {
        totalUnitsOnHand += stockQty;
        if (stockValueCents !== null) {
          totalKnownValuationCents += stockValueCents;
        } else {
          uncostedSkusWithStock += 1;
        }
      }
      const isOut = stockQty <= 0;
      const isLow = !isOut && stockQty <= reorderLevel;
      if (isOut || isLow) lowStockCount += 1;
      const mv = movementByProduct.get(p.id) || { inQty: 0, outQty: 0 };

      return {
        id: `prod-${p.id}`,
        sku: p.sku || `SKU-${p.id}`,
        productName: p.name,
        category: p.category || 'General',
        date: formatDateIso(p.createdAt, effectiveTimezone),
        stockQuantity: stockQty,
        stockInPeriod: mv.inQty,
        stockOutPeriod: mv.outQty,
        unitCost: hasKnownCost ? cogsCentsToNumber(purchaseCents) : null,
        retailPrice: cogsCentsToNumber(retailCents),
        stockValue: stockValueCents !== null ? cogsCentsToNumber(stockValueCents) : null,
        amount: stockValueCents !== null ? cogsCentsToNumber(stockValueCents) : null,
        status: isOut ? 'out_of_stock' : isLow ? 'low_stock' : 'in_stock',
      };
    });

    if (uncostedSkusWithStock > 0) {
      dataQualityDisclosures.push(
        `${uncostedSkusWithStock} active product(s) with positive on-hand stock lack a purchasePrice; their valuation is reported as Unavailable rather than fabricated as zero.`
      );
    }

    kpis = [
      {
        key: 'totalSkus',
        label: 'Total Catalog SKUs',
        value: allProducts.length,
        formattedValue: String(allProducts.length),
        unit: 'count',
      },
      {
        key: 'totalUnitsOnHand',
        label: 'Total Units On Hand',
        value: totalUnitsOnHand,
        formattedValue: String(totalUnitsOnHand),
        unit: 'count',
      },
      {
        key: 'knownStockValuation',
        label: 'Known Inventory Cost Value',
        value: cogsCentsToNumber(totalKnownValuationCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalKnownValuationCents)),
        unit: 'currency',
        badge: uncostedSkusWithStock > 0 ? `${uncostedSkusWithStock} uncosted` : 'complete',
      },
      {
        key: 'lowOrOutOfStock',
        label: 'Low / Out-of-Stock SKUs',
        value: lowStockCount,
        formattedValue: String(lowStockCount),
        unit: 'count',
      },
    ];

    columns = [
      { key: 'sku', label: 'SKU' },
      { key: 'productName', label: 'Product Name' },
      { key: 'category', label: 'Category' },
      { key: 'stockQuantity', label: 'On-Hand Qty' },
      { key: 'stockInPeriod', label: 'Stock In' },
      { key: 'stockOutPeriod', label: 'Stock Out' },
      { key: 'unitCost', label: 'Unit Cost' },
      { key: 'stockValue', label: 'Valuation' },
      { key: 'status', label: 'Stock Status' },
    ];
  } else if (reportType === 'customers') {
    const [allCustomers, allInvoices] = await Promise.all([
      db.select().from(customers).where(eq(customers.organizationId, organizationId)),
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
    ]);

    const invoicesInRange = allInvoices.filter(
      (inv) =>
        isInRange(inv.createdAt || inv.dueDate, range) &&
        !['cancelled', 'draft'].includes(String(inv.status || '').toLowerCase())
    );

    let totalBilledCents = 0;
    let totalPaidCents = 0;
    let totalOutstandingCents = 0;

    rawRows = allCustomers.map((c) => {
      const custInvoices = invoicesInRange.filter(
        (inv) =>
          inv.customerId === c.id ||
          (inv.clientName &&
            c.name &&
            inv.clientName.trim().toLowerCase() === c.name.trim().toLowerCase())
      );
      const billedCents = custInvoices.reduce(
        (acc, inv) => acc + cogsToCents(inv.totalAmount),
        0
      );
      const paidCents = custInvoices
        .filter((inv) => String(inv.status || '').toLowerCase() === 'paid')
        .reduce((acc, inv) => acc + cogsToCents(inv.totalAmount), 0);
      const outstandingCents = Math.max(0, billedCents - paidCents);

      totalBilledCents += billedCents;
      totalPaidCents += paidCents;
      totalOutstandingCents += outstandingCents;

      return {
        id: `cust-${c.id}`,
        customerName: c.name,
        company: c.company || '—',
        email: c.email || '—',
        category: c.company || 'Customer',
        date: formatDateIso(c.createdAt),
        status: String(c.status || 'active').toLowerCase(),
        invoiceCount: custInvoices.length,
        billedAmount: cogsCentsToNumber(billedCents),
        paidAmount: cogsCentsToNumber(paidCents),
        outstandingAmount: cogsCentsToNumber(outstandingCents),
        lifetimeValue: cogsCentsToNumber(cogsToCents(c.lifetimeValue)),
        amount: cogsCentsToNumber(billedCents),
      };
    });

    kpis = [
      {
        key: 'totalCustomers',
        label: 'Total Customers',
        value: allCustomers.length,
        formattedValue: String(allCustomers.length),
        unit: 'count',
      },
      {
        key: 'customerBilledRevenue',
        label: 'Period Billed Revenue',
        value: cogsCentsToNumber(totalBilledCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalBilledCents)),
        unit: 'currency',
      },
      {
        key: 'customerCollectedRevenue',
        label: 'Period Collected Revenue',
        value: cogsCentsToNumber(totalPaidCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalPaidCents)),
        unit: 'currency',
      },
      {
        key: 'customerOutstandingAr',
        label: 'Outstanding Receivables',
        value: cogsCentsToNumber(totalOutstandingCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalOutstandingCents)),
        unit: 'currency',
      },
    ];

    columns = [
      { key: 'customerName', label: 'Customer' },
      { key: 'company', label: 'Company' },
      { key: 'status', label: 'Status' },
      { key: 'invoiceCount', label: 'Invoices' },
      { key: 'billedAmount', label: 'Billed' },
      { key: 'paidAmount', label: 'Paid' },
      { key: 'outstandingAmount', label: 'Outstanding' },
    ];
  } else if (reportType === 'suppliers') {
    const [allSuppliers, allPos] = await Promise.all([
      db.select().from(suppliers).where(eq(suppliers.organizationId, organizationId)),
      db.select().from(purchaseOrders).where(eq(purchaseOrders.organizationId, organizationId)),
    ]);

    const posInRange = allPos.filter(
      (po) =>
        isInRange(po.createdAt, range) &&
        String(po.status || '').toLowerCase() !== 'cancelled'
    );

    let totalProcurementCents = 0;

    rawRows = allSuppliers.map((s) => {
      const supPos = posInRange.filter(
        (po) =>
          po.supplierId === s.id ||
          (po.supplierName &&
            s.name &&
            po.supplierName.trim().toLowerCase() === s.name.trim().toLowerCase())
      );
      const spendCents = supPos.reduce((acc, po) => acc + cogsToCents(po.totalAmount), 0);
      const receivedCount = supPos.filter(
        (po) => String(po.status || '').toLowerCase() === 'received'
      ).length;
      totalProcurementCents += spendCents;

      return {
        id: `sup-${s.id}`,
        supplierName: s.name,
        contactPerson: s.contactPerson || '—',
        category: s.company || 'Vendor',
        date: formatDateIso(s.createdAt),
        status: String(s.status || 'active').toLowerCase(),
        poCount: supPos.length,
        receivedCount,
        totalSpend: cogsCentsToNumber(spendCents),
        rating: 5,
        amount: cogsCentsToNumber(spendCents),
      };
    });

    kpis = [
      {
        key: 'totalSuppliers',
        label: 'Total Suppliers',
        value: allSuppliers.length,
        formattedValue: String(allSuppliers.length),
        unit: 'count',
      },
      {
        key: 'activeSuppliers',
        label: 'Active Suppliers',
        value: allSuppliers.filter((s) => String(s.status || '').toLowerCase() === 'active')
          .length,
        formattedValue: String(
          allSuppliers.filter((s) => String(s.status || '').toLowerCase() === 'active').length
        ),
        unit: 'count',
      },
      {
        key: 'totalProcurementSpend',
        label: 'Period Supplier Spend',
        value: cogsCentsToNumber(totalProcurementCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalProcurementCents)),
        unit: 'currency',
      },
      {
        key: 'purchaseOrderCount',
        label: 'Purchase Orders Placed',
        value: posInRange.length,
        formattedValue: String(posInRange.length),
        unit: 'count',
      },
    ];

    columns = [
      { key: 'supplierName', label: 'Supplier Name' },
      { key: 'contactPerson', label: 'Contact Person' },
      { key: 'status', label: 'Status' },
      { key: 'poCount', label: 'PO Count' },
      { key: 'receivedCount', label: 'Received POs' },
      { key: 'totalSpend', label: 'Total Spend' },
      { key: 'rating', label: 'Rating' },
    ];
  } else if (reportType === 'employees_attendance') {
    // Note: Intentionally excludes raw employee salary to prevent sensitive compensation leakage in standard & scheduled reports
    const [allEmployees, allDepartments, allAttendance] = await Promise.all([
      db
        .select({
          id: employees.id,
          employeeCode: employees.employeeCode,
          fullName: employees.fullName,
          email: employees.email,
          departmentId: employees.departmentId,
          designation: employees.designation,
          status: employees.status,
          joiningDate: employees.joiningDate,
          createdAt: employees.createdAt,
        })
        .from(employees)
        .where(eq(employees.organizationId, organizationId)),
      db.select().from(departments).where(eq(departments.organizationId, organizationId)),
      db.select().from(attendance).where(eq(attendance.organizationId, organizationId)),
    ]);

    const deptMap = new Map(allDepartments.map((d) => [d.id, d.name]));
    const attInRange = allAttendance.filter((a) => isInRange(a.date || a.createdAt, range));

    let totalPresentLogs = 0;
    let totalLateLogs = 0;
    let totalAbsentLogs = 0;
    let totalHoursWorked = 0;

    rawRows = allEmployees.map((emp) => {
      const empAtt = attInRange.filter((a) => a.employeeId === emp.id);
      const presentDays = empAtt.filter((a) =>
        ['present', 'late', 'half-day', 'half_day', 'remote'].includes(
          String(a.status || '').toLowerCase()
        )
      ).length;
      const lateDays = empAtt.filter(
        (a) => String(a.status || '').toLowerCase() === 'late' || Number(a.lateMinutes || 0) > 0
      ).length;
      const absentDays = empAtt.filter(
        (a) => String(a.status || '').toLowerCase() === 'absent'
      ).length;
      const hoursWorked = Number(
        empAtt
          .reduce((acc, a) => acc + Number(a.totalWorkingMinutes || 0) / 60, 0)
          .toFixed(2)
      );

      totalPresentLogs += presentDays;
      totalLateLogs += lateDays;
      totalAbsentLogs += absentDays;
      totalHoursWorked += hoursWorked;

      const deptName = (emp.departmentId && deptMap.get(emp.departmentId)) || 'Unassigned';
      const fullName = emp.fullName || emp.email || `EMP-${emp.id}`;

      return {
        id: `emp-${emp.id}`,
        employeeCode: emp.employeeCode || `EMP-${emp.id}`,
        employeeName: fullName,
        department: deptName,
        category: deptName,
        designation: emp.designation || 'Staff',
        date: formatDateIso(emp.joiningDate || emp.createdAt),
        status: String(emp.status || 'active').toLowerCase(),
        presentDays,
        lateDays,
        absentDays,
        hoursWorked,
        amount: hoursWorked,
      };
    });

    const totalAttendanceRecords = attInRange.length;
    const attendanceRate =
      totalAttendanceRecords > 0
        ? Number(((totalPresentLogs / totalAttendanceRecords) * 100).toFixed(1))
        : null;

    kpis = [
      {
        key: 'totalEmployees',
        label: 'Total Employees',
        value: allEmployees.length,
        formattedValue: String(allEmployees.length),
        unit: 'count',
      },
      {
        key: 'presentLogs',
        label: 'Present Attendance Logs',
        value: totalPresentLogs,
        formattedValue: String(totalPresentLogs),
        unit: 'count',
      },
      {
        key: 'attendanceRate',
        label: 'Period Attendance Rate',
        value: attendanceRate,
        formattedValue: attendanceRate !== null ? `${attendanceRate}%` : 'N/A',
        unit: 'percent',
      },
      {
        key: 'totalHoursWorked',
        label: 'Total Hours Logged',
        value: Number(totalHoursWorked.toFixed(2)),
        formattedValue: `${totalHoursWorked.toFixed(1)} hrs`,
        unit: 'text',
      },
    ];

    columns = [
      { key: 'employeeCode', label: 'Employee Code' },
      { key: 'employeeName', label: 'Employee Name' },
      { key: 'department', label: 'Department' },
      { key: 'designation', label: 'Designation' },
      { key: 'status', label: 'Status' },
      { key: 'presentDays', label: 'Present Days' },
      { key: 'lateDays', label: 'Late Days' },
      { key: 'absentDays', label: 'Absent Days' },
      { key: 'hoursWorked', label: 'Hours Worked' },
    ];
  } else if (reportType === 'leave') {
    const [allLeaves, allEmployees] = await Promise.all([
      db
        .select()
        .from(leaveApplications)
        .where(eq(leaveApplications.organizationId, organizationId)),
      db
        .select({
          id: employees.id,
          fullName: employees.fullName,
          email: employees.email,
        })
        .from(employees)
        .where(eq(employees.organizationId, organizationId)),
    ]);

    const empMap = new Map(
      allEmployees.map((e) => [e.id, e.fullName || e.email || `Employee #${e.id}`])
    );
    const leavesInRange = allLeaves.filter((l) =>
      isInRange(l.startDate || l.appliedAt, range)
    );
    const approvedLeaves = leavesInRange.filter(
      (l) => String(l.status || '').toLowerCase() === 'approved'
    );
    const pendingLeaves = leavesInRange.filter(
      (l) => String(l.status || '').toLowerCase() === 'pending'
    );
    const totalApprovedDays = approvedLeaves.reduce(
      (acc, l) => acc + Number(l.totalDays || 0),
      0
    );

    kpis = [
      {
        key: 'totalLeaveRequests',
        label: 'Total Leave Requests',
        value: leavesInRange.length,
        formattedValue: String(leavesInRange.length),
        unit: 'count',
      },
      {
        key: 'approvedLeaveRequests',
        label: 'Approved Leaves',
        value: approvedLeaves.length,
        formattedValue: String(approvedLeaves.length),
        unit: 'count',
      },
      {
        key: 'pendingLeaveRequests',
        label: 'Pending Approval',
        value: pendingLeaves.length,
        formattedValue: String(pendingLeaves.length),
        unit: 'count',
      },
      {
        key: 'totalApprovedDays',
        label: 'Approved Leave Days',
        value: totalApprovedDays,
        formattedValue: `${totalApprovedDays} days`,
        unit: 'count',
      },
    ];

    columns = [
      { key: 'employeeName', label: 'Employee' },
      { key: 'leaveType', label: 'Leave Type' },
      { key: 'startDate', label: 'Start Date' },
      { key: 'endDate', label: 'End Date' },
      { key: 'daysCount', label: 'Days' },
      { key: 'status', label: 'Status' },
    ];

    rawRows = leavesInRange.map((l) => ({
      id: `leave-${l.id}`,
      employeeName: empMap.get(l.employeeId) || `Employee #${l.employeeId}`,
      leaveType: `Type #${l.leaveTypeId}`,
      category: `Type #${l.leaveTypeId}`,
      startDate: formatDateIso(l.startDate),
      endDate: formatDateIso(l.endDate),
      date: formatDateIso(l.startDate || l.appliedAt),
      daysCount: Number(l.totalDays || 1),
      status: String(l.status || 'pending').toLowerCase(),
      amount: Number(l.totalDays || 1),
    }));
  } else if (reportType === 'invoices_payments') {
    const [allInvoices, allPayments] = await Promise.all([
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
      db.select().from(payments).where(eq(payments.organizationId, organizationId)),
    ]);

    const paymentsByInvoice = new Map<number, number>();
    for (const p of allPayments) {
      if (!p.invoiceId) continue;
      paymentsByInvoice.set(
        p.invoiceId,
        (paymentsByInvoice.get(p.invoiceId) || 0) + cogsToCents(p.amount)
      );
    }

    const invoicesInRange = allInvoices.filter((inv) =>
      isInRange(inv.createdAt || inv.dueDate, range)
    );

    let totalBilledCents = 0;
    let totalCollectedCents = 0;
    let totalOverdueCents = 0;

    rawRows = invoicesInRange.map((inv) => {
      const status = String(inv.status || 'draft').toLowerCase();
      const totalCents = cogsToCents(inv.totalAmount);
      const recordedPayCents = paymentsByInvoice.get(inv.id) || 0;
      const fallbackAmountPaid = cogsToCents(inv.amountPaid);
      const paidCents = paymentsByInvoice.has(inv.id)
        ? status === 'paid'
          ? Math.max(totalCents, recordedPayCents)
          : Math.min(totalCents, recordedPayCents)
        : status === 'paid'
        ? Math.max(totalCents, fallbackAmountPaid)
        : Math.min(totalCents, fallbackAmountPaid);
      const balanceCents = status === 'cancelled' ? 0 : Math.max(0, totalCents - paidCents);

      if (status !== 'cancelled' && status !== 'draft') {
        totalBilledCents += totalCents;
        totalCollectedCents += paidCents;
        if (status === 'overdue') {
          totalOverdueCents += balanceCents;
        }
      }

      return {
        id: `inv-pay-${inv.id}`,
        invoiceNumber: inv.invoiceNumber || `INV-${inv.id}`,
        clientName: inv.clientName || 'Client',
        category: status,
        issueDate: formatDateIso(inv.createdAt),
        dueDate: formatDateIso(inv.dueDate),
        date: formatDateIso(inv.createdAt || inv.dueDate),
        status,
        totalAmount: cogsCentsToNumber(totalCents),
        paidAmount: cogsCentsToNumber(paidCents),
        balanceDue: cogsCentsToNumber(balanceCents),
        amount: cogsCentsToNumber(totalCents),
      };
    });

    kpis = [
      {
        key: 'invoiceCount',
        label: 'Invoices in Period',
        value: invoicesInRange.length,
        formattedValue: String(invoicesInRange.length),
        unit: 'count',
      },
      {
        key: 'totalBilled',
        label: 'Total Billed Amount',
        value: cogsCentsToNumber(totalBilledCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalBilledCents)),
        unit: 'currency',
      },
      {
        key: 'totalCollected',
        label: 'Total Collected Payments',
        value: cogsCentsToNumber(totalCollectedCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalCollectedCents)),
        unit: 'currency',
      },
      {
        key: 'overdueBalance',
        label: 'Overdue Balance Due',
        value: cogsCentsToNumber(totalOverdueCents),
        formattedValue: formatMoney(cogsCentsToNumber(totalOverdueCents)),
        unit: 'currency',
      },
    ];

    columns = [
      { key: 'invoiceNumber', label: 'Invoice #' },
      { key: 'clientName', label: 'Client' },
      { key: 'issueDate', label: 'Issue Date' },
      { key: 'dueDate', label: 'Due Date' },
      { key: 'status', label: 'Status' },
      { key: 'totalAmount', label: 'Total Amount' },
      { key: 'paidAmount', label: 'Paid Amount' },
      { key: 'balanceDue', label: 'Balance Due' },
    ];
  } else if (reportType === 'quotation_conversion') {
    const allQuotations = await db
      .select()
      .from(quotations)
      .where(eq(quotations.organizationId, organizationId));

    const quotesInRange = allQuotations.filter((q) =>
      isInRange(q.createdAt || q.validUntil, range)
    );
    const acceptedQuotes = quotesInRange.filter((q) =>
      ['accepted', 'converted', 'approved'].includes(String(q.status || '').toLowerCase())
    );
    const totalPipelineCents = quotesInRange.reduce(
      (acc, q) => acc + cogsToCents(q.totalAmount),
      0
    );
    const convertedValueCents = acceptedQuotes.reduce(
      (acc, q) => acc + cogsToCents(q.totalAmount),
      0
    );
    const conversionRate =
      quotesInRange.length > 0
        ? Number(((acceptedQuotes.length / quotesInRange.length) * 100).toFixed(1))
        : null;

    kpis = [
      {
        key: 'totalQuotations',
        label: 'Quotations Issued',
        value: quotesInRange.length,
        formattedValue: String(quotesInRange.length),
        unit: 'count',
      },
      {
        key: 'acceptedQuotations',
        label: 'Accepted / Converted',
        value: acceptedQuotes.length,
        formattedValue: String(acceptedQuotes.length),
        unit: 'count',
      },
      {
        key: 'conversionRate',
        label: 'Quotation Conversion Rate',
        value: conversionRate,
        formattedValue: conversionRate !== null ? `${conversionRate}%` : 'N/A',
        unit: 'percent',
      },
      {
        key: 'convertedRevenue',
        label: 'Converted Quotation Value',
        value: cogsCentsToNumber(convertedValueCents),
        formattedValue: formatMoney(cogsCentsToNumber(convertedValueCents)),
        unit: 'currency',
        badge: `Pipeline: ${formatMoney(cogsCentsToNumber(totalPipelineCents))}`,
      },
    ];

    columns = [
      { key: 'quotationNumber', label: 'Quotation #' },
      { key: 'clientName', label: 'Client' },
      { key: 'issueDate', label: 'Issue Date' },
      { key: 'validUntil', label: 'Valid Until' },
      { key: 'status', label: 'Status' },
      { key: 'totalAmount', label: 'Amount' },
    ];

    rawRows = quotesInRange.map((q) => ({
      id: `quo-${q.id}`,
      quotationNumber: q.quotationNumber || `QUO-${q.id}`,
      clientName: q.clientName || 'Prospect',
      category: String(q.status || 'draft').toLowerCase(),
      issueDate: formatDateIso(q.createdAt),
      validUntil: formatDateIso(q.validUntil),
      date: formatDateIso(q.createdAt || q.validUntil),
      status: String(q.status || 'draft').toLowerCase(),
      totalAmount: cogsCentsToNumber(cogsToCents(q.totalAmount)),
      amount: cogsCentsToNumber(cogsToCents(q.totalAmount)),
    }));
  } else if (reportType === 'tasks_projects') {
    const [allProjects, allTasks] = await Promise.all([
      db.select().from(projects).where(eq(projects.organizationId, organizationId)),
      db.select().from(tasks).where(eq(tasks.organizationId, organizationId)),
    ]);

    const projectMap = new Map(allProjects.map((p) => [p.id, p.name]));
    const tasksInRange = allTasks.filter((t) => isInRange(t.createdAt || t.dueDate, range));
    const completedTasks = tasksInRange.filter((t) =>
      ['done', 'completed'].includes(String(t.status || '').toLowerCase())
    );
    const nowMs = (options?.now || new Date()).getTime();
    const overdueTasks = tasksInRange.filter((t) => {
      const st = String(t.status || '').toLowerCase();
      if (st === 'done' || st === 'completed') return false;
      const dueMs = parseTsMs(t.dueDate);
      return dueMs !== null && dueMs < nowMs;
    });
    const completionRate =
      tasksInRange.length > 0
        ? Number(((completedTasks.length / tasksInRange.length) * 100).toFixed(1))
        : null;

    kpis = [
      {
        key: 'activeProjects',
        label: 'Total Projects',
        value: allProjects.length,
        formattedValue: String(allProjects.length),
        unit: 'count',
      },
      {
        key: 'totalTasks',
        label: 'Tasks in Period',
        value: tasksInRange.length,
        formattedValue: String(tasksInRange.length),
        unit: 'count',
      },
      {
        key: 'completedTasks',
        label: 'Completed Tasks',
        value: completedTasks.length,
        formattedValue: `${completedTasks.length} (${completionRate ?? 0}%)`,
        unit: 'count',
      },
      {
        key: 'overdueTasks',
        label: 'Overdue Tasks',
        value: overdueTasks.length,
        formattedValue: String(overdueTasks.length),
        unit: 'count',
      },
    ];

    columns = [
      { key: 'taskTitle', label: 'Task Title' },
      { key: 'projectName', label: 'Project' },
      { key: 'priority', label: 'Priority' },
      { key: 'status', label: 'Status' },
      { key: 'dueDate', label: 'Due Date' },
      { key: 'isOverdue', label: 'Overdue' },
    ];

    rawRows = tasksInRange.map((t) => {
      const st = String(t.status || 'todo').toLowerCase();
      const dueMs = parseTsMs(t.dueDate);
      const isOverdue = st !== 'done' && st !== 'completed' && dueMs !== null && dueMs < nowMs;
      const projName = (t.projectId && projectMap.get(t.projectId)) || 'General Workspace';
      return {
        id: `task-${t.id}`,
        taskTitle: t.title,
        projectName: projName,
        category: projName,
        priority: String(t.priority || 'medium').toLowerCase(),
        status: st,
        dueDate: formatDateIso(t.dueDate),
        date: formatDateIso(t.dueDate || t.createdAt),
        isOverdue: isOverdue ? 'Yes' : 'No',
        amount: isOverdue ? 1 : 0,
      };
    });
  } else if (reportType === 'business_performance') {
    const [
      allInvoices,
      allExpenses,
      allOrders,
      allCustomers,
      allProducts,
      allEmployees,
      allTasks,
    ] = await Promise.all([
      db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
      db.select().from(expenses).where(eq(expenses.organizationId, organizationId)),
      db.select().from(orders).where(eq(orders.organizationId, organizationId)),
      db.select().from(customers).where(eq(customers.organizationId, organizationId)),
      db.select().from(products).where(eq(products.organizationId, organizationId)),
      db
        .select({ id: employees.id, status: employees.status })
        .from(employees)
        .where(eq(employees.organizationId, organizationId)),
      db.select().from(tasks).where(eq(tasks.organizationId, organizationId)),
    ]);

    const paidInvoices = allInvoices.filter(
      (inv) =>
        isInRange(inv.createdAt || inv.dueDate, range) &&
        String(inv.status || '').toLowerCase() === 'paid'
    );
    const approvedExpenses = allExpenses.filter(
      (exp) =>
        isInRange(exp.expenseDate || exp.incurredAt, range) &&
        String(exp.status || '').toLowerCase() === 'approved'
    );
    const activeOrders = allOrders.filter(
      (o) =>
        isInRange(o.createdAt, range) &&
        !['cancelled', 'draft'].includes(String(o.status || '').toLowerCase())
    );
    const completedTasks = allTasks.filter((t) =>
      ['done', 'completed'].includes(String(t.status || '').toLowerCase())
    );
    const lowStockProducts = allProducts.filter(
      (p) => Number(p.stockQuantity ?? 0) <= Number(p.reorderLevel ?? 10)
    );

    const revenueCents = paidInvoices.reduce(
      (acc, inv) => acc + cogsToCents(inv.totalAmount),
      0
    );
    const expenseCents = approvedExpenses.reduce(
      (acc, exp) => acc + cogsToCents(exp.amount),
      0
    );
    const netCashMarginCents = revenueCents - expenseCents;

    kpis = [
      {
        key: 'collectedRevenue',
        label: 'Collected Revenue',
        value: cogsCentsToNumber(revenueCents),
        formattedValue: formatMoney(cogsCentsToNumber(revenueCents)),
        unit: 'currency',
      },
      {
        key: 'operatingExpenses',
        label: 'Approved Expenses',
        value: cogsCentsToNumber(expenseCents),
        formattedValue: formatMoney(cogsCentsToNumber(expenseCents)),
        unit: 'currency',
      },
      {
        key: 'netOperatingCash',
        label: 'Net Operating Cash Flow',
        value: cogsCentsToNumber(netCashMarginCents),
        formattedValue: formatMoney(cogsCentsToNumber(netCashMarginCents)),
        unit: 'currency',
      },
      {
        key: 'activeOrdersCount',
        label: 'Active Sales Orders',
        value: activeOrders.length,
        formattedValue: String(activeOrders.length),
        unit: 'count',
      },
    ];

    columns = [
      { key: 'domain', label: 'Business Domain' },
      { key: 'metric', label: 'Performance Indicator' },
      { key: 'value', label: 'Measured Value' },
      { key: 'status', label: 'Status' },
      { key: 'notes', label: 'Operational Context' },
    ];

    rawRows = [
      {
        id: 'exec-rev',
        domain: 'Finance',
        category: 'Finance',
        metric: 'Collected Invoice Revenue',
        value: formatMoney(cogsCentsToNumber(revenueCents)),
        status: revenueCents > 0 ? 'healthy' : 'neutral',
        date: range.endDate,
        amount: cogsCentsToNumber(revenueCents),
        notes: `${paidInvoices.length} paid invoice(s) in range`,
      },
      {
        id: 'exec-exp',
        domain: 'Finance',
        category: 'Finance',
        metric: 'Approved Operating Expenses',
        value: formatMoney(cogsCentsToNumber(expenseCents)),
        status: 'tracked',
        date: range.endDate,
        amount: cogsCentsToNumber(expenseCents),
        notes: `${approvedExpenses.length} approved expense(s) in range`,
      },
      {
        id: 'exec-sales',
        domain: 'Sales & CRM',
        category: 'Sales',
        metric: 'Confirmed Sales Orders & Active Customers',
        value: `${activeOrders.length} orders / ${allCustomers.length} customers`,
        status: activeOrders.length > 0 ? 'active' : 'neutral',
        date: range.endDate,
        amount: activeOrders.length,
        notes: 'Excludes cancelled and draft orders',
      },
      {
        id: 'exec-inv',
        domain: 'Inventory',
        category: 'Inventory',
        metric: 'Catalog Health & Low-Stock Alerts',
        value: `${allProducts.length} SKUs (${lowStockProducts.length} low/out)`,
        status: lowStockProducts.length > 0 ? 'attention_required' : 'healthy',
        date: range.endDate,
        amount: allProducts.length,
        notes: `${lowStockProducts.length} SKU(s) at or below reorder threshold`,
      },
      {
        id: 'exec-hr',
        domain: 'Workforce & HR',
        category: 'HR',
        metric: 'Active Headcount',
        value: `${allEmployees.length} employee(s)`,
        status: 'active',
        date: range.endDate,
        amount: allEmployees.length,
        notes: 'Compensation details excluded from summary report',
      },
      {
        id: 'exec-ops',
        domain: 'Projects & Tasks',
        category: 'Operations',
        metric: 'Task Execution Completion',
        value: `${completedTasks.length} / ${allTasks.length} tasks completed`,
        status: 'active',
        date: range.endDate,
        amount: completedTasks.length,
        notes: 'Workspace task delivery progress',
      },
    ];
  }

  assertWithinQueryBudget();

  // Apply custom filters (status, search, minAmount, maxAmount)
  const filteredRows = rawRows.filter((row) => {
    if (config.status && config.status !== 'all') {
      const rowStatus = String(row.status || '').toLowerCase();
      if (rowStatus !== config.status.toLowerCase()) return false;
    }
    if (config.entityCategory) {
      const rowCat = String(row.category || '').toLowerCase();
      if (!rowCat.includes(config.entityCategory.toLowerCase())) return false;
    }
    if (config.minAmount !== null && config.minAmount !== undefined) {
      if (typeof row.amount !== 'number' || row.amount < config.minAmount) return false;
    }
    if (config.maxAmount !== null && config.maxAmount !== undefined) {
      if (typeof row.amount !== 'number' || row.amount > config.maxAmount) return false;
    }
    if (config.search) {
      const needle = config.search.toLowerCase();
      const matches = Object.values(row).some(
        (v) => v !== null && v !== undefined && String(v).toLowerCase().includes(needle)
      );
      if (!matches) return false;
    }
    return true;
  });

  // Sort rows deterministically
  const sortField = config.sortBy || 'date';
  const dir = config.sortOrder === 'asc' ? 1 : -1;
  const sortedRows = [...filteredRows].sort((a, b) => {
    const va = a[sortField] ?? a.date ?? a.id ?? '';
    const vb = b[sortField] ?? b.date ?? b.id ?? '';
    if (typeof va === 'number' && typeof vb === 'number') {
      return (va - vb) * dir;
    }
    return String(va).localeCompare(String(vb)) * dir;
  });

  // Optional grouping summary
  const groupedMap = new Map<string, { count: number; totalAmountCents: number }>();
  if (config.groupBy && config.groupBy !== 'none') {
    for (const r of sortedRows) {
      const key =
        config.groupBy === 'status'
          ? String(r.status || 'unknown')
          : config.groupBy === 'category'
          ? String(r.category || 'general')
          : String(r.date || 'undated');
      const existing = groupedMap.get(key) || { count: 0, totalAmountCents: 0 };
      existing.count += 1;
      existing.totalAmountCents += r.amount !== null && r.amount !== undefined ? cogsToCents(r.amount) : 0;
      groupedMap.set(key, existing);
    }
  }
  const groupedSummary = Array.from(groupedMap.entries()).map(([groupKey, item]) => ({
    groupKey,
    count: item.count,
    totalAmount: cogsCentsToNumber(item.totalAmountCents),
  }));

  const totalMatchingRows = sortedRows.length;
  const truncated = totalMatchingRows > maxRows;
  const boundedRows = sortedRows.slice(0, maxRows);

  return {
    organizationId,
    reportType,
    reportLabel: meta.label,
    category: config.category || meta.category,
    description: meta.description,
    dateRange: {
      preset: range.preset,
      startDate: range.startDate,
      endDate: range.endDate,
      timezone: effectiveTimezone,
      label: range.label,
    },
    filtersApplied: {
      status: config.status || 'all',
      search: config.search || '',
      minAmount: config.minAmount ?? null,
      maxAmount: config.maxAmount ?? null,
      groupBy: config.groupBy || 'none',
      sortBy: sortField,
      sortOrder: config.sortOrder || 'desc',
    },
    kpis,
    columns,
    rows: boundedRows,
    groupedSummary,
    totalMatchingRows,
    truncated,
    dataQualityDisclosures,
    generatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 4. EXPORT GENERATOR (CSV / EXCEL-SAFE CSV / PRINTABLE HTML SUMMARY)
// ============================================================================

export function formatReportExportArtifact(
  result: ReportExecutionResult,
  exportFormat: ReportExportFormat = 'csv'
): {
  content: string;
  mimeType: string;
  extension: string;
  fileSizeBytes: number;
} {
  if (!REPORT_EXPORT_FORMATS.includes(exportFormat)) {
    throw new AppSecurityError(
      400,
      'INVALID_EXPORT_FORMAT',
      `Unsupported exportFormat '${exportFormat}'. Allowed values: ${REPORT_EXPORT_FORMATS.join(', ')}.`
    );
  }

  if (exportFormat === 'pdf_html') {
    const escapeHtml = (val: unknown) =>
      String(val ?? '—')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const kpiHtml = result.kpis
      .map(
        (k) =>
          `<div class="kpi"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-val">${escapeHtml(k.formattedValue)}</div></div>`
      )
      .join('');
    const thHtml = result.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('');
    const trHtml = result.rows
      .map(
        (r) =>
          `<tr>${result.columns
            .map((c) => `<td>${escapeHtml(r[c.key] === null ? 'Unavailable' : r[c.key])}</td>`)
            .join('')}</tr>`
      )
      .join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(result.reportLabel)} — NEXORA BUSINESS AI</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 24px; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  .meta { font-size: 12px; color: #475569; margin-bottom: 16px; }
  .kpis { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 20px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; min-width: 140px; }
  .kpi-label { font-size: 11px; color: #64748b; text-transform: uppercase; }
  .kpi-val { font-size: 16px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #e2e8f0; padding: 8px; text-align: left; }
  th { background: #f8fafc; font-weight: 600; }
</style>
</head>
<body>
  <h1>${escapeHtml(result.reportLabel)}</h1>
  <div class="meta">Period: ${escapeHtml(result.dateRange.startDate)} to ${escapeHtml(result.dateRange.endDate)} (${escapeHtml(result.dateRange.timezone)}) | Generated: ${escapeHtml(result.generatedAt)}</div>
  <div class="kpis">${kpiHtml}</div>
  <table>
    <thead><tr>${thHtml}</tr></thead>
    <tbody>${trHtml}</tbody>
  </table>
</body>
</html>`;

    const fileSizeBytes = Buffer.byteLength(html, 'utf8');
    if (fileSizeBytes > MAX_REPORT_EXPORT_BYTES) {
      throw new AppSecurityError(
        413,
        'EXPORT_SIZE_LIMIT_EXCEEDED',
        'Generated report exceeds maximum export size limit.'
      );
    }
    return {
      content: html,
      mimeType: 'text/html; charset=utf-8',
      extension: 'html',
      fileSizeBytes,
    };
  }

  // CSV and Excel-compatible CSV (with UTF-8 BOM)
  const headers = result.columns.map((c) => c.label);
  const rows = result.rows.map((r) =>
    result.columns.map((c) => {
      const val = r[c.key];
      if (val === null || val === undefined) return 'Unavailable';
      return val;
    })
  );

  // buildCsvDocument applies escapeCsvField to every header and cell (neutralizing =, +, -, @, \t, \r)
  const csvBody = buildCsvDocument(headers, rows);
  const content = exportFormat === 'excel_csv' ? `\uFEFF${csvBody}` : csvBody;
  const fileSizeBytes = Buffer.byteLength(content, 'utf8');

  if (fileSizeBytes > MAX_REPORT_EXPORT_BYTES) {
    throw new AppSecurityError(
      413,
      'EXPORT_SIZE_LIMIT_EXCEEDED',
      'Generated CSV report exceeds maximum export size limit.'
    );
  }

  return {
    content,
    mimeType: 'text/csv; charset=utf-8',
    extension: 'csv',
    fileSizeBytes,
  };
}

export async function exportReportWorkflow(
  organizationId: number,
  actor: ReportingActorContext,
  rawPayload: Record<string, any> = {}
): Promise<{
  filename: string;
  mimeType: string;
  content: string;
  rowCount: number;
  fileSizeBytes: number;
  reportType: ReportType;
}> {
  assertNoForbiddenReportPayloadFields(rawPayload);
  const rawFormat = String(rawPayload.format || rawPayload.exportFormat || 'csv')
    .trim()
    .toLowerCase() as ReportExportFormat;
  if (!REPORT_EXPORT_FORMATS.includes(rawFormat)) {
    throw new AppSecurityError(
      400,
      'INVALID_EXPORT_FORMAT',
      `Unsupported export format '${rawFormat}'. Allowed values: ${REPORT_EXPORT_FORMATS.join(', ')}.`
    );
  }

  const requestedMaxRows = Number(rawPayload.limit ?? MAX_REPORT_EXPORT_ROWS);
  if (Number.isFinite(requestedMaxRows) && requestedMaxRows > MAX_REPORT_EXPORT_ROWS) {
    throw new AppSecurityError(
      400,
      'EXPORT_ROW_LIMIT_EXCEEDED',
      `Export row limit cannot exceed ${MAX_REPORT_EXPORT_ROWS} rows.`
    );
  }

  const result = await executeReportQueryWorkflow(organizationId, rawPayload, {
    maxRows: MAX_REPORT_EXPORT_ROWS,
  });
  const artifact = formatReportExportArtifact(result, rawFormat);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `nexora-${result.reportType}-report-${dateStamp}.${artifact.extension}`;

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'REPORT_EXPORTED',
    actionCategory: 'operations',
    entityType: 'report',
    entityId: result.reportType,
    description: `Exported ${result.reportLabel} (${result.rows.length} rows, format: ${rawFormat})`,
    newValues: {
      reportType: result.reportType,
      format: rawFormat,
      rowCount: result.rows.length,
      dateRange: result.dateRange,
    },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return {
    filename,
    mimeType: artifact.mimeType,
    content: artifact.content,
    rowCount: result.rows.length,
    fileSizeBytes: artifact.fileSizeBytes,
    reportType: result.reportType,
  };
}

// ============================================================================
// 5. SAVED REPORT MANAGEMENT (CRUD, DUPLICATE, FAVORITE, OWNERSHIP)
// ============================================================================

export function parseSavedReportRow(row: typeof savedReports.$inferSelect) {
  let parsedConfig: Record<string, any> = {};
  try {
    parsedConfig = row.configJson ? JSON.parse(row.configJson) : {};
  } catch {
    parsedConfig = {};
  }
  const reportType = resolveReportType(
    row.reportType || parsedConfig.reportType,
    row.category
  );
  return {
    ...row,
    reportType,
    description: row.description || parsedConfig.description || null,
    isFavorite: Boolean(row.isFavorite),
    config: parsedConfig,
  };
}

function canModifySavedReport(
  report: typeof savedReports.$inferSelect,
  actor: ReportingActorContext
): boolean {
  if (actor.isSuperAdmin) return true;
  const role = String(actor.effectiveRole || '').toLowerCase();
  if (role === 'owner' || role === 'admin') return true;
  return report.userId === actor.userId;
}

export async function listSavedReportsWorkflow(
  organizationId: number,
  query: {
    search?: unknown;
    category?: unknown;
    reportType?: unknown;
    favoriteOnly?: unknown;
  } = {}
) {
  const rows = await db
    .select()
    .from(savedReports)
    .where(eq(savedReports.organizationId, organizationId))
    .orderBy(desc(savedReports.isFavorite), desc(savedReports.createdAt));

  const search =
    typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  const category =
    typeof query.category === 'string' && query.category !== 'all'
      ? query.category.trim().toLowerCase()
      : '';
  const reportType =
    typeof query.reportType === 'string' && query.reportType !== 'all'
      ? query.reportType.trim().toLowerCase()
      : '';
  const favoriteOnly =
    query.favoriteOnly === true || query.favoriteOnly === 'true' || query.favoriteOnly === '1';

  return rows
    .map(parseSavedReportRow)
    .filter((r) => {
      if (favoriteOnly && !r.isFavorite) return false;
      if (category && String(r.category || '').toLowerCase() !== category) return false;
      if (reportType && String(r.reportType || '').toLowerCase() !== reportType) return false;
      if (search) {
        const hay = `${r.name} ${r.description || ''} ${r.category} ${r.reportType}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
}

export async function getSavedReportDetailWorkflow(
  organizationId: number,
  reportId: number
) {
  if (!Number.isInteger(reportId) || reportId <= 0) {
    throw new AppSecurityError(400, 'INVALID_REPORT_ID', 'Valid report ID is required.');
  }

  const [row] = await db
    .select()
    .from(savedReports)
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .limit(1);

  if (!row) {
    throw new AppSecurityError(404, 'REPORT_NOT_FOUND', 'Saved report not found.');
  }

  return parseSavedReportRow(row);
}

export async function createSavedReportWorkflow(
  organizationId: number,
  actor: ReportingActorContext,
  payload: Record<string, any>
) {
  assertNoForbiddenReportPayloadFields(payload);
  const name = sanitizeText(payload?.name, 140);
  if (!name) {
    throw new AppSecurityError(400, 'REPORT_NAME_REQUIRED', 'Report name is required.');
  }

  const rawConfig =
    payload.config && typeof payload.config === 'object' && !Array.isArray(payload.config)
      ? payload.config
      : {};
  assertNoForbiddenReportPayloadFields(rawConfig);

  const reportType = resolveReportType(
    payload.reportType ?? rawConfig.reportType,
    payload.category ?? rawConfig.category
  );
  const category = resolveReportCategory(
    payload.category ?? rawConfig.category,
    reportType
  );
  const description = payload.description
    ? sanitizeText(String(payload.description), 400)
    : null;
  const isFavorite = Boolean(payload.isFavorite);

  const normalizedConfig = normalizeReportConfig({
    ...rawConfig,
    reportType,
    category,
  });

  const [created] = await db
    .insert(savedReports)
    .values({
      organizationId,
      userId: actor.userId,
      name,
      category,
      reportType,
      description,
      isFavorite,
      configJson: JSON.stringify(normalizedConfig),
      updatedAt: new Date(),
    })
    .returning();

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'SAVED_REPORT_CREATED',
    actionCategory: 'operations',
    entityType: 'saved_report',
    entityId: created.id,
    description: `Created saved report "${name}" (${reportType})`,
    newValues: { id: created.id, name, category, reportType, isFavorite },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return parseSavedReportRow(created);
}

export async function updateSavedReportWorkflow(
  organizationId: number,
  reportId: number,
  actor: ReportingActorContext,
  payload: Record<string, any>
) {
  assertNoForbiddenReportPayloadFields(payload);
  if (!Number.isInteger(reportId) || reportId <= 0) {
    throw new AppSecurityError(400, 'INVALID_REPORT_ID', 'Valid report ID is required.');
  }

  const [existing] = await db
    .select()
    .from(savedReports)
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'REPORT_NOT_FOUND', 'Saved report not found.');
  }

  if (!canModifySavedReport(existing, actor)) {
    throw new AppSecurityError(
      403,
      'REPORT_OWNERSHIP_FORBIDDEN',
      'You can only edit your own saved reports unless you are an organization Owner or Admin.'
    );
  }

  const prevParsed = parseSavedReportRow(existing);
  const name =
    payload.name !== undefined ? sanitizeText(payload.name, 140) : existing.name;
  if (!name) {
    throw new AppSecurityError(400, 'REPORT_NAME_REQUIRED', 'Report name cannot be empty.');
  }

  const rawConfig =
    payload.config && typeof payload.config === 'object' && !Array.isArray(payload.config)
      ? payload.config
      : prevParsed.config;
  assertNoForbiddenReportPayloadFields(rawConfig);

  const reportType = resolveReportType(
    payload.reportType ?? rawConfig.reportType ?? existing.reportType,
    payload.category ?? rawConfig.category ?? existing.category
  );
  const category = resolveReportCategory(
    payload.category ?? rawConfig.category ?? existing.category,
    reportType
  );
  const description =
    payload.description !== undefined
      ? payload.description
        ? sanitizeText(String(payload.description), 400)
        : null
      : existing.description;
  const isFavorite =
    payload.isFavorite !== undefined ? Boolean(payload.isFavorite) : existing.isFavorite;

  const normalizedConfig = normalizeReportConfig({
    ...rawConfig,
    reportType,
    category,
  });

  const [updated] = await db
    .update(savedReports)
    .set({
      name,
      category,
      reportType,
      description,
      isFavorite,
      configJson: JSON.stringify(normalizedConfig),
      updatedAt: new Date(),
    })
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .returning();

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'SAVED_REPORT_UPDATED',
    actionCategory: 'operations',
    entityType: 'saved_report',
    entityId: updated.id,
    description: `Updated saved report "${updated.name}"`,
    oldValues: {
      name: existing.name,
      category: existing.category,
      reportType: existing.reportType,
      isFavorite: existing.isFavorite,
    },
    newValues: {
      name: updated.name,
      category: updated.category,
      reportType: updated.reportType,
      isFavorite: updated.isFavorite,
    },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return parseSavedReportRow(updated);
}

export async function toggleFavoriteSavedReportWorkflow(
  organizationId: number,
  reportId: number,
  actor: ReportingActorContext,
  isFavorite?: boolean
) {
  if (!Number.isInteger(reportId) || reportId <= 0) {
    throw new AppSecurityError(400, 'INVALID_REPORT_ID', 'Valid report ID is required.');
  }

  const [existing] = await db
    .select()
    .from(savedReports)
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'REPORT_NOT_FOUND', 'Saved report not found.');
  }

  if (!canModifySavedReport(existing, actor)) {
    throw new AppSecurityError(
      403,
      'REPORT_OWNERSHIP_FORBIDDEN',
      'You can only favorite or modify your own saved reports unless you are an organization Owner or Admin.'
    );
  }

  const nextFavorite =
    typeof isFavorite === 'boolean' ? isFavorite : !Boolean(existing.isFavorite);

  const [updated] = await db
    .update(savedReports)
    .set({
      isFavorite: nextFavorite,
      updatedAt: new Date(),
    })
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .returning();

  return parseSavedReportRow(updated);
}

export async function duplicateSavedReportWorkflow(
  organizationId: number,
  reportId: number,
  actor: ReportingActorContext,
  overrideName?: string
) {
  if (!Number.isInteger(reportId) || reportId <= 0) {
    throw new AppSecurityError(400, 'INVALID_REPORT_ID', 'Valid report ID is required.');
  }

  const [existing] = await db
    .select()
    .from(savedReports)
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'REPORT_NOT_FOUND', 'Saved report not found.');
  }

  const newName =
    sanitizeText(overrideName, 140) ||
    sanitizeText(`${existing.name} (Copy)`, 140);

  const [duplicated] = await db
    .insert(savedReports)
    .values({
      organizationId,
      userId: actor.userId,
      name: newName,
      category: existing.category,
      reportType: existing.reportType || 'sales',
      description: existing.description,
      isFavorite: false,
      configJson: existing.configJson,
      updatedAt: new Date(),
    })
    .returning();

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'SAVED_REPORT_DUPLICATED',
    actionCategory: 'operations',
    entityType: 'saved_report',
    entityId: duplicated.id,
    description: `Duplicated saved report "${existing.name}" as "${newName}"`,
    newValues: { sourceReportId: existing.id, duplicatedReportId: duplicated.id, name: newName },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return parseSavedReportRow(duplicated);
}

export async function deleteSavedReportWorkflow(
  organizationId: number,
  reportId: number,
  actor: ReportingActorContext
) {
  if (!Number.isInteger(reportId) || reportId <= 0) {
    throw new AppSecurityError(400, 'INVALID_REPORT_ID', 'Valid report ID is required.');
  }

  const [existing] = await db
    .select()
    .from(savedReports)
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)))
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'REPORT_NOT_FOUND', 'Saved report not found.');
  }

  if (!canModifySavedReport(existing, actor)) {
    throw new AppSecurityError(
      403,
      'REPORT_OWNERSHIP_FORBIDDEN',
      'You can only delete your own saved reports unless you are an organization Owner or Admin.'
    );
  }

  await db
    .delete(savedReports)
    .where(and(eq(savedReports.id, reportId), eq(savedReports.organizationId, organizationId)));

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'SAVED_REPORT_DELETED',
    actionCategory: 'operations',
    entityType: 'saved_report',
    entityId: reportId,
    description: `Deleted saved report "${existing.name}"`,
    oldValues: { id: existing.id, name: existing.name, reportType: existing.reportType },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return { deletedId: reportId };
}

// ============================================================================
// 6. SCHEDULED BUSINESS REPORTS & NEXT-RUN CALCULATOR
// ============================================================================

export function parseScheduledTime(rawTime: unknown): { hour: number; minute: number; formatted: string } {
  const str = typeof rawTime === 'string' ? rawTime.trim() : '';
  const match = /^(\d{1,2}):(\d{2})$/.exec(str);
  if (!match) {
    throw new AppSecurityError(
      400,
      'INVALID_SCHEDULED_TIME',
      "scheduledTime must be in 24-hour 'HH:mm' format (e.g., '09:00' or '17:30')."
    );
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new AppSecurityError(
      400,
      'INVALID_SCHEDULED_TIME',
      'scheduledTime hour must be 00..23 and minute must be 00..59.'
    );
  }
  return {
    hour,
    minute,
    formatted: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function computeNextReportScheduleRunAt(params: {
  frequency: ScheduleFrequency;
  scheduledTime: string;
  timezone: string;
  intervalDays?: number | null;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  referenceDate?: Date;
}): Date {
  const tz = assertValidIanaTimezone(params.timezone || 'UTC');
  const { hour, minute } = parseScheduledTime(params.scheduledTime || '09:00');
  const ref = params.referenceDate || new Date();
  const refMs = ref.getTime();
  const zoned = getZonedParts(refMs, tz);

  if (params.frequency === 'daily' || params.frequency === 'custom_days') {
    const stepDays =
      params.frequency === 'custom_days'
        ? Math.max(1, Math.min(365, Number(params.intervalDays || 1)))
        : 1;

    const todayCandidate = zonedWallClockToUtcDate(
      {
        year: zoned.year,
        month: zoned.month,
        day: zoned.day,
        hour,
        minute,
        second: 0,
      },
      tz
    );
    if (todayCandidate.getTime() > refMs && params.frequency === 'daily') {
      return todayCandidate;
    }

    const baseDayUtc = new Date(Date.UTC(zoned.year, zoned.month - 1, zoned.day + stepDays));
    return zonedWallClockToUtcDate(
      {
        year: baseDayUtc.getUTCFullYear(),
        month: baseDayUtc.getUTCMonth() + 1,
        day: baseDayUtc.getUTCDate(),
        hour,
        minute,
        second: 0,
      },
      tz
    );
  }

  if (params.frequency === 'weekly') {
    const targetDow = Number(params.dayOfWeek ?? 1);
    if (!Number.isInteger(targetDow) || targetDow < 0 || targetDow > 6) {
      throw new AppSecurityError(
        400,
        'INVALID_DAY_OF_WEEK',
        'dayOfWeek for weekly schedules must be an integer between 0 (Sunday) and 6 (Saturday).'
      );
    }

    for (let offset = 0; offset <= 7; offset += 1) {
      const candidateDayUtc = new Date(Date.UTC(zoned.year, zoned.month - 1, zoned.day + offset));
      if (candidateDayUtc.getUTCDay() !== targetDow) continue;
      const candidateUtc = zonedWallClockToUtcDate(
        {
          year: candidateDayUtc.getUTCFullYear(),
          month: candidateDayUtc.getUTCMonth() + 1,
          day: candidateDayUtc.getUTCDate(),
          hour,
          minute,
          second: 0,
        },
        tz
      );
      if (candidateUtc.getTime() > refMs) {
        return candidateUtc;
      }
    }
  }

  if (params.frequency === 'monthly') {
    const targetDom = Number(params.dayOfMonth ?? 1);
    if (!Number.isInteger(targetDom) || targetDom < 1 || targetDom > 28) {
      throw new AppSecurityError(
        400,
        'INVALID_DAY_OF_MONTH',
        'dayOfMonth for monthly schedules must be an integer between 1 and 28.'
      );
    }

    const thisMonthCandidate = zonedWallClockToUtcDate(
      {
        year: zoned.year,
        month: zoned.month,
        day: targetDom,
        hour,
        minute,
        second: 0,
      },
      tz
    );
    if (thisMonthCandidate.getTime() > refMs) {
      return thisMonthCandidate;
    }

    const nextMonthYear = zoned.month === 12 ? zoned.year + 1 : zoned.year;
    const nextMonth = zoned.month === 12 ? 1 : zoned.month + 1;
    return zonedWallClockToUtcDate(
      {
        year: nextMonthYear,
        month: nextMonth,
        day: targetDom,
        hour,
        minute,
        second: 0,
      },
      tz
    );
  }

  throw new AppSecurityError(
    400,
    'INVALID_SCHEDULE_FREQUENCY',
    `Unsupported schedule frequency '${params.frequency}'.`
  );
}

export interface ValidatedScheduleRecipient {
  userId: number;
  email: string;
  name: string;
  role: string;
}

export async function validateScheduleRecipientsForOrg(
  organizationId: number,
  rawRecipients: unknown,
  fallbackActor: ReportingActorContext
): Promise<ValidatedScheduleRecipient[]> {
  let candidateEmailsOrIds: Array<{ userId?: number; email?: string }> = [];

  if (rawRecipients === undefined || rawRecipients === null) {
    candidateEmailsOrIds = [{ userId: fallbackActor.userId, email: fallbackActor.userEmail }];
  } else if (Array.isArray(rawRecipients)) {
    if (rawRecipients.length === 0) {
      throw new AppSecurityError(
        400,
        'RECIPIENTS_REQUIRED',
        'Scheduled report must specify at least one authorized recipient in the organization.'
      );
    }
    if (rawRecipients.length > MAX_SCHEDULE_RECIPIENTS) {
      throw new AppSecurityError(
        400,
        'TOO_MANY_RECIPIENTS',
        `Scheduled report cannot exceed ${MAX_SCHEDULE_RECIPIENTS} recipients.`
      );
    }
    for (const item of rawRecipients) {
      if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
        candidateEmailsOrIds.push({ userId: item });
      } else if (typeof item === 'string' && item.trim()) {
        const trimmed = item.trim();
        if (/^\d+$/.test(trimmed)) {
          candidateEmailsOrIds.push({ userId: Number(trimmed) });
        } else {
          candidateEmailsOrIds.push({ email: trimmed.toLowerCase() });
        }
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, any>;
        if (obj.userId !== undefined && Number.isInteger(Number(obj.userId))) {
          candidateEmailsOrIds.push({ userId: Number(obj.userId) });
        } else if (typeof obj.email === 'string' && obj.email.trim()) {
          candidateEmailsOrIds.push({ email: obj.email.trim().toLowerCase() });
        } else {
          throw new AppSecurityError(
            400,
            'INVALID_RECIPIENT',
            'Each recipient must specify a valid userId or email.'
          );
        }
      } else {
        throw new AppSecurityError(
          400,
          'INVALID_RECIPIENT',
          'Invalid recipient entry in recipients list.'
        );
      }
    }
  } else {
    throw new AppSecurityError(
      400,
      'INVALID_RECIPIENTS_FORMAT',
      'recipients must be an array of organization member userIds or emails.'
    );
  }

  // Load active memberships + user details + role permissions for analytics-reports in this organization
  const [memberships, orgPerms] = await Promise.all([
    db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        email: users.email,
        fullName: users.fullName,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(eq(organizationMemberships.organizationId, organizationId)),
    db
      .select()
      .from(rolesPermissions)
      .where(
        and(
          eq(rolesPermissions.organizationId, organizationId),
          eq(rolesPermissions.moduleKey, 'analytics-reports')
        )
      ),
  ]);

  const roleCanViewReport = (roleRaw: string): boolean => {
    const role = String(roleRaw || '').toLowerCase();
    if (role === 'owner' || role === 'admin') return true;
    const explicit = orgPerms.find((p) => String(p.role || '').toLowerCase() === role);
    if (explicit) return Boolean(explicit.canView);
    return role === 'manager';
  };

  const validated: ValidatedScheduleRecipient[] = [];
  const seenUserIds = new Set<number>();

  for (const cand of candidateEmailsOrIds) {
    const member = memberships.find((m) =>
      cand.userId !== undefined
        ? m.userId === cand.userId
        : m.email.trim().toLowerCase() === cand.email
    );

    if (!member) {
      throw new AppSecurityError(
        400,
        'UNAUTHORIZED_RECIPIENT_NOT_IN_ORG',
        `Recipient ${cand.email || `user #${cand.userId}`} is not a member of this organization.`
      );
    }

    if (String(member.status || 'active').toLowerCase() !== 'active') {
      throw new AppSecurityError(
        400,
        'INACTIVE_RECIPIENT',
        `Recipient ${member.email} does not have an active organization membership.`
      );
    }

    if (!roleCanViewReport(member.role)) {
      throw new AppSecurityError(
        403,
        'RECIPIENT_LACKS_REPORT_PERMISSION',
        `Recipient ${member.email} (role: ${member.role}) is not authorized to view analytics reports.`
      );
    }

    if (!seenUserIds.has(member.userId)) {
      seenUserIds.add(member.userId);
      validated.push({
        userId: member.userId,
        email: member.email,
        name: member.fullName || member.email,
        role: member.role,
      });
    }
  }

  return validated;
}

export interface DeliveryRecipientFilterResult {
  authorizedRecipients: ValidatedScheduleRecipient[];
  excludedRecipients: Array<{ userId?: number; email?: string; reason: string }>;
}

/**
 * Delivery-time recipient filter: evaluates each recipient individually against active org
 * membership and analytics-reports:view permission so one revoked user never blocks delivery
 * to remaining authorized recipients, while recording exclusions for security auditing.
 */
export async function filterAuthorizedScheduleRecipientsForDelivery(
  organizationId: number,
  rawRecipients: unknown
): Promise<DeliveryRecipientFilterResult> {
  const candidates: Array<{ userId?: number; email?: string }> = [];
  if (Array.isArray(rawRecipients)) {
    for (const item of rawRecipients.slice(0, MAX_SCHEDULE_RECIPIENTS)) {
      if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
        candidates.push({ userId: item });
      } else if (typeof item === 'string' && item.trim()) {
        const trimmed = item.trim();
        if (/^\d+$/.test(trimmed)) {
          candidates.push({ userId: Number(trimmed) });
        } else {
          candidates.push({ email: trimmed.toLowerCase() });
        }
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, any>;
        if (obj.userId !== undefined && Number.isInteger(Number(obj.userId))) {
          candidates.push({ userId: Number(obj.userId) });
        } else if (typeof obj.email === 'string' && obj.email.trim()) {
          candidates.push({ email: obj.email.trim().toLowerCase() });
        }
      }
    }
  }

  if (candidates.length === 0) {
    return { authorizedRecipients: [], excludedRecipients: [] };
  }

  const [memberships, orgPerms] = await Promise.all([
    db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        status: organizationMemberships.status,
        email: users.email,
        fullName: users.fullName,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(eq(organizationMemberships.organizationId, organizationId)),
    db
      .select()
      .from(rolesPermissions)
      .where(
        and(
          eq(rolesPermissions.organizationId, organizationId),
          eq(rolesPermissions.moduleKey, 'analytics-reports')
        )
      ),
  ]);

  const roleCanViewReport = (roleRaw: string): boolean => {
    const role = String(roleRaw || '').toLowerCase();
    if (role === 'owner' || role === 'admin') return true;
    const explicit = orgPerms.find((p) => String(p.role || '').toLowerCase() === role);
    if (explicit) return Boolean(explicit.canView);
    return role === 'manager';
  };

  const authorizedRecipients: ValidatedScheduleRecipient[] = [];
  const excludedRecipients: Array<{ userId?: number; email?: string; reason: string }> = [];
  const seenUserIds = new Set<number>();

  for (const cand of candidates) {
    const member = memberships.find((m) =>
      cand.userId !== undefined
        ? m.userId === cand.userId
        : m.email.trim().toLowerCase() === cand.email
    );

    if (!member) {
      excludedRecipients.push({ ...cand, reason: 'not_org_member' });
      continue;
    }

    if (String(member.status || 'active').toLowerCase() !== 'active') {
      excludedRecipients.push({
        userId: member.userId,
        email: member.email,
        reason: 'inactive_membership',
      });
      continue;
    }

    if (!roleCanViewReport(member.role)) {
      excludedRecipients.push({
        userId: member.userId,
        email: member.email,
        reason: 'lacks_report_permission',
      });
      continue;
    }

    if (!seenUserIds.has(member.userId)) {
      seenUserIds.add(member.userId);
      authorizedRecipients.push({
        userId: member.userId,
        email: member.email,
        name: member.fullName || member.email,
        role: member.role,
      });
    }
  }

  return { authorizedRecipients, excludedRecipients };
}

function canModifySchedule(
  schedule: typeof reportSchedules.$inferSelect,
  actor: ReportingActorContext
): boolean {
  if (actor.isSuperAdmin) return true;
  const role = String(actor.effectiveRole || '').toLowerCase();
  if (role === 'owner' || role === 'admin') return true;
  return schedule.createdByUserId !== null && schedule.createdByUserId === actor.userId;
}

export function parseReportScheduleRow(row: typeof reportSchedules.$inferSelect) {
  let config: Record<string, any> = {};
  let recipients: ValidatedScheduleRecipient[] = [];
  try {
    config = row.configJson ? JSON.parse(row.configJson) : {};
  } catch {
    config = {};
  }
  try {
    recipients = row.recipientsJson ? JSON.parse(row.recipientsJson) : [];
  } catch {
    recipients = [];
  }
  return {
    ...row,
    config,
    recipients,
  };
}

export async function listReportSchedulesWorkflow(organizationId: number) {
  const rows = await db
    .select()
    .from(reportSchedules)
    .where(eq(reportSchedules.organizationId, organizationId))
    .orderBy(desc(reportSchedules.createdAt));

  return rows.map(parseReportScheduleRow);
}

export async function createReportScheduleWorkflow(
  organizationId: number,
  actor: ReportingActorContext,
  payload: Record<string, any>
) {
  assertNoForbiddenReportPayloadFields(payload);

  const name = sanitizeText(payload.name, 140);
  if (!name) {
    throw new AppSecurityError(400, 'SCHEDULE_NAME_REQUIRED', 'Schedule name is required.');
  }

  let savedReportId: number | null = null;
  let baseReportType: unknown = payload.reportType;
  let baseCategory: unknown = payload.category;
  let baseConfig: Record<string, any> =
    payload.config && typeof payload.config === 'object' && !Array.isArray(payload.config)
      ? payload.config
      : {};

  if (payload.savedReportId !== undefined && payload.savedReportId !== null && payload.savedReportId !== '') {
    const parsedSavedId = Number(payload.savedReportId);
    if (!Number.isInteger(parsedSavedId) || parsedSavedId <= 0) {
      throw new AppSecurityError(400, 'INVALID_SAVED_REPORT_ID', 'Invalid savedReportId.');
    }
    const [savedRow] = await db
      .select()
      .from(savedReports)
      .where(
        and(
          eq(savedReports.id, parsedSavedId),
          eq(savedReports.organizationId, organizationId)
        )
      )
      .limit(1);
    if (!savedRow) {
      throw new AppSecurityError(
        404,
        'SAVED_REPORT_NOT_FOUND',
        'Referenced saved report does not exist in this organization.'
      );
    }
    savedReportId = savedRow.id;
    const parsedSaved = parseSavedReportRow(savedRow);
    baseReportType = baseReportType || parsedSaved.reportType;
    baseCategory = baseCategory || parsedSaved.category;
    baseConfig = { ...parsedSaved.config, ...baseConfig };
  }

  const reportType = resolveReportType(baseReportType, baseCategory);
  const category = resolveReportCategory(baseCategory, reportType);
  const normalizedConfig = normalizeReportConfig({
    ...baseConfig,
    reportType,
    category,
  });

  const frequency = String(payload.frequency || 'weekly').trim().toLowerCase() as ScheduleFrequency;
  if (!SCHEDULE_FREQUENCIES.includes(frequency)) {
    throw new AppSecurityError(
      400,
      'INVALID_SCHEDULE_FREQUENCY',
      `Unsupported schedule frequency '${frequency}'. Allowed values: ${SCHEDULE_FREQUENCIES.join(', ')}.`
    );
  }

  const intervalDays =
    frequency === 'custom_days' ? Number(payload.intervalDays ?? 1) : 1;
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365) {
    throw new AppSecurityError(
      400,
      'INVALID_INTERVAL_DAYS',
      'intervalDays must be an integer between 1 and 365.'
    );
  }

  const dayOfWeek =
    frequency === 'weekly' ? Number(payload.dayOfWeek ?? 1) : null;
  if (
    frequency === 'weekly' &&
    (dayOfWeek === null || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6)
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_DAY_OF_WEEK',
      'dayOfWeek for weekly schedules must be an integer between 0 (Sunday) and 6 (Saturday).'
    );
  }

  const dayOfMonth =
    frequency === 'monthly' ? Number(payload.dayOfMonth ?? 1) : null;
  if (
    frequency === 'monthly' &&
    (dayOfMonth === null || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28)
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_DAY_OF_MONTH',
      'dayOfMonth for monthly schedules must be an integer between 1 and 28.'
    );
  }

  const { formatted: scheduledTime } = parseScheduledTime(payload.scheduledTime || '09:00');
  const timezone = assertValidIanaTimezone(String(payload.timezone || 'UTC').trim());

  const exportFormat = String(payload.exportFormat || 'csv')
    .trim()
    .toLowerCase() as ReportExportFormat;
  if (!REPORT_EXPORT_FORMATS.includes(exportFormat)) {
    throw new AppSecurityError(
      400,
      'INVALID_EXPORT_FORMAT',
      `Unsupported exportFormat '${exportFormat}'. Allowed values: ${REPORT_EXPORT_FORMATS.join(', ')}.`
    );
  }

  const recipients = await validateScheduleRecipientsForOrg(
    organizationId,
    payload.recipients,
    actor
  );

  const status =
    payload.status === 'paused' ? 'paused' : 'active';

  const nextRunAt = computeNextReportScheduleRunAt({
    frequency,
    scheduledTime,
    timezone,
    intervalDays,
    dayOfWeek,
    dayOfMonth,
  });

  const [created] = await db
    .insert(reportSchedules)
    .values({
      organizationId,
      savedReportId,
      createdByUserId: actor.userId,
      createdByEmail: actor.userEmail,
      name,
      reportType,
      category,
      configJson: JSON.stringify(normalizedConfig),
      frequency,
      intervalDays,
      dayOfWeek,
      dayOfMonth,
      scheduledTime,
      timezone,
      exportFormat,
      recipientsJson: JSON.stringify(recipients),
      status,
      nextRunAt,
      lastStatus: 'pending',
      updatedAt: new Date(),
    })
    .returning();

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'REPORT_SCHEDULE_CREATED',
    actionCategory: 'operations',
    entityType: 'report_schedule',
    entityId: created.id,
    description: `Created scheduled report "${name}" (${frequency} at ${scheduledTime} ${timezone})`,
    newValues: {
      id: created.id,
      name,
      reportType,
      frequency,
      scheduledTime,
      timezone,
      exportFormat,
      recipientCount: recipients.length,
      nextRunAt: nextRunAt.toISOString(),
    },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return parseReportScheduleRow(created);
}

export async function updateReportScheduleWorkflow(
  organizationId: number,
  scheduleId: number,
  actor: ReportingActorContext,
  payload: Record<string, any>
) {
  assertNoForbiddenReportPayloadFields(payload);
  if (!Number.isInteger(scheduleId) || scheduleId <= 0) {
    throw new AppSecurityError(400, 'INVALID_SCHEDULE_ID', 'Valid schedule ID is required.');
  }

  const [existing] = await db
    .select()
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'SCHEDULE_NOT_FOUND', 'Report schedule not found.');
  }

  if (!canModifySchedule(existing, actor)) {
    throw new AppSecurityError(
      403,
      'SCHEDULE_OWNERSHIP_FORBIDDEN',
      'You can only edit your own scheduled reports unless you are an organization Owner or Admin.'
    );
  }

  const parsedExisting = parseReportScheduleRow(existing);
  let savedReportId = existing.savedReportId;
  if (payload.savedReportId !== undefined) {
    if (payload.savedReportId === null || payload.savedReportId === '') {
      savedReportId = null;
    } else {
      const parsedSavedId = Number(payload.savedReportId);
      if (!Number.isInteger(parsedSavedId) || parsedSavedId <= 0) {
        throw new AppSecurityError(400, 'INVALID_SAVED_REPORT_ID', 'Invalid savedReportId.');
      }
      const [savedRow] = await db
        .select()
        .from(savedReports)
        .where(
          and(
            eq(savedReports.id, parsedSavedId),
            eq(savedReports.organizationId, organizationId)
          )
        )
        .limit(1);
      if (!savedRow) {
        throw new AppSecurityError(
          404,
          'SAVED_REPORT_NOT_FOUND',
          'Referenced saved report does not exist in this organization.'
        );
      }
      savedReportId = savedRow.id;
    }
  }

  const name =
    payload.name !== undefined ? sanitizeText(payload.name, 140) : existing.name;
  if (!name) {
    throw new AppSecurityError(400, 'SCHEDULE_NAME_REQUIRED', 'Schedule name cannot be empty.');
  }

  const reportType =
    payload.reportType !== undefined
      ? resolveReportType(payload.reportType, payload.category ?? existing.category)
      : (existing.reportType as ReportType);
  const category = resolveReportCategory(
    payload.category ?? existing.category,
    reportType
  );

  const rawConfig =
    payload.config && typeof payload.config === 'object' && !Array.isArray(payload.config)
      ? payload.config
      : parsedExisting.config;
  const normalizedConfig = normalizeReportConfig({
    ...rawConfig,
    reportType,
    category,
  });

  const frequency = (
    payload.frequency !== undefined
      ? String(payload.frequency).trim().toLowerCase()
      : existing.frequency
  ) as ScheduleFrequency;
  if (!SCHEDULE_FREQUENCIES.includes(frequency)) {
    throw new AppSecurityError(
      400,
      'INVALID_SCHEDULE_FREQUENCY',
      `Unsupported schedule frequency '${frequency}'.`
    );
  }

  const intervalDays =
    frequency === 'custom_days'
      ? Number(payload.intervalDays ?? existing.intervalDays ?? 1)
      : 1;
  if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365) {
    throw new AppSecurityError(
      400,
      'INVALID_INTERVAL_DAYS',
      'intervalDays must be an integer between 1 and 365.'
    );
  }

  const dayOfWeek =
    frequency === 'weekly'
      ? Number(payload.dayOfWeek ?? existing.dayOfWeek ?? 1)
      : null;
  if (
    frequency === 'weekly' &&
    (dayOfWeek === null || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6)
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_DAY_OF_WEEK',
      'dayOfWeek for weekly schedules must be an integer between 0 and 6.'
    );
  }

  const dayOfMonth =
    frequency === 'monthly'
      ? Number(payload.dayOfMonth ?? existing.dayOfMonth ?? 1)
      : null;
  if (
    frequency === 'monthly' &&
    (dayOfMonth === null || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28)
  ) {
    throw new AppSecurityError(
      400,
      'INVALID_DAY_OF_MONTH',
      'dayOfMonth for monthly schedules must be an integer between 1 and 28.'
    );
  }

  const { formatted: scheduledTime } = parseScheduledTime(
    payload.scheduledTime ?? existing.scheduledTime
  );
  const timezone = assertValidIanaTimezone(
    String(payload.timezone ?? existing.timezone ?? 'UTC').trim()
  );

  const exportFormat = (
    payload.exportFormat !== undefined
      ? String(payload.exportFormat).trim().toLowerCase()
      : existing.exportFormat
  ) as ReportExportFormat;
  if (!REPORT_EXPORT_FORMATS.includes(exportFormat)) {
    throw new AppSecurityError(
      400,
      'INVALID_EXPORT_FORMAT',
      `Unsupported exportFormat '${exportFormat}'.`
    );
  }

  const recipients =
    payload.recipients !== undefined
      ? await validateScheduleRecipientsForOrg(organizationId, payload.recipients, actor)
      : parsedExisting.recipients;

  const status =
    payload.status !== undefined
      ? payload.status === 'paused'
        ? 'paused'
        : 'active'
      : existing.status;

  const nextRunAt = computeNextReportScheduleRunAt({
    frequency,
    scheduledTime,
    timezone,
    intervalDays,
    dayOfWeek,
    dayOfMonth,
  });

  const [updated] = await db
    .update(reportSchedules)
    .set({
      savedReportId,
      name,
      reportType,
      category,
      configJson: JSON.stringify(normalizedConfig),
      frequency,
      intervalDays,
      dayOfWeek,
      dayOfMonth,
      scheduledTime,
      timezone,
      exportFormat,
      recipientsJson: JSON.stringify(recipients),
      status,
      nextRunAt,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    )
    .returning();

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'REPORT_SCHEDULE_UPDATED',
    actionCategory: 'operations',
    entityType: 'report_schedule',
    entityId: updated.id,
    description: `Updated scheduled report "${updated.name}"`,
    oldValues: {
      name: existing.name,
      frequency: existing.frequency,
      scheduledTime: existing.scheduledTime,
      timezone: existing.timezone,
      status: existing.status,
    },
    newValues: {
      name: updated.name,
      frequency: updated.frequency,
      scheduledTime: updated.scheduledTime,
      timezone: updated.timezone,
      status: updated.status,
      nextRunAt: nextRunAt.toISOString(),
    },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return parseReportScheduleRow(updated);
}

export async function setReportScheduleStatusWorkflow(
  organizationId: number,
  scheduleId: number,
  actor: ReportingActorContext,
  rawStatus: unknown
) {
  if (!Number.isInteger(scheduleId) || scheduleId <= 0) {
    throw new AppSecurityError(400, 'INVALID_SCHEDULE_ID', 'Valid schedule ID is required.');
  }
  const statusStr = String(rawStatus || '').trim().toLowerCase();
  if (statusStr !== 'active' && statusStr !== 'paused') {
    throw new AppSecurityError(
      400,
      'INVALID_SCHEDULE_STATUS',
      "Schedule status must be either 'active' or 'paused'."
    );
  }

  const [existing] = await db
    .select()
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'SCHEDULE_NOT_FOUND', 'Report schedule not found.');
  }

  if (!canModifySchedule(existing, actor)) {
    throw new AppSecurityError(
      403,
      'SCHEDULE_OWNERSHIP_FORBIDDEN',
      'You can only pause or resume your own scheduled reports unless you are an organization Owner or Admin.'
    );
  }

  const nextRunAt =
    statusStr === 'active'
      ? computeNextReportScheduleRunAt({
          frequency: existing.frequency as ScheduleFrequency,
          scheduledTime: existing.scheduledTime,
          timezone: existing.timezone,
          intervalDays: existing.intervalDays,
          dayOfWeek: existing.dayOfWeek,
          dayOfMonth: existing.dayOfMonth,
        })
      : existing.nextRunAt;

  const [updated] = await db
    .update(reportSchedules)
    .set({
      status: statusStr,
      nextRunAt,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    )
    .returning();

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: statusStr === 'paused' ? 'REPORT_SCHEDULE_PAUSED' : 'REPORT_SCHEDULE_RESUMED',
    actionCategory: 'operations',
    entityType: 'report_schedule',
    entityId: updated.id,
    description: `${statusStr === 'paused' ? 'Paused' : 'Resumed'} scheduled report "${updated.name}"`,
    oldValues: { status: existing.status },
    newValues: { status: updated.status },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return parseReportScheduleRow(updated);
}

export async function deleteReportScheduleWorkflow(
  organizationId: number,
  scheduleId: number,
  actor: ReportingActorContext
) {
  if (!Number.isInteger(scheduleId) || scheduleId <= 0) {
    throw new AppSecurityError(400, 'INVALID_SCHEDULE_ID', 'Valid schedule ID is required.');
  }

  const [existing] = await db
    .select()
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!existing) {
    throw new AppSecurityError(404, 'SCHEDULE_NOT_FOUND', 'Report schedule not found.');
  }

  if (!canModifySchedule(existing, actor)) {
    throw new AppSecurityError(
      403,
      'SCHEDULE_OWNERSHIP_FORBIDDEN',
      'You can only delete your own scheduled reports unless you are an organization Owner or Admin.'
    );
  }

  await db
    .delete(reportSchedules)
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    );

  await recordAuditEvent({
    organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.userEmail,
    actorName: actor.userName,
    action: 'REPORT_SCHEDULE_DELETED',
    actionCategory: 'operations',
    entityType: 'report_schedule',
    entityId: scheduleId,
    description: `Deleted scheduled report "${existing.name}"`,
    oldValues: { id: existing.id, name: existing.name, reportType: existing.reportType },
    requestId: actor.requestId,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return { deletedId: scheduleId };
}

// ============================================================================
// 7. SCHEDULED REPORT EXECUTION, RETRY, DELIVERY & EXECUTION HISTORY
// ============================================================================

export async function executeReportScheduleSingleRun(params: {
  schedule: typeof reportSchedules.$inferSelect;
  triggerSource: 'scheduled' | 'manual';
  triggeredByUserId?: number | null;
  slotIdempotencyKey: string;
  now?: Date;
  maxRetries?: number;
  retryDelayMs?: number;
  simulateFailureForTesting?: boolean;
}): Promise<{
  status: 'success' | 'failure' | 'duplicate_skipped' | 'paused_skipped';
  execution: typeof reportExecutions.$inferSelect | null;
}> {
  const { schedule, triggerSource, triggeredByUserId, slotIdempotencyKey } = params;
  const now = params.now || new Date();
  const startedMs = Date.now();
  const maxRetries = Math.max(0, Math.min(3, params.maxRetries ?? 2));
  const baseRetryDelayMs = Math.max(0, Math.min(200, params.retryDelayMs ?? 15));

  // Re-verify schedule is active when triggered by automated scheduler
  if (triggerSource === 'scheduled' && String(schedule.status || '').toLowerCase() !== 'active') {
    await db
      .update(reportSchedules)
      .set({ lockedUntil: null, updatedAt: new Date() })
      .where(
        and(
          eq(reportSchedules.id, schedule.id),
          eq(reportSchedules.organizationId, schedule.organizationId)
        )
      );
    return { status: 'paused_skipped', execution: null };
  }

  let lockReleased = false;
  try {
    // Idempotency check to prevent duplicate execution for the same schedule slot
    const [existingExec] = await db
      .select()
      .from(reportExecutions)
      .where(
        and(
          eq(reportExecutions.organizationId, schedule.organizationId),
          eq(reportExecutions.idempotencyKey, slotIdempotencyKey)
        )
      )
      .limit(1);

    if (existingExec) {
      await db
        .update(reportSchedules)
        .set({ lockedUntil: null })
        .where(
          and(
            eq(reportSchedules.id, schedule.id),
            eq(reportSchedules.organizationId, schedule.organizationId)
          )
        );
      lockReleased = true;
      return { status: 'duplicate_skipped', execution: existingExec };
    }

    const parsedSchedule = parseReportScheduleRow(schedule);
    let retryCount = 0;
    let lastError: Error | null = null;
    let queryResult: ReportExecutionResult | null = null;
    let artifact: ReturnType<typeof formatReportExportArtifact> | null = null;

    while (retryCount <= maxRetries) {
      try {
        if (params.simulateFailureForTesting) {
          throw new Error('Simulated report engine execution failure for testing.');
        }
        queryResult = await executeReportQueryWorkflow(
          schedule.organizationId,
          {
            ...parsedSchedule.config,
            reportType: schedule.reportType,
            category: schedule.category,
            timezone: schedule.timezone,
          },
          { maxRows: MAX_REPORT_EXPORT_ROWS, timeoutMs: REPORT_EXECUTION_TIMEOUT_MS, now }
        );
        artifact = formatReportExportArtifact(
          queryResult,
          (schedule.exportFormat as ReportExportFormat) || 'csv'
        );
        lastError = null;
        break;
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err || 'Execution error'));
        if (retryCount >= maxRetries) {
          break;
        }
        if (baseRetryDelayMs > 0) {
          const backoffMs = Math.min(400, baseRetryDelayMs * Math.pow(2, retryCount));
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
        retryCount += 1;
      }
    }

    const durationMs = Math.max(1, Date.now() - startedMs);
    const nextRunAt = computeNextReportScheduleRunAt({
      frequency: schedule.frequency as ScheduleFrequency,
      scheduledTime: schedule.scheduledTime,
      timezone: schedule.timezone,
      intervalDays: schedule.intervalDays,
      dayOfWeek: schedule.dayOfWeek,
      dayOfMonth: schedule.dayOfMonth,
      referenceDate: now,
    });

    if (lastError || !queryResult || !artifact) {
      const sanitizedError = sanitizeText(
        String(redactSensitiveData(lastError?.message || 'Scheduled report execution failed.')),
        300
      );

      const [failedExec] = await db
        .insert(reportExecutions)
        .values({
          organizationId: schedule.organizationId,
          scheduleId: schedule.id,
          savedReportId: schedule.savedReportId,
          triggeredByUserId: triggeredByUserId ?? schedule.createdByUserId,
          triggerSource,
          reportName: schedule.name,
          reportType: schedule.reportType,
          exportFormat: schedule.exportFormat,
          status: 'failure',
          rowCount: 0,
          fileSizeBytes: 0,
          durationMs,
          recipientCount: parsedSchedule.recipients.length,
          deliveredCount: 0,
          retryCount,
          errorSummary: sanitizedError,
          recipientsSnapshotJson: '[]',
          idempotencyKey: slotIdempotencyKey,
          startedAt: now,
          completedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();

      await db
        .update(reportSchedules)
        .set({
          lastRunAt: now,
          nextRunAt,
          lastStatus: 'failure',
          lastErrorSummary: sanitizedError,
          consecutiveFailures: (schedule.consecutiveFailures || 0) + 1,
          lockedUntil: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reportSchedules.id, schedule.id),
            eq(reportSchedules.organizationId, schedule.organizationId)
          )
        );
      lockReleased = true;

      await recordAuditEvent({
        organizationId: schedule.organizationId,
        actorUserId: triggeredByUserId ?? schedule.createdByUserId,
        actorEmail: schedule.createdByEmail || 'system@nexora-os.io',
        action: 'SCHEDULED_REPORT_FAILED',
        actionCategory: 'operations',
        entityType: 'report_schedule',
        entityId: schedule.id,
        description: `Scheduled report "${schedule.name}" failed after ${retryCount} retries: ${sanitizedError}`,
        source: triggerSource === 'scheduled' ? 'automation' : 'user',
        status: 'failure',
        newValues: {
          scheduleId: schedule.id,
          retryCount,
          errorSummary: sanitizedError,
        },
      });

      return { status: 'failure', execution: failedExec || null };
    }

    // Re-verify active recipients individually at delivery time so revoked users never receive reports
    const {
      authorizedRecipients: activeAuthorizedRecipients,
      excludedRecipients,
    } = await filterAuthorizedScheduleRecipientsForDelivery(
      schedule.organizationId,
      parsedSchedule.recipients
    );

    if (excludedRecipients.length > 0) {
      await recordAuditEvent({
        organizationId: schedule.organizationId,
        actorUserId: triggeredByUserId ?? schedule.createdByUserId,
        actorEmail: schedule.createdByEmail || 'system@nexora-os.io',
        action: 'SCHEDULED_REPORT_RECIPIENT_REVOKED',
        actionCategory: 'auth',
        entityType: 'report_schedule',
        entityId: schedule.id,
        description: `Excluded ${excludedRecipients.length} unauthorized/inactive recipient(s) during delivery of "${schedule.name}"`,
        source: triggerSource === 'scheduled' ? 'automation' : 'user',
        status: 'success',
        newValues: {
          scheduleId: schedule.id,
          excludedCount: excludedRecipients.length,
          excludedRecipients,
        },
      });
    }

    const summaryPayload = {
      reportLabel: queryResult.reportLabel,
      dateRange: queryResult.dateRange,
      kpis: queryResult.kpis,
      totalMatchingRows: queryResult.totalMatchingRows,
      dataQualityDisclosures: queryResult.dataQualityDisclosures,
    };

    const artifactExpiresAt = new Date(now.getTime() + REPORT_ARTIFACT_TTL_MS);
    const recipientsSnapshot = activeAuthorizedRecipients.map((r) => ({
      userId: r.userId,
      email: r.email,
    }));

    let insertedExec: typeof reportExecutions.$inferSelect | undefined;
    try {
      const [execRow] = await db
        .insert(reportExecutions)
        .values({
          organizationId: schedule.organizationId,
          scheduleId: schedule.id,
          savedReportId: schedule.savedReportId,
          triggeredByUserId: triggeredByUserId ?? schedule.createdByUserId,
          triggerSource,
          reportName: schedule.name,
          reportType: schedule.reportType,
          exportFormat: schedule.exportFormat,
          status: 'success',
          rowCount: queryResult.rows.length,
          fileSizeBytes: artifact.fileSizeBytes,
          durationMs,
          recipientCount: parsedSchedule.recipients.length,
          deliveredCount: activeAuthorizedRecipients.length,
          retryCount,
          errorSummary: null,
          artifactContent: artifact.content,
          artifactExpiresAt,
          recipientsSnapshotJson: JSON.stringify(recipientsSnapshot),
          summaryJson: JSON.stringify(summaryPayload),
          idempotencyKey: slotIdempotencyKey,
          startedAt: now,
          completedAt: new Date(),
        })
        .returning();
      insertedExec = execRow;
    } catch {
      const [existing] = await db
        .select()
        .from(reportExecutions)
        .where(
          and(
            eq(reportExecutions.organizationId, schedule.organizationId),
            eq(reportExecutions.idempotencyKey, slotIdempotencyKey)
          )
        )
        .limit(1);
      return { status: 'duplicate_skipped', execution: existing || null };
    }

    // Deliver idempotent in-app notifications to each verified recipient with an authenticated download reference
    if (insertedExec && activeAuthorizedRecipients.length > 0) {
      const downloadPath = `/api/organizations/${schedule.organizationId}/reports/executions/${insertedExec.id}/download`;
      const existingNotifs = await db
        .select({
          userId: notifications.userId,
          message: notifications.message,
        })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, schedule.organizationId),
            inArray(
              notifications.userId,
              activeAuthorizedRecipients.map((r) => r.userId)
            )
          )
        );
      const alreadyNotifiedUserIds = new Set(
        existingNotifs
          .filter((n) => typeof n.message === 'string' && n.message.includes(downloadPath))
          .map((n) => n.userId)
      );

      const recipientsToNotify = activeAuthorizedRecipients.filter(
        (r) => !alreadyNotifiedUserIds.has(r.userId)
      );

      if (recipientsToNotify.length > 0) {
        const kpiPreview = queryResult.kpis
          .slice(0, 2)
          .map((k) => `${k.label}: ${k.formattedValue}`)
          .join(' | ');

        await db.insert(notifications).values(
          recipientsToNotify.map((recipient) => ({
            organizationId: schedule.organizationId,
            userId: recipient.userId,
            title: `Scheduled Report Ready: ${schedule.name}`,
            message: `Your scheduled ${queryResult!.reportLabel} (${queryResult!.rows.length} rows, format: ${schedule.exportFormat.toUpperCase()}) has completed. ${kpiPreview ? `Summary: ${kpiPreview}. ` : ''}Download reference: ${downloadPath}`,
            isRead: false,
          }))
        );
      }
    }

    await db
      .update(reportSchedules)
      .set({
        lastRunAt: now,
        nextRunAt,
        lastStatus: 'success',
        lastErrorSummary: null,
        consecutiveFailures: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reportSchedules.id, schedule.id),
          eq(reportSchedules.organizationId, schedule.organizationId)
        )
      );
    lockReleased = true;

    await recordAuditEvent({
      organizationId: schedule.organizationId,
      actorUserId: triggeredByUserId ?? schedule.createdByUserId,
      actorEmail: schedule.createdByEmail || 'system@nexora-os.io',
      action: 'SCHEDULED_REPORT_EXECUTED',
      actionCategory: 'operations',
      entityType: 'report_execution',
      entityId: insertedExec.id,
      description: `Executed scheduled report "${schedule.name}" (${queryResult.rows.length} rows, delivered to ${activeAuthorizedRecipients.length} recipient(s))`,
      source: triggerSource === 'scheduled' ? 'automation' : 'user',
      status: 'success',
      newValues: {
        executionId: insertedExec.id,
        scheduleId: schedule.id,
        reportType: schedule.reportType,
        rowCount: queryResult.rows.length,
        deliveredCount: activeAuthorizedRecipients.length,
        excludedRecipientsCount: excludedRecipients.length,
      },
    });

    return { status: 'success', execution: insertedExec };
  } finally {
    if (!lockReleased) {
      try {
        await db
          .update(reportSchedules)
          .set({ lockedUntil: null })
          .where(
            and(
              eq(reportSchedules.id, schedule.id),
              eq(reportSchedules.organizationId, schedule.organizationId)
            )
          );
      } catch {
        // Best-effort lease release on unexpected failure
      }
    }
  }
}

export async function runReportScheduleNowWorkflow(
  organizationId: number,
  scheduleId: number,
  actor: ReportingActorContext,
  options?: { simulateFailureForTesting?: boolean; customIdempotencyKey?: string }
) {
  if (!Number.isInteger(scheduleId) || scheduleId <= 0) {
    throw new AppSecurityError(400, 'INVALID_SCHEDULE_ID', 'Valid schedule ID is required.');
  }

  const [schedule] = await db
    .select()
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.id, scheduleId),
        eq(reportSchedules.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!schedule) {
    throw new AppSecurityError(404, 'SCHEDULE_NOT_FOUND', 'Report schedule not found.');
  }

  if (!canModifySchedule(schedule, actor)) {
    throw new AppSecurityError(
      403,
      'SCHEDULE_OWNERSHIP_FORBIDDEN',
      'You can only execute your own scheduled reports unless you are an organization Owner or Admin.'
    );
  }

  const slotKey =
    options?.customIdempotencyKey ||
    `manual:sched:${schedule.id}:ts:${Math.floor(Date.now() / 1000)}`;

  return executeReportScheduleSingleRun({
    schedule,
    triggerSource: 'manual',
    triggeredByUserId: actor.userId,
    slotIdempotencyKey: slotKey,
    simulateFailureForTesting: options?.simulateFailureForTesting,
  });
}

export async function recoverStaleReportExecutions(now: Date = new Date()): Promise<{
  recoveredExecutions: number;
  releasedLocks: number;
}> {
  const staleCutoff = new Date(now.getTime() - REPORT_STALE_EXECUTION_MS);

  const recovered = await db
    .update(reportExecutions)
    .set({
      status: 'failure',
      completedAt: now,
      errorSummary: 'Recovered stale execution after worker lease timeout.',
    })
    .where(
      and(
        eq(reportExecutions.status, 'running'),
        lte(reportExecutions.startedAt, staleCutoff)
      )
    )
    .returning({ id: reportExecutions.id });

  const released = await db
    .update(reportSchedules)
    .set({
      lockedUntil: null,
      updatedAt: now,
    })
    .where(
      and(
        isNotNull(reportSchedules.lockedUntil),
        lte(reportSchedules.lockedUntil, now)
      )
    )
    .returning({ id: reportSchedules.id });

  return {
    recoveredExecutions: recovered.length,
    releasedLocks: released.length,
  };
}

export async function purgeExpiredReportArtifacts(now: Date = new Date()): Promise<number> {
  const purged = await db
    .update(reportExecutions)
    .set({
      artifactContent: null,
    })
    .where(
      and(
        isNotNull(reportExecutions.artifactContent),
        isNotNull(reportExecutions.artifactExpiresAt),
        lte(reportExecutions.artifactExpiresAt, now)
      )
    )
    .returning({ id: reportExecutions.id });

  return purged.length;
}

const activeReportScheduleIds = new Set<number>();

export async function releaseReportScheduleLocksForShutdown(): Promise<{ releasedCount: number }> {
  const activeIds = Array.from(activeReportScheduleIds);
  if (activeIds.length === 0) {
    return { releasedCount: 0 };
  }
  const now = new Date();
  const released = await db
    .update(reportSchedules)
    .set({
      lockedUntil: null,
      updatedAt: now,
    })
    .where(inArray(reportSchedules.id, activeIds))
    .returning({ id: reportSchedules.id });
  activeReportScheduleIds.clear();
  return { releasedCount: released.length };
}

export interface ScheduledReportingHealthSnapshot {
  activeSchedules: number;
  overdueSchedules: number;
  failingSchedules: number;
  staleRunningExecutions: number;
  lastSuccessfulExecutionAt: string | null;
  lastFailedExecutionAt: string | null;
  lastErrorSummary: string | null;
}

export async function getScheduledReportingHealthSnapshot(
  now: Date = new Date(),
  overdueGraceMs: number = 15 * 60 * 1000
): Promise<ScheduledReportingHealthSnapshot> {
  const overdueCutoff = new Date(now.getTime() - overdueGraceMs);
  const staleCutoff = new Date(now.getTime() - REPORT_STALE_EXECUTION_MS);

  const [activeRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reportSchedules)
    .where(eq(reportSchedules.status, 'active'));

  const [overdueRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.status, 'active'),
        isNotNull(reportSchedules.nextRunAt),
        lt(reportSchedules.nextRunAt, overdueCutoff)
      )
    );

  const [failingRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.status, 'active'),
        gte(reportSchedules.consecutiveFailures, 2)
      )
    );

  const [staleRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(reportExecutions)
    .where(
      and(
        eq(reportExecutions.status, 'running'),
        lte(reportExecutions.startedAt, staleCutoff)
      )
    );

  const [lastSuccessRow] = await db
    .select({ completedAt: reportExecutions.completedAt, startedAt: reportExecutions.startedAt })
    .from(reportExecutions)
    .where(
      and(
        eq(reportExecutions.status, 'success'),
        eq(reportExecutions.triggerSource, 'scheduled')
      )
    )
    .orderBy(desc(reportExecutions.completedAt), desc(reportExecutions.id))
    .limit(1);

  const [lastFailureRow] = await db
    .select({
      completedAt: reportExecutions.completedAt,
      startedAt: reportExecutions.startedAt,
      errorSummary: reportExecutions.errorSummary,
    })
    .from(reportExecutions)
    .where(eq(reportExecutions.status, 'failure'))
    .orderBy(desc(reportExecutions.completedAt), desc(reportExecutions.id))
    .limit(1);

  const rawError = lastFailureRow?.errorSummary || null;
  const sanitizedError = rawError
    ? sanitizeText(String(redactSensitiveData(rawError)), 240)
    : null;

  return {
    activeSchedules: activeRow?.count || 0,
    overdueSchedules: overdueRow?.count || 0,
    failingSchedules: failingRow?.count || 0,
    staleRunningExecutions: staleRow?.count || 0,
    lastSuccessfulExecutionAt: lastSuccessRow
      ? (lastSuccessRow.completedAt || lastSuccessRow.startedAt).toISOString()
      : null,
    lastFailedExecutionAt: lastFailureRow
      ? (lastFailureRow.completedAt || lastFailureRow.startedAt).toISOString()
      : null,
    lastErrorSummary: sanitizedError,
  };
}

export interface ReportScheduleTickSummary {
  evaluatedCount: number;
  executedSuccessCount: number;
  executedFailureCount: number;
  duplicateSkippedCount: number;
  lockedSkippedCount: number;
  recoveredStaleCount: number;
  purgedExpiredArtifactsCount: number;
  durationMs: number;
}

export async function evaluateDueReportSchedules(options?: {
  maxSchedules?: number;
  maxDurationMs?: number;
  nowFn?: () => number;
  organizationId?: number;
  shouldStop?: () => boolean;
}): Promise<ReportScheduleTickSummary> {
  const nowFn = options?.nowFn || Date.now;
  const startedMs = nowFn();
  const now = new Date(startedMs);
  const maxSchedules = Math.max(1, Math.min(25, options?.maxSchedules ?? 10));
  const maxDurationMs = Math.max(50, Math.min(10000, options?.maxDurationMs ?? 3000));

  if (options?.shouldStop?.()) {
    return {
      evaluatedCount: 0,
      executedSuccessCount: 0,
      executedFailureCount: 0,
      duplicateSkippedCount: 0,
      lockedSkippedCount: 0,
      recoveredStaleCount: 0,
      purgedExpiredArtifactsCount: 0,
      durationMs: 0,
    };
  }

  const staleSummary = await recoverStaleReportExecutions(now);
  const purgedCount = await purgeExpiredReportArtifacts(now);

  const conditions = [
    eq(reportSchedules.status, 'active'),
    lte(reportSchedules.nextRunAt, now),
  ];
  if (options?.organizationId) {
    conditions.push(eq(reportSchedules.organizationId, options.organizationId));
  }

  const dueRows = await db
    .select()
    .from(reportSchedules)
    .where(and(...conditions))
    .orderBy(asc(reportSchedules.nextRunAt))
    .limit(maxSchedules);

  let evaluatedCount = 0;
  let executedSuccessCount = 0;
  let executedFailureCount = 0;
  let duplicateSkippedCount = 0;
  let lockedSkippedCount = 0;

  for (const sched of dueRows) {
    if (options?.shouldStop?.() || nowFn() - startedMs >= maxDurationMs) {
      break;
    }
    evaluatedCount += 1;

    if (sched.lockedUntil && sched.lockedUntil.getTime() > now.getTime()) {
      lockedSkippedCount += 1;
      continue;
    }

    // Acquire atomic short lease lock with active + due guard
    const lockExpires = new Date(now.getTime() + 60_000);
    const claimed = await db
      .update(reportSchedules)
      .set({ lockedUntil: lockExpires })
      .where(
        and(
          eq(reportSchedules.id, sched.id),
          eq(reportSchedules.status, 'active'),
          lte(reportSchedules.nextRunAt, now),
          or(isNull(reportSchedules.lockedUntil), lte(reportSchedules.lockedUntil, now))
        )
      )
      .returning();

    if (claimed.length === 0) {
      lockedSkippedCount += 1;
      continue;
    }

    activeReportScheduleIds.add(sched.id);
    try {
      const slotIso = sched.nextRunAt
        ? sched.nextRunAt.toISOString().slice(0, 16)
        : now.toISOString().slice(0, 16);
      const slotKey = `sched:${sched.id}:slot:${slotIso}`;

      const res = await executeReportScheduleSingleRun({
        schedule: claimed[0],
        triggerSource: 'scheduled',
        slotIdempotencyKey: slotKey,
        now,
      });

      if (res.status === 'success') executedSuccessCount += 1;
      else if (res.status === 'failure') executedFailureCount += 1;
      else if (res.status === 'duplicate_skipped') duplicateSkippedCount += 1;
    } catch {
      executedFailureCount += 1;
      try {
        await db
          .update(reportSchedules)
          .set({ lockedUntil: null, updatedAt: new Date() })
          .where(eq(reportSchedules.id, sched.id));
      } catch {
        // Best-effort lease release
      }
    } finally {
      activeReportScheduleIds.delete(sched.id);
    }
  }

  return {
    evaluatedCount,
    executedSuccessCount,
    executedFailureCount,
    duplicateSkippedCount,
    lockedSkippedCount,
    recoveredStaleCount: staleSummary.recoveredExecutions + staleSummary.releasedLocks,
    purgedExpiredArtifactsCount: purgedCount,
    durationMs: Math.max(0, nowFn() - startedMs),
  };
}

// ============================================================================
// 8. EXECUTION HISTORY & AUTHENTICATED DOWNLOAD WORKFLOWS
// ============================================================================

export function parseReportExecutionRow(
  row: typeof reportExecutions.$inferSelect,
  includeArtifact = false
) {
  let summary: Record<string, any> = {};
  try {
    summary = row.summaryJson ? JSON.parse(row.summaryJson) : {};
  } catch {
    summary = {};
  }

  const nowMs = Date.now();
  const isExpired =
    (row.artifactExpiresAt && row.artifactExpiresAt.getTime() <= nowMs) ||
    (row.status === 'success' && !row.artifactContent);

  return {
    id: row.id,
    organizationId: row.organizationId,
    scheduleId: row.scheduleId,
    savedReportId: row.savedReportId,
    triggeredByUserId: row.triggeredByUserId,
    triggerSource: row.triggerSource,
    reportName: row.reportName,
    reportType: row.reportType,
    exportFormat: row.exportFormat,
    status: row.status,
    rowCount: row.rowCount,
    fileSizeBytes: row.fileSizeBytes,
    durationMs: row.durationMs,
    recipientCount: row.recipientCount,
    deliveredCount: row.deliveredCount,
    retryCount: row.retryCount,
    errorSummary: row.errorSummary,
    summary,
    artifactExpiresAt: row.artifactExpiresAt,
    artifactExpired: Boolean(isExpired),
    downloadUrl:
      row.status === 'success' && !isExpired
        ? `/api/organizations/${row.organizationId}/reports/executions/${row.id}/download`
        : null,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    ...(includeArtifact ? { artifactContent: row.artifactContent } : {}),
  };
}

export async function listReportExecutionsWorkflow(
  organizationId: number,
  query: { scheduleId?: unknown; status?: unknown; limit?: unknown } = {}
) {
  const conditions = [eq(reportExecutions.organizationId, organizationId)];
  if (query.scheduleId !== undefined && query.scheduleId !== null && query.scheduleId !== '') {
    const sid = Number(query.scheduleId);
    if (Number.isInteger(sid) && sid > 0) {
      conditions.push(eq(reportExecutions.scheduleId, sid));
    }
  }
  if (typeof query.status === 'string' && query.status !== 'all' && query.status.trim()) {
    conditions.push(eq(reportExecutions.status, query.status.trim().toLowerCase()));
  }

  const rawLimit = Number(query.limit ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 50;

  const rows = await db
    .select()
    .from(reportExecutions)
    .where(and(...conditions))
    .orderBy(desc(reportExecutions.startedAt), desc(reportExecutions.id))
    .limit(limit);

  return rows.map((r) => parseReportExecutionRow(r, false));
}

export async function getReportExecutionDetailWorkflow(
  organizationId: number,
  executionId: number,
  includeArtifact = false
) {
  if (!Number.isInteger(executionId) || executionId <= 0) {
    throw new AppSecurityError(400, 'INVALID_EXECUTION_ID', 'Valid execution ID is required.');
  }

  const [row] = await db
    .select()
    .from(reportExecutions)
    .where(
      and(
        eq(reportExecutions.id, executionId),
        eq(reportExecutions.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!row) {
    throw new AppSecurityError(404, 'EXECUTION_NOT_FOUND', 'Report execution record not found.');
  }

  return parseReportExecutionRow(row, includeArtifact);
}

export async function verifyExecutionArtifactDownloadAccess(
  organizationId: number,
  executionId: number,
  actor: ReportingActorContext,
  now: Date = new Date()
) {
  if (!Number.isInteger(executionId) || executionId <= 0) {
    throw new AppSecurityError(400, 'INVALID_EXECUTION_ID', 'Valid execution ID is required.');
  }

  const [row] = await db
    .select()
    .from(reportExecutions)
    .where(
      and(
        eq(reportExecutions.id, executionId),
        eq(reportExecutions.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!row) {
    throw new AppSecurityError(404, 'EXECUTION_NOT_FOUND', 'Report execution record not found.');
  }

  const role = String(actor.effectiveRole || '').toLowerCase();
  const isPrivileged = Boolean(actor.isSuperAdmin) || role === 'owner' || role === 'admin';
  const isTriggerer = row.triggeredByUserId !== null && row.triggeredByUserId === actor.userId;

  let snapshotRecipients: Array<{ userId?: number; email?: string }> = [];
  try {
    snapshotRecipients = row.recipientsSnapshotJson
      ? JSON.parse(row.recipientsSnapshotJson)
      : [];
  } catch {
    snapshotRecipients = [];
  }

  const isDesignatedRecipient = Array.isArray(snapshotRecipients)
    ? snapshotRecipients.some(
        (r) =>
          (r.userId !== undefined && Number(r.userId) === actor.userId) ||
          (!r.userId &&
            typeof r.email === 'string' &&
            r.email.toLowerCase() === actor.userEmail.toLowerCase())
      )
    : false;

  if (!isPrivileged && !isTriggerer && !isDesignatedRecipient) {
    throw new AppSecurityError(
      403,
      'ARTIFACT_ACCESS_DENIED',
      'You are not a designated recipient or administrator for this scheduled report artifact.'
    );
  }

  if (row.status !== 'success') {
    throw new AppSecurityError(
      404,
      'ARTIFACT_UNAVAILABLE',
      'Report artifact is not available for this execution.'
    );
  }

  const isExpiredByTtl =
    row.artifactExpiresAt !== null && row.artifactExpiresAt.getTime() <= now.getTime();
  const wasPurged = !row.artifactContent && row.artifactExpiresAt !== null;

  if (isExpiredByTtl || wasPurged) {
    throw new AppSecurityError(
      410,
      'ARTIFACT_EXPIRED',
      'This scheduled report artifact has expired and been purged per retention policy.'
    );
  }

  if (!row.artifactContent) {
    throw new AppSecurityError(
      404,
      'ARTIFACT_UNAVAILABLE',
      'Report artifact is not available for this execution.'
    );
  }

  return parseReportExecutionRow(row, true);
}
