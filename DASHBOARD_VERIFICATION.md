# NEXORA BUSINESS AI — PHASE UI-4, UI-4.2, UI-4.4, UI-4.6 & UI-4.8 DASHBOARD & ANALYTICS VERIFICATION

## 1. Metric-to-API & Database Source Mapping

Every KPI card, chart series, CSV export, and operational ledger in `OverviewDashboard.tsx`, `AnalyticsDashboardView.tsx`, and `InsightsModuleView.tsx` is computed strictly from real PostgreSQL tenant records returned by:
- `GET /api/organizations/:orgId/bundle` (managed in `WorkspaceContext.tsx` to prevent redundant network requests)
- `GET /api/organizations/:orgId/analytics/summary` (backed by `getOrganizationAnalyticsSummaryBundle` in `src/db/aiTools.ts`, loading the tenant financial snapshot once per request)
- Backend AI Financial Tools (`src/db/aiTools.ts`: `getRevenueStats`, `getProfitLoss`, `getUnpaidInvoices`, `getBusinessPerformanceSummary`)

| KPI / Metric | Source Table / Endpoint | Calculation Logic (`src/lib/dashboardAnalytics.ts` & `src/db/aiTools.ts`) |
| --- | --- | --- |
| **Total Revenue** | `bundle.invoices`, `bundle.payments`, `bundle.incomes` | Authoritative cash-collected revenue (`settledInvoiceRevenue + settledDirectIncome`) via `extractRecognizedFinancialEventsInBounds`. Enforces **Payment Ledger Authority** when settled payment rows exist, falls back to validated `paid` / `partially_paid` invoice headers only when no settled ledger rows exist for that invoice, and adds deduplicated `paid` direct income records. |
| **Total Sales Orders** | `bundle.orders` | Count of orders in active date window; subtitle shows sum of `totalAmount` across non-cancelled orders. |
| **Total CRM Customers** | `bundle.customers` | Count of customer records in active date window; subtitle shows active, non-archived customer count (`!c.isArchived && (!c.status \|\| c.status === 'active')`). |
| **Pipeline Leads** | `bundle.leads` | Count of leads in active date window; subtitle shows open opportunities (`stage !== 'won' && stage !== 'lost'`) and total estimated pipeline value. |
| **Pending Receivables** | `bundle.invoices` | Sum of `computeInvoiceOutstandingBalance(inv)` across unpaid non-draft, non-cancelled invoices (`Math.max(0, roundCurrency(totalAmount - canonicalPaid))` whenever `totalAmount > 0`), plus overdue invoice count via `isInvoiceOverdue(inv, nowMs, timezone)`. |
| **Operating Expenses** | `bundle.expenses` | Sum of `amount` on recognized operating expense vouchers (`approved`, `paid`, `reimbursed`, or schema-default `approved`) in active date window via `extractRecognizedFinancialEventsInBounds`, excluding `rejected`, `pending`, and `overdue` vouchers. |
| **Inventory Valuation** | `bundle.products` | Sum of `stockQuantity * resolveProductUnitCost(p)` across non-archived SKUs (`purchasePrice` primary, `purchaseCost` legacy fallback, `unitPrice` final fallback when cost is missing/zero), retail valuation (`stockQuantity * unitPrice`), and low/out-of-stock alert badge. |
| **Active Projects & Tasks** | `bundle.projects`, `bundle.tasks` | Count of `active`/`planning` projects vs total projects, plus open vs completed task counts. |

---

## 2. Canonical Financial Accounting & Reconciliation Rules (Phases UI-4.2, UI-4.4, UI-4.6 & UI-4.8)

