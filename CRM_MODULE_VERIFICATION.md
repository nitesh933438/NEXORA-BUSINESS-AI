# NEXORA BUSINESS AI — CRM, LEADS, CUSTOMERS & CONTACTS VERIFICATION REPORT (PHASE UI-5A)

**Date:** 2026-11-15  
**Scope:** Phase UI-5A — CRM & Customers, Contacts Directory, and Lead Pipeline (`CrmModuleView`, `LeadsModuleView`, and `src/lib/crmModule.ts`)  
**Workspace:** `/app/applet`

---

## 1. Audited Architecture & Scope Summary

All CRM, Contacts, and Lead Pipeline logic and views were audited and rebuilt strictly against existing PostgreSQL tables and Express API routes without modifying database schemas, authentication, Firebase verification, tenant isolation, or unrelated modules:

| Capability | Authoritative Module / File | Persisted Backend Endpoints & Tables |
| :--- | :--- | :--- |
| **Decoupled CRM Logic & Validation** | `src/lib/crmModule.ts` | Pure business logic, metrics, RBAC matrix, filtering, sorting, CSV parsing, Lead timeline normalization |
| **CRM, Customers & Contacts UI** | `src/components/modules/CrmModuleView.tsx` | `GET /api/organizations/:orgId/bundle`, `POST /customers`, `PUT /customers/:id`, `GET /customers/:id/profile`, `POST /customers/import-csv` (`customers`, `leads`, `contact_consents`, `orders`, `quotations`, `invoices`, `payments`, `audit_logs`) |
| **Lead Pipeline UI** | `src/components/modules/LeadsModuleView.tsx` | `POST /leads`, `PUT /leads/:id`, `POST /leads/:id/convert` (`leads`, `customers`, `employees`, `audit_logs`) |
| **Automated Verification Suite** | `tests/crmModule.test.ts` | Unit tests, UI source integrity assertions, and live PGlite Express HTTP integration tests |

> **Architectural Integrity Note on Contacts:** `src/db/schema.ts` and `server.ts` contain `customers`, `leads`, and `contact_consents` tables rather than a separate standalone `contacts` table. Accordingly, the **Contacts** view is implemented as a dedicated tab inside `CRM & Customers` derived deterministically by `buildCrmContactsDirectory(customers, leads, contactConsents)` strictly from real persisted workspace records, surfacing email, phone, company, follow-up date, WhatsApp consent attribution (`opt_in` / `opt_out`), and direct navigation to Customer 360° or Lead Pipeline—with zero fabricated records or mock APIs.

---

## 2. Backend & RBAC Enforcement Audit

- **Role Matrix (`resolveCrmPermissions`):**
  - Reads custom role overrides from `bundle.permissions` (`roles_permissions` table) and falls back to exact server defaults (`employee`: CRM view-only `canCreate: false, canEdit: false`; Leads `canView: true, canCreate: true, canEdit: true, canDelete: false`; `manager`/`admin`/`owner`: full create/edit as granted).
  - Previously, `LeadsModuleView` ignored RBAC entirely and allowed any role to render mutation controls; `CrmModuleView` hardcoded role strings rather than consulting `bundle.permissions`. Both modules now gate all create/edit/archive/restore/import/convert controls on resolved `permissions` and surface clear read-only `AlertBanner` notices when mutation rights are restricted.
- **Toast & State Synchronization Integrity:**
  - All mutations execute via `WorkspaceContext.apiRequest()`, which awaits server HTTP persistence and reloads `/api/organizations/:orgId/bundle` before resolving. Success toasts only fire after verified server confirmation; server `400`/`403`/`409` errors remain visible inside inline `AlertBanner`s inside the active form modal or toast feedback without silently losing form inputs.

---

## 3. Defects Identified & Fixed

1. **Broken Customer Restore Behavior (Fixed):**
   - `src/db/workflows.ts` computes `isArchived = Boolean(payload.isArchived || status === 'archived')`. The legacy restore handler sent `status: cust.status` (`'archived'`) with `isArchived: false`, leaving restored customers permanently archived.
   - `buildCustomerArchivePayload(customer, false)` now explicitly resets `status: 'archived'` back to `'active'` alongside `isArchived: false`. Verified via unit test and end-to-end `PUT /customers/:id` HTTP integration test.
