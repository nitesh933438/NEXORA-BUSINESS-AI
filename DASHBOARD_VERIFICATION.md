# NEXORA BUSINESS AI — PHASE UI-4 DASHBOARD & ANALYTICS VERIFICATION

## 1. Metric-to-API & Database Source Mapping

Every KPI card, chart series, and operational ledger in `OverviewDashboard.tsx`, `AnalyticsDashboardView.tsx`, and `InsightsModuleView.tsx` is computed strictly from real PostgreSQL tenant records returned by:
- `GET /api/organizations/:orgId/bundle` (managed in `WorkspaceContext.tsx` to prevent redundant network requests)
- `GET /api/organizations/:orgId/analytics/summary` (consumed by `AnalyticsDashboardView.tsx`)

| KPI / Metric | Source Table / Endpoint | Calculation Logic (`src/lib/dashboardAnalytics.ts`) |
| --- | --- | --- |
| **Total Revenue** | `bundle.invoices` (`status === 'paid'`) | Sum of `totalAmount` on settled (`paid`) invoices within active date window; subtitle shows total non-cancelled billed amount and paid count. |
| **Total Sales Orders** | `bundle.orders` | Count of orders in active date window; subtitle shows sum of `totalAmount` across non-cancelled orders. |
| **Total CRM Customers** | `bundle.customers` | Count of customer records in active date window; subtitle shows active customer count (`status === 'active'`). |
| **Pipeline Leads** | `bundle.leads` | Count of leads in active date window; subtitle shows open opportunities (`stage !== 'won' && stage !== 'lost'`) and total estimated pipeline value. |
| **Pending Receivables** | `bundle.invoices` | Sum of `balanceDue` (or `totalAmount - paidAmount`) across unpaid non-draft, non-cancelled invoices, plus overdue invoice count badge. |
| **Operating Expenses** | `bundle.expenses` | Sum of `amount` on expense vouchers in active date window, voucher count, and net operating margin (`totalRevenue - totalExpenses`). |
| **Inventory Valuation** | `bundle.products` | Sum of `stockQuantity * purchaseCost` (fallback `unitPrice`) across non-archived SKUs, retail valuation, and low/out-of-stock alert badge. |
| **Active Projects & Tasks** | `bundle.projects`, `bundle.tasks` | Count of `active`/`planning` projects vs total projects, plus open vs completed task counts. |

---

## 2. Period-over-Period Comparison Integrity

- `computePeriodComparison(currentValue, previousValue, range)` calculates percentage deltas **only** when a bounded date range (`7d`, `30d`, `90d`) is selected **and** the prior window contains a positive historical baseline (`previousValue > 0`).
- When `range === 'all'` or `previousValue <= 0`, `hasBaseline` is `false` and the UI displays truthful context (`All-time cumulative` or `No prior period baseline`) instead of fabricating growth percentages.
- All legacy demo constants (`SAMPLE_CASHFLOW_SERIES`, `SAMPLE_INVOICES`, `89200`, `29400`, `148500`, `* 0.2`, `* 0.25`, `+12.5% from last period`) have been removed.

---

## 3. Business Charts & Data Sources

| Chart Title | Component | Data Source Builder | Empty State Handling |
| --- | --- | --- | --- |
| **Revenue, Sales Orders & Expense Trends** | `OverviewDashboard`, `AnalyticsDashboardView` | `buildFinancialTrendSeries(bundle, dateRange)` | Renders `EmptyState` when no paid invoices, orders, or expenses exist in the selected window. |
| **Income vs. Operating Expenses** | `AnalyticsDashboardView` | `/analytics/summary` (`profitLoss`) + `bundle.incomes` / `bundle.expenses` | Renders `EmptyState` when both income and expenses equal zero. |
| **Lead Conversion & Pipeline Stages** | `OverviewDashboard`, `AnalyticsDashboardView` | `buildLeadStageDistribution(filteredLeads)` | Renders `EmptyState` with CTA to capture or inspect leads. |
| **Customer Account Growth** | `AnalyticsDashboardView` | `buildCustomerGrowthSeries(filteredCustomers, dateRange)` | Renders `EmptyState` with CTA to open CRM module. |
| **Inventory Movement & Stock Ledger** | `AnalyticsDashboardView` | `buildInventoryMovementSummary(filteredInventoryTransactions)` | Renders `EmptyState` summarizing active SKU count and cost valuation. |
| **Project Status & Execution Summary** | `AnalyticsDashboardView` | `buildProjectStatusDistribution(bundle.projects)` | Renders `EmptyState` with CTA to open Projects & Tasks. |

---

## 4. Responsive & Theme Verification Matrix

- **Mobile (`320px–767px`)**: Single-column KPI grid (`grid-cols-1`), stacked header controls, horizontally scrollable invoice ledger (`TableContainer`), `44x44px` touch targets (`nx-touch-target`), no horizontal page overflow.
- **Tablet (`768px–1279px`)**: 2-column KPI grid (`sm:grid-cols-2`), balanced chart stacking, accessible filter groups.
- **Desktop & Ultra-Wide (`1280px–1920px+`)**: 4-column KPI grid (`xl:grid-cols-4`), 12-column and 2-column chart grids (`lg:grid-cols-12`, `lg:grid-cols-2`).
- **Theme Modes (`Light`, `Dark`, `System`)**: Chart axes, Cartesian grids, and tooltips dynamically adapt to `resolvedTheme` from `WorkspaceContext`.

---

## 5. Automated Verification Results

- `npm run check`: `0` TypeScript errors.
- `npm test`: `111 / 111` tests passing across `10` test suites (including `tests/dashboardAnalytics.test.ts`).
- `npm run build`: Clean Vite production bundle build.