### 2.1 Canonical Revenue Recognition & Payment Ledger Authority (`LOW-4.5-1`)
- Implemented in `extractRecognizedFinancialEventsInBounds` (`src/lib/dashboardAnalytics.ts`):
  1. **Payment Ledger Authority:** When an invoice has one or more valid settled payment records in `payments` (`invoicesWithSettledLedger.has(invKey)`), the payment ledger is the **sole authoritative source** of timestamped revenue collections for that invoice.
  2. **No Unverified Header Remainder:** When settled payment ledger rows exist for an invoice, the system **never** adds an unverified invoice-header remainder (`amountPaid - ledgerSum`) and **never** attributes unrecorded header differences to the invoice creation/issue date.
  3. **Payment Timestamp Fallback:** Payment records resolve timestamps using `paidAt ?? createdAt`. When a settled payment record linked to an invoice lacks both `paidAt` and `createdAt`, its effective timestamp falls back to the linked invoice's `paidAt ?? issueDate ?? createdAt` (never `updatedAt`). Unlinked payment rows lacking any valid timestamp are excluded from bounded date windows (`7d`, `30d`, `90d`) and included in `'all'` (`All Time`) totals; inside `buildFinancialTrendSeries`, `'all'`-window events with `timestampMs === null` are placed in the `window.endMs` bucket.
  4. **Per-Invoice Collection Cap:** Recognized payment ledger rows for a known invoice within the evaluated window are capped at the invoice's `totalAmount` (when `totalAmount > 0`) so duplicate or over-recorded payment rows cannot inflate revenue beyond the invoice face value.
  5. **Header-Only Fallback Rules:** Only when an invoice has **zero** valid settled payment ledger rows (`!hasLedgerPayments`) does the system fall back to the invoice header:
     - If `status === 'paid'`, recognizes `amountPaid > 0 ? Math.min(totalAmount, amountPaid) : totalAmount` at the invoice timestamp (`paidAt ?? issueDate ?? createdAt`).
     - If `status === 'partially_paid'`, recognizes `Math.min(totalAmount, amountPaid)` (when `amountPaid > 0`) at the invoice timestamp (`paidAt ?? issueDate ?? createdAt`).
  6. **Direct Income Deduplication:** Direct `incomes` rows must have `status === 'paid'` and are deduplicated by `id`, `incomeNumber`, and against settled invoice IDs (`settledInvoiceIds`), settled invoice numbers (`settledInvoiceNumbers`), and settled payment reference numbers (`settledPaymentReferences`).

### 2.2 Single Source of Truth Across KPIs, Trend Charts & CSV Export (`LOW-4.5-2` & `F-3`)
- `computeRecognizedIncomeInBounds`, `computeRecognizedExpensesInBounds`, `computeDashboardKpiMetrics`, and `buildFinancialTrendSeries` all delegate to `extractRecognizedFinancialEventsInBounds`.
- Every timestamped `revenueEvents` and `expenseEvents` entry returned by `extractRecognizedFinancialEventsInBounds` has already passed identical invoice deduplication (`id` and `invoiceNumber`), payment deduplication (`id` and composite signature `(invoiceKey, referenceNumber, amount, timestamp)`), per-invoice payment capping, direct-income deduplication, and expense status filtering.
- `FinancialTrendPoint` exposes `{ periodKey, label, revenue, ordersValue, expenses, orderCount }` (grouped chronologically in UTC). Net cashflow/margin per bucket is computed as `b.revenue - b.expenses` (there is no separate `net` field on `FinancialTrendPoint`). Across all date windows (`7d`, `30d`, `90d`, `all`):
  - `sum(trendSeries.map(b => b.revenue)) === kpiMetrics.totalRevenue`
  - `sum(trendSeries.map(b => b.expenses)) === kpiMetrics.totalExpenses`
  - `sum(trendSeries.map(b => b.revenue - b.expenses)) === kpiMetrics.netMargin`
- CSV export (`handleExportCsv`) is implemented in `AnalyticsDashboardView.tsx` and exports KPI summary rows directly from `kpis` (`kpiMetrics`) through `buildCsvDocument` (`src/lib/csv.ts`) for spreadsheet-safe CSV formula-injection neutralization without modifying stored database records. `OverviewDashboard.tsx` does not implement a CSV export button.

### 2.3 Refunded & Unknown Payment Status Exclusion Policy (`LOW-4.5-3`)
- `isSettledPaymentRecord` (`src/lib/dashboardAnalytics.ts`) enforces both an explicit exclusion set (`EXCLUDED_PAYMENT_STATUSES`) and a fail-closed allowlist (`ALLOWED_SETTLED_PAYMENT_STATUSES`):
  - **Explicitly Excluded:** `'pending'`, `'failed'`, `'reversed'`, `'cancelled'`, `'canceled'`, `'void'`, `'rejected'`, `'draft'`, `'overdue'`, `'refund'`, `'refunded'`, `'partially_refunded'`, `'unpaid'`, `'disputed'`, `'chargeback'`.
  - **Explicitly Allowed (when status is present and non-empty):** `'paid'`, `'settled'`, `'completed'`, `'succeeded'`, `'captured'`, `'cleared'`, `'approved'`, `'confirmed'`.
  - **Fail-Closed Default:** Any unrecognized non-empty status string returns `false` and is excluded from revenue.
  - **PostgreSQL `payments` Table Compatibility:** Rows from the PostgreSQL `payments` table (which has no `status` column, so `status` is `undefined`/`null`/`''`) are treated as settled payment entries provided `amount > 0`.

