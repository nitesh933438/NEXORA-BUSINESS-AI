# NEXORA BUSINESS AI — Phase 1 Master Project Foundation

NEXORA BUSINESS AI is a production-oriented, multi-tenant business operating system designed to unify daily operations—CRM, sales, inventory, invoicing, HR, projects, marketing, automation, and AI assistance—for small businesses, startups, coaching institutes, and growing enterprises within a single, tenant-isolated SaaS platform. Phase 1 establishes the complete database and authentication foundation, commercial landing experience, dual-theme design system, interactive multi-tenant workspace and RBAC switcher, live Overview Dashboard, and structured architectural foundations across all 20 core modules.

## User Review & Critical Decisions

> [!IMPORTANT]
> The following architectural and UX decisions were confirmed during interactive discovery and govern Phase 1 implementation:

- **Confirmed Decision 1 — Cloud SQL PostgreSQL & Firebase Auth Provisioning**: Phase 1 will provision a live Cloud SQL for PostgreSQL instance (managed via Drizzle ORM) alongside Firebase Authentication (`signInWithPopup` with Google OAuth and server-side Firebase Admin ID token verification). Note that AI Studio's managed PostgreSQL environment uses Cloud SQL with Drizzle ORM as the platform-native equivalent to Supabase PostgreSQL, ensuring full relational integrity and server-enforced tenant isolation.
- **Confirmed Decision 2 — Honest Zero-State Dashboard with Optional Sample Toggle**: In strict compliance with the rule against fabricated analytics, newly created workspaces initialize in a genuine zero-state with an interactive onboarding checklist and quick-create actions, paired with an explicit, user-controlled **"Preview Sample Workspace Data"** toggle so evaluators can inspect populated KPI cards, charts, and ledger tables without conflating demo figures with live customer records.
- **Confirmed Decision 3 — Interactive Multi-Tenant Workspace & RBAC Switcher**: Users can create multiple isolated organization workspaces, switch between active organizations in real time, and interactively test role-based access control perspectives (`Owner`, `Admin`, `Manager`, `Employee`) with both server-level authorization enforcement and UI permission visibility.

---

## 1. Overview & Core Concept

- **What It Does**: Provides a unified, multi-tenant SaaS operating system featuring a public commercial landing page, authenticated workspace shell, responsive 20-module sidebar navigation, global command search (`⌘K`), real-time currency and locale formatting (`USD`, `INR`, `EUR`, `GBP`), live Overview Dashboard, server-side Gemini AI Business Assistant preview, and architecturally complete module foundations with database-backed quick-record creation and roadmaps for Phase 2+.
- **Target Audience / Persona**: Founders, shop owners, operations managers, coaching institute directors, and finance/HR leads who need a single source of truth across customer pipelines, inventory, billing, and team operations without stitching together disconnected point solutions.
- **Key Value**: Eliminates operational fragmentation with strict tenant data isolation, role-governed workflows, transparent financial and operational telemetry, and server-side AI business intelligence.

---

## 2. User Experience & Visual Design

### Key User Flows
1. **Commercial Landing Page to Workspace Entry**:
   - Visitors arrive at a high-converting enterprise landing page presenting the **Proposition → Capabilities → Quantified Proof → Pricing & Conversion** narrative flow.
   - Clicking **"Launch Workspace"** or **"Sign In with Google"** authenticates via Firebase Auth (or enters an interactive preview session when testing locally) and provisions/loads the user's primary organization workspace.
2. **Multi-Tenant Organization Creation & Switching**:
   - From the workspace switcher in the top-left sidebar header, users can switch between organizations or open the **"Create New Organization"** modal (configuring Organization Name, Industry Vertical, Base Currency, and Timezone).
   - Switching workspaces immediately scopes all API queries, KPI aggregations, and audit logs to the active `organizationId`.
3. **Overview Dashboard & Sample Mode Inspection**:
   - In a fresh workspace, the Overview Dashboard displays a clean zero-state onboarding progress bar (e.g., *Configure Workspace*, *Add First Customer*, *Create Product SKU*, *Issue First Invoice*) alongside zeroed KPI cards.
   - Users can either create real records directly via quick-action modals (persisted to PostgreSQL) or toggle **"Sample Workspace Mode"** in the workspace toolbar to inspect how high-density revenue charts, cashflow breakdowns, recent orders, and audit streams render under load.
4. **20-Module Navigation & Architectural Blueprints**:
   - Users navigate seamlessly across all 20 modules grouped logically in the collapsible sidebar (*Core & AI*, *Revenue & CRM*, *Commerce & Finance*, *People & Operations*, *Growth & Automation*, *Administration*).
   - Modules scheduled for deeper Phase 2+ workflows render structured **Architectural Module Foundations** displaying their live PostgreSQL table schema status, role permission matrix, interactive schema/workflow inspector, and direct quick-capture modals where applicable—never pretending unfinished integrations are fake-working.

