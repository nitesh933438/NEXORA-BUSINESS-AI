import { and, eq, desc, sql, sum } from 'drizzle-orm';
import { db } from './index.ts';
import {
  organizations,
  invoices,
  payments,
  products,
  expenses,
  incomes,
  attendance,
  tasks,
  leads,
  campaigns,
  campaignRecipients,
  marketingSegments,
  conversations,
  conversationMessages,
  orders,
  orderItems,
} from './schema.ts';
import {
  computeInvoiceOutstandingBalance,
  DashboardDateRange,
  extractRecognizedFinancialEventsInBounds,
  isInvoiceOverdue,
  parseRecordTimestamp,
  resolveDateWindow,
  resolveEndOfDayInTimezoneMs,
  resolveSafeTimezone,
  resolveStartOfDayInTimezoneMs,
} from '../lib/dashboardAnalytics.ts';
import { AppSecurityError } from '../lib/validation.ts';
import { resolveUserPermissionsMap } from './repository.ts';

/**
 * SECURE AI DATA TOOLS
 * All functions MUST take organizationId as the first parameter and enforce it in every query
 * as well as in the aggregation layer (defense-in-depth tenant isolation).
 */

export interface AiFinancialDataset {
  organization?: Record<string, any> | null;
  organizations?: readonly Record<string, any>[];
  invoices?: readonly Record<string, any>[];
  payments?: readonly Record<string, any>[];
  incomes?: readonly Record<string, any>[];
  expenses?: readonly Record<string, any>[];
  leads?: readonly Record<string, any>[];
  tasks?: readonly Record<string, any>[];
  products?: readonly Record<string, any>[];
}

export interface AiFinancialTableSelection {
  invoices?: boolean;
  payments?: boolean;
  incomes?: boolean;
  expenses?: boolean;
}

export interface AiFinancialToolLoaders {
  loadOrganization?: (organizationId: number) => Promise<Record<string, any> | null>;
  loadInvoices?: (organizationId: number) => Promise<Record<string, any>[]>;
  loadPayments?: (organizationId: number) => Promise<Record<string, any>[]>;
  loadIncomes?: (organizationId: number) => Promise<Record<string, any>[]>;
  loadExpenses?: (organizationId: number) => Promise<Record<string, any>[]>;
  loadLeadsCount?: (organizationId: number) => Promise<number>;
  loadPendingTasksCount?: (organizationId: number) => Promise<number>;
  loadLowStockProducts?: (organizationId: number) => Promise<Record<string, any>[]>;
}

export interface AiFinancialToolOptions {
  dataset?: AiFinancialDataset;
  loaders?: AiFinancialToolLoaders;
  onQuery?: (tableName: string) => void;
  nowMs?: number;
  timezone?: string | null;
  /** Server-resolved user ID; when provided without `allowedModules`, RBAC is queried from PostgreSQL. */
  actorUserId?: number;
  devRequestedRoleSimulation?: string;
  /** Pre-resolved module view permission map derived from PostgreSQL `roles_permissions` by server/workflow. */
  allowedModules?: Readonly<Record<string, boolean>>;
}

interface LoadedOrganizationFinancialData {
  timezone: string;
  invoices: Record<string, any>[];
  payments: Record<string, any>[];
  incomes: Record<string, any>[];
  expenses: Record<string, any>[];
}

function assertValidOrganizationId(organizationId: number): void {
  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    throw new Error('Invalid organizationId: must be a positive integer.');
  }
}

async function resolveToolAccessMap(
  organizationId: number,
  options: AiFinancialToolOptions | undefined,
  requiredModules: readonly string[]
): Promise<Readonly<Record<string, boolean>> | null> {
  if (options?.allowedModules) {
    return options.allowedModules;
  }
  if (options?.actorUserId !== undefined && options?.actorUserId !== null) {
    const permRes = await resolveUserPermissionsMap(
      options.actorUserId,
      organizationId,
      requiredModules,
      options.devRequestedRoleSimulation
    );
    if (!permRes.allowed) {
      throw new AppSecurityError(
        permRes.statusCode || 403,
        'PERMISSION_DENIED',
        permRes.reason || 'Access denied.'
      );
    }
    return permRes.moduleViewMap;
  }
  return null;
}

function assertModuleAllowed(
  accessMap: Readonly<Record<string, boolean>> | null,
  moduleKey: string,
  message?: string
): void {
  if (!accessMap) return;
  if (accessMap[moduleKey] !== true) {
    throw new AppSecurityError(
      403,
      'PERMISSION_DENIED',
      message || `Permission denied: '${moduleKey}' view access is required.`
    );
  }
}

/**
 * F-1: Strict fail-closed defense-in-depth tenant isolation filter:
 * Every record must be a non-null object with a valid positive safe-integer `organizationId`
 * matching the requested `organizationId`. Records with missing, null, undefined, invalid,
 * or mismatched `organizationId` are rejected.
 */