2. **Lead Activity Timeline Field Mismatch & Ordering Bug (Fixed):**
   - `upsertLeadWorkflow` writes timeline objects shaped `{ timestamp, actorEmail, event, detail }`, whereas legacy `LeadsModuleView` attempted to read `{ action, note, actor }` (and reversed an already unshifted list), rendering blank activity cards.
   - `parseLeadTimeline` normalizes both canonical `{ event, detail, actorEmail, timestamp }` and legacy keys, sorting newest-first deterministically.
3. **Static Unclickable Converted Customer Reference (Fixed):**
   - Converted leads previously rendered an inert `Customer #ID` badge. Both the desktop table row, mobile card, and Timeline Drawer now provide interactive `Customer #ID` buttons using `requestCrmCustomerFocus(id)` + `consumeCrmCustomerFocus()` to switch directly into CRM and open that customer's 360° profile drawer.
4. **Naive String-Split CSV Parser (Fixed):**
   - Replaced naive `.split(',')` CSV parsing with quote-aware RFC-4180 cell parsing (`parseCustomersCsvText`) supporting quoted addresses containing commas (e.g., `"Bandra Kurla Complex, Mumbai"`) and escaped quotes.
5. **Technical Kicker Removal & Shared Design System Adoption (Fixed):**
   - Removed legacy `Module 03` / `Module 04` kickers and generic `Sparkles` badges; migrated cards, KPI cards, inputs, selects, textareas, tabs, status badges, modals, pagination, empty/error states, and confirmation dialogs to `@/components/ui`.

---

## 4. Workflows Verified End-to-End

- **CRM & Customers (`CrmModuleView`):**
  - 4 overview `KpiCard`s using exact integer-cent currency summation (`Active Customers`, `Cumulative Customer LTV`, `Scheduled Follow-Ups` with overdue badge, `Tax / GST Verified`).
  - 3 accessible `Tabs`: **Customers**, **Contacts**, and **Archived**.
  - Live search across name, email, company, phone, and GST/Tax ID; status filter (`All`, `Active`, `Onboarding`, `Churn Risk`); deterministic sorting (`newest`, `ltv`, `name`, `follow_up`); and boundary-clamped pagination (`PAGE_SIZE = 8`).
  - Field-validated Create/Edit Customer modal preserving duplicate-email `409` server errors.
  - `ConfirmDialog`-gated Archive and Restore actions.
  - RFC-4180 Batch CSV Import modal (file upload or pasted CSV payload with duplicate/validation error summary) and CSV Export of the active filtered dataset.
  - Accessible `Escape`-closable Customer 360° Slide-Over Drawer with loading skeleton, error + retry state, contact/tax metadata, commercial KPIs, converted lead links, invoices, sales orders, and chronological audit timeline.
- **Lead Pipeline (`LeadsModuleView`):**
  - 4 pipeline `KpiCard`s (`Open Pipeline Opportunities`, `Open Pipeline Value`, `Won & Converted Value`, `Conversion Rate` + overdue follow-up counter).
  - Horizontal stage filter strip (`All`, `New Inquiry`, `Qualified`, `Proposal Sent`, `Negotiation`, `Won / Converted`, `Closed Lost`) with live per-stage counts.
  - Search, priority filter, assigned employee owner filter, sort controls, inline quick-stage selector (`PUT /leads/:id`), and pagination.
  - Create/Edit Lead modal with field validation, owner assignment dropdown from workspace `employees`, and qualification notes.
  - `ConfirmDialog`-gated Lead-to-Customer conversion (`POST /leads/:id/convert`) displaying real customer ID linkage and one-click CRM 360° jump.
  - Accessible `Escape`-closable Lead Activity Timeline Drawer supporting logging new call/discovery notes and reading newest-first normalized entries.

---

## 5. Responsive Layout, Accessibility & Theme Compatibility

- **Breakpoints (`320px–1920px`):**
  - Desktop (`>= 768px`, `md:block`): structured semantic tables (`<caption className="sr-only">`, `<th scope="col">`) wrapped in `overflow-x-auto`.
  - Mobile (`< 768px`, `md:hidden`): dedicated compact stacked cards ensuring full data legibility, zero horizontal scroll overflow, and `min-h-[44px]` touch-friendly buttons/inputs.
