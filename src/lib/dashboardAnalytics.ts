import { ModuleId, RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { isModuleVisibleInNav } from './appShell.ts';
import { NEXORA_MODULES } from '../config/modules.ts';

export type DashboardDateRange = '7d' | '30d' | '90d' | 'all';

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
  nowMs: number = Date.now()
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

export interface DashboardKpiMetrics {
  totalRevenue: number;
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
  };
}

/**
 * Computes all 8 executive dashboard KPI groups strictly from real PostgreSQL bundle data.
 * Zero hardcoded demo metrics or fabricated multipliers.
 */
export function computeDashboardKpiMetrics(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  range: DashboardDateRange = 'all',
  nowMs: number = Date.now()
): DashboardKpiMetrics {
  const window = resolveDateWindow(range, nowMs);

  const allInvoices = Array.isArray(bundle?.invoices) ? bundle!.invoices : [];
  const allOrders = Array.isArray(bundle?.orders) ? bundle!.orders : [];
  const allCustomers = Array.isArray(bundle?.customers) ? bundle!.customers : [];
  const allLeads = Array.isArray(bundle?.leads) ? bundle!.leads : [];
  const allExpenses = Array.isArray(bundle?.expenses) ? bundle!.expenses : [];
  const allProducts = Array.isArray(bundle?.products) ? bundle!.products : [];
  const allProjects = Array.isArray(bundle?.projects) ? bundle!.projects : [];
  const allTasks = Array.isArray(bundle?.tasks) ? bundle!.tasks : [];

  const invoicesInWindow = filterRecordsByDateWindow(allInvoices, window, [
    'issueDate',
    'createdAt',
  ]);
  const ordersInWindow = filterRecordsByDateWindow(allOrders, window, ['createdAt']);
  const customersInWindow = filterRecordsByDateWindow(allCustomers, window, ['createdAt']);
  const leadsInWindow = filterRecordsByDateWindow(allLeads, window, ['createdAt']);
  const expensesInWindow = filterRecordsByDateWindow(allExpenses, window, [
    'incurredAt',
    'expenseDate',
    'createdAt',
  ]);

  // Previous period slices for truthful period-over-period comparisons
  const prevInvoices = filterRecordsInEpochRange(
    allInvoices,
    window.prevStartMs,
    window.prevEndMs,
    ['issueDate', 'createdAt']
  );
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
  const prevExpenses = filterRecordsInEpochRange(
    allExpenses,
    window.prevStartMs,
    window.prevEndMs,
    ['incurredAt', 'expenseDate', 'createdAt']
  );

  // 1. Revenue (Paid invoices settled revenue, plus total billed non-cancelled invoices)
  const paidInvoices = invoicesInWindow.filter((inv) => inv.status === 'paid');
  const totalRevenue = paidInvoices.reduce(
    (sum, inv) => sum + (Number(inv.totalAmount) || 0),
    0
  );
  const billedInvoiceTotal = invoicesInWindow
    .filter((inv) => inv.status !== 'cancelled')
    .reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0);

  const prevPaidRevenue = prevInvoices
    .filter((inv) => inv.status === 'paid')
    .reduce((sum, inv) => sum + (Number(inv.totalAmount) || 0), 0);

  // 2. Orders
  const nonCancelledOrders = ordersInWindow.filter((o) => o.status !== 'cancelled');
  const totalOrders = ordersInWindow.length;
  const activeOrderValue = nonCancelledOrders.reduce(
    (sum, o) => sum + (Number(o.totalAmount) || 0),
    0
  );

  // 3. Customers
  const totalCustomers = customersInWindow.length;
  const activeCustomerCount = customersInWindow.filter(
    (c) => !c.status || c.status === 'active'
  ).length;

  // 4. Leads & Pipeline
  const totalLeads = leadsInWindow.length;
  const openLeads = leadsInWindow.filter(
    (l) => l.stage !== 'won' && l.stage !== 'lost'
  );
  const wonLeads = leadsInWindow.filter((l) => l.stage === 'won');
  const pipelineValue = leadsInWindow
    .filter((l) => l.stage !== 'lost')
    .reduce((sum, l) => sum + (Number(l.estimatedValue) || 0), 0);
  const leadConversionRate =
    totalLeads > 0 ? Math.round((wonLeads.length / totalLeads) * 1000) / 10 : null;

  // 5. Pending Payments (Unpaid & Partially Paid Invoices across current ledger)
  const unpaidInvoices = allInvoices.filter(
    (inv) => inv.status !== 'paid' && inv.status !== 'cancelled' && inv.status !== 'draft'
  );
  const pendingPaymentsAmount = unpaidInvoices.reduce((sum, inv) => {
    const balance =
      inv.balanceDue !== undefined && inv.balanceDue !== null
        ? Number(inv.balanceDue)
        : Number(inv.totalAmount || 0) - Number(inv.paidAmount || 0);
    return sum + Math.max(0, Number.isFinite(balance) ? balance : 0);
  }, 0);
  const overdueInvoiceCount = unpaidInvoices.filter(
    (inv) => inv.status === 'overdue'
  ).length;

  // 6. Operating Expenses
  const totalExpenses = expensesInWindow.reduce(
    (sum, e) => sum + (Number(e.amount) || 0),
    0
  );
  const prevTotalExpenses = prevExpenses.reduce(
    (sum, e) => sum + (Number(e.amount) || 0),
    0
  );

  // 7. Inventory Value (Current active catalog state)
  const activeProducts = allProducts.filter((p) => !p.isArchived);
  const inventoryValueCost = activeProducts.reduce((sum, p) => {
    const qty = Math.max(0, Number(p.stockQuantity) || 0);
    const unitCost =
      p.purchaseCost !== undefined && p.purchaseCost !== null && Number(p.purchaseCost) > 0
        ? Number(p.purchaseCost)
        : Number(p.unitPrice) || 0;
    return sum + qty * unitCost;
  }, 0);
  const inventoryRetailValue = activeProducts.reduce((sum, p) => {
    const qty = Math.max(0, Number(p.stockQuantity) || 0);
    return sum + qty * (Number(p.unitPrice) || 0);
  }, 0);
  const outOfStockSkuCount = activeProducts.filter(
    (p) => (Number(p.stockQuantity) || 0) <= 0
  ).length;
  const lowStockSkuCount = activeProducts.filter((p) => {
    const qty = Number(p.stockQuantity) || 0;
    const reorder = Number(p.reorderLevel ?? 10);
    return qty > 0 && qty <= reorder;
  }).length;

  // 8. Active Projects & Tasks
  const activeProjectsCount = allProjects.filter(
    (p) => !p.status || p.status === 'active' || p.status === 'planning'
  ).length;
  const openTasksCount = allTasks.filter((t) => t.status !== 'done').length;
  const completedTasksCount = allTasks.filter((t) => t.status === 'done').length;

  return {
    totalRevenue,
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
    expenseVoucherCount: expensesInWindow.length,
    netMargin: totalRevenue - totalExpenses,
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
      revenue: computePeriodComparison(
        totalRevenue,
        range === 'all' ? null : prevPaidRevenue,
        range
      ),
      orders: computePeriodComparison(
        totalOrders,
        range === 'all' ? null : prevOrders.length,
        range
      ),
      customers: computePeriodComparison(
        totalCustomers,
        range === 'all' ? null : prevCustomers.length,
        range
      ),
      leads: computePeriodComparison(
        totalLeads,
        range === 'all' ? null : prevLeads.length,
        range
      ),
      expenses: computePeriodComparison(
        totalExpenses,
        range === 'all' ? null : prevTotalExpenses,
        range
      ),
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

  if (range === '7d' || range === '30d') {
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
 * Aggregates real invoices, sales orders, and operating expenses into chronological chart buckets.
 * Returns an empty array when no real financial or order records exist in the selected window.
 */
export function buildFinancialTrendSeries(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  range: DashboardDateRange = 'all',
  nowMs: number = Date.now()
): FinancialTrendPoint[] {
  const window = resolveDateWindow(range, nowMs);
  const invoices = filterRecordsByDateWindow(bundle?.invoices, window, ['issueDate', 'createdAt']);
  const orders = filterRecordsByDateWindow(bundle?.orders, window, ['createdAt']);
  const expenses = filterRecordsByDateWindow(bundle?.expenses, window, [
    'incurredAt',
    'expenseDate',
    'createdAt',
  ]);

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

  for (const inv of invoices) {
    if (inv.status !== 'paid') continue;
    const ts = parseRecordTimestamp(inv.issueDate ?? inv.createdAt);
    if (ts === null) continue;
    const bucket = ensureBucket(ts);
    bucket.revenue += Number(inv.totalAmount) || 0;
  }

  for (const ord of orders) {
    if (ord.status === 'cancelled') continue;
    const ts = parseRecordTimestamp(ord.createdAt);
    if (ts === null) continue;
    const bucket = ensureBucket(ts);
    bucket.ordersValue += Number(ord.totalAmount) || 0;
    bucket.orderCount += 1;
  }

  for (const exp of expenses) {
    const ts = parseRecordTimestamp(exp.incurredAt ?? exp.expenseDate ?? exp.createdAt);
    if (ts === null) continue;
    const bucket = ensureBucket(ts);
    bucket.expenses += Number(exp.amount) || 0;
  }

  return Array.from(buckets.values()).sort((a, b) => a.periodKey.localeCompare(b.periodKey));
}

export interface LeadStagePoint {
  stage: string;
  label: string;
  count: number;
  value: number;
}

const LEAD_STAGE_LABELS: Record<string, string> = {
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

/**
 * Aggregates real inventory_transactions by movement type (in, out, adjustment).
 */
export function buildInventoryMovementSummary(
  transactions: readonly Record<string, any>[] | undefined | null
): InventoryMovementPoint[] {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return [];
  }

  const labels: Record<string, string> = {
    in: 'Stock In / Receipts',
    out: 'Stock Out / Fulfillment',
    adjustment: 'Audit Adjustments',
  };

  const map = new Map<string, InventoryMovementPoint>();
  for (const tx of transactions) {
    const rawType = String(tx.type || 'adjustment').toLowerCase();
    const label = labels[rawType] || rawType;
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

const PROJECT_STATUS_LABELS: Record<string, string> = {
  planning: 'Planning',
  active: 'Active',
  on_hold: 'On Hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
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
  category: 'order' | 'customer' | 'lead' | 'payment' | 'inventory';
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
 * across orders, customers, leads, payments, and inventory movements,
 * strictly filtered by the active user's role permissions (RBAC).
 */
export function buildRecentBusinessActivity(
  bundle: Partial<WorkspaceBundle> | null | undefined,
  options: {
    effectiveRole: RoleType;
    isSuperAdmin?: boolean;
    limit?: number;
  }
): BusinessActivityItem[] {
  if (!bundle) return [];

  const { effectiveRole, isSuperAdmin = false, limit = 10 } = options;
  const canViewModule = (moduleId: ModuleId): boolean => {
    const mod = NEXORA_MODULES.find((m) => m.id === moduleId);
    if (!mod) return false;
    return isModuleVisibleInNav(mod, effectiveRole, isSuperAdmin);
  };

  const items: BusinessActivityItem[] = [];

  if (canViewModule('sales-orders') && Array.isArray(bundle.orders)) {
    for (const o of bundle.orders.slice(0, 15)) {
      const ts = parseRecordTimestamp(o.createdAt) ?? 0;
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

  if (canViewModule('products-inventory') && Array.isArray(bundle.inventoryTransactions)) {
    for (const tx of bundle.inventoryTransactions.slice(0, 15)) {
      const ts = parseRecordTimestamp(tx.createdAt) ?? 0;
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