### Visual Identity & Theme
- **Aesthetic Direction**: **Precision Enterprise Navy & Violet** — authoritative, calm, high-density operational clarity inspired by Linear, Stripe, and Ramp.
- **Color Palette & Mood (60-30-10 Discipline)**:
  - **60% Dominant Canvas**:
    - *Dark Mode (Default)*: Deep Obsidian Navy (`#0B0F19` / `slate-950`) primary canvas with Elevated Navy (`#111827` / `slate-900`) workspace surfaces.
    - *Light Mode*: Crisp Alabaster (`#F8FAFC` / `slate-50`) canvas with Pure White (`#FFFFFF`) structural surfaces.
  - **30% Structural Surfaces & Typography**:
    - Hairline borders (`border-slate-200 dark:border-slate-800/80`), single-elevation flat cards, high-contrast slate typography (`text-slate-900 dark:text-slate-100`), and muted metadata (`text-slate-500 dark:text-slate-400`).
  - **10% Accent Budget**:
    - Royal Electric Violet (`#6D28D9` / `violet-600` to `#7C3AED` / `violet-500`) reserved strictly for primary CTAs, active navigation indicators, and focused interactive controls.
    - Semantic status colors paired with explicit text labels: Nominal/Active Emerald (`#16A34A`), Warning Amber (`#D97706`), and Critical/Overdue Crimson (`#DC2626`).
- **Typography & Hierarchy (2+1 Font Rule)**:
  - **Display & Navigation Face**: `Plus Jakarta Sans` (`font-semibold` / `font-bold`, `tracking-tight`) for hero headlines (`clamp(2.25rem, 4vw, 3.75rem)`), module titles, and navigation structure.
  - **Body & UI Face**: `DM Sans` (`14px`–`16px`) for crisp legibility across dense forms, descriptions, and settings.
  - **Data & Financial Telemetry**: `JetBrains Mono` with mandatory `tabular-nums` (`font-mono tabular-nums`) on all currency amounts, KPI deltas, invoice numbers, timestamps, and table columns.
- **Component Styling & Layout**:
  - **1440px Desktop Baseline**: Collapsible sidebar (`264px` expanded / `68px` collapsed) + sticky contextual top bar + scrollable main viewport with consistent `24px`–`32px` container padding.
  - **Anti-Slop & Zero-Pill Discipline**: Unboxed metadata separated by typographic dots (`·`), zero thick left accent borders (`border-l-4` banned), zero pulsing decorative dots, and single-elevation surface hierarchy.
  - **Dual-Theme Support**: Configured via `@custom-variant dark (&:where(.dark, .dark *));` in global CSS with complete light/dark surface and text pairings.

### Interactive Feedback & Motion
- **Routine Feedback $\le 200\text{ms}$**: Instant hover and focus-ring transitions using compositor-safe properties (`opacity`, `transform`).
- **Command Palette (`⌘K` / `Ctrl+K`)**: Instant keyboard-driven modal for jumping to any of the 20 modules, switching workspaces, toggling theme/currency, or triggering quick creation modals.
- **State Completeness**: Every data surface implements four explicit states: *Loading Skeleton*, *Zero-State with Primary Action*, *Populated Tabular/Chart View*, and *Localized Error Banner with Retry*.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Cloud SQL for PostgreSQL + Drizzle ORM + Firebase Auth**
  - *Chosen Approach*: Provision AI Studio's managed Cloud SQL (PostgreSQL) instance using Drizzle ORM and `pg` connection pooling (Object Method), paired with Firebase Authentication (`firebase` client SDK + `firebase-admin` server verification).
  - *Why*: The prompt specifies inspecting the Google AI Studio environment before selecting implementation details and avoiding unavailable external credentials. Cloud SQL provides a real, production PostgreSQL relational database with zero external API key friction, while Drizzle ORM enforces strict TypeScript schema-to-query safety across all 21 multi-tenant tables.
  - *Alternatives Considered*: Raw external Supabase client requiring manual user-supplied project URLs and service role keys (rejected because it violates the no-API-key-UI rule and breaks out-of-the-box execution).

- **Decision 2: Database & Server-Level Multi-Tenant Isolation + RBAC Matrix**
  - *Chosen Approach*: Every tenant-owned table includes a non-nullable `organization_id` foreign key indexed for fast filtering. All `/api/workspaces/:orgId/*` endpoints pass through a two-stage middleware pipeline: `requireAuth` (verifies Firebase ID token) followed by `requireOrgPermission(requiredRole)` (queries `organization_memberships` and `roles_permissions` in PostgreSQL to verify the user belongs to `:orgId` and holds sufficient privileges before executing any query).
  - *Why*: Enforces security at the server and database boundary rather than merely hiding frontend buttons.