- **Themes:** All surfaces, inputs, badges, drawers, and modals rely on Nexora Light/Dark/System semantic tokens (`bg-white dark:bg-slate-900`, `border-slate-200 dark:border-slate-800`, `nx-surface`, `nx-input`, `nx-select`).
- **Accessibility:** Keyboard-navigable `Tabs`, ARIA attributes on search/filter controls and tables, focus-trapped/Escape-closable `Modal` & `ConfirmDialog`, Escape + body scroll lock on slide-over drawers, and unique contextual action labels (`Edit <Name>`, `Archive <Name>`, `Restore <Name>`).

---

## 6. Test Execution & Browser Verification Evidence

| Verification Check | Scope Covered | Result |
| :--- | :--- | :--- |
| `npx cross-env NODE_ENV=test tsx --test tests/crmModule.test.ts` | 10 tests across 3 sub-suites (Pure CRM/Lead/Contacts unit logic, UI source integrity, Live Express + PGlite PostgreSQL CRUD/Convert/RBAC/Cross-Tenant isolation) | **10 / 10 PASS** |
| `npm run check` (`tsc --noEmit`) | Workspace-wide TypeScript static verification | **PASS (0 errors)** |
| `npm test` | Full 18-suite / 139-test regression suite | **139 / 139 PASS (0 failures)** |
| `npm run build` | Production Vite client bundle (`dist/`) | **PASS** |
| `compile_applet` & `lint_applet` | Applet build & lint verification | **PASS** |
| `playwright-cli` (`http://localhost:3000`, `1440x900` & `375x812`) | Headless Chromium verification of app startup, landing page (`scrollWidth === innerWidth` on 1440px desktop), workspace Google OAuth authentication gate, zero runtime console errors (`0` errors, `0` warnings) | **Verified** *(Note: interactive authenticated workspace modules require live Google OAuth sign-in, so authenticated CRM/Leads runtime behavior was verified end-to-end via the real Express HTTP + PGlite multi-tenant API test suite rather than bypassing Firebase Auth.)* |

---

## 7. Residual Constraints / Non-Blocking Notes

- **Contacts Mutation Separation:** Because Nexora's database stores contact attributes on `customers` and `leads` alongside `contact_consents`, creating or editing contact details routes through the underlying Customer Account or Lead Pipeline record rather than a duplicate standalone `contacts` table. If dedicated multi-contact-per-account entities are desired later, they can be introduced cleanly in a schema-evolution phase.
- **Pre-existing Landing Page Mobile Overflow:** Headless Chromium inspection of the public marketing landing page (outside Phase UI-5A scope) noted `scrollWidth: 380` vs `innerWidth: 375` (`5px` overflow on landing page) and was left untouched per strict Phase UI-5A scope isolation.

---

## 8. Phase UI-5A.2 Remediation & Verification Addendum

Following the independent Phase UI-5A.1 audit (`REJECTED — REMEDIATION REQUIRED`), all six verified findings were remediated without modifying database schemas, weakening Firebase Auth, or altering unrelated modules:

1. **HIGH-1 — Portal-Based Overlay Stacking (`src/lib/overlayManager.ts`, `Modal.tsx`, `Drawer.tsx`, `Feedback.tsx`, `CrmModuleView.tsx`, `LeadsModuleView.tsx`):**
   - Replaced fixed non-portaled drawers with a shared `createPortal(..., document.body)` `<Drawer>` primitive backed by a global overlay stack (`getOverlayZIndexClass`, monotonic `z-50`/`z-[60]`/`z-[70]`/`z-[80]`/`z-[90]`), single active `Escape` dispatch to the topmost overlay only, active-layer focus trapping, trigger focus restoration, and reference-counted `lockBodyScroll`. Raises `ToastNotification` to `z-[100]`.
   - Verified `Customer 360° Drawer → Edit Customer Modal`, `Lead Timeline Drawer → Edit Lead Modal`, and `Lead Timeline Drawer → Convert Lead ConfirmDialog` in both unit tests and live headless Chromium (Edit Modal input editable above Drawer; first `Escape` closes only Modal and preserves Drawer scroll lock; second `Escape` closes Drawer and restores scroll).

