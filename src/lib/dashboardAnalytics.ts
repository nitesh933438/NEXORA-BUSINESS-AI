import { ModuleId, RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { isModuleVisibleInNav } from './appShell.ts';
import { NEXORA_MODULES } from '../config/modules.ts';

export type DashboardDateRange =
  | 'today'
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | '90d'
  | 'this_year'
  | 'all'
  | 'custom';

export interface CustomDateBounds {
  startDate?: string | null;
  endDate?: string | null;
  timezone?: string | null;
}

export interface DateWindow {
  range: DashboardDateRange;
  startMs: number | null;
  endMs: number;
  prevStartMs: number | null;
  prevEndMs: number | null;
  label: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Resolves the active timestamp window and optional previous-period comparison window.
 */
export function resolveDateWindow(
  range: DashboardDateRange,
  nowMs: number = Date.now(),
  customBounds?: CustomDateBounds
): DateWindow {
  if (range === 'all') {
    return {
      range: 'all',
      startMs: null,
      endMs: nowMs,
      prevStartMs: null,
      prevEndMs: null,
      label: 'All Time',
    };
  }

  if (range === 'today') {
    const nowDate = new Date(nowMs);
    const startOfTodayMs = Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      0,
      0,
      0,
      0
    );
    const prevEndMs = startOfTodayMs;
    const prevStartMs = prevEndMs - DAY_MS;
    return {
      range: 'today',
      startMs: startOfTodayMs,
      endMs: nowMs,
      prevStartMs,
      prevEndMs,
      label: 'Today',
    };
  }

  if (range === 'this_month') {
    const nowDate = new Date(nowMs);
    const year = nowDate.getUTCFullYear();
    const month = nowDate.getUTCMonth();
    const startOfMonthMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
    const prevStartMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
    const prevEndMs = startOfMonthMs;
    return {
      range: 'this_month',
      startMs: startOfMonthMs,
      endMs: nowMs,
      prevStartMs,
      prevEndMs,
      label: 'This Month',
    };
  }

  if (range === 'last_month') {
    const nowDate = new Date(nowMs);
    const year = nowDate.getUTCFullYear();
    const month = nowDate.getUTCMonth();
    const startOfThisMonthMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
    const startOfLastMonthMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
    const endOfLastMonthMs = startOfThisMonthMs - 1;
    const prevStartMs = Date.UTC(year, month - 2, 1, 0, 0, 0, 0);
    const prevEndMs = startOfLastMonthMs;
    return {
      range: 'last_month',
      startMs: startOfLastMonthMs,
      endMs: endOfLastMonthMs,
      prevStartMs,
      prevEndMs,
      label: 'Last Month',
    };
  }

  if (range === 'this_year') {
    const nowDate = new Date(nowMs);
    const year = nowDate.getUTCFullYear();
    const startOfYearMs = Date.UTC(year, 0, 1, 0, 0, 0, 0);
    const prevStartMs = Date.UTC(year - 1, 0, 1, 0, 0, 0, 0);
    const prevEndMs = startOfYearMs;
    return {
      range: 'this_year',
      startMs: startOfYearMs,
      endMs: nowMs,
      prevStartMs,
      prevEndMs,
      label: `This Year (${year})`,
    };
  }

  if (range === 'custom') {
    const rawStart = customBounds?.startDate?.trim() || '';
    const rawEnd = customBounds?.endDate?.trim() || '';
    const tz = customBounds?.timezone;
    const parsedStart = rawStart
      ? resolveStartOfDayInTimezoneMs(rawStart, tz) ?? parseRecordTimestamp(rawStart)
      : null;
    const parsedEnd = rawEnd
      ? resolveEndOfDayInTimezoneMs(rawEnd, tz) ?? parseRecordTimestamp(rawEnd)
      : null;

    if (parsedStart !== null && parsedEnd !== null && parsedStart <= parsedEnd) {
      const durationMs = Math.max(DAY_MS, parsedEnd - parsedStart);
      return {
        range: 'custom',
        startMs: parsedStart,
        endMs: parsedEnd,
        prevStartMs: parsedStart - durationMs,
        prevEndMs: parsedStart,
        label: `${rawStart} to ${rawEnd}`,
      };
    }
    if (parsedStart !== null) {
      const safeEnd = Math.max(parsedStart, nowMs);
      const durationMs = Math.max(DAY_MS, safeEnd - parsedStart);
      return {
        range: 'custom',
        startMs: parsedStart,
        endMs: safeEnd,
        prevStartMs: parsedStart - durationMs,
        prevEndMs: parsedStart,
        label: `From ${rawStart}`,
      };
    }
    if (parsedEnd !== null) {
      const defaultStart = parsedEnd - 30 * DAY_MS;
      return {
        range: 'custom',
        startMs: defaultStart,
        endMs: parsedEnd,
        prevStartMs: defaultStart - 30 * DAY_MS,
        prevEndMs: defaultStart,
        label: `Through ${rawEnd}`,
      };
    }
    return {
      range: 'custom',
      startMs: null,
      endMs: nowMs,
      prevStartMs: null,
      prevEndMs: null,
      label: 'Custom Range (All Time)',
    };
  }

  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
  const durationMs = days * DAY_MS;
  const startMs = nowMs - durationMs;
  const prevEndMs = startMs;
  const prevStartMs = prevEndMs - durationMs;

  return {
    range,
    startMs,
    endMs: nowMs,
    prevStartMs,
    prevEndMs,
    label: `Last ${days} Days`,
  };
}

/**
 * Safely parses any record date/timestamp field into epoch milliseconds.
 * Returns null if the value is missing or invalid.
 */
export function parseRecordTimestamp(raw: unknown): number | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    const t = raw.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Reject impossible YYYY-MM-DD calendar dates that V8 Date.parse might roll over
    const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (ymdMatch) {
      const year = Number(ymdMatch[1]);
      const month = Number(ymdMatch[2]);
      const day = Number(ymdMatch[3]);
      if (month < 1 || month > 12 || day < 1 || day > 31) return null;
      const checkUtc = new Date(Date.UTC(year, month - 1, day));
      if (
        checkUtc.getUTCFullYear() !== year ||
        checkUtc.getUTCMonth() !== month - 1 ||
        checkUtc.getUTCDate() !== day
      ) {
        return null;
      }
      return checkUtc.getTime();
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Filters an array of records by a DateWindow using the first valid timestamp field.
 * If startMs is null ('all'), all records are returned.
 * If a record has no valid timestamp and a bounded range is active, it is excluded from bounded window counts.
 */
export function filterRecordsByDateWindow<T extends Record<string, any>>(
  records: readonly T[] | undefined | null,
  window: DateWindow,
  dateFields: readonly string[] = ['createdAt', 'issueDate', 'incurredAt', 'paidAt', 'incomeDate']
): T[] {
  if (!Array.isArray(records) || records.length === 0) {
    return [];
  }
  if (window.startMs === null) {
    return [...records];
  }

  return records.filter((rec) => {
    for (const field of dateFields) {
      const ts = parseRecordTimestamp(rec?.[field]);
      if (ts !== null) {
        return ts >= window.startMs! && ts <= window.endMs;
      }
    }
    return false;
  });
}

export function filterRecordsInEpochRange<T extends Record<string, any>>(
  records: readonly T[] | undefined | null,
  startMs: number | null,
  endMs: number | null,
  dateFields: readonly string[] = ['createdAt', 'issueDate', 'incurredAt', 'paidAt', 'incomeDate']
): T[] {
  if (!Array.isArray(records) || records.length === 0 || startMs === null || endMs === null) {
    return [];
  }
  return records.filter((rec) => {
    for (const field of dateFields) {
      const ts = parseRecordTimestamp(rec?.[field]);
      if (ts !== null) {
        return ts >= startMs && ts < endMs;
      }
    }
    return false;
  });
}

export interface PeriodComparison {
  hasBaseline: boolean;
  deltaPercent: number | null;
  direction: 'up' | 'down' | 'flat' | 'none';
  label: string;
}

/**
 * Computes a truthful period-over-period percentage comparison only when valid historical baseline data exists.
 * Never fabricates a percentage when previousValue <= 0 or when range is 'all'.
 */
export function computePeriodComparison(
  currentValue: number,
  previousValue: number | null,
  range: DashboardDateRange
): PeriodComparison {
  if (range === 'all' || previousValue === null || !Number.isFinite(previousValue) || previousValue <= 0) {
    return {
      hasBaseline: false,
      deltaPercent: null,
      direction: 'none',
      label: range === 'all' ? 'All-time cumulative' : 'No prior period baseline',
    };
  }

  const safeCurrent = Number.isFinite(currentValue) ? currentValue : 0;
  const rawDelta = ((safeCurrent - previousValue) / previousValue) * 100;
  const rounded = Math.round(rawDelta * 10) / 10;

  if (Math.abs(rounded) < 0.05) {
    return {
      hasBaseline: true,
      deltaPercent: 0,
      direction: 'flat',
      label: `0.0% vs prior ${range}`,
    };
  }

  const sign = rounded > 0 ? '+' : '';
  return {
    hasBaseline: true,
    deltaPercent: rounded,
    direction: rounded > 0 ? 'up' : 'down',
    label: `${sign}${rounded.toFixed(1)}% vs prior ${range}`,
  };
}

function parsePositiveNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function parseNonNegativeNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function roundCurrency(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

/**
 * Resolves a product's unit cost for inventory valuation:
 * 1. Primary source: Drizzle schema column `purchasePrice` (when finite and > 0).
 * 2. Legacy compatibility fallback: `purchaseCost` (when `purchasePrice` is absent/invalid and `purchaseCost` is finite and > 0).
 * 3. Final fallback: `unitPrice` (when finite and > 0), otherwise 0.
 */
export function resolveProductUnitCost(product: Record<string, any> | null | undefined): number {
  if (!product) return 0;

  const purchasePrice = parsePositiveNumber(product.purchasePrice);
  if (purchasePrice !== null) {
    return purchasePrice;
  }

  const purchaseCost = parsePositiveNumber(product.purchaseCost);
  if (purchaseCost !== null) {
    return purchaseCost;
  }

  const unitPrice = parsePositiveNumber(product.unitPrice);
  return unitPrice !== null ? unitPrice : 0;
}

/**
 * MEDIUM-2A: Computes the authoritative outstanding receivable balance for an invoice:
 * - Excludes `paid`, `cancelled`, and `draft` invoices (returns 0).
 * - Uses canonical `amountPaid` first and legacy `paidAmount` only as a compatibility fallback.
 * - When `totalAmount` is a valid positive number, calculates the authoritative outstanding balance as:
 *   `Math.max(0, totalAmount - amountPaid)`
 *   An inconsistent positive `balanceDue` (whether higher or lower) never overrides a valid `totalAmount - amountPaid`.
 * - Uses `balanceDue` as a fallback ONLY when `totalAmount` is unavailable or invalid (<= 0 or non-numeric).
 */
export function computeInvoiceOutstandingBalance(
  inv: Record<string, any> | null | undefined
): number {
  if (!inv) return 0;
  const status = String(inv.status || '').trim().toLowerCase();
  if (status === 'paid' || status === 'cancelled' || status === 'draft') {
    return 0;
  }

  const canonicalPaid =
    parseNonNegativeNumber(inv.amountPaid) ?? parseNonNegativeNumber(inv.paidAmount) ?? 0;
  const totalAmount = parsePositiveNumber(inv.totalAmount);

  if (totalAmount !== null) {
    return Math.max(0, roundCurrency(totalAmount - canonicalPaid));
  }

  // Fallback only when totalAmount is unavailable, zero, or invalid
  const explicitBalance = parsePositiveNumber(inv.balanceDue);
  if (explicitBalance !== null) {
    return roundCurrency(explicitBalance);
  }

  return 0;
}

/**
 * Validates an IANA timezone string and safely falls back to `'UTC'` if missing or invalid.
 */
export function resolveSafeTimezone(timezone?: string | null): string {
  if (!timezone || typeof timezone !== 'string') return 'UTC';
  const trimmed = timezone.trim();
  if (!trimmed) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    return 'UTC';
  }
}

/**
 * Computes the timezone offset (wallClockUtcMs - actualUtcMs) at a given UTC instant for a validated IANA timezone.
 */
function getTimezoneOffsetMs(utcMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value);
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }

  // Handle any environment that formats midnight as 24
  if (hour === 24) hour = 0;

  const wallAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const baseUtcSecMs = Math.floor(utcMs / 1000) * 1000;
  return wallAsUtcMs - baseUtcSecMs;
}