- **Decision 3: Honest Module Architecture for Phase 1 vs. Phase 2+**
  - *Chosen Approach*: Fully implement the Overview Dashboard, Multi-Tenant Workspace/Role Management, Quick-Record Creation (Customers, Leads, Products, Orders/Invoices, Expenses, Tasks) that feeds real PostgreSQL metrics into the Overview Dashboard, and a real server-side Gemini AI Business Assistant endpoint (`/api/ai/assistant` using `gemini-3.8-flash`), while giving all remaining specialized modules (e.g., WhatsApp Integration, Automation Workflow Builder, Attendance, Super Admin Console) transparent **Phase 1 Architectural Foundation Views** showing their live database table status, RBAC requirements, and interactive schema specification.
  - *Why*: Respects Rule 7 ("Never create fake working integrations") and Rule 8 ("Keep future modules architecturally ready, but do not pretend they are already functional").

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                              CLIENT APPLICATION (React 19 + TS)                          │
│                                                                                          │
│  ┌─────────────────────────┐    ┌─────────────────────────────────────────────────────┐  │
│  │ Public Commercial View  │    │ Authenticated Multi-Tenant SaaS Shell               │  │
│  │  ├─ Top Bar (3-Zone)    │    │  ├─ Left Sidebar (6 Groups, 20 Module Routes)       │  │
│  │  ├─ Hero + Workspace    │    │  ├─ Contextual Header (Breadcrumbs, ⌘K, Currency,   │  │
│  │  │  Preview Visual      │    │  │  Theme Toggle, Org Switcher, RBAC Role Switcher) │  │
│  │  ├─ Capabilities Bento  │    │  ├─ Overview Dashboard (Real DB KPIs + Optional     │  │
│  │  ├─ Quantified Proof    │    │  │  Sample Mode Toggle, Cashflow & Pipeline Charts) │  │
│  │  └─ Tiered Pricing CTA  │    │  ├─ Server-Backed Quick Create Modals (CRM, Sales)  │  │
│  └───────────┬─────────────┘    │  ├─ AI Business Assistant Console (Real Gemini API) │  │
│              │                  │  └─ 20 Module Views & Architectural Foundations     │  │
│              │                  └──────────────────────────┬──────────────────────────┘  │
└──────────────┼─────────────────────────────────────────────┼─────────────────────────────┘
               │ Firebase Google OAuth (ID Token in Memory)  │ REST API (/api/* + Bearer)
               ▼                                             ▼
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                             EXPRESS BACKEND SERVER (server.ts)                           │
│                                                                                          │
│  ┌──────────────────────────────┐  ┌───────────────────────────────┐  ┌───────────────┐  │
│  │ Auth & Tenant Middleware     │  │ Workspace & Module Controllers│  │ Gemini Proxy  │  │
│  │  ├─ requireAuth (Admin SDK)  │  │  ├─ /api/me & /api/orgs       │  │ /api/ai/chat  │  │
│  │  └─ requireOrgAccess (RBAC)  │  │  ├─ /api/orgs/:id/dashboard   │  │ (@google/genai│  │
│  │     Checks membership & role │  │  ├─ /api/orgs/:id/records     │  │  gemini-3.8-  │  │
│  │     in PostgreSQL            │  │  └─ /api/orgs/:id/audit-logs  │  │  flash)       │  │
│  └──────────────┬───────────────┘  └───────────────┬───────────────┘  └───────────────┘  │
└─────────────────┼──────────────────────────────────┼─────────────────────────────────────┘
                  │ Drizzle ORM (Type-Safe Queries)  │ pg.Pool (Object Method via SQL_HOST)
                  ▼                                  ▼
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│                     CLOUD SQL FOR POSTGRESQL (21 Multi-Tenant Tables)                    │
│                                                                                          │
│  [Identity & Tenancy]  users │ organizations │ organization_memberships │ roles_perms    │
│  [CRM & Commerce]      customers │ leads │ products │ inventory_tx │ orders │ invoices   │
│  [Finance & People]    payments │ expenses │ employees │ attendance │ projects │ tasks   │
│  [Growth & Platform]   campaigns │ automation_workflows │ notifications │ subscriptions  │
│  [Security & Compliance] audit_logs (immutable tenant-scoped activity ledger)            │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State (21 Relational PostgreSQL Tables)
1. **Identity & Multi-Tenancy**:
   - `users`: `id`, `uid` (Firebase UID, unique), `email`, `full_name`, `avatar_url`, `is_super_admin`, `created_at`.
   - `organizations`: `id`, `name`, `slug`, `industry`, `currency` (`USD`, `INR`, `EUR`, `GBP`), `timezone`, `tier`, `created_at`.
   - `organization_memberships`: `id`, `organization_id`, `user_id`, `role` (`owner`, `admin`, `manager`, `employee`), `status`, `joined_at`.
   - `roles_permissions`: `id`, `organization_id`, `role`, `module_key`, `can_view`, `can_create`, `can_edit`, `can_delete`.
2. **CRM, Sales & Inventory**:
   - `customers`: `id`, `organization_id`, `name`, `email`, `phone`, `company`, `status`, `lifetime_value`, `created_at`.
   - `leads`: `id`, `organization_id`, `title`, `contact_name`, `email`, `source`, `stage` (`new`, `qualified`, `proposal`, `won`, `lost`), `estimated_value`, `created_at`.
   - `products`: `id`, `organization_id`, `sku`, `name`, `category`, `unit_price`, `stock_quantity`, `reorder_level`, `created_at`.
   - `inventory_transactions`: `id`, `organization_id`, `product_id`, `type` (`in`, `out`, `adjustment`), `quantity`, `reference_note`, `created_at`.
   - `orders`: `id`, `organization_id`, `customer_id`, `order_number`, `status`, `total_amount`, `created_at`.
   - `invoices`: `id`, `organization_id`, `customer_id`, `order_id`, `invoice_number`, `status` (`draft`, `sent`, `paid`, `overdue`), `due_date`, `total_amount`, `created_at`.
3. **Finance, HR & Operations**:
   - `payments`: `id`, `organization_id`, `invoice_id`, `amount`, `method`, `paid_at`.
   - `expenses`: `id`, `organization_id`, `category`, `vendor`, `amount`, `status`, `incurred_at`.
   - `employees`: `id`, `organization_id`, `user_id`, `employee_code`, `full_name`, `department`, `designation`, `salary`, `status`, `joined_on`.
   - `attendance`: `id`, `organization_id`, `employee_id`, `date`, `status` (`present`, `absent`, `half_day`, `remote`), `check_in`, `check_out`.
   - `projects`: `id`, `organization_id`, `name`, `client_name`, `status`, `budget`, `due_date`, `created_at`.
   - `tasks`: `id`, `organization_id`, `project_id`, `title`, `assignee_name`, `priority` (`low`, `medium`, `high`, `urgent`), `status` (`todo`, `in_progress`, `review`, `done`), `due_date`.
4. **Growth, Billing & Governance**:
   - `campaigns`: `id`, `organization_id`, `name`, `channel`, `status`, `budget`, `conversions`, `created_at`.
   - `automation_workflows`: `id`, `organization_id`, `name`, `trigger_event`, `action_summary`, `is_active`, `created_at`.
   - `notifications`: `id`, `organization_id`, `user_id`, `title`, `message`, `is_read`, `created_at`.
   - `subscriptions`: `id`, `organization_id`, `plan_name`, `billing_cycle`, `status`, `amount`, `renews_at`.
   - `audit_logs`: `id`, `organization_id`, `actor_user_id`, `actor_email`, `action`, `entity_type`, `entity_id`, `metadata_json`, `created_at`.

### Interactive Component & State Mapping
- **Workspace & Role Context (`WorkspaceContext`)**: Holds the authenticated user, list of member organizations, active `organization`, active effective `role` (allowing Owners/Admins to preview `Manager` and `Employee` permission boundaries), currency formatter, and Sample Mode state.
- **Overview Dashboard Controller**: Fetches real aggregated counts and financial totals from `/api/organizations/:orgId/dashboard` (customers, active leads pipeline, monthly revenue from invoices/orders, expenses, low-stock alerts, open tasks, and recent audit logs). Includes a "+ Quick Record" modal to insert real PostgreSQL rows for Customers, Leads, Products, Invoices, or Expenses and immediately see the dashboard update.
- **AI Business Assistant Module (`/api/ai/assistant`)**: Uses `@google/genai` (`gemini-3.8-flash`) on the Express server, grounding responses in the active organization's real PostgreSQL metrics (never hardcoded responses) while enforcing tenant authorization.
- **20 Module Route Registry**: Every module route (`overview`, `ai-assistant`, `crm`, `leads`, `sales-orders`, `products-inventory`, `quotations-invoices`, `income-expenses`, `employees-hr`, `attendance`, `projects-tasks`, `marketing-campaigns`, `whatsapp`, `automation`, `analytics-reports`, `team`, `subscription-billing`, `notifications`, `profile-settings`, `super-admin`) is cleanly registered with breadcrumbs, RBAC guards, live PostgreSQL table counts/records where applicable, and transparent Phase 2 architectural specs for upcoming external integrations.