2. **MEDIUM-1 — Dual-Permission Lead Conversion (`leads.canEdit && crm.canCreate`):**
   - Server `POST /api/organizations/:orgId/leads/:leadId/convert` in `server.ts` enforces both `verifyTenantAccess(..., 'leads', 'edit')` and `verifyTenantAccess(..., 'crm', 'create')`.
   - Client `canConvertLeadToCustomer(permissions)` gates Convert actions in desktop rows, mobile cards, and the Lead Timeline drawer; confirmed via live PGlite HTTP (`403` for `employee` without `crm.create`), rendered React tree, and live Chromium role toggle.

3. **MEDIUM-2 — Strict `crm.canView` / `leads.canView` Enforcement Across Server Bundle & UI Navigation:**
   - Added `filterBundleByRolePermissions` in `server.ts` (`GET /api/organizations/:orgId/bundle`) redacting `customers`, `leads`, and module-scoped `contactConsents` whenever `canView` is `false`.
   - Updated `resolveCrmPermissions` (fail-closed if module row missing when role permissions exist for non-owners) and extended `isModuleVisibleInNav`, `getVisibleModulesForRole`, `getVisibleCategoriesForRole` in `src/lib/appShell.ts` alongside `AppShell`, `CommandPalette`, `ModuleWorkspaceView`, `CrmModuleView`, and `LeadsModuleView` to hide unauthorized nav links, block direct `?module=` rendering, and disable cross-module navigation actions (`Customer #ID`, `Lead Pipeline`, and Contact deep-links).

4. **MEDIUM-3 — Rendered Component, DOM & 8-Width Responsive Verification (`tests/crmModule.test.ts` + Chromium):**
   - Added real `renderToStaticMarkup` tests mounting `CrmModuleView` and `LeadsModuleView` with `WorkspaceContext.Provider` across `owner`, `employee`, and revoked-`canView` states without bypassing production Firebase Auth.
   - Executed live Chromium (`playwright-cli`) against `http://localhost:3000` (landing + Google OAuth gate, 0 console errors) and an isolated temporary Vite harness mounting real `CrmModuleView`/`LeadsModuleView` across all 8 widths (`320, 375, 390, 430, 768, 1024, 1280, 1440` px): 0 horizontal overflow (`scrollWidth <= innerWidth`), mobile cards active `<768px`, desktop table active `>=768px`, and 0 runtime console errors/warnings.

5. **LOW-1 — Explicit Optional Lead Field Clearing & Org IANA Timezone Scheduling:**
   - Updated `upsertLeadWorkflow` (`src/db/workflows.ts`) so explicit `phone: ''` / `company: ''` clears columns to `null`, while omitted `undefined` preserves existing values.
   - Updated `getTodayIsoDate`, `getFutureIsoDate`, `computeCustomerOverviewMetrics`, `computeLeadPipelineMetrics`, `CrmModuleView`, and `LeadsModuleView` to compute overdue/today dates in `bundle.organization.timezone` using `Intl.DateTimeFormat` with UTC fallback for invalid timezones.

6. **LOW-2 — RFC-4180 CSV State-Machine Parser & `<input type="file">` Reset:**
   - Replaced line-split CSV parsing with `scanRfc4180CsvMatrix`, UTF-8 BOM `\uFEFF` stripping, normalized header alias mapping (`CSV_HEADER_ALIASES`), embedded newlines/escaped quotes, malformed quote error reporting, 512KB/500-row limits, and `input.value = ''` reset in `handleCsvFileUpload`.

---

## 9. Phase UI-5A.4 Targeted Remediation & Hardening Addendum

Following the Phase UI-5A.3 audit (`REJECTED`), all targeted findings were remediated strictly within scope without altering database schemas, weakening Firebase Auth, starting Phase UI-5B, or modifying unrelated financial timezone helpers in `src/lib/dashboardAnalytics.ts`:

1. **Toast Notification Portal & `.module-enter` Isolation (`HIGH-1` — `src/components/ui/Feedback.tsx`):**
   - `ToastNotification` renders through `ReactDOM.createPortal(..., document.body)` with `data-toast-portal="true"`, `fixed bottom-4 right-4 z-[100]`, and `pointer-events-auto` whenever `document?.body` is available (gracefully falling back during non-DOM SSR).
   - Portaling directly into `document.body` breaks out of `.module-enter`'s `transform` containing block so toasts triggered while a Customer 360° drawer, Lead Timeline drawer, or nested Edit/Convert dialog is open always remain pinned to the real viewport above `Drawer` (`z-50`–`z-[90]`) and `Modal` (`z-50`–`z-[90]`) layers, preserving `AlertBanner` `role` (`alert` / `status`) and dismiss accessibility.

2. **Modal & Drawer Topmost-Overlay Autofocus Guard (`HIGH-1` — `src/components/ui/Modal.tsx`, `src/components/ui/Drawer.tsx`):**
   - Delayed autofocus timers (`window.setTimeout(..., 10)`) now check `if (isCancelled || !dialogRef.current || !isTopmostOverlay(overlayId)) return;` and set `isCancelled = true` in effect cleanup alongside `window.clearTimeout(focusTimer)`. If a parent `Drawer` opens immediately followed by a child `Modal`/`ConfirmDialog`, the parent's pending timer cannot steal focus back from the topmost dialog, nor run after unmount.

3. **CRM & Leads PII Redaction, Server-Side `convertedLeads` Authorization & Fail-Closed Client RBAC (`MEDIUM-2` — `src/lib/crmModule.ts`, `src/db/workflows.ts`, `server.ts`, `src/components/OverviewDashboard.tsx`, `src/components/modules/CrmModuleView.tsx`, `src/components/modules/LeadsModuleView.tsx`):**
   - **Bundle Audit Log Redaction (`filterBundleByRolePermissions`):** When `crm.canView === false`, removes `customer` / `customers` / `crm` / `CUSTOMER_*` / `CUSTOMERS_*` / `CRM_*` rows from `bundle.auditLogs`. When `leads.canView === false`, removes `lead` / `leads` / `LEAD_*` / `LEADS_*` rows from `bundle.auditLogs`. For cross-module `LEAD_CONVERTED_TO_CUSTOMER` logs visible to one permitted side (`crm.canView` vs `leads.canView` asymmetric), clones the record and strips forbidden counterparty PII keys (`customerName`, `customerId`, etc., or falls back to `'{}'` if `metadataJson` is malformed) without mutating the source bundle object.
   - **Customer 360° `convertedLeads` Enforcement (`getCustomerProfile360` & `GET /api/organizations/:orgId/customers/:customerId/profile`):** `server.ts` verifies `verifyTenantAccess(user.id, orgId, 'leads', 'view', req.devRequestedRoleSimulation)` and passes `{ includeConvertedLeads: Boolean(leadsAccess.allowed) }` into `getCustomerProfile360`. `getCustomerProfile360` defaults fail-closed (`includeConvertedLeads !== true`), skipping the `leads` table query and returning `convertedLeads: []` unless `leads:view` is granted.
   - **Fail-Closed Client RBAC & Overview Matrix (`resolveCrmPermissions` & `OverviewDashboard.tsx`):** `resolveCrmPermissions` now fails closed (`canView/canCreate/canEdit/canDelete: false`) for non-owner roles whenever `bundle?.permissions` is missing, empty, or contains malformed non-boolean permission flags (`parseValidPermissionRow` enforces strict `typeof row.canView === 'boolean'`), while preserving `owner` and `isSuperAdmin` (`{ isSuperAdmin: Boolean(userProfile?.isSuperAdmin) }`) access. `OverviewDashboard.tsx` passes `bundle?.permissions` into `isModuleVisibleInNav` so the 20-module matrix accurately displays `Restricted` instead of `Permitted` when `canView` is revoked.

4. **DST-Safe Organization Calendar Date Arithmetic (`LOW-1` — `src/lib/crmModule.ts`):**
   - Added `addDaysToIsoDate(isoDate, daysAhead)` using UTC calendar-day arithmetic (`Date.UTC(year, month - 1, day + safeDays)`) and updated `getFutureIsoDate` to resolve the organization's local `YYYY-MM-DD` today string in `bundle.organization.timezone` via `getTodayIsoDate(nowMs, timeZone)` before adding calendar days—eliminating `+86400000 ms` DST drift across 23-hour spring-forward and 25-hour fall-back transitions (plus leap years, month/year rollovers, negative day offsets, `NaN`/`Infinity`, and invalid timezone UTC fallback). Financial timezone helpers in `src/lib/dashboardAnalytics.ts` remain untouched.