/**
 * MEDIUM-2B: Resolves the exact epoch millisecond corresponding to the end of a date-only calendar day
 * (`YYYY-MM-DD 23:59:59.999`) in the organization's configured IANA timezone (with safe fallback to UTC).
 * Returns `null` if `ymd` is not a valid calendar date.
 */
export function resolveEndOfDayInTimezoneMs(
  ymd: string,
  timezone?: string | null
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  // Verify calendar date validity (rejects e.g. 2026-02-30 or 2026-02-31)
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const safeTz = resolveSafeTimezone(timezone);
  const naiveEndOfDayUtcMs = Date.UTC(year, month - 1, day, 23, 59, 59, 999);
  if (safeTz === 'UTC' || safeTz === 'Etc/UTC' || safeTz === 'GMT') {
    return naiveEndOfDayUtcMs;
  }

  const firstOffsetMs = getTimezoneOffsetMs(naiveEndOfDayUtcMs, safeTz);
  const candidateUtcMs = naiveEndOfDayUtcMs - firstOffsetMs;
  const secondOffsetMs = getTimezoneOffsetMs(candidateUtcMs, safeTz);
  return naiveEndOfDayUtcMs - secondOffsetMs;
}

/**
 * Resolves the exact epoch millisecond corresponding to the start of a date-only calendar day
 * (`YYYY-MM-DD 00:00:00.000`) in the organization's configured IANA timezone (with safe fallback to UTC).
 * Returns `null` if `ymd` is not a valid calendar date.
 */
export function resolveStartOfDayInTimezoneMs(
  ymd: string,
  timezone?: string | null
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const safeTz = resolveSafeTimezone(timezone);
  const naiveStartOfDayUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  if (safeTz === 'UTC' || safeTz === 'Etc/UTC' || safeTz === 'GMT') {
    return naiveStartOfDayUtcMs;
  }

  const firstOffsetMs = getTimezoneOffsetMs(naiveStartOfDayUtcMs, safeTz);
  const candidateUtcMs = naiveStartOfDayUtcMs - firstOffsetMs;
  const secondOffsetMs = getTimezoneOffsetMs(candidateUtcMs, safeTz);
  return naiveStartOfDayUtcMs - secondOffsetMs;
}

/**
 * MEDIUM-2A & MEDIUM-2B: Determines whether an invoice is overdue as of `nowMs` in the organization's timezone:
 * - `paid`, `cancelled`, and `draft` invoices are never overdue.
 * - Any invoice with zero outstanding balance (`computeInvoiceOutstandingBalance(inv) <= 0`) is NEVER overdue,
 *   even if its status is `'overdue'`.
 * - Invoices with `status === 'overdue'` and a positive outstanding balance are overdue.
 * - Active unpaid/partially-paid invoices with a positive outstanding balance are overdue when their `dueDate`
 *   deadline has strictly passed (`deadlineMs < nowMs`), where a date-only `YYYY-MM-DD` due date is evaluated
 *   through `23:59:59.999` in the organization's configured IANA timezone (falling back safely to UTC).
 */
export function isInvoiceOverdue(
  inv: Record<string, any> | null | undefined,
  nowMs: number = Date.now(),
  timezone?: string | null
): boolean {
  if (!inv) return false;
  const status = String(inv.status || '').trim().toLowerCase();
  if (status === 'paid' || status === 'cancelled' || status === 'draft') {
    return false;
  }

  const outstanding = computeInvoiceOutstandingBalance(inv);
  if (outstanding <= 0) {
    return false;
  }

  if (status === 'overdue') {
    return true;
  }

  const rawDue = inv.dueDate;
  if (!rawDue) {
    return false;
  }

  if (rawDue instanceof Date) {
    const t = rawDue.getTime();
    return Number.isFinite(t) ? t < nowMs : false;
  }

  if (typeof rawDue !== 'string') {
    return false;
  }

  const trimmed = rawDue.trim();
  if (!trimmed) return false;

  // Date-only string YYYY-MM-DD: treat end of due date (23:59:59.999) in the organization's timezone as the deadline
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const endOfDueDayMs = resolveEndOfDayInTimezoneMs(trimmed, timezone);
    if (endOfDueDayMs === null) return false;
    return endOfDueDayMs < nowMs;
  }

  const dueTs = parseRecordTimestamp(trimmed);
  if (dueTs === null) return false;
  return dueTs < nowMs;
}

/**
 * LOW-2C: Determines whether an expense record is a recognized operating expense in accordance
 * with the backend P&L engine (`src/db/phase3Workflows.ts:2617-2619` and `src/db/schema.ts:806`):
 * - Includes `'approved'`, `'paid'`, and `'reimbursed'` expenses (as well as records without an explicit status,
 *   which default to `'approved'` in the Drizzle schema).
 * - Excludes `'rejected'`, `'pending'`, `'overdue'`, `'cancelled'`, and `'reversed'` expenses.
 */
export function isRecognizedOperatingExpense(
  expense: Record<string, any> | null | undefined
): boolean {
  if (!expense) return false;
  const amount = parsePositiveNumber(expense.amount);
  if (amount === null) return false;

  const rawStatus =
    expense.status !== undefined && expense.status !== null
      ? String(expense.status).trim().toLowerCase()
      : '';

  if (rawStatus === '') {
    return true; // Drizzle schema default is 'approved'
  }

  return rawStatus === 'approved' || rawStatus === 'paid' || rawStatus === 'reimbursed';
}