### 2.4 Expense Recognition Rules (`LOW-2C`)
- `isRecognizedOperatingExpense` includes only `'approved'`, `'paid'`, and `'reimbursed'` expenses (plus records without an explicit status, which default to `'approved'` in the Drizzle schema), and excludes `'rejected'`, `'pending'`, and `'overdue'` expenses, deduplicating by `id`.

### 2.5 Authoritative Receivables & Timezone-Aware Due Dates (`MEDIUM-2A` & `MEDIUM-2B`)
- `computeInvoiceOutstandingBalance` excludes `paid`, `cancelled`, and `draft` invoices, and computes `Math.max(0, roundCurrency(totalAmount - canonicalPaid))` whenever `totalAmount > 0`.
- `isInvoiceOverdue` evaluates date-only `YYYY-MM-DD` due dates against `23:59:59.999` in the organization's IANA timezone (`activeOrg.timezone`, defaulting safely to `'UTC'`).

### 2.6 Backend AI Financial Tools & Query Efficiency (`LOW-4.5-4`, `F-1`, `F-2`)
- `filterRecordsForOrganization` (`src/db/aiTools.ts`) strictly fails closed: every record must be an object with a valid positive safe-integer `organizationId` matching the requested `organizationId` (missing, `null`, `undefined`, invalid, or foreign `organizationId` records are rejected).
- Selective table loading: `getUnpaidInvoices` loads only `organizations` and `invoices`; `getRevenueStats` and `getBusinessPerformanceSummary` load `organizations`, `invoices`, `payments`, and `incomes` (skipping `expenses`); `getProfitLoss` loads all four financial sources.
- Single-load `/analytics/summary` endpoint: `getOrganizationAnalyticsSummaryBundle(organizationId)` loads the organization's financial snapshot and operational counts once per request (eliminating the prior 3x redundant queries across `getBusinessPerformanceSummary`, `getRevenueStats`, and `getProfitLoss`) with zero global mutable caches.
- SQL queries project only the financial/identification columns needed by canonical helpers while retaining organization-scoped `WHERE organization_id = $1` reads without SQL-level date truncation so point-in-time receivables, `invoicesWithSettledLedger` checks, cross-table deduplication, and timezone-aware `YYYY-MM-DD` dates remain 100% identical to `src/lib/dashboardAnalytics.ts`.

### 2.7 Known Limitations & Schema Assumptions
- The PostgreSQL `payments` table stores settled payment records without a dedicated `status` column; status-based payment filtering applies whenever payment objects carry a `status` property (e.g., API projections, gateway payloads, or in-memory bundles).
- When `partially_paid` or `paid` invoices have zero settled rows in `payments`, or when a linked payment row omits `paidAt` and `createdAt`, collection timestamping falls back to the invoice's `paidAt ?? issueDate ?? createdAt` timestamp. Unlinked timestamp-less payment rows are excluded from bounded ranges and placed at `window.endMs` in `buildFinancialTrendSeries` when viewing `'all'`.
- Financial trend chart buckets in `buildFinancialTrendSeries` are grouped by UTC calendar day/month, while due-date deadlines and AI tool `YYYY-MM-DD` filters use `organization.timezone` (falling back to `'UTC'`).
- **Large-Organization In-Memory Aggregation:** `loadOrganizationFinancialDataset` in `src/db/aiTools.ts` currently loads all organization-scoped financial rows for the requested tables into Node.js memory rather than running SQL date-filtered aggregates, because historical records are needed to enforce `LOW-4.5-1` Payment Ledger Authority, cross-reference direct income deduplication, and point-in-time receivables. For very high-volume multi-year tenants, future work could pre-aggregate settled ledger flags or indexed SQL rollups once schema-level payment-settlement materialization is introduced.

---

## 3. Automated Verification Results

- `npm run check`: `0` TypeScript errors.
- `npm test`: All unit, security, query-efficiency, and accounting reconciliation test suites passing (including Phase UI-4.6 & Phase UI-4.8 regression suites in `tests/dashboardAnalytics.test.ts`).
- `npm run build`: Clean Vite production bundle build.