export function filterRecordsForOrganization<T extends Record<string, any>>(
  records: readonly T[] | undefined | null,
  organizationId: number
): T[] {
  assertValidOrganizationId(organizationId);
  if (!Array.isArray(records) || records.length === 0) return [];
  return records.filter((rec) => {
    if (!rec || typeof rec !== 'object') return false;
    const rawOrgId = rec.organizationId;
    if (rawOrgId === undefined || rawOrgId === null || typeof rawOrgId === 'boolean') {
      return false;
    }
    if (typeof rawOrgId === 'string' && rawOrgId.trim() === '') {
      return false;
    }
    const parsed = Number(rawOrgId);
    return Number.isSafeInteger(parsed) && parsed > 0 && parsed === organizationId;
  });
}

function resolveOrganizationTimezoneFromDataset(
  organizationId: number,
  dataset?: AiFinancialDataset,
  explicitTimezone?: string | null
): string {
  if (explicitTimezone) {
    return resolveSafeTimezone(explicitTimezone);
  }
  if (dataset?.organization && Number(dataset.organization.id) === organizationId) {
    return resolveSafeTimezone(dataset.organization.timezone);
  }
  if (Array.isArray(dataset?.organizations)) {
    const matchedOrg = dataset!.organizations.find((o) => Number(o?.id) === organizationId);
    if (matchedOrg) {
      return resolveSafeTimezone(matchedOrg.timezone);
    }
  }
  return 'UTC';
}

/**
 * Resolves `[startMs, endMs]` date bounds using the organization's IANA timezone:
 * - Supports dashboard range tokens (`'7d'`, `'30d'`, `'90d'`, `'all'`).
 * - Evaluates date-only `YYYY-MM-DD` startDate at `00:00:00.000` in the organization's timezone.
 * - Evaluates date-only `YYYY-MM-DD` endDate at `23:59:59.999` in the organization's timezone.
 * - Evaluates full ISO timestamps directly.
 */
export function resolveAiToolDateBounds(
  startDate?: string,
  endDate?: string,
  timezone?: string | null,
  nowMs: number = Date.now()
): { startMs: number | null; endMs: number | null } {
  const safeTz = resolveSafeTimezone(timezone);
  const trimmedStart = typeof startDate === 'string' ? startDate.trim() : '';
  const trimmedEnd = typeof endDate === 'string' ? endDate.trim() : '';

  if (
    !trimmedEnd &&
    (trimmedStart === '7d' || trimmedStart === '30d' || trimmedStart === '90d' || trimmedStart === 'all')
  ) {
    const win = resolveDateWindow(trimmedStart as DashboardDateRange, nowMs);
    return { startMs: win.startMs, endMs: win.endMs };
  }

  let startMs: number | null = null;
  let endMs: number | null = null;

  if (trimmedStart) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedStart)) {
      startMs = resolveStartOfDayInTimezoneMs(trimmedStart, safeTz);
    } else {
      startMs = parseRecordTimestamp(trimmedStart);
    }
  }

  if (trimmedEnd) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedEnd)) {
      endMs = resolveEndOfDayInTimezoneMs(trimmedEnd, safeTz);
    } else {
      endMs = parseRecordTimestamp(trimmedEnd);
    }
  }

  return { startMs, endMs };
}

/**
 * F-2: Loads only the financial tables requested in `selection`, projecting only the columns
 * required by canonical accounting and receivables helpers.
 *
 * SQL-level date filtering is intentionally NOT applied to `invoices`, `payments`, `incomes`, or `expenses`
 * here because:
 * - Point-in-time receivables (`pendingReceivables`, `overdueInvoiceCount`) require all unpaid invoices.
 * - `LOW-4.5-1` Payment Ledger Authority requires inspecting all settled payment rows (`invoicesWithSettledLedger`)
 *   and invoice totals/statuses to prevent fallback double-counting or cross-reference mismatches.
 * - `incomeDate`/`expenseDate` are stored as `YYYY-MM-DD` text while `incurredAt`/`createdAt` are timestamps,
 *   requiring unified organization-timezone evaluation in `extractRecognizedFinancialEventsInBounds`.
 */