export const EXCLUDED_PAYMENT_STATUSES = new Set([
  'pending',
  'failed',
  'reversed',
  'cancelled',
  'canceled',
  'void',
  'rejected',
  'draft',
  'overdue',
  'refund',
  'refunded',
  'partially_refunded',
  'unpaid',
  'disputed',
  'chargeback',
]);

export const ALLOWED_SETTLED_PAYMENT_STATUSES = new Set([
  'paid',
  'settled',
  'completed',
  'succeeded',
  'captured',
  'cleared',
  'approved',
  'confirmed',
]);

/**
 * LOW-4.5-3: Determines whether a payment row in `bundle.payments` represents a valid settled collection.
 * - Normalizes status strings (trim + lowercase).
 * - Excludes `pending`, `failed`, `reversed`, `cancelled`, `void`, `refund`, `refunded`, `partially_refunded`, etc.
 * - Fails closed on any unknown non-empty status string.
 * - Permits records with no explicit status (`undefined`/`null`/`''`) because PostgreSQL `payments` rows
 *   created by `recordInvoicePaymentWorkflow` do not carry a `status` column and represent settled collections.
 */
export function isSettledPaymentRecord(
  payment: Record<string, any> | null | undefined
): boolean {
  if (!payment) return false;
  const amount = parsePositiveNumber(payment.amount);
  if (amount === null) return false;

  if (payment.status !== undefined && payment.status !== null) {
    const st = String(payment.status).trim().toLowerCase();
    if (st !== '') {
      if (EXCLUDED_PAYMENT_STATUSES.has(st)) {
        return false;
      }
      if (!ALLOWED_SETTLED_PAYMENT_STATUSES.has(st)) {
        return false;
      }
    }
  }
  return true;
}

function isTimestampInBounds(
  ts: number | null,
  startMs: number | null,
  endMs: number | null,
  inclusiveEnd: boolean
): boolean {
  if (startMs === null && endMs === null) return true;
  if (ts === null) {
    // When startMs is null ('all' range), records without a timestamp are included in all-time totals
    return startMs === null;
  }
  if (startMs !== null && ts < startMs) return false;
  if (endMs !== null) {
    return inclusiveEnd ? ts <= endMs : ts < endMs;
  }
  return true;
}

function extractFirstTimestamp(
  rec: Record<string, any> | null | undefined,
  fields: readonly string[]
): number | null {
  if (!rec) return null;
  for (const field of fields) {
    const ts = parseRecordTimestamp(rec[field]);
    if (ts !== null) return ts;
  }
  return null;
}

export interface RecognizedFinancialEvent {
  kind: 'invoice_payment' | 'invoice_header_fallback' | 'direct_income' | 'operating_expense';
  amount: number;
  timestampMs: number | null;
  invoiceKey?: string | null;
}

export interface RecognizedFinancialLedger {
  invoiceRevenueEvents: RecognizedFinancialEvent[];
  directIncomeEvents: RecognizedFinancialEvent[];
  expenseEvents: RecognizedFinancialEvent[];
  uniqueInvoices: Record<string, any>[];
  settledInvoiceRevenue: number;
  settledDirectIncome: number;
  totalRecognizedIncome: number;
  totalExpenses: number;
  recognizedExpenseCount: number;
}

/**
 * LOW-4.5-1, LOW-4.5-2 & LOW-4.5-3: Single source of truth for extracting recognized financial events
 * (settled invoice payments, header-only invoice fallbacks, deduplicated settled direct incomes,
 * and recognized operating expenses) within any `[startMs, endMs]` window.
 *
 * Enforces:
 * 1. Payment Ledger Authority (`LOW-4.5-1`):
 *    - When an invoice has one or more valid settled payment ledger rows (`invoicesWithSettledLedger.has(invKey)`),
 *      the payment ledger is the sole authoritative source of timestamped collections for that invoice.
 *    - Never adds an unverified invoice-header remainder (`amountPaid - ledgerSum`) when ledger rows exist,
 *      and never attributes unrecorded header differences to invoice creation or issue dates.
 *    - When an invoice has ZERO valid settled payment ledger rows, preserves the validated header fallback
 *      for `paid` and `partially_paid` invoices (while excluding `draft`, `cancelled`, `sent`, `issued`, and `overdue`).
 * 2. Unified Event & Deduplication Pipeline (`LOW-4.5-2`):
 *    - Deduplicates invoices by `id` and `invoiceNumber`.
 *    - Deduplicates payments by `id` and normalized payment signature `(invoiceKey, referenceNumber, amount, timestamp)`.
 *    - Caps recognized payment collections per invoice at `inv.totalAmount` (when `totalAmount > 0`).
 *    - Used identically by KPI calculations, financial trend charts, CSV exports, and backend AI financial tools.
 */