5. **True UTF-8 CSV Byte-Size Enforcement (`LOW-2` — `src/lib/csv.ts`, `src/lib/crmModule.ts`):**
   - `scanRfc4180CsvMatrix` / `parseCustomersCsvText` enforces `MAX_CSV_BYTES` (`512 * 1024` = `524,288` bytes) using `getUtf8ByteLength` (`TextEncoder` primary with `Buffer.byteLength` / UTF-16 surrogate fallback), rejecting multibyte UTF-8 payloads (e.g., `₹` characters) whose character count is below `524,288` when encoded UTF-8 bytes exceed `512 KB`.

6. **Spreadsheet-Safe CSV Formula-Injection Neutralization (`LOW-2` — `src/lib/csv.ts` & All Export Surfaces):**
   - Added shared CSV utility `src/lib/csv.ts` (`sanitizeCsvCell`, `escapeCsvCell`, `buildCsvDocument`) used across all application CSV exports:
     - `src/lib/crmModule.ts` (`buildCustomersCsvContent` / `CrmModuleView.tsx`)
     - `src/components/AnalyticsDashboardView.tsx`
     - `src/components/modules/InventoryPurchaseModuleView.tsx`
     - `src/components/modules/SuperAdminControlCenterView.tsx` (also migrated from `encodeURI('data:text/csv...')` to `Blob` + `URL.createObjectURL` + `revokeObjectURL`)
   - **Important Data Integrity Note:** `sanitizeCsvCell` neutralizes dangerous leading formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`) with a single `'` prefix in exported CSV cells only (preserving negative numeric values like `-42.50` / `-120.50`, RFC-4180 quotes/commas/newlines, Unicode, and avoiding double-sanitization). Stored database source values remain completely unmodified.


---

## 10. Phase UI-5A.6 Targeted Remediation & Verification Addendum

Following the Phase UI-5A.5 audit, all targeted cross-module PII, AI authorization, and CSV import reliability findings were remediated strictly within scope without altering database schemas, weakening Firebase Auth, or starting Phase UI-5B:

1. **MEDIUM-1 — Scoped CSV Import Body Limit, Pre-Parse Auth & Atomic Transaction Rollback (`server.ts`, `src/db/workflows.ts`, `src/components/modules/CrmModuleView.tsx`):**
   - **Scoped Request Limit:** The global Express `json({ limit: '256kb' })` body-parser remains strictly enforced across all general workspace routes. Only `POST /api/organizations/:orgId/customers/import-csv` bypasses the global parser and executes `runScopedBodyParser` supporting both `text/csv` / `text/plain` (up to `600kb`) and `application/json` (up to `1536kb` for `{ csvText }` wrapper payloads).
   - **Auth & RBAC Before Parsing:** Express middleware ordering guarantees `mutationApiLimiter` -> `requireAuth` -> `orgId` verification -> `verifyTenantAccess(..., 'crm', 'create')` runs *before* executing the scoped body parser. Unauthorized callers (e.g. `employee` without `crm:create`) sending oversized bodies are rejected with `403` immediately without parsing the payload into memory.
   - **Client Payload Efficiency:** `CrmModuleView.tsx` posts `{ csvText: csvRawText }` directly to `/customers/import-csv` rather than pre-expanding large JSON `{ rows }` arrays, keeping network payloads compact.
   - **Atomic Batch Pre-Validation:** `importCustomersBatchWorkflow` pre-validates all rows (`1..500`, plain objects, `name.length >= 2`, `EMAIL_REGEX`, non-negative LTV, valid status, strict `followUpDate` via `addDaysToIsoDate`) *before* opening `db.transaction`. Any invalid row rejects the batch with `400 CSV_VALIDATION_FAILED` resulting in zero partial database inserts. If a failure occurs mid-transaction, `db.transaction` rolls back all preceding inserts cleanly.
   - **Structured Error Handling:** Body limit errors and malformed JSON payloads return structured JSON `413 PAYLOAD_TOO_LARGE` / `413 CSV_PAYLOAD_TOO_LARGE` / `400 INVALID_JSON` instead of default HTML error pages.

