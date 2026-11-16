import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Database,
  Layers,
  Lock,
  Terminal,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { NEXORA_MODULES } from '../config/modules.ts';
import { ThemeModeSelector } from './ui/ThemeModeSelector.tsx';
import heroBusinessCommandImage from '../assets/images/hero_business_command_1794482878520.jpg';
import bentoSupplyInventoryImage from '../assets/images/bento_supply_inventory_1794482879210.jpg';

export const LandingPage: React.FC = () => {
  const { enterWorkspaceSandbox, signInWithGoogle, setActiveModule, theme, resolvedTheme, setTheme } =
    useWorkspace();
  const [heroImgError, setHeroImgError] = useState(false);
  const [bentoImgError, setBentoImgError] = useState(false);

  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadCompany, setLeadCompany] = useState('');
  const [leadScale, setLeadScale] = useState('11–50 Employees');
  const [formError, setFormError] = useState<string | null>(null);

  const handleLeadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!leadName.trim() || leadName.trim().length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(leadEmail.trim())) {
      setFormError('Please enter a valid work email address.');
      return;
    }
    if (!leadCompany.trim()) {
      setFormError('Please enter your organization or business name.');
      return;
    }
    setFormError('This onboarding request form is currently a preview and is not connected to a submission service. Please sign in to create your workspace.');
  };

  const launchModuleDirectly = (moduleId: any) => {
    setActiveModule(moduleId);
    enterWorkspaceSandbox();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: Strictly 3 Zones separated by gap-8 */}
      <header className="sticky top-0 z-40 bg-slate-50/90 dark:bg-[#0B0F19]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3 sm:gap-8 px-4 sm:px-6 py-3 sm:py-4">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            className="font-display text-sm sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            NEXORA BUSINESS AI
          </a>

          {/* Zone 2: 4 concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 lg:gap-8 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#capabilities"
              className="hover:text-violet-600 dark:hover:text-violet-400 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#modules"
              className="hover:text-violet-600 dark:hover:text-violet-400 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <a
              href="#proof"
              className="hover:text-violet-600 dark:hover:text-violet-400 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Case Studies
            </a>
            <a
              href="#pricing"
              className="hover:text-violet-600 dark:hover:text-violet-400 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={enterWorkspaceSandbox}
              className="min-h-[40px] px-3 sm:px-4 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Launch Workspace
            </button>
          </div>
        </div>
      </header>

      {/* Section 1: Hero Proposition */}
      <section id="top" className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-12 sm:pt-14 sm:pb-16 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          {/* Left Column: Value Proposition */}
          <div className="lg:col-span-7 flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500 dark:text-slate-400 mb-4 sm:mb-5">
                <span>Multi-Tenant Enterprise SaaS</span>
                <span aria-hidden="true">·</span>
                <span>PostgreSQL Relational Core</span>
                <span aria-hidden="true">·</span>
                <span>20 Integrated Modules</span>
              </div>

              <h1
                className="font-display font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08] mb-5 sm:mb-6"
                style={{
                  fontSize: 'clamp(2rem, 4vw, 3.75rem)',
                  textWrap: 'balance',
                }}
              >
                Your Complete AI-Powered Business Operating System.
              </h1>

              <p className="text-sm sm:text-base lg:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl mb-6 sm:mb-8">
                NEXORA BUSINESS AI unifies CRM, lead pipelines, inventory ledgers, commercial
                invoicing, HR operations, and server-side Gemini business intelligence inside a
                strictly isolated multi-tenant workspace built for growing companies.
              </p>

              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 sm:gap-4 mb-6">
                <button
                  type="button"
                  onClick={enterWorkspaceSandbox}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Open Live Workspace</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={signInWithGoogle}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Sign In with Google OAuth</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 mb-8">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Appearance Mode
                </span>
                <ThemeModeSelector
                  theme={theme}
                  resolvedTheme={resolvedTheme}
                  onChange={setTheme}
                  ariaLabel="Landing page theme preference selector"
                  size="sm"
                  showActiveStatus
                />
              </div>
            </div>

            <div className="pt-6 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Server-Enforced RBAC (Owner, Admin, Manager, Employee)</span>
              <span aria-hidden="true">·</span>
              <span>Multi-Currency Ledger (USD, INR, EUR, GBP)</span>
              <span aria-hidden="true">·</span>
              <span>Immutable Tenant Audit Stream</span>
            </div>
          </div>

          {/* Right Column: Hero Visual Carrier */}
          <div className="lg:col-span-5 flex">
            <div className="relative w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 flex flex-col justify-end min-h-[260px] sm:min-h-[340px]">
              {!heroImgError ? (
                <img
                  src={heroBusinessCommandImage}
                  alt="NEXORA executive operations studio and enterprise command room"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgError(true)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-violet-950/60 to-slate-950 flex items-center justify-center">
                  <Building2 className="w-16 h-16 text-violet-400/40" />
                </div>
              )}
              <div className="inset-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent absolute" />
              <div className="relative z-10 p-4 sm:p-6 text-white">
                <div className="text-xs text-slate-300 mb-1">
                  Tenant Isolation Architecture · Cloud SQL PostgreSQL
                </div>
                <p className="font-display text-sm sm:text-base font-semibold leading-snug mb-3">
                  Every organization operates in a dedicated relational boundary with role-verified
                  server endpoints.
                </p>
                <div className="grid grid-cols-3 gap-2 sm:gap-4 pt-3 border-t border-white/15 font-mono tabular-nums text-xs">
                  <div>
                    <div className="text-[11px] sm:text-xs text-slate-400">Relational Tables</div>
                    <div className="text-xs sm:text-sm font-semibold text-white">21 Active</div>
                  </div>
                  <div>
                    <div className="text-[11px] sm:text-xs text-slate-400">Core Modules</div>
                    <div className="text-xs sm:text-sm font-semibold text-white">20 Routes</div>
                  </div>
                  <div>
                    <div className="text-[11px] sm:text-xs text-slate-400">RBAC Tiers</div>
                    <div className="text-xs sm:text-sm font-semibold text-white">4 Levels</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Quantitative Proof Strip Below Hero Split */}
        <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-8 border-t border-slate-200 dark:border-slate-800/80">
          <div>
            <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
              21 Tables
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Normalized PostgreSQL schema with cascade foreign-key integrity
            </div>
          </div>
          <div>
            <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
              100% Isolated
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Every query scoped by organization_id and verified in server middleware
            </div>
          </div>
          <div>
            <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
              4 Currencies
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Native formatting for USD, INR, EUR, and GBP across all ledgers
            </div>
          </div>
          <div>
            <div className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-white">
              Gemini 3.8 Flash
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Server-side AI assistant grounded in real workspace records
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Asymmetric Bento Capabilities Grid */}
      <section
        id="capabilities"
        className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
      >
        <div className="max-w-2xl mb-12">
          <div className="text-xs font-medium text-violet-600 dark:text-violet-400 mb-2">
            Core Platform Architecture
          </div>
          <h2
            className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 dark:text-white"
            style={{ textWrap: 'balance' }}
          >
            Engineered as a Unified Commercial Operating System
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-3 leading-relaxed">
            Replace fragmented spreadsheets, disconnected billing apps, and unsecured AI tools with
            one cohesive, role-governed relational platform.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Span-2 Marquee Capability */}
          <div className="lg:col-span-2 p-6 lg:p-8 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-4 mb-4">
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  01. Multi-Tenant CRM, Lead Pipeline & Commercial Billing
                </h3>
                <Database className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0" />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
                Track every customer relationship from initial inbound lead qualification through
                confirmed sales orders, issued invoices, and settled bank payments. Every mutation
                automatically updates your executive Overview Dashboard and writes an immutable
                entry to the organization audit trail.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  Lead Qualification
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-1">
                  Stage-gated pipeline with weighted valuation in base currency
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  Invoices & Settlements
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-1">
                  Synchronized invoice and payment rows with overdue tracking
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  Expense Reconciliation
                </div>
                <div className="text-slate-500 dark:text-slate-400 mt-1">
                  Vendor spend classification and live net cashflow margin
                </div>
              </div>
            </div>
          </div>

          {/* Span-1 Capability with Generated Image */}
          <div className=" rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col justify-between">
            <div className="relative h-44 bg-slate-900">
              {!bentoImgError ? (
                <img
                  src={bentoSupplyInventoryImage}
                  alt="Precision inventory and SKU warehouse operations"
                  referrerPolicy="no-referrer"
                  onError={() => setBentoImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-slate-800">
                  <Layers className="w-10 h-10 text-slate-500" />
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
              <div className="absolute bottom-3 left-4 right-4 text-xs text-white font-medium">
                SKU Catalog · Reorder Threshold Alerts
              </div>
            </div>
            <div className="p-6 flex-1 flex flex-col justify-between">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-2">
                  02. Products & Inventory Ledger
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Maintain accurate stock counts across SKUs with automated initial stock intake
                  transactions and low-inventory threshold alerts.
                </p>
              </div>
              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                Tables: products · inventory_transactions
              </div>
            </div>
          </div>

          {/* Span-1 Server-Side AI Capability */}
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-4 mb-3">
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  03. Server-Side Gemini Intelligence
                </h3>
                <Terminal className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0" />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Query your live workspace metrics using Gemini 3.8 Flash executed strictly on the
                Express backend. Zero API keys in client code and zero fabricated answers.
              </p>
            </div>
            <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Endpoint: POST /api/organizations/:orgId/ai-assistant
            </div>
          </div>

          {/* Span-2 Security & Multi-Tenant RBAC */}
          <div className="lg:col-span-2 p-6 lg:p-8 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-4 mb-3">
                <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  04. Database & Server-Level Role Authorization
                </h3>
                <Lock className="w-5 h-5 text-violet-600 dark:text-violet-400 shrink-0" />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
                Permissions are enforced in PostgreSQL via the roles_permissions and
                organization_memberships tables—not merely by hiding buttons. Owners, Admins,
                Managers, and Employees operate within verified server boundaries.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Owner</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Full Workspace, Billing & Super Admin access
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Admin</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  All operational modules & organization settings
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Manager</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  CRM, Finance, HR & Analytics execution
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">Employee</div>
                <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Scoped access to Leads, Tasks & Attendance
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Proof of Impact & Attributable Case Studies (Adjacent to Capabilities) */}
      <section
        id="proof"
        className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-5">
            <div className="text-xs font-medium text-violet-600 dark:text-violet-400 mb-2">
              Illustrative Product Capabilities
            </div>
            <h2
              className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mb-4"
              style={{ textWrap: 'balance' }}
            >
              Built for Multi-Entity Retailers, Agencies & Coaching Institutes
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
              Organizations migrating from disconnected point tools consolidate their customer
              ledger, SKU stock tracking, and team task execution into a single auditable
              PostgreSQL workspace.
            </p>
            <div className="grid grid-cols-2 gap-6 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div>
                <div className="font-mono tabular-nums text-2xl font-bold text-violet-600 dark:text-violet-400">
                  One
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Connected workspace for customer, sales and finance records
                </div>
              </div>
              <div>
                <div className="font-mono tabular-nums text-2xl font-bold text-violet-600 dark:text-violet-400">
                  Live
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Role-scoped operational visibility across business modules
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 p-6 lg:p-8 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mb-3">
              A connected operating picture
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
              Bring customer relationships, sales activity, inventory, finance and team execution
              into one workspace. Access is controlled by organization membership and role-based
              permissions, while operational events can feed approved automation workflows.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-600 dark:text-slate-300">Customer and sales records</div>
              <div className="text-xs text-slate-600 dark:text-slate-300">Inventory and financial controls</div>
              <div className="text-xs text-slate-600 dark:text-slate-300">Team and workflow visibility</div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Complete 20-Module Architectural Index */}
      <section
        id="modules"
        className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <div className="text-xs font-medium text-violet-600 dark:text-violet-400 mb-2">
              20-Module Operating System Specification
            </div>
            <h2 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Complete Route & Schema Architecture
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
            Click any module below to launch directly into its workspace route and inspect its
            PostgreSQL schema and operational controls.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {NEXORA_MODULES.map((mod) => (
            <button
              key={mod.id}
              onClick={() => launchModuleDirectly(mod.id)}
              className="text-left p-4 rounded-xl bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 hover:border-violet-500/60 transition-colors group cursor-pointer flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500 mb-2 font-mono tabular-nums">
                  <span>{mod.number}. {mod.category}</span>
                </div>
                <div className="font-display text-sm font-semibold text-slate-900 dark:text-white group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors mb-1.5">
                  {mod.title}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                  {mod.description}
                </p>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/70 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>{mod.phaseStatus}</span>
                <span className="font-mono tabular-nums">{mod.dbTables.length} tables</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Section 5: Audience-Named Pricing & Conversion */}
      <section
        id="pricing"
        className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          {/* Pricing Cards */}
          <div className="lg:col-span-7">
            <div className="text-xs font-medium text-violet-600 dark:text-violet-400 mb-2">
              Transparent Multi-Tenant Licensing
            </div>
            <h2 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mb-6">
              Predictable Plans Built for Growing Teams
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    For early-stage teams & shops
                  </div>
                  <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
                    Growth OS
                  </h3>
                  <div className="mt-4 mb-6 flex items-baseline gap-1 font-mono tabular-nums">
                    <span className="text-3xl font-bold text-slate-900 dark:text-white">$79</span>
                    <span className="text-xs text-slate-500">/ month billed annually</span>
                  </div>
                  <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 mb-6">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Up to 3 isolated organization workspaces</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>25 team seats with Owner, Admin, Manager & Employee RBAC</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Unlimited CRM records, SKUs, and invoices</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Server-side Gemini 3.8 Flash Business Assistant</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={enterWorkspaceSandbox}
                  className="w-full py-2.5 px-4 text-xs font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                >
                  Start with Growth OS
                </button>
              </div>

              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border-2 border-violet-600 dark:border-violet-500 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-medium text-violet-600 dark:text-violet-400">
                    For scaling multi-branch operations
                  </div>
                  <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
                    Enterprise OS
                  </h3>
                  <div className="mt-4 mb-6 flex items-baseline gap-1 font-mono tabular-nums">
                    <span className="text-3xl font-bold text-slate-900 dark:text-white">$199</span>
                    <span className="text-xs text-slate-500">/ month billed annually</span>
                  </div>
                  <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 mb-6">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Unlimited multi-tenant organization workspaces</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Unlimited team seats + Super Admin governance console</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Full immutable security audit log retention</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Multi-currency consolidation (USD, INR, EUR, GBP)</span>
                    </li>
                  </ul>
                </div>
                <button
                  onClick={enterWorkspaceSandbox}
                  className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 rounded-lg transition-colors cursor-pointer"
                >
                  Provision Enterprise Workspace
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Onboarding Request Form */}
          <div className="lg:col-span-5 p-6 lg:p-8 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800">
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-2">
              Request Architecture Onboarding
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
              Need custom tenant migration or a compliance review? This request form is a UI preview only; it does not submit or store your details yet.
            </p>

              <form onSubmit={handleLeadSubmit} className="space-y-4">
                {formError && (
                  <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
                    {formError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                    placeholder="Elena Vance"
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Work Email
                  </label>
                  <input
                    type="email"
                    value={leadEmail}
                    onChange={(e) => setLeadEmail(e.target.value)}
                    placeholder="elena@company.com"
                    className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Organization Name
                    </label>
                    <input
                      type="text"
                      value={leadCompany}
                      onChange={(e) => setLeadCompany(e.target.value)}
                      placeholder="Meridian Labs"
                      className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Team Size
                    </label>
                    <select
                      value={leadScale}
                      onChange={(e) => setLeadScale(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                    >
                      <option>1–10 Employees</option>
                      <option>11–50 Employees</option>
                      <option>51–250 Employees</option>
                      <option>250+ Enterprise</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-500 rounded-lg transition-colors cursor-pointer"
                >
                  Request form not connected
                </button>
              </form>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800/80 py-10 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 sm:gap-3 text-center sm:text-left">
            <span className="font-display font-bold text-slate-900 dark:text-white">
              NEXORA BUSINESS AI
            </span>
            <span aria-hidden="true">·</span>
            <span>Your Complete AI-Powered Business Operating System</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
            <ThemeModeSelector
              theme={theme}
              resolvedTheme={resolvedTheme}
              onChange={setTheme}
              ariaLabel="Footer theme preference selector"
              size="sm"
            />
            <button
              type="button"
              onClick={enterWorkspaceSandbox}
              className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              Workspace Console
            </button>
            <a href="#modules" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap">
              20-Module Directory
            </a>
            <span className="whitespace-nowrap">© 2026 NEXORA Inc.</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