export function extractRecognizedFinancialEventsInBounds(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  startMs: number | null,
  endMs: number | null,
  inclusiveEnd: boolean = true
): RecognizedFinancialLedger {
  const rawInvoices = Array.isArray(bundle?.invoices) ? bundle!.invoices : [];
  const rawPayments = Array.isArray(bundle?.payments) ? bundle!.payments : [];
  const rawIncomes = Array.isArray(bundle?.incomes) ? bundle!.incomes : [];
  const rawExpenses = Array.isArray(bundle?.expenses) ? bundle!.expenses : [];

  // 1. Index and deduplicate all invoices by ID and normalized invoiceNumber
  const invoiceById = new Map<string, Record<string, any>>();
  const invoiceByNumber = new Map<string, Record<string, any>>();
  const uniqueInvoices: Record<string, any>[] = [];
  const seenInvoiceIds = new Set<string>();
  const seenInvoiceNumbers = new Set<string>();

  for (const inv of rawInvoices) {
    if (!inv) continue;
    const idKey =
      inv.id !== undefined && inv.id !== null && String(inv.id).trim() !== ''
        ? String(inv.id).trim()
        : null;
    const numKey =
      typeof inv.invoiceNumber === 'string' && inv.invoiceNumber.trim() !== ''
        ? inv.invoiceNumber.trim().toLowerCase()
        : null;

    if (idKey !== null && seenInvoiceIds.has(idKey)) continue;
    if (numKey !== null && seenInvoiceNumbers.has(numKey)) continue;

    if (idKey !== null) {
      seenInvoiceIds.add(idKey);
      invoiceById.set(idKey, inv);
    }
    if (numKey !== null) {
      seenInvoiceNumbers.add(numKey);
      if (!invoiceByNumber.has(numKey)) {
        invoiceByNumber.set(numKey, inv);
      }
    }
    uniqueInvoices.push(inv);
  }

  // 2. Process valid settled payment records from `bundle.payments`
  const seenPaymentIds = new Set<string>();
  const seenPaymentSignatures = new Set<string>();
  const invoicesWithSettledLedger = new Set<string>();
  const windowPaymentSumByInvoiceId = new Map<string, number>();

  // Sets for deduplicating direct income (`bundle.incomes`) against genuinely settled collections
  const settledInvoiceIds = new Set<string>();
  const settledInvoiceNumbers = new Set<string>();
  const settledPaymentReferences = new Set<string>();

  const invoiceRevenueEvents: RecognizedFinancialEvent[] = [];
  let settledInvoiceRevenue = 0;

  for (const pay of rawPayments) {
    if (!isSettledPaymentRecord(pay)) continue;

    const payIdKey =
      pay.id !== undefined && pay.id !== null && String(pay.id).trim() !== ''
        ? String(pay.id).trim()
        : null;
    if (payIdKey !== null) {
      if (seenPaymentIds.has(payIdKey)) continue;
      seenPaymentIds.add(payIdKey);
    }

    const amount = roundCurrency(parsePositiveNumber(pay.amount)!);
    const invIdKey =
      pay.invoiceId !== undefined && pay.invoiceId !== null && String(pay.invoiceId).trim() !== ''
        ? String(pay.invoiceId).trim()
        : null;
    const payRef =
      typeof pay.referenceNumber === 'string' ? pay.referenceNumber.trim().toLowerCase() : '';
    const payTs = extractFirstTimestamp(pay, ['paidAt', 'createdAt']);

    // Deduplicate identical payment signatures when payment ID is absent or referenceNumber is present
    if (payIdKey === null || payRef !== '') {
      const sig = `${invIdKey ?? 'none'}|${payRef || 'no-ref'}|${amount.toFixed(2)}|${payTs ?? 'no-ts'}`;
      if (seenPaymentSignatures.has(sig)) continue;
      seenPaymentSignatures.add(sig);
    }

    // Resolve linked invoice if present
    let linkedInvoice: Record<string, any> | undefined =
      invIdKey !== null ? invoiceById.get(invIdKey) : undefined;
    if (!linkedInvoice && payRef) {
      const strippedRef = payRef.startsWith('pay-') ? payRef.slice(4) : payRef;
      linkedInvoice = invoiceByNumber.get(strippedRef) ?? invoiceByNumber.get(payRef);
    }

    if (linkedInvoice) {
      const linkedStatus = String(linkedInvoice.status || '').trim().toLowerCase();
      // Payments against cancelled or draft invoices are not recognized revenue
      if (linkedStatus === 'cancelled' || linkedStatus === 'draft') {
        continue;
      }

      const resolvedInvKey =
        linkedInvoice.id !== undefined && linkedInvoice.id !== null && String(linkedInvoice.id).trim() !== ''
          ? String(linkedInvoice.id).trim()
          : invIdKey ?? `num:${String(linkedInvoice.invoiceNumber || '').trim().toLowerCase()}`;

      invoicesWithSettledLedger.add(resolvedInvKey);

      if (linkedInvoice.id !== undefined && linkedInvoice.id !== null && String(linkedInvoice.id).trim() !== '') {
        settledInvoiceIds.add(String(linkedInvoice.id).trim());
      }
      if (
        typeof linkedInvoice.invoiceNumber === 'string' &&
        linkedInvoice.invoiceNumber.trim() !== ''
      ) {
        settledInvoiceNumbers.add(linkedInvoice.invoiceNumber.trim().toLowerCase());
      }
      if (payRef) {
        settledPaymentReferences.add(payRef);
      }

      const effectiveTs =
        payTs ?? extractFirstTimestamp(linkedInvoice, ['paidAt', 'issueDate', 'createdAt']);
      if (isTimestampInBounds(effectiveTs, startMs, endMs, inclusiveEnd)) {
        const totalVal = parsePositiveNumber(linkedInvoice.totalAmount);
        const alreadyCountedForInv = windowPaymentSumByInvoiceId.get(resolvedInvKey) ?? 0;
        const allowedIncrement =
          totalVal !== null
            ? Math.max(0, roundCurrency(totalVal - alreadyCountedForInv))
            : amount;
        const recognizedIncrement = roundCurrency(Math.min(amount, allowedIncrement));

        if (recognizedIncrement > 0) {
          windowPaymentSumByInvoiceId.set(
            resolvedInvKey,
            roundCurrency(alreadyCountedForInv + recognizedIncrement)
          );
          invoiceRevenueEvents.push({
            kind: 'invoice_payment',
            amount: recognizedIncrement,
            timestampMs: effectiveTs,
            invoiceKey: resolvedInvKey,
          });
          settledInvoiceRevenue = roundCurrency(settledInvoiceRevenue + recognizedIncrement);
        }
      }
    } else {
      // Valid settled payment record whose linked invoice is not present in bundle.invoices
      if (invIdKey !== null) {
        settledInvoiceIds.add(invIdKey);
      }
      if (payRef) {
        settledPaymentReferences.add(payRef);
      }
      if (isTimestampInBounds(payTs, startMs, endMs, inclusiveEnd)) {
        invoiceRevenueEvents.push({
          kind: 'invoice_payment',
          amount,
          timestampMs: payTs,
          invoiceKey: invIdKey,
        });
        settledInvoiceRevenue = roundCurrency(settledInvoiceRevenue + amount);
      }
    }
  }

  // 3. LOW-4.5-1: Header fallback applies ONLY when an invoice has ZERO valid settled payment ledger rows
  for (const inv of uniqueInvoices) {
    const status = String(inv.status || '').trim().toLowerCase();
    if (status === 'cancelled' || status === 'draft') continue;

    const invKey =
      inv.id !== undefined && inv.id !== null && String(inv.id).trim() !== ''
        ? String(inv.id).trim()
        : `num:${String(inv.invoiceNumber || '').trim().toLowerCase()}`;

    const totalVal = parsePositiveNumber(inv.totalAmount);
    const explicitPaid =
      parseNonNegativeNumber(inv.amountPaid) ?? parseNonNegativeNumber(inv.paidAmount);

    let headerSettledAmount = 0;
    if (status === 'paid') {
      if (explicitPaid !== null && explicitPaid > 0) {
        headerSettledAmount = totalVal !== null ? Math.min(explicitPaid, totalVal) : explicitPaid;
      } else if (totalVal !== null) {
        headerSettledAmount = totalVal;
      }
    } else if (status === 'partially_paid') {
      if (explicitPaid !== null && explicitPaid > 0) {
        headerSettledAmount = totalVal !== null ? Math.min(explicitPaid, totalVal) : explicitPaid;
      }
    }

    const hasLedgerPayments = invoicesWithSettledLedger.has(invKey);

    // Mark invoice as genuinely settled for direct-income deduplication when settled collection > 0
    if (headerSettledAmount > 0 || hasLedgerPayments) {
      if (inv.id !== undefined && inv.id !== null && String(inv.id).trim() !== '') {
        settledInvoiceIds.add(String(inv.id).trim());
      }
      if (typeof inv.invoiceNumber === 'string' && inv.invoiceNumber.trim() !== '') {
        settledInvoiceNumbers.add(inv.invoiceNumber.trim().toLowerCase());
      }
    }

    // LOW-4.5-1: When `hasLedgerPayments` is true, the payment ledger is authoritative;
    // never add an unverified header remainder (`amountPaid - ledgerSum`).
    if (!hasLedgerPayments && headerSettledAmount > 0) {
      const invTs = extractFirstTimestamp(inv, ['paidAt', 'issueDate', 'createdAt']);
      if (isTimestampInBounds(invTs, startMs, endMs, inclusiveEnd)) {
        const recognizedHeaderAmount = roundCurrency(headerSettledAmount);
        invoiceRevenueEvents.push({
          kind: 'invoice_header_fallback',
          amount: recognizedHeaderAmount,
          timestampMs: invTs,
          invoiceKey: invKey,
        });
        settledInvoiceRevenue = roundCurrency(settledInvoiceRevenue + recognizedHeaderAmount);
      }
    }
  }

  // 4. Sum settled (`status === 'paid'`) direct income rows in window, deduplicating ONLY against genuinely settled invoices/payments
  const seenIncomeIds = new Set<string>();
  const seenIncomeNumbers = new Set<string>();
  const directIncomeEvents: RecognizedFinancialEvent[] = [];
  let settledDirectIncome = 0;

  for (const inc of rawIncomes) {
    if (!inc) continue;
    const status = String(inc.status || '').trim().toLowerCase();
    if (status !== 'paid') continue;

    const amount = parsePositiveNumber(inc.amount);
    if (amount === null) continue;

    const incTs = extractFirstTimestamp(inc, ['incomeDate', 'createdAt']);
    if (!isTimestampInBounds(incTs, startMs, endMs, inclusiveEnd)) continue;

    const incIdKey =
      inc.id !== undefined && inc.id !== null && String(inc.id).trim() !== ''
        ? String(inc.id).trim()
        : null;
    if (incIdKey !== null) {
      if (seenIncomeIds.has(incIdKey)) continue;
      seenIncomeIds.add(incIdKey);
    }

    const incNumKey =
      typeof inc.incomeNumber === 'string' && inc.incomeNumber.trim() !== ''
        ? inc.incomeNumber.trim().toLowerCase()
        : null;
    if (incNumKey !== null) {
      if (seenIncomeNumbers.has(incNumKey)) continue;
      seenIncomeNumbers.add(incNumKey);
    }

    // LOW-2A: Only deduplicate if `invoiceId` matches an actual settled invoice ID in `settledInvoiceIds`
    if (inc.invoiceId !== undefined && inc.invoiceId !== null && String(inc.invoiceId).trim() !== '') {
      const targetInvId = String(inc.invoiceId).trim();
      if (settledInvoiceIds.has(targetInvId)) {
        continue;
      }
    }

    // LOW-2A: Only deduplicate if `referenceNumber` matches a genuinely settled invoice number or settled payment reference
    const refNum =
      typeof inc.referenceNumber === 'string' ? inc.referenceNumber.trim().toLowerCase() : '';
    if (refNum) {
      if (settledInvoiceNumbers.has(refNum) || settledPaymentReferences.has(refNum)) {
        continue;
      }
    }

    const cleanAmount = roundCurrency(amount);
    directIncomeEvents.push({
      kind: 'direct_income',
      amount: cleanAmount,
      timestampMs: incTs,
    });
    settledDirectIncome = roundCurrency(settledDirectIncome + cleanAmount);
  }

  // 5. Extract and deduplicate recognized operating expenses in window
  const seenExpenseIds = new Set<string>();
  const expenseEvents: RecognizedFinancialEvent[] = [];
  let totalExpenses = 0;

  for (const exp of rawExpenses) {
    if (!isRecognizedOperatingExpense(exp)) continue;

    const expTs = extractFirstTimestamp(exp, ['incurredAt', 'expenseDate', 'createdAt']);
    if (!isTimestampInBounds(expTs, startMs, endMs, inclusiveEnd)) continue;

    const idKey =
      exp.id !== undefined && exp.id !== null && String(exp.id).trim() !== ''
        ? String(exp.id).trim()
        : null;
    if (idKey !== null) {
      if (seenExpenseIds.has(idKey)) continue;
      seenExpenseIds.add(idKey);
    }

    const amount = roundCurrency(parsePositiveNumber(exp.amount) ?? 0);
    if (amount <= 0) continue;

    expenseEvents.push({
      kind: 'operating_expense',
      amount,
      timestampMs: expTs,
    });
    totalExpenses = roundCurrency(totalExpenses + amount);
  }

  return {
    invoiceRevenueEvents,
    directIncomeEvents,
    expenseEvents,
    uniqueInvoices,
    settledInvoiceRevenue,
    settledDirectIncome,
    totalRecognizedIncome: roundCurrency(settledInvoiceRevenue + settledDirectIncome),
    totalExpenses,
    recognizedExpenseCount: expenseEvents.length,
  };
}