async function loadOrganizationFinancialDataset(
  organizationId: number,
  options?: AiFinancialToolOptions,
  selection: AiFinancialTableSelection = {
    invoices: true,
    payments: true,
    incomes: true,
    expenses: true,
  }
): Promise<LoadedOrganizationFinancialData> {
  assertValidOrganizationId(organizationId);

  const wantInvoices = Boolean(selection.invoices);
  const wantPayments = Boolean(selection.payments);
  const wantIncomes = Boolean(selection.incomes);
  const wantExpenses = Boolean(selection.expenses);

  if (options?.dataset) {
    options.onQuery?.('organizations');
    if (wantInvoices) options.onQuery?.('invoices');
    if (wantPayments) options.onQuery?.('payments');
    if (wantIncomes) options.onQuery?.('incomes');
    if (wantExpenses) options.onQuery?.('expenses');

    const timezone = resolveOrganizationTimezoneFromDataset(
      organizationId,
      options.dataset,
      options.timezone
    );
    return {
      timezone,
      invoices: wantInvoices ? filterRecordsForOrganization(options.dataset.invoices, organizationId) : [],
      payments: wantPayments ? filterRecordsForOrganization(options.dataset.payments, organizationId) : [],
      incomes: wantIncomes ? filterRecordsForOrganization(options.dataset.incomes, organizationId) : [],
      expenses: wantExpenses ? filterRecordsForOrganization(options.dataset.expenses, organizationId) : [],
    };
  }

  const loaders = options?.loaders;

  const loadOrgPromise = (async () => {
    options?.onQuery?.('organizations');
    if (loaders?.loadOrganization) {
      return await loaders.loadOrganization(organizationId);
    }
    const rows = await db
      .select({ id: organizations.id, timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return rows[0] ?? null;
  })();

  const loadInvoicesPromise = wantInvoices
    ? (async () => {
        options?.onQuery?.('invoices');
        if (loaders?.loadInvoices) {
          return await loaders.loadInvoices(organizationId);
        }
        return await db
          .select({
            id: invoices.id,
            organizationId: invoices.organizationId,
            customerId: invoices.customerId,
            invoiceNumber: invoices.invoiceNumber,
            clientName: invoices.clientName,
            status: invoices.status,
            dueDate: invoices.dueDate,
            totalAmount: invoices.totalAmount,
            amountPaid: invoices.amountPaid,
            balanceDue: invoices.balanceDue,
            createdAt: invoices.createdAt,
            updatedAt: invoices.updatedAt,
          })
          .from(invoices)
          .where(eq(invoices.organizationId, organizationId))
          .orderBy(desc(invoices.createdAt));
      })()
    : Promise.resolve<Record<string, any>[]>([]);

  const loadPaymentsPromise = wantPayments
    ? (async () => {
        options?.onQuery?.('payments');
        if (loaders?.loadPayments) {
          return await loaders.loadPayments(organizationId);
        }
        return await db
          .select({
            id: payments.id,
            organizationId: payments.organizationId,
            invoiceId: payments.invoiceId,
            amount: payments.amount,
            method: payments.method,
            referenceNumber: payments.referenceNumber,
            paidAt: payments.paidAt,
          })
          .from(payments)
          .where(eq(payments.organizationId, organizationId))
          .orderBy(desc(payments.paidAt));
      })()
    : Promise.resolve<Record<string, any>[]>([]);

  const loadIncomesPromise = wantIncomes
    ? (async () => {
        options?.onQuery?.('incomes');
        if (loaders?.loadIncomes) {
          return await loaders.loadIncomes(organizationId);
        }
        return await db
          .select({
            id: incomes.id,
            organizationId: incomes.organizationId,
            incomeNumber: incomes.incomeNumber,
            status: incomes.status,
            amount: incomes.amount,
            referenceNumber: incomes.referenceNumber,
            incomeDate: incomes.incomeDate,
            createdAt: incomes.createdAt,
          })
          .from(incomes)
          .where(eq(incomes.organizationId, organizationId))
          .orderBy(desc(incomes.createdAt));
      })()
    : Promise.resolve<Record<string, any>[]>([]);

  const loadExpensesPromise = wantExpenses
    ? (async () => {
        options?.onQuery?.('expenses');
        if (loaders?.loadExpenses) {
          return await loaders.loadExpenses(organizationId);
        }
        return await db
          .select({
            id: expenses.id,
            organizationId: expenses.organizationId,
            amount: expenses.amount,
            status: expenses.status,
            expenseDate: expenses.expenseDate,
            incurredAt: expenses.incurredAt,
          })
          .from(expenses)
          .where(eq(expenses.organizationId, organizationId))
          .orderBy(desc(expenses.incurredAt));
      })()
    : Promise.resolve<Record<string, any>[]>([]);

  const [orgRow, invoiceRows, paymentRows, incomeRows, expenseRows] = await Promise.all([
    loadOrgPromise,
    loadInvoicesPromise,
    loadPaymentsPromise,
    loadIncomesPromise,
    loadExpensesPromise,
  ]);

  const timezone = resolveSafeTimezone(options?.timezone ?? orgRow?.timezone ?? 'UTC');

  return {
    timezone,
    invoices: filterRecordsForOrganization(invoiceRows, organizationId),
    payments: filterRecordsForOrganization(paymentRows, organizationId),
    incomes: filterRecordsForOrganization(incomeRows, organizationId),
    expenses: filterRecordsForOrganization(expenseRows, organizationId),
  };
}

function roundCurrency(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

function isInvoiceInBounds(
  inv: Record<string, any>,
  startMs: number | null,
  endMs: number | null
): boolean {
  if (startMs === null && endMs === null) return true;
  const ts = parseRecordTimestamp(inv.issueDate ?? inv.createdAt);
  if (ts === null) return startMs === null;
  if (startMs !== null && ts < startMs) return false;
  if (endMs !== null && ts > endMs) return false;
  return true;
}

function computeRevenueStatsFromData(
  data: LoadedOrganizationFinancialData,
  startMs: number | null,
  endMs: number | null,
  nowMs: number,
  precomputedLedger?: ReturnType<typeof extractRecognizedFinancialEventsInBounds>
) {
  const ledger =
    precomputedLedger ??
    extractRecognizedFinancialEventsInBounds(
      {
        invoices: data.invoices,
        payments: data.payments,
        incomes: data.incomes,
      },
      startMs,
      endMs,
      true
    );

  const invoicesInWindow = ledger.uniqueInvoices.filter((inv) =>
    isInvoiceInBounds(inv, startMs, endMs)
  );
  const activeInvoicesInWindow = invoicesInWindow.filter((inv) => {
    const st = String(inv.status || '').trim().toLowerCase();
    return st !== 'cancelled' && st !== 'draft';
  });
  const paidInvoicesInWindow = activeInvoicesInWindow.filter(
    (inv) => String(inv.status || '').trim().toLowerCase() === 'paid'
  );
  const partiallyPaidInvoicesInWindow = activeInvoicesInWindow.filter(
    (inv) => String(inv.status || '').trim().toLowerCase() === 'partially_paid'
  );

  const billedInvoiceTotal = activeInvoicesInWindow.reduce((sum, inv) => {
    const num = Number(inv.totalAmount);
    return Number.isFinite(num) && num > 0 ? roundCurrency(sum + num) : sum;
  }, 0);

  const unpaidInvoices = ledger.uniqueInvoices.filter(
    (inv) => computeInvoiceOutstandingBalance(inv) > 0
  );
  const pendingReceivables = unpaidInvoices.reduce(
    (sum, inv) => roundCurrency(sum + computeInvoiceOutstandingBalance(inv)),
    0
  );
  const overdueInvoiceCount = unpaidInvoices.filter((inv) =>
    isInvoiceOverdue(inv, nowMs, data.timezone)
  ).length;

  return {
    totalRevenue: ledger.totalRecognizedIncome,
    paidRevenue: ledger.settledInvoiceRevenue,
    settledInvoiceRevenue: ledger.settledInvoiceRevenue,
    settledDirectIncome: ledger.settledDirectIncome,
    billedInvoiceTotal,
    pendingReceivables,
    invoiceCount: activeInvoicesInWindow.length,
    paidInvoiceCount: paidInvoicesInWindow.length,
    partiallyPaidInvoiceCount: partiallyPaidInvoicesInWindow.length,
    pendingInvoiceCount: unpaidInvoices.length,
    overdueInvoiceCount,
  };
}

function computeProfitLossFromData(
  data: LoadedOrganizationFinancialData,
  startMs: number | null,
  endMs: number | null,
  precomputedLedger?: ReturnType<typeof extractRecognizedFinancialEventsInBounds>
) {
  const ledger =
    precomputedLedger ??
    extractRecognizedFinancialEventsInBounds(
      {
        invoices: data.invoices,
        payments: data.payments,
        incomes: data.incomes,
        expenses: data.expenses,
      },
      startMs,
      endMs,
      true
    );

  const incomeTotal = ledger.totalRecognizedIncome;
  const expenseTotal = ledger.totalExpenses;
  const netProfit = roundCurrency(incomeTotal - expenseTotal);

  return {
    income: incomeTotal,
    settledInvoiceRevenue: ledger.settledInvoiceRevenue,
    settledDirectIncome: ledger.settledDirectIncome,
    expenses: expenseTotal,
    expenseVoucherCount: ledger.recognizedExpenseCount,
    netProfit,
  };
}

/**
 * LOW-4.5-4 & F-2: Computes organization-scoped revenue and invoice statistics using the same
 * authoritative payment ledger, header fallback, direct income deduplication, and receivable rules
 * as the dashboard, while selectively skipping `expenses` table reads.
 */
export async function getRevenueStats(
  organizationId: number,
  startDate?: string,
  endDate?: string,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, [
    'quotations-invoices',
    'income-expenses',
  ]);
  assertModuleAllowed(
    accessMap,
    'quotations-invoices',
    'Permission denied: Quotations & Invoices view access is required for revenue statistics.'
  );
  const allowDirectIncome = !accessMap || accessMap['income-expenses'] === true;

  const nowMs = options?.nowMs ?? Date.now();
  const data = await loadOrganizationFinancialDataset(organizationId, options, {
    invoices: true,
    payments: true,
    incomes: allowDirectIncome,
    expenses: false,
  });
  const { startMs, endMs } = resolveAiToolDateBounds(startDate, endDate, data.timezone, nowMs);
  const stats = computeRevenueStatsFromData(data, startMs, endMs, nowMs);
  if (!allowDirectIncome) {
    return {
      ...stats,
      settledDirectIncome: null,
      restrictedMetrics: ['settledDirectIncome'],
      restrictionNote: 'Direct income ledger requires income-expenses view access.',
    };
  }
  return stats;
}

/**
 * LOW-4.5-4: Computes organization-scoped Profit & Loss using the exact same recognized income
 * (settled payments + header-only fallback + deduplicated paid direct income) and recognized
 * operating expense (`approved`, `paid`, `reimbursed`) rules as the dashboard.
 */
export async function getProfitLoss(
  organizationId: number,
  startDate?: string,
  endDate?: string,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, [
    'quotations-invoices',
    'income-expenses',
  ]);
  assertModuleAllowed(
    accessMap,
    'quotations-invoices',
    'Permission denied: Quotations & Invoices view access is required for Profit & Loss.'
  );
  assertModuleAllowed(
    accessMap,
    'income-expenses',
    'Permission denied: Income & Expenses view access is required for Profit & Loss.'
  );

  const nowMs = options?.nowMs ?? Date.now();
  const data = await loadOrganizationFinancialDataset(organizationId, options, {
    invoices: true,
    payments: true,
    incomes: true,
    expenses: true,
  });
  const { startMs, endMs } = resolveAiToolDateBounds(startDate, endDate, data.timezone, nowMs);
  return computeProfitLossFromData(data, startMs, endMs);
}

export async function getTopSellingProducts(
  organizationId: number,
  limit = 5,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, [
    'products-inventory',
    'sales-orders',
  ]);
  assertModuleAllowed(
    accessMap,
    'products-inventory',
    'Permission denied: Products & Inventory view access is required for top-selling products.'
  );
  assertModuleAllowed(
    accessMap,
    'sales-orders',
    'Permission denied: Sales & Orders view access is required for top-selling products.'
  );

  const safeLimit = Number.isSafeInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 50) : 5;
  const result = await db
    .select({
      id: products.id,
      name: products.name,
      sku: products.sku,
      unitPrice: products.unitPrice,
      stockQuantity: products.stockQuantity,
      unitsSold: sum(orderItems.quantity),
    })
    .from(products)
    .leftJoin(orderItems, eq(products.id, orderItems.productId))
    .leftJoin(orders, and(eq(orderItems.orderId, orders.id), sql`${orders.status} != 'cancelled'`))
    .where(and(eq(products.organizationId, organizationId), eq(products.isArchived, false)))
    .groupBy(products.id)
    .orderBy(desc(sum(orderItems.quantity)), desc(products.stockQuantity))
    .limit(safeLimit);

  return result;
}