2. **MEDIUM-2 — AI Tools, Workflow Dispatch & Analytics Summary DB RBAC (`src/db/aiTools.ts`, `src/db/aiWorkflow.ts`, `server.ts`):**
   - **Zero Fabricated Metrics:** Denied modules in `getBusinessPerformanceSummary` and `getOrganizationAnalyticsSummaryBundle` never query restricted PostgreSQL tables and never return fabricated zeros (e.g. `activeLeads: 0` or `totalRevenue: 0`). Instead, unauthorized metrics are omitted from `summary` and reported explicitly in `restrictedMetrics` / `restrictedSections` with human-readable `restrictionReasons`.
   - **Explicit Error Semantics:** AI tool calls denied by PostgreSQL RBAC return `{ error: err.message, code: 'PERMISSION_DENIED' }` instead of generic `'Internal tool error'`.
   - **Permanent Invoice Projection Sanitization:** Removed `clientEmail` from `loadOrganizationFinancialDataset` invoice SQL projection permanently. `getUnpaidInvoices` never returns `clientEmail`, `clientAddress`, `clientTaxId`, or `notes`, and scrubs `clientName: 'Restricted Customer'`, `customerId: null`, and `crmPiiRedacted: true` whenever `crm:view` is denied.

3. **MEDIUM-3 — Field-Level Related-Entity & Lead Conversion Provenance PII Filtering (`src/lib/crmModule.ts`, `server.ts`, `src/db/workflows.ts`):**
   - **Operational Integrity:** In `filterBundleByRolePermissions`, when owning operational modules (`sales-orders`, `quotations-invoices`, `projects-tasks`) are permitted and `crm:view` is denied, commercial documents preserve `orders.customerName`, `invoices.clientName`, `quotations.clientName`, and `projects.clientName`, while stripping CRM foreign keys (`customerId: null`) and private notes.
   - **Conversation Scoping:** When `whatsapp:view` is denied, `bundle.conversations` and `bundle.messages` are redacted to `[]`, and `GET /api/organizations/:orgId/conversations` returns `403`. When `whatsapp:view` is permitted, `customerId` and `leadId` are scrubbed whenever `crm:view` or `leads:view` is denied.
   - **Lead Conversion Provenance Sanitization:** Embedded lead conversion provenance (e.g., `Converted from Lead #...`) in customer notes is sanitized via `sanitizeCustomerNotesForLeadAccess` across both `filterBundleByRolePermissions` and `getCustomerProfile360` whenever `leads:view` is denied.

4. **Low-Severity Hardening (`src/lib/csv.ts`, `src/lib/crmModule.ts`, `src/db/repository.ts`):**
   - `sanitizeCsvCell` neutralizes formula triggers preceded by leading ASCII whitespace, newlines, non-breaking spaces (`\u00A0`), zero-width spaces (`\u200B`), and byte-order marks (`\uFEFF`), while preserving negative numbers (`-42.50`) and normal prose. Dynamic CSV headers in `buildCsvDocument` are also sanitized.
   - `addDaysToIsoDate` validates strict ISO calendar dates and rejects impossible dates (e.g., `2026-02-30`, `2025-02-29`, `2026-13-01`) with explicit error reporting.
   - `createWorkspaceRecord` (`entityType === 'customer'`) enforces duplicate email checks with `409 DUPLICATE_CUSTOMER` matching `upsertCustomerWorkflow`.

5. **Design Decision on Aggregate Counts:**
   - In `getBusinessPerformanceSummary` and `/analytics/summary`, `activeLeads` is governed strictly by `leads:view`. If a user lacks `leads:view`, the server skips querying `leads`, omits `activeLeads`, and reports it in `restrictedMetrics` / `restrictedSections`, preventing information leakage about lead pipeline volume.

6. **Comprehensive Automated Verification Results:**
   - `tests/crmModule.test.ts`: **27 / 27 PASS (0 failures)**
   - Full workspace regression suite (`npm test`): **156 / 156 PASS across 18 test suites (0 failures)**
   - TypeScript verification (`npm run check`): **PASS (0 errors)**
   - Lint verification (`npm run lint`): **PASS (0 errors)**
   - Production Vite bundle build (`npm run build`): **PASS**