/**
 * Internal helper that computes recognized invoice/payment revenue and settled direct income
 * for any `[startMs, endMs]` window using the single authoritative `extractRecognizedFinancialEventsInBounds` pipeline.
 */
export function computeRecognizedIncomeInBounds(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  startMs: number | null,
  endMs: number | null,
  inclusiveEnd: boolean
): {
  settledInvoiceRevenue: number;
  settledDirectIncome: number;
  totalRecognizedIncome: number;
} {
  const ledger = extractRecognizedFinancialEventsInBounds(bundle, startMs, endMs, inclusiveEnd);
  return {
    settledInvoiceRevenue: ledger.settledInvoiceRevenue,
    settledDirectIncome: ledger.settledDirectIncome,
    totalRecognizedIncome: ledger.totalRecognizedIncome,
  };
}

/**
 * LOW-2A & LOW-2B: Computes total recognized income (settled invoice collections including partial payments
 * + settled non-duplicate direct income entries) within the active date window.
 */
export function computeRecognizedIncomeTotal(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  range: DashboardDateRange = 'all',
  nowMs: number = Date.now()
): {
  settledInvoiceRevenue: number;
  settledDirectIncome: number;
  totalRecognizedIncome: number;
} {
  const window = resolveDateWindow(range, nowMs);
  return computeRecognizedIncomeInBounds(bundle, window.startMs, window.endMs, true);
}

/**
 * Filters and deduplicates recognized operating expenses within a `[startMs, endMs]` window.
 */
export function computeRecognizedExpensesInBounds(
  expenses: readonly Record<string, any>[] | undefined | null,
  startMs: number | null,
  endMs: number | null,
  inclusiveEnd: boolean
): { totalExpenses: number; recognizedCount: number } {
  const ledger = extractRecognizedFinancialEventsInBounds(
    { expenses: expenses ? [...expenses] : [] },
    startMs,
    endMs,
    inclusiveEnd
  );
  return {
    totalExpenses: ledger.totalExpenses,
    recognizedCount: ledger.recognizedExpenseCount,
  };
}

export interface DashboardKpiMetrics {
  totalRevenue: number;
  settledInvoiceRevenue: number;
  settledDirectIncome: number;
  billedInvoiceTotal: number;
  paidInvoiceCount: number;
  totalOrders: number;
  activeOrderValue: number;
  totalCustomers: number;
  activeCustomerCount: number;
  totalLeads: number;
  openLeadsCount: number;
  pipelineValue: number;
  wonLeadsCount: number;
  leadConversionRate: number | null;
  pendingPaymentsAmount: number;
  pendingInvoiceCount: number;
  overdueInvoiceCount: number;
  totalExpenses: number;
  expenseVoucherCount: number;
  netMargin: number;
  inventoryValueCost: number;
  inventoryRetailValue: number;
  activeSkuCount: number;
  lowStockSkuCount: number;
  outOfStockSkuCount: number;
  activeProjectsCount: number;
  totalProjectsCount: number;
  openTasksCount: number;
  completedTasksCount: number;
  comparisons: {
    revenue: PeriodComparison;
    orders: PeriodComparison;
    customers: PeriodComparison;
    leads: PeriodComparison;
    expenses: PeriodComparison;
    netProfit: PeriodComparison;
  };
}

/**
 * Computes all 8 executive dashboard KPI groups strictly from real PostgreSQL bundle data.
 * Zero hardcoded demo metrics or fabricated multipliers.
 */
export function computeDashboardKpiMetrics(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  range: DashboardDateRange = 'all',
  nowMs: number = Date.now(),
  timezone?: string | null,
  customBounds?: CustomDateBounds
): DashboardKpiMetrics {
  const effectiveTimezone = resolveSafeTimezone(timezone ?? bundle?.organization?.timezone ?? 'UTC');
  const window = resolveDateWindow(range, nowMs, {
    ...customBounds,
    timezone: customBounds?.timezone ?? effectiveTimezone,
  });

  // Extract unified financial ledger for active window
  const currentLedger = extractRecognizedFinancialEventsInBounds(
    bundle,
    window.startMs,
    window.endMs,
    true
  );
  const prevLedger =
    window.prevStartMs === null || window.prevEndMs === null
      ? null
      : extractRecognizedFinancialEventsInBounds(
          bundle,
          window.prevStartMs,
          window.prevEndMs,
          false
        );

  const uniqueInvoices = currentLedger.uniqueInvoices;
  const allOrders = Array.isArray(bundle?.orders) ? bundle!.orders : [];
  const allCustomers = Array.isArray(bundle?.customers) ? bundle!.customers : [];
  const allLeads = Array.isArray(bundle?.leads) ? bundle!.leads : [];
  const allProducts = Array.isArray(bundle?.products) ? bundle!.products : [];
  const allProjects = Array.isArray(bundle?.projects) ? bundle!.projects : [];
  const allTasks = Array.isArray(bundle?.tasks) ? bundle!.tasks : [];

  const invoicesInWindow = filterRecordsByDateWindow(uniqueInvoices, window, [
    'issueDate',
    'createdAt',
  ]);
  const ordersInWindow = filterRecordsByDateWindow(allOrders, window, ['createdAt']);
  const customersInWindow = filterRecordsByDateWindow(allCustomers, window, ['createdAt']);
  const leadsInWindow = filterRecordsByDateWindow(allLeads, window, ['createdAt']);

  // Previous period slices for truthful period-over-period comparisons
  const prevOrders = filterRecordsInEpochRange(
    allOrders,
    window.prevStartMs,
    window.prevEndMs,
    ['createdAt']
  );
  const prevCustomers = filterRecordsInEpochRange(
    allCustomers,
    window.prevStartMs,
    window.prevEndMs,
    ['createdAt']
  );
  const prevLeads = filterRecordsInEpochRange(
    allLeads,
    window.prevStartMs,
    window.prevEndMs,
    ['createdAt']
  );

  // 1. Revenue & Recognized Income (Unified across Overview, Analytics, Trend Charts, CSV Export, and AI Tools)
  const totalRevenue = currentLedger.totalRecognizedIncome;
  const paidInvoices = invoicesInWindow.filter(
    (inv) => String(inv.status || '').trim().toLowerCase() === 'paid'
  );
  const billedInvoiceTotal = invoicesInWindow
    .filter((inv) => {
      const st = String(inv.status || '').trim().toLowerCase();
      return st !== 'cancelled' && st !== 'draft';
    })
    .reduce((sum, inv) => roundCurrency(sum + (parsePositiveNumber(inv.totalAmount) ?? 0)), 0);

  const prevRecognizedIncome = prevLedger ? prevLedger.totalRecognizedIncome : null;

  // 2. Orders
  const nonCancelledOrders = ordersInWindow.filter((o) => o.status !== 'cancelled');
  const totalOrders = ordersInWindow.length;
  const activeOrderValue = nonCancelledOrders.reduce(
    (sum, o) => roundCurrency(sum + (parsePositiveNumber(o.totalAmount) ?? 0)),
    0
  );

  // 3. Customers (LOW-1: exclude archived customers from activeCustomerCount)
  const totalCustomers = customersInWindow.length;
  const activeCustomerCount = customersInWindow.filter(
    (c) => !c.isArchived && (!c.status || c.status === 'active')
  ).length;

  // 4. Leads & Pipeline
  const totalLeads = leadsInWindow.length;
  const openLeads = leadsInWindow.filter(
    (l) => l.stage !== 'won' && l.stage !== 'lost'
  );
  const wonLeads = leadsInWindow.filter((l) => l.stage === 'won');
  const pipelineValue = leadsInWindow
    .filter((l) => l.stage !== 'lost')
    .reduce((sum, l) => roundCurrency(sum + (parsePositiveNumber(l.estimatedValue) ?? 0)), 0);
  const leadConversionRate =
    totalLeads > 0 ? Math.round((wonLeads.length / totalLeads) * 1000) / 10 : null;

  // 5. Pending Payments (MEDIUM-2A & MEDIUM-2B: Only deduplicated invoices with positive outstanding balance)
  const unpaidInvoices = uniqueInvoices.filter(
    (inv) => computeInvoiceOutstandingBalance(inv) > 0
  );
  const pendingPaymentsAmount = unpaidInvoices.reduce(
    (sum, inv) => roundCurrency(sum + computeInvoiceOutstandingBalance(inv)),
    0
  );
  const overdueInvoiceCount = unpaidInvoices.filter((inv) =>
    isInvoiceOverdue(inv, nowMs, effectiveTimezone)
  ).length;

  // 6. Operating Expenses (LOW-2C: Only recognized operating expenses — approved, paid, reimbursed)
  const totalExpenses = currentLedger.totalExpenses;
  const expenseVoucherCount = currentLedger.recognizedExpenseCount;
  const prevTotalExpenses = prevLedger ? prevLedger.totalExpenses : null;

  const netMargin = roundCurrency(totalRevenue - totalExpenses);
  const prevNetMargin =
    prevRecognizedIncome !== null && prevTotalExpenses !== null
      ? roundCurrency(prevRecognizedIncome - prevTotalExpenses)
      : null;

  // 7. Inventory Value (MEDIUM-1: Use purchasePrice primary, purchaseCost legacy, unitPrice fallback)
  const activeProducts = allProducts.filter((p) => !p.isArchived);
  const inventoryValueCost = activeProducts.reduce((sum, p) => {
    const rawQty = Number(p.stockQuantity);
    const qty = Number.isFinite(rawQty) ? Math.max(0, rawQty) : 0;
    const unitCost = resolveProductUnitCost(p);
    return roundCurrency(sum + qty * unitCost);
  }, 0);
  const inventoryRetailValue = activeProducts.reduce((sum, p) => {
    const rawQty = Number(p.stockQuantity);
    const qty = Number.isFinite(rawQty) ? Math.max(0, rawQty) : 0;
    const retailPrice = parsePositiveNumber(p.unitPrice) ?? 0;
    return roundCurrency(sum + qty * retailPrice);
  }, 0);
  const outOfStockSkuCount = activeProducts.filter(
    (p) => (Number(p.stockQuantity) || 0) - (Number(p.reservedQuantity) || 0) <= 0
  ).length;
  const lowStockSkuCount = activeProducts.filter((p) => {
    const available = (Number(p.stockQuantity) || 0) - (Number(p.reservedQuantity) || 0);
    const reorder = Math.max(0, Number(p.reorderLevel ?? 10));
    return available > 0 && available <= reorder;
  }).length;

  // 8. Active Projects & Tasks
  const activeProjectsCount = allProjects.filter(
    (p) => !p.status || p.status === 'active' || p.status === 'planning'
  ).length;
  const openTasksCount = allTasks.filter((t) => t.status !== 'done').length;
  const completedTasksCount = allTasks.filter((t) => t.status === 'done').length;

  return {
    totalRevenue,
    settledInvoiceRevenue: currentLedger.settledInvoiceRevenue,
    settledDirectIncome: currentLedger.settledDirectIncome,
    billedInvoiceTotal,
    paidInvoiceCount: paidInvoices.length,
    totalOrders,
    activeOrderValue,
    totalCustomers,
    activeCustomerCount,
    totalLeads,
    openLeadsCount: openLeads.length,
    pipelineValue,
    wonLeadsCount: wonLeads.length,
    leadConversionRate,
    pendingPaymentsAmount,
    pendingInvoiceCount: unpaidInvoices.length,
    overdueInvoiceCount,
    totalExpenses,
    expenseVoucherCount,
    netMargin,
    inventoryValueCost,
    inventoryRetailValue,
    activeSkuCount: activeProducts.length,
    lowStockSkuCount,
    outOfStockSkuCount,
    activeProjectsCount,
    totalProjectsCount: allProjects.length,
    openTasksCount,
    completedTasksCount,
    comparisons: {
      revenue: computePeriodComparison(totalRevenue, prevRecognizedIncome, range),
      orders: computePeriodComparison(
        totalOrders,
        window.prevStartMs === null ? null : prevOrders.length,
        range
      ),
      customers: computePeriodComparison(
        totalCustomers,
        window.prevStartMs === null ? null : prevCustomers.length,
        range
      ),
      leads: computePeriodComparison(
        totalLeads,
        window.prevStartMs === null ? null : prevLeads.length,
        range
      ),
      expenses: computePeriodComparison(totalExpenses, prevTotalExpenses, range),
      netProfit: computePeriodComparison(netMargin, prevNetMargin, range),
    },
  };
}