/**
 * F-2 & MEDIUM-2: Selectively loads only `organizations` and `invoices` (never `payments`, `incomes`, or `expenses`),
 * never loads or returns `clientEmail`, and strips `clientName` / `customerId` whenever `crm:view` is denied.
 */
export async function getUnpaidInvoices(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, [
    'quotations-invoices',
    'crm',
  ]);
  assertModuleAllowed(
    accessMap,
    'quotations-invoices',
    'Permission denied: Quotations & Invoices view access is required for unpaid invoices.'
  );
  const allowCrmIdentity = !accessMap || accessMap['crm'] === true;

  const nowMs = options?.nowMs ?? Date.now();
  const data = await loadOrganizationFinancialDataset(organizationId, options, {
    invoices: true,
    payments: false,
    incomes: false,
    expenses: false,
  });

  const ledger = extractRecognizedFinancialEventsInBounds(
    { invoices: data.invoices },
    null,
    null,
    true
  );

  return ledger.uniqueInvoices
    .filter((inv) => computeInvoiceOutstandingBalance(inv) > 0)
    .map((inv) => {
      const {
        clientEmail: _omittedEmail,
        clientAddress: _omittedAddress,
        clientTaxId: _omittedTaxId,
        notes: _omittedNotes,
        customerId,
        clientName,
        ...safeInv
      } = inv;

      return {
        ...safeInv,
        ...(allowCrmIdentity
          ? { clientName, customerId }
          : { clientName: 'Restricted Customer', customerId: null, crmPiiRedacted: true }),
        outstandingBalance: computeInvoiceOutstandingBalance(inv),
        isOverdue: isInvoiceOverdue(inv, nowMs, data.timezone),
      };
    });
}

export async function getLowStockProducts(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, ['products-inventory']);
  assertModuleAllowed(
    accessMap,
    'products-inventory',
    'Permission denied: Products & Inventory view access is required for low-stock products.'
  );

  const rows = await db
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      category: products.category,
      unitPrice: products.unitPrice,
      stockQuantity: products.stockQuantity,
      reservedQuantity: products.reservedQuantity,
      reorderLevel: products.reorderLevel,
    })
    .from(products)
    .where(
      and(
        eq(products.organizationId, organizationId),
        eq(products.isArchived, false),
        sql`(${products.stockQuantity} - ${products.reservedQuantity}) <= ${products.reorderLevel}`
      )
    );

  return rows.map((row) => ({
    ...row,
    availableStock: Number(row.stockQuantity || 0) - Number(row.reservedQuantity || 0),
  }));
}

export async function getAttendanceSummary(
  organizationId: number,
  date?: string,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, ['attendance']);
  assertModuleAllowed(
    accessMap,
    'attendance',
    'Permission denied: Attendance view access is required for attendance summary.'
  );

  const targetDate = date || new Date().toISOString().split('T')[0];
  const records = await db
    .select({
      status: attendance.status,
    })
    .from(attendance)
    .where(and(eq(attendance.organizationId, organizationId), eq(attendance.date, targetDate)));

  return {
    date: targetDate,
    present: records.filter((r) => r.status === 'present').length,
    absent: records.filter((r) => r.status === 'absent').length,
    totalRecords: records.length,
  };
}