export interface AnalyticsErrorViewState {
  showErrorBanner: boolean;
  showFullPageError: boolean;
  preserveBundleMetrics: boolean;
  errorMessage: string | null;
}

/**
 * MEDIUM-3: Resolves error visibility for AnalyticsDashboardView so that a `/analytics/summary`
 * failure is always visible via an AlertBanner even when `WorkspaceContext.bundle` is already loaded.
 */
export function resolveAnalyticsErrorViewState(options: {
  summaryError: string | null;
  hasBundle: boolean;
}): AnalyticsErrorViewState {
  const cleanError =
    typeof options.summaryError === 'string' && options.summaryError.trim() !== ''
      ? options.summaryError.trim()
      : null;

  if (!cleanError) {
    return {
      showErrorBanner: false,
      showFullPageError: false,
      preserveBundleMetrics: options.hasBundle,
      errorMessage: null,
    };
  }

  if (options.hasBundle) {
    return {
      showErrorBanner: true,
      showFullPageError: false,
      preserveBundleMetrics: true,
      errorMessage: cleanError,
    };
  }

  return {
    showErrorBanner: true,
    showFullPageError: true,
    preserveBundleMetrics: false,
    errorMessage: cleanError,
  };
}

/**
 * Tracks in-flight analytics summary requests by organization ID and monotonic request sequence
 * to prevent overlapping requests or stale responses from a previous organization from overwriting current state.
 */
export function createAnalyticsRequestGuard() {
  let activeOrgId: number | null = null;
  let latestRequestId = 0;

  return {
    beginRequest(orgId: number): number {
      activeOrgId = orgId;
      latestRequestId += 1;
      return latestRequestId;
    },
    switchOrganization(orgId: number | null): void {
      activeOrgId = orgId;
      latestRequestId += 1;
    },
    isCurrent(orgId: number, requestId: number): boolean {
      return activeOrgId === orgId && latestRequestId === requestId;
    },
  };
}

export interface FinancialTrendPoint {
  periodKey: string;
  label: string;
  revenue: number;
  ordersValue: number;
  expenses: number;
  orderCount: number;
}

function formatBucketKeyAndLabel(ts: number, range: DashboardDateRange): { key: string; label: string } {
  const d = new Date(ts);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = shortMonths[d.getUTCMonth()] || 'M';

  if (
    range === 'today' ||
    range === '7d' ||
    range === '30d' ||
    range === 'this_month' ||
    range === 'last_month' ||
    range === 'custom'
  ) {
    return {
      key: `${year}-${month}-${day}`,
      label: `${monthName} ${d.getUTCDate()}`,
    };
  }
  return {
    key: `${year}-${month}`,
    label: `${monthName} ${year}`,
  };
}

/**
 * LOW-4.5-2: Aggregates real settled revenue, sales orders, and recognized operating expenses
 * into chronological chart buckets using the exact same `extractRecognizedFinancialEventsInBounds`
 * single-source-of-truth helper as `computeDashboardKpiMetrics` and `computeRecognizedIncomeTotal`.
 * Returns an empty array when no real financial or order records exist in the selected window.
 */
export function buildFinancialTrendSeries(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  range: DashboardDateRange = 'all',
  nowMs: number = Date.now(),
  customBounds?: CustomDateBounds
): FinancialTrendPoint[] {
  const window = resolveDateWindow(range, nowMs, customBounds);
  const ledger = extractRecognizedFinancialEventsInBounds(
    bundle,
    window.startMs,
    window.endMs,
    true
  );
  const orders = filterRecordsByDateWindow(bundle?.orders, window, ['createdAt']);

  const buckets = new Map<string, FinancialTrendPoint>();

  const ensureBucket = (ts: number) => {
    const { key, label } = formatBucketKeyAndLabel(ts, range);
    if (!buckets.has(key)) {
      buckets.set(key, {
        periodKey: key,
        label,
        revenue: 0,
        ordersValue: 0,
        expenses: 0,
        orderCount: 0,
      });
    }
    return buckets.get(key)!;
  };

  for (const ev of ledger.invoiceRevenueEvents) {
    const ts = ev.timestampMs ?? window.endMs;
    const bucket = ensureBucket(ts);
    bucket.revenue = roundCurrency(bucket.revenue + ev.amount);
  }

  for (const ev of ledger.directIncomeEvents) {
    const ts = ev.timestampMs ?? window.endMs;
    const bucket = ensureBucket(ts);
    bucket.revenue = roundCurrency(bucket.revenue + ev.amount);
  }

  for (const ev of ledger.expenseEvents) {
    const ts = ev.timestampMs ?? window.endMs;
    const bucket = ensureBucket(ts);
    bucket.expenses = roundCurrency(bucket.expenses + ev.amount);
  }

  const seenOrderIds = new Set<string>();
  for (const ord of orders) {
    if (!ord || ord.status === 'cancelled') continue;
    const ordIdKey =
      ord.id !== undefined && ord.id !== null && String(ord.id).trim() !== ''
        ? String(ord.id).trim()
        : null;
    if (ordIdKey !== null) {
      if (seenOrderIds.has(ordIdKey)) continue;
      seenOrderIds.add(ordIdKey);
    }
    const ts = parseRecordTimestamp(ord.createdAt);
    if (ts === null) continue;
    const bucket = ensureBucket(ts);
    bucket.ordersValue = roundCurrency(
      bucket.ordersValue + (parsePositiveNumber(ord.totalAmount) ?? 0)
    );
    bucket.orderCount += 1;
  }

  return Array.from(buckets.values()).sort((a, b) => a.periodKey.localeCompare(b.periodKey));
}