export async function getOverdueTasks(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, ['projects-tasks']);
  assertModuleAllowed(
    accessMap,
    'projects-tasks',
    'Permission denied: Projects & Tasks view access is required for overdue tasks.'
  );

  const today = new Date().toISOString().split('T')[0];
  return await db
    .select({
      id: tasks.id,
      organizationId: tasks.organizationId,
      projectId: tasks.projectId,
      title: tasks.title,
      priority: tasks.priority,
      status: tasks.status,
      dueDate: tasks.dueDate,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, organizationId),
        sql`${tasks.status} != 'done'`,
        sql`${tasks.dueDate} < ${today}`
      )
    );
}

async function loadOperationalSummaryCounts(
  organizationId: number,
  options?: AiFinancialToolOptions,
  selection: { leads: boolean; tasks: boolean; products: boolean } = {
    leads: true,
    tasks: true,
    products: true,
  }
): Promise<{
  activeLeads: number | null;
  pendingTasks: number | null;
  lowStockAlerts: number | null;
}> {
  if (options?.dataset) {
    let activeLeads: number | null = null;
    let pendingTasks: number | null = null;
    let lowStockAlerts: number | null = null;

    if (selection.leads) {
      options.onQuery?.('leads');
      activeLeads = filterRecordsForOrganization(options.dataset.leads, organizationId).length;
    }
    if (selection.tasks) {
      options.onQuery?.('tasks');
      pendingTasks = filterRecordsForOrganization(options.dataset.tasks, organizationId).filter(
        (t) => t.status !== 'done'
      ).length;
    }
    if (selection.products) {
      options.onQuery?.('products');
      lowStockAlerts = filterRecordsForOrganization(
        options.dataset.products,
        organizationId
      ).filter(
        (p) =>
          !p.isArchived &&
          (Number(p.stockQuantity) || 0) - (Number(p.reservedQuantity) || 0) <=
            Number(p.reorderLevel ?? 10)
      ).length;
    }
    return { activeLeads, pendingTasks, lowStockAlerts };
  }

  const loaders = options?.loaders;

  const [activeLeads, pendingTasks, lowStockAlerts] = await Promise.all([
    selection.leads
      ? (async () => {
          options?.onQuery?.('leads');
          if (loaders?.loadLeadsCount) {
            return await loaders.loadLeadsCount(organizationId);
          }
          const rows = await db
            .select({ count: sql`count(*)` })
            .from(leads)
            .where(eq(leads.organizationId, organizationId));
          return Number(rows[0]?.count ?? 0);
        })()
      : Promise.resolve<number | null>(null),
    selection.tasks
      ? (async () => {
          options?.onQuery?.('tasks');
          if (loaders?.loadPendingTasksCount) {
            return await loaders.loadPendingTasksCount(organizationId);
          }
          const rows = await db
            .select({ count: sql`count(*)` })
            .from(tasks)
            .where(and(eq(tasks.organizationId, organizationId), sql`${tasks.status} != 'done'`));
          return Number(rows[0]?.count ?? 0);
        })()
      : Promise.resolve<number | null>(null),
    selection.products
      ? (async () => {
          options?.onQuery?.('products');
          if (loaders?.loadLowStockProducts) {
            return filterRecordsForOrganization(
              await loaders.loadLowStockProducts(organizationId),
              organizationId
            ).length;
          }
          const rows = await db
            .select({ id: products.id })
            .from(products)
            .where(
              and(
                eq(products.organizationId, organizationId),
                eq(products.isArchived, false),
                sql`(${products.stockQuantity} - ${products.reservedQuantity}) <= ${products.reorderLevel}`
              )
            );
          return rows.length;
        })()
      : Promise.resolve<number | null>(null),
  ]);

  return {
    activeLeads,
    pendingTasks,
    lowStockAlerts,
  };
}