export interface LeadStagePoint {
  stage: string;
  label: string;
  count: number;
  value: number;
}

export const LEAD_STAGE_LABELS: Record<string, string> = {
  new: 'New Inbound',
  contacted: 'Contacted',
  qualified: 'Qualified',
  proposal: 'Proposal Sent',
  negotiation: 'Negotiation',
  won: 'Closed Won',
  lost: 'Closed Lost',
};

/**
 * Aggregates real leads by pipeline stage. Returns empty array if no leads exist.
 */
export function buildLeadStageDistribution(
  leads: readonly Record<string, any>[] | undefined | null
): LeadStagePoint[] {
  if (!Array.isArray(leads) || leads.length === 0) {
    return [];
  }

  const map = new Map<string, LeadStagePoint>();
  for (const lead of leads) {
    const rawStage = String(lead.stage || 'new').toLowerCase();
    const label = LEAD_STAGE_LABELS[rawStage] || rawStage;
    if (!map.has(rawStage)) {
      map.set(rawStage, { stage: rawStage, label, count: 0, value: 0 });
    }
    const entry = map.get(rawStage)!;
    entry.count += 1;
    entry.value += Number(lead.estimatedValue) || 0;
  }

  return Array.from(map.values());
}

export interface CustomerGrowthPoint {
  periodKey: string;
  label: string;
  newCustomers: number;
  cumulativeCustomers: number;
}

/**
 * Builds a real customer growth series from customer createdAt timestamps.
 */
export function buildCustomerGrowthSeries(
  customers: readonly Record<string, any>[] | undefined | null,
  range: DashboardDateRange = 'all'
): CustomerGrowthPoint[] {
  if (!Array.isArray(customers) || customers.length === 0) {
    return [];
  }

  const buckets = new Map<string, { key: string; label: string; count: number }>();
  for (const cust of customers) {
    const ts = parseRecordTimestamp(cust.createdAt);
    if (ts === null) continue;
    const { key, label } = formatBucketKeyAndLabel(ts, range);
    if (!buckets.has(key)) {
      buckets.set(key, { key, label, count: 0 });
    }
    buckets.get(key)!.count += 1;
  }

  const sorted = Array.from(buckets.values()).sort((a, b) => a.key.localeCompare(b.key));
  let cumulative = 0;
  return sorted.map((b) => {
    cumulative += b.count;
    return {
      periodKey: b.key,
      label: b.label,
      newCustomers: b.count,
      cumulativeCustomers: cumulative,
    };
  });
}

export interface InventoryMovementPoint {
  type: string;
  label: string;
  transactionCount: number;
  totalUnits: number;
}

export const INVENTORY_MOVEMENT_LABELS: Record<string, string> = {
  in: 'Stock In / Receipts',
  out: 'Stock Out / Fulfillment',
  adjustment: 'Audit Adjustments',
  transfer: 'Warehouse Transfers',
};

/**
 * Aggregates real inventory_transactions by movement type (in, out, adjustment, transfer).
 */
export function buildInventoryMovementSummary(
  transactions: readonly Record<string, any>[] | undefined | null
): InventoryMovementPoint[] {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return [];
  }

  const map = new Map<string, InventoryMovementPoint>();
  for (const tx of transactions) {
    const rawType = String(tx.type || 'adjustment').toLowerCase();
    const label = INVENTORY_MOVEMENT_LABELS[rawType] || rawType;
    if (!map.has(rawType)) {
      map.set(rawType, {
        type: rawType,
        label,
        transactionCount: 0,
        totalUnits: 0,
      });
    }
    const item = map.get(rawType)!;
    item.transactionCount += 1;
    item.totalUnits += Math.abs(Number(tx.quantity) || 0);
  }

  return Array.from(map.values());
}

export interface ProjectStatusPoint {
  status: string;
  label: string;
  count: number;
  budget: number;
}

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
  archived: 'Archived',
};

/**
 * Aggregates real projects by status.
 */
export function buildProjectStatusDistribution(
  projects: readonly Record<string, any>[] | undefined | null
): ProjectStatusPoint[] {
  if (!Array.isArray(projects) || projects.length === 0) {
    return [];
  }

  const map = new Map<string, ProjectStatusPoint>();
  for (const proj of projects) {
    const rawStatus = String(proj.status || 'active').toLowerCase();
    const label = PROJECT_STATUS_LABELS[rawStatus] || rawStatus;
    if (!map.has(rawStatus)) {
      map.set(rawStatus, { status: rawStatus, label, count: 0, budget: 0 });
    }
    const item = map.get(rawStatus)!;
    item.count += 1;
    item.budget += Number(proj.budget) || 0;
  }

  return Array.from(map.values());
}

export interface BusinessActivityItem {
  id: string;
  category: 'order' | 'customer' | 'lead' | 'payment' | 'inventory' | 'invoice' | 'expense';
  moduleId: ModuleId;
  title: string;
  subtitle: string;
  amount: number | null;
  status: string;
  timestampMs: number;
  formattedTime: string;
}

/**
 * Builds a unified chronological feed of real recent business activities
 * across orders, customers, leads, payments, invoices, expenses, and inventory movements,
 * strictly filtered by the active user's role permissions (RBAC).
 */