export async function getBusinessPerformanceSummary(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, [
    'quotations-invoices',
    'income-expenses',
    'leads',
    'projects-tasks',
    'products-inventory',
  ]);

  if (!accessMap) {
    const [rev, operational] = await Promise.all([
      getRevenueStats(organizationId, undefined, undefined, options),
      loadOperationalSummaryCounts(organizationId, options),
    ]);

    return {
      totalRevenue: rev.totalRevenue || 0,
      paidRevenue: rev.paidRevenue || 0,
      pendingReceivables: rev.pendingReceivables || 0,
      activeLeads: operational.activeLeads ?? 0,
      pendingTasks: operational.pendingTasks ?? 0,
      lowStockAlerts: operational.lowStockAlerts ?? 0,
    };
  }

  const allowRevenue = accessMap['quotations-invoices'] === true;
  const allowDirectIncome = accessMap['income-expenses'] === true;
  const allowLeads = accessMap['leads'] === true;
  const allowTasks = accessMap['projects-tasks'] === true;
  const allowInventory = accessMap['products-inventory'] === true;

  if (!allowRevenue && !allowLeads && !allowTasks && !allowInventory) {
    throw new AppSecurityError(
      403,
      'PERMISSION_DENIED',
      'Permission denied: insufficient module permissions to read business performance summary.'
    );
  }

  const nowMs = options?.nowMs ?? Date.now();
  const [financialData, operational] = await Promise.all([
    allowRevenue
      ? loadOrganizationFinancialDataset(organizationId, options, {
          invoices: true,
          payments: true,
          incomes: allowDirectIncome,
          expenses: false,
        })
      : Promise.resolve<LoadedOrganizationFinancialData | null>(null),
    loadOperationalSummaryCounts(organizationId, options, {
      leads: allowLeads,
      tasks: allowTasks,
      products: allowInventory,
    }),
  ]);

  const rev = financialData
    ? computeRevenueStatsFromData(financialData, null, null, nowMs)
    : null;

  const restrictedMetrics: string[] = [];
  const restrictionReasons: Record<string, string> = {};
  const result: Record<string, any> = {};

  if (rev) {
    result.totalRevenue = rev.totalRevenue || 0;
    result.paidRevenue = rev.paidRevenue || 0;
    result.pendingReceivables = rev.pendingReceivables || 0;
    if (!allowDirectIncome) {
      restrictedMetrics.push('settledDirectIncome');
      restrictionReasons.settledDirectIncome = 'Permission denied: income-expenses:view required.';
    }
  } else {
    restrictedMetrics.push('revenue');
    restrictionReasons.revenue = 'Permission denied: quotations-invoices:view required.';
  }

  if (allowLeads) {
    result.activeLeads = operational.activeLeads ?? 0;
  } else {
    restrictedMetrics.push('activeLeads');
    restrictionReasons.activeLeads = 'Permission denied: leads:view required.';
  }

  if (allowTasks) {
    result.pendingTasks = operational.pendingTasks ?? 0;
  } else {
    restrictedMetrics.push('pendingTasks');
    restrictionReasons.pendingTasks = 'Permission denied: projects-tasks:view required.';
  }

  if (allowInventory) {
    result.lowStockAlerts = operational.lowStockAlerts ?? 0;
  } else {
    restrictedMetrics.push('lowStockAlerts');
    restrictionReasons.lowStockAlerts = 'Permission denied: products-inventory:view required.';
  }

  if (restrictedMetrics.length > 0) {
    result.restrictedMetrics = restrictedMetrics;
    result.restrictionReasons = restrictionReasons;
  }

  return result;
}

export interface OrganizationAnalyticsSummaryBundle {
  summary: Record<string, any>;
  revenue: any;
  profitLoss: any;
  restrictedSections?: string[];
  restrictionReasons?: Record<string, string>;
}

/**
 * F-2 & MEDIUM-2: Single-request analytics summary bundle used by `/api/organizations/:orgId/analytics/summary`.
 * Loads only authorized organization-scoped tables ONCE per request and enforces strict RBAC without
 * returning fabricated zeros for unauthorized modules.
 */
export async function getOrganizationAnalyticsSummaryBundle(
  organizationId: number,
  options?: AiFinancialToolOptions
): Promise<OrganizationAnalyticsSummaryBundle> {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, [
    'analytics-reports',
    'quotations-invoices',
    'income-expenses',
    'leads',
    'projects-tasks',
    'products-inventory',
  ]);
  assertModuleAllowed(
    accessMap,
    'analytics-reports',
    'Permission denied: Analytics & Reports view access is required.'
  );

  const nowMs = options?.nowMs ?? Date.now();
  const allowBilling = !accessMap || accessMap['quotations-invoices'] === true;
  const allowExpenses = !accessMap || accessMap['income-expenses'] === true;
  const allowLeads = !accessMap || accessMap['leads'] === true;
  const allowTasks = !accessMap || accessMap['projects-tasks'] === true;
  const allowInventory = !accessMap || accessMap['products-inventory'] === true;

  const needFinancialDataset = allowBilling || allowExpenses;

  const [financialData, operational] = await Promise.all([
    needFinancialDataset
      ? loadOrganizationFinancialDataset(organizationId, options, {
          invoices: allowBilling,
          payments: allowBilling,
          incomes: allowBilling && allowExpenses,
          expenses: allowExpenses,
        })
      : Promise.resolve<LoadedOrganizationFinancialData | null>(null),
    loadOperationalSummaryCounts(organizationId, options, {
      leads: allowLeads,
      tasks: allowTasks,
      products: allowInventory,
    }),
  ]);

  const ledger = financialData
    ? extractRecognizedFinancialEventsInBounds(
        {
          invoices: financialData.invoices,
          payments: financialData.payments,
          incomes: financialData.incomes,
          expenses: financialData.expenses,
        },
        null,
        null,
        true
      )
    : null;

  const revenue =
    allowBilling && financialData && ledger
      ? computeRevenueStatsFromData(financialData, null, null, nowMs, ledger)
      : null;

  const profitLoss =
    allowBilling && allowExpenses && financialData && ledger
      ? computeProfitLossFromData(financialData, null, null, ledger)
      : null;

  if (!accessMap) {
    const summary = {
      totalRevenue: revenue?.totalRevenue || 0,
      paidRevenue: revenue?.paidRevenue || 0,
      pendingReceivables: revenue?.pendingReceivables || 0,
      activeLeads: operational.activeLeads ?? 0,
      pendingTasks: operational.pendingTasks ?? 0,
      lowStockAlerts: operational.lowStockAlerts ?? 0,
    };

    return {
      summary,
      revenue,
      profitLoss,
    };
  }

  const restrictedSections: string[] = [];
  const restrictionReasons: Record<string, string> = {};
  const summary: Record<string, any> = {};

  if (revenue) {
    summary.totalRevenue = revenue.totalRevenue || 0;
    summary.paidRevenue = revenue.paidRevenue || 0;
    summary.pendingReceivables = revenue.pendingReceivables || 0;
  } else {
    restrictedSections.push('revenue');
    restrictionReasons.revenue = 'Permission denied: quotations-invoices:view required.';
  }

  if (!profitLoss) {
    restrictedSections.push('profitLoss');
    restrictionReasons.profitLoss = !allowBilling
      ? 'Permission denied: quotations-invoices:view required.'
      : 'Permission denied: income-expenses:view required.';
  }

  if (allowLeads) {
    summary.activeLeads = operational.activeLeads ?? 0;
  } else {
    restrictedSections.push('leads');
    restrictionReasons.leads = 'Permission denied: leads:view required.';
  }

  if (allowTasks) {
    summary.pendingTasks = operational.pendingTasks ?? 0;
  } else {
    restrictedSections.push('tasks');
    restrictionReasons.tasks = 'Permission denied: projects-tasks:view required.';
  }

  if (allowInventory) {
    summary.lowStockAlerts = operational.lowStockAlerts ?? 0;
  } else {
    restrictedSections.push('inventory');
    restrictionReasons.inventory = 'Permission denied: products-inventory:view required.';
  }

  return {
    summary,
    revenue,
    profitLoss,
    ...(restrictedSections.length > 0
      ? { restrictedSections, restrictionReasons }
      : {}),
  };
}

export async function getCampaignStats(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, ['marketing-campaigns']);
  assertModuleAllowed(
    accessMap,
    'marketing-campaigns',
    'Permission denied: Marketing & Campaigns view access is required for campaign statistics.'
  );

  const result = await db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      conversions: campaigns.conversions,
      recipientCount: sql`count(${campaignRecipients.id})`,
    })
    .from(campaigns)
    .leftJoin(campaignRecipients, eq(campaigns.id, campaignRecipients.campaignId))
    .where(eq(campaigns.organizationId, organizationId))
    .groupBy(campaigns.id)
    .orderBy(desc(campaigns.createdAt))
    .limit(5);

  return result;
}

export async function getCommunicationSummary(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, ['whatsapp']);
  assertModuleAllowed(
    accessMap,
    'whatsapp',
    'Permission denied: WhatsApp / Unified Inbox view access is required for communication summary.'
  );

  const [convCount, msgCount] = await Promise.all([
    db.select({ count: sql`count(*)` }).from(conversations).where(eq(conversations.organizationId, organizationId)),
    db.select({ count: sql`count(*)` })
      .from(conversationMessages)
      .innerJoin(conversations, eq(conversationMessages.conversationId, conversations.id))
      .where(eq(conversations.organizationId, organizationId))
  ]);

  return {
    activeConversations: convCount[0].count,
    totalMessagesExchanged: msgCount[0].count,
  };
}

export async function getMarketingSegments(
  organizationId: number,
  options?: AiFinancialToolOptions
) {
  assertValidOrganizationId(organizationId);
  const accessMap = await resolveToolAccessMap(organizationId, options, ['marketing-campaigns']);
  assertModuleAllowed(
    accessMap,
    'marketing-campaigns',
    'Permission denied: Marketing & Campaigns view access is required for marketing segments.'
  );

  return await db
    .select()
    .from(marketingSegments)
    .where(eq(marketingSegments.organizationId, organizationId))
    .orderBy(desc(marketingSegments.updatedAt));
}