export function buildRecentBusinessActivity(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  options: {
    effectiveRole: RoleType;
    isSuperAdmin?: boolean;
    limit?: number;
    window?: DateWindow | null;
  }
): BusinessActivityItem[] {
  if (!bundle) return [];

  const { effectiveRole, isSuperAdmin = false, limit = 10, window = null } = options;
  const canViewModule = (moduleId: ModuleId): boolean => {
    const mod = NEXORA_MODULES.find((m) => m.id === moduleId);
    if (!mod) return false;
    return isModuleVisibleInNav(
      mod,
      effectiveRole,
      isSuperAdmin,
      (bundle as any).permissions
    );
  };

  const withinWindow = (ts: number): boolean => {
    if (!window || window.startMs === null) return true;
    if (ts <= 0) return false;
    return ts >= window.startMs && ts <= window.endMs;
  };

  const items: BusinessActivityItem[] = [];

  if (canViewModule('sales-orders') && Array.isArray(bundle.orders)) {
    for (const o of bundle.orders.slice(0, 15)) {
      const ts = parseRecordTimestamp(o.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      items.push({
        id: `order-${o.id}`,
        category: 'order',
        moduleId: 'sales-orders',
        title: `Sales Order ${o.orderNumber || `#${o.id}`}`,
        subtitle: o.customerName || 'Customer Order',
        amount: Number(o.totalAmount) || 0,
        status: String(o.status || 'pending'),
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  if (canViewModule('crm') && Array.isArray(bundle.customers)) {
    for (const c of bundle.customers.slice(0, 15)) {
      const ts = parseRecordTimestamp(c.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      items.push({
        id: `customer-${c.id}`,
        category: 'customer',
        moduleId: 'crm',
        title: c.name || `Customer #${c.id}`,
        subtitle: c.company || c.email || 'CRM Account',
        amount: c.lifetimeValue ? Number(c.lifetimeValue) : null,
        status: String(c.status || 'active'),
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  if (canViewModule('leads') && Array.isArray(bundle.leads)) {
    for (const l of bundle.leads.slice(0, 15)) {
      const ts = parseRecordTimestamp(l.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      items.push({
        id: `lead-${l.id}`,
        category: 'lead',
        moduleId: 'leads',
        title: l.title || `Lead #${l.id}`,
        subtitle: l.contactName || l.email || 'Pipeline Lead',
        amount: Number(l.estimatedValue) || 0,
        status: String(l.stage || 'new'),
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  if (canViewModule('quotations-invoices') && Array.isArray(bundle.payments)) {
    for (const p of bundle.payments.slice(0, 15)) {
      const ts = parseRecordTimestamp(p.paidAt ?? p.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      items.push({
        id: `payment-${p.id}`,
        category: 'payment',
        moduleId: 'quotations-invoices',
        title: `Payment ${p.paymentNumber || `#${p.id}`}`,
        subtitle: `Method: ${String(p.method || 'transfer').toUpperCase()}`,
        amount: Number(p.amount) || 0,
        status: 'settled',
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  if (canViewModule('quotations-invoices') && Array.isArray(bundle.invoices)) {
    for (const inv of bundle.invoices.slice(0, 15)) {
      const ts = parseRecordTimestamp(inv.issueDate ?? inv.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      items.push({
        id: `invoice-${inv.id}`,
        category: 'invoice',
        moduleId: 'quotations-invoices',
        title: `Invoice ${inv.invoiceNumber || `#${inv.id}`}`,
        subtitle: inv.clientName || 'Billed Account',
        amount: Number(inv.totalAmount) || 0,
        status: String(inv.status || 'sent'),
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  if (canViewModule('income-expenses') && Array.isArray(bundle.expenses)) {
    for (const exp of bundle.expenses.slice(0, 15)) {
      const ts = parseRecordTimestamp(exp.incurredAt ?? exp.expenseDate ?? exp.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      items.push({
        id: `expense-${exp.id}`,
        category: 'expense',
        moduleId: 'income-expenses',
        title: `Expense · ${exp.vendor || exp.category || `#${exp.id}`}`,
        subtitle: exp.category || 'Operating Expense Voucher',
        amount: Number(exp.amount) || 0,
        status: String(exp.status || 'approved'),
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  if (canViewModule('products-inventory') && Array.isArray(bundle.inventoryTransactions)) {
    for (const tx of bundle.inventoryTransactions.slice(0, 15)) {
      const ts = parseRecordTimestamp(tx.createdAt) ?? 0;
      if (!withinWindow(ts)) continue;
      const qty = Number(tx.quantity) || 0;
      items.push({
        id: `invtx-${tx.id}`,
        category: 'inventory',
        moduleId: 'products-inventory',
        title: `Stock ${String(tx.type || 'adjustment').toUpperCase()} (${qty > 0 ? `+${qty}` : qty} units)`,
        subtitle: tx.reason || `Product ID #${tx.productId}`,
        amount: null,
        status: String(tx.type || 'adjustment'),
        timestampMs: ts,
        formattedTime: ts > 0 ? new Date(ts).toISOString().split('T')[0] : 'Recorded',
      });
    }
  }

  return items
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, Math.max(1, limit));
}

export interface OperationalOverviewSummary {
  lowStockProducts: {
    id: string | number;
    name: string;
    sku: string;
    availableStock: number;
    reorderLevel: number;
    isOutOfStock: boolean;
  }[];
  pendingOrders: {
    id: string | number;
    orderNumber: string;
    customerName: string;
    totalAmount: number;
    status: string;
  }[];
  outstandingInvoices: {
    id: string | number;
    invoiceNumber: string;
    clientName: string;
    outstandingBalance: number;
    dueDate: string;
    isOverdue: boolean;
  }[];
  upcomingTasks: {
    id: string | number;
    title: string;
    assigneeName: string;
    priority: string;
    status: string;
    dueDate: string;
  }[];
  activeProjects: {
    id: string | number;
    name: string;
    status: string;
    budget: number;
  }[];
  attendanceSummary: {
    totalRecords: number;
    presentCount: number;
    lateCount: number;
    absentCount: number;
    pendingLeaveRequests: number;
  };
  recentNotifications: {
    id: string | number;
    title: string;
    message: string;
    isRead: boolean;
    createdAt: string;
  }[];
}

/**
 * Extracts concise operational overview slices directly from real workspace bundle records.
 */
export function buildOperationalOverviewSummary(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  options?: {
    nowMs?: number;
    timezone?: string | null;
    limit?: number;
  }
): OperationalOverviewSummary {
  const nowMs = options?.nowMs ?? Date.now();
  const limit = Math.max(1, options?.limit ?? 5);
  const effectiveTimezone = resolveSafeTimezone(
    options?.timezone ?? bundle?.organization?.timezone ?? 'UTC'
  );

  const rawProducts = Array.isArray(bundle?.products) ? bundle!.products : [];
  const lowStockProducts = rawProducts
    .filter((p) => p && !p.isArchived)
    .map((p, idx) => {
      const available =
        (Number(p.stockQuantity) || 0) - (Number(p.reservedQuantity) || 0);
      const reorder = Math.max(0, Number(p.reorderLevel ?? 10));
      return {
        id: p.id ?? `prod-${idx}`,
        name: String(p.name || `Product #${p.id ?? idx + 1}`),
        sku: String(p.sku || 'SKU-N/A'),
        availableStock: available,
        reorderLevel: reorder,
        isOutOfStock: available <= 0,
      };
    })
    .filter((p) => p.availableStock <= p.reorderLevel)
    .sort((a, b) => a.availableStock - b.availableStock)
    .slice(0, limit);

  const rawOrders = Array.isArray(bundle?.orders) ? bundle!.orders : [];
  const pendingOrders = rawOrders
    .filter((o) => {
      if (!o) return false;
      const st = String(o.status || 'pending').trim().toLowerCase();
      return st === 'pending' || st === 'processing' || st === 'confirmed' || st === 'draft';
    })
    .slice(0, limit)
    .map((o, idx) => ({
      id: o.id ?? `ord-${idx}`,
      orderNumber: String(o.orderNumber || `ORD-${o.id ?? idx + 1}`),
      customerName: String(o.customerName || 'Customer'),
      totalAmount: roundCurrency(Number(o.totalAmount) || 0),
      status: String(o.status || 'pending'),
    }));

  const ledger = extractRecognizedFinancialEventsInBounds(bundle, null, null, true);
  const outstandingInvoices = ledger.uniqueInvoices
    .map((inv, idx) => {
      const bal = computeInvoiceOutstandingBalance(inv);
      const overdue = isInvoiceOverdue(inv, nowMs, effectiveTimezone);
      return {
        id: inv.id ?? `inv-${idx}`,
        invoiceNumber: String(inv.invoiceNumber || `INV-${inv.id ?? idx + 1}`),
        clientName: String(inv.clientName || 'Client Account'),
        outstandingBalance: bal,
        dueDate: String(inv.dueDate || '—'),
        isOverdue: overdue,
      };
    })
    .filter((inv) => inv.outstandingBalance > 0)
    .sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      return b.outstandingBalance - a.outstandingBalance;
    })
    .slice(0, limit);

  const rawTasks = Array.isArray(bundle?.tasks) ? bundle!.tasks : [];
  const upcomingTasks = rawTasks
    .filter((t) => t && String(t.status || '').toLowerCase() !== 'done')
    .slice(0, limit)
    .map((t, idx) => ({
      id: t.id ?? `task-${idx}`,
      title: String(t.title || `Task #${t.id ?? idx + 1}`),
      assigneeName: String(t.assigneeName || 'Unassigned'),
      priority: String(t.priority || 'medium'),
      status: String(t.status || 'todo'),
      dueDate: String(t.dueDate || '—'),
    }));

  const rawProjects = Array.isArray(bundle?.projects) ? bundle!.projects : [];
  const activeProjects = rawProjects
    .filter((p) => {
      if (!p) return false;
      const st = String(p.status || 'active').toLowerCase();
      return st === 'active' || st === 'planning';
    })
    .slice(0, limit)
    .map((p, idx) => ({
      id: p.id ?? `proj-${idx}`,
      name: String(p.name || `Project #${p.id ?? idx + 1}`),
      status: String(p.status || 'active'),
      budget: roundCurrency(Number(p.budget) || 0),
    }));

  const rawAttendance = Array.isArray(bundle?.attendance) ? bundle!.attendance : [];
  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  for (const rec of rawAttendance) {
    if (!rec) continue;
    const st = String(rec.status || 'present').trim().toLowerCase();
    if (st === 'late') {
      lateCount += 1;
      presentCount += 1;
    } else if (st === 'absent') {
      absentCount += 1;
    } else {
      presentCount += 1;
    }
  }

  const rawLeaves = Array.isArray(bundle?.leaveApplications) ? bundle!.leaveApplications : [];
  const pendingLeaveRequests = rawLeaves.filter(
    (l) => l && String(l.status || 'pending').trim().toLowerCase() === 'pending'
  ).length;

  const rawNotifications = Array.isArray(bundle?.notifications) ? bundle!.notifications : [];
  const recentNotifications = rawNotifications.slice(0, limit).map((n, idx) => ({
    id: n.id ?? `notif-${idx}`,
    title: String(n.title || 'Workspace Notification'),
    message: String(n.message || ''),
    isRead: Boolean(n.isRead),
    createdAt: n.createdAt
      ? new Date(n.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })
      : 'Recent',
  }));

  return {
    lowStockProducts,
    pendingOrders,
    outstandingInvoices,
    upcomingTasks,
    activeProjects,
    attendanceSummary: {
      totalRecords: rawAttendance.length,
      presentCount,
      lateCount,
      absentCount,
      pendingLeaveRequests,
    },
    recentNotifications,
  };
}

