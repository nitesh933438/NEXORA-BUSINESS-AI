import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Check,
  Database,
  Layers,
  Lock,
  Menu,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  Terminal,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext.tsx';
import { NEXORA_MODULES } from '../config/modules.ts';
import { ModuleId } from '../types/nexora.ts';
import { ThemeModeSelector } from './ui/ThemeModeSelector.tsx';
import { PWAInstallButton } from './ui/PWAInstallButton.tsx';
import { LegalAndSupportModal, type LegalTabId } from './LegalAndSupportModal.tsx';
import { getLaunchLegalConfig } from '../config/launchConfig.ts';
import heroBusinessCommandImage from '../assets/images/hero_business_command_1794482878520.jpg';
import bentoSupplyInventoryImage from '../assets/images/bento_supply_inventory_1794482879210.jpg';

type LandingSectionId = 'top' | 'capabilities' | 'proof' | 'modules' | 'pricing';

const LANDING_NAV_ITEMS: Array<{
  id: LandingSectionId;
  index: string;
  label: string;
}> = [
  { id: 'top', index: '01', label: 'Overview' },
  { id: 'capabilities', index: '02', label: 'Capabilities' },
  { id: 'proof', index: '03', label: 'Case Studies' },
  { id: 'modules', index: '04', label: 'Architecture' },
  { id: 'pricing', index: '05', label: 'Pricing' },
];

export const LandingPage: React.FC = () => {
  const {
    enterWorkspaceSandbox,
    signInWithGoogle,
    setActiveModule,
    firebaseUser,
    theme,
    resolvedTheme,
    setTheme,
  } = useWorkspace();
  const [heroImgError, setHeroImgError] = useState(false);
  const [bentoImgError, setBentoImgError] = useState(false);
  const [activeSection, setActiveSection] = useState<LandingSectionId>('top');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadCompany, setLeadCompany] = useState('');
  const [leadScale, setLeadScale] = useState('11–50 Employees');
  const [formError, setFormError] = useState<string | null>(null);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalTabId>('privacy');
  const launchConfig = getLaunchLegalConfig();

  const openLegalModal = (tab: LegalTabId) => {
    setLegalModalTab(tab);
    setLegalModalOpen(true);
  };

  useEffect(() => {
    const handleScroll = () => {
      const scrollY = window.scrollY;
      if (scrollY < 160) {
        setActiveSection('top');
        return;
      }
      const orderedIds: LandingSectionId[] = ['pricing', 'modules', 'proof', 'capabilities', 'top'];
      for (const id of orderedIds) {
        const el = document.getElementById(id);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= 160) {
            setActiveSection(id);
            return;
          }
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const scrollToSection = (sectionId: LandingSectionId, e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
    }
    setActiveSection(sectionId);
    if (sectionId === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const toggleLandingTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light';
    setTheme(nextTheme);
  };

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

  const launchModuleDirectly = (moduleId: ModuleId) => {
    setActiveModule(moduleId);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Top Bar Contract: Responsive 3-Zone Connected Header with Single Adaptive Theme Control */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#070A12]/95 backdrop-blur-xl border-b border-slate-200/80 dark:border-slate-800/80 shadow-xs transition-colors duration-200">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2.5 sm:gap-4 lg:gap-6 px-4 sm:px-6 py-2.5 sm:py-3">
          {/* Zone 1: Connected Brand Mark */}
          <a
            href="#top"
            onClick={(e) => scrollToSection('top', e)}
            className="group inline-flex items-center gap-2.5 font-display text-sm sm:text-base lg:text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-mono text-xs font-bold inline-flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform duration-200">
              NX
            </span>
            <span className="hidden xs:inline">NEXORA BUSINESS AI</span>
            <span className="xs:hidden">NEXORA</span>
          </a>

          {/* Zone 2: Connected Sequential Navigation Rail (Visible on md+ screens) */}
          <nav
            aria-label="Primary page sections"
            className="hidden md:flex items-center justify-center gap-1 sm:gap-1.5 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800/90"
          >
            {LANDING_NAV_ITEMS.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={(e) => scrollToSection(item.id, e)}
                  aria-current={isActive ? 'location' : undefined}
                  className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 transition-all duration-200 cursor-pointer ${
                    isActive
                      ? 'bg-white dark:bg-slate-800 text-violet-700 dark:text-violet-300 shadow-xs ring-1 ring-slate-200/80 dark:ring-slate-700/80'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/60 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span
                    className={`font-mono text-[10px] tabular-nums transition-colors ${
                      isActive
                        ? 'text-violet-600 dark:text-violet-400 font-bold'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {item.index}
                  </span>
                  <span>{item.label}</span>
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle + Sign In / Continue Action + Mobile Menu Trigger */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleLandingTheme}
              title={`Theme: ${theme === 'system' ? `Auto (${resolvedTheme})` : theme === 'dark' ? 'Dark' : 'Light'} — Click to switch`}
              aria-label={`Landing page theme preference selector (currently ${theme})`}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-100/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:text-violet-600 dark:hover:text-violet-300 hover:border-violet-500/40 transition-all duration-200 cursor-pointer shrink-0"
            >
              {theme === 'system' ? (
                <Monitor className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              ) : resolvedTheme === 'dark' ? (
                <Moon className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              )}
              <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap hidden sm:inline">
                {theme === 'system' ? 'Auto' : theme === 'dark' ? 'Dark' : 'Light'}
              </span>
            </button>

            {!firebaseUser ? (
              <button
                type="button"
                onClick={() => void signInWithGoogle().catch(() => {})}
                className="min-h-[38px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-violet-600 dark:hover:text-violet-400 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/70 dark:border-slate-750 transition-colors cursor-pointer shrink-0 hidden sm:inline-flex items-center gap-1.5"
              >
                <span>Sign In</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={enterWorkspaceSandbox}
              className="min-h-[38px] px-3.5 sm:px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.99] rounded-xl shadow-xs transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              <span className="hidden xs:inline">{firebaseUser ? 'Continue to Workspace' : 'Launch Workspace'}</span>
              <span className="xs:hidden">{firebaseUser ? 'Workspace' : 'Launch'}</span>
              <ArrowRight className="w-3.5 h-3.5 hidden sm:inline-block" />
            </button>

            {/* Mobile Hamburger Drawer Trigger */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer transition-colors"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer Dropdown */}
        {mobileMenuOpen && (
          <div
            role="dialog"
            aria-label="Mobile navigation menu"
            className="nx-popover-enter md:hidden border-t border-slate-200/80 dark:border-slate-800 bg-white/98 dark:bg-[#070A12]/98 backdrop-blur-2xl px-4 py-4 space-y-3 shadow-xl transition-all"
          >
            <nav className="flex flex-col space-y-1">
              {LANDING_NAV_ITEMS.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    onClick={(e) => {
                      scrollToSection(item.id, e);
                      setMobileMenuOpen(false);
                    }}
                    className={`min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isActive
                        ? 'bg-violet-600/10 text-violet-600 dark:text-violet-400 font-bold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className="font-mono text-xs text-slate-400 dark:text-slate-500">{item.index}</span>
                  </a>
                );
              })}
            </nav>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col gap-2">
              <div className="flex items-center justify-between py-1 px-1">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Appearance Mode</span>
                <ThemeModeSelector
                  theme={theme}
                  resolvedTheme={resolvedTheme}
                  onChange={setTheme}
                  ariaLabel="Landing page drawer theme preference selector"
                  size="sm"
                />
              </div>
              <PWAInstallButton variant="drawer" />
              {!firebaseUser && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void signInWithGoogle().catch(() => {});
                  }}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  <span>Sign In with Google</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  enterWorkspaceSandbox();
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 transition-all cursor-pointer"
              >
                <span>{firebaseUser ? 'Continue to Workspace' : 'Launch Live Workspace'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Section 1: Hero Proposition */}
      <section id="top" className="scroll-mt-24 relative overflow-hidden max-w-7xl mx-auto px-3.5 sm:px-6 pt-8 pb-12 sm:pt-14 sm:pb-16 lg:pt-20 lg:pb-24">
        {/* Ambient Top Glow */}
        <div
          aria-hidden="true"
          className="absolute -top-32 left-1/2 -translate-x-1/2 w-full max-w-5xl h-[380px] bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-violet-600/15 via-indigo-600/5 to-transparent blur-3xl pointer-events-none rounded-full"
        />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          {/* Left Column: Value Proposition */}
          <div className="lg:col-span-7 flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-500 dark:text-slate-400 mb-4 sm:mb-5">
                <span>Multi-Tenant Enterprise SaaS</span>
                <span aria-hidden="true">·</span>
                <span>PostgreSQL Relational Core</span>
                <span aria-hidden="true">·</span>
                <span>20 Integrated Modules</span>
              </div>

              <h1
                className="font-display font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08] mb-5 sm:mb-6"
                style={{
                  fontSize: 'clamp(2.15rem, 4.2vw, 3.85rem)',
                  textWrap: 'balance',
                }}
              >
                Your Complete{' '}
                <span className="bg-gradient-to-r from-violet-600 via-indigo-600 to-violet-500 bg-clip-text text-transparent">
                  AI-Powered Business
                </span>{' '}
                Operating System.
              </h1>

              <p className="text-sm sm:text-base lg:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl mb-6 sm:mb-8">
                NEXORA BUSINESS AI unifies CRM, lead pipelines, inventory ledgers, commercial
                invoicing, HR operations, and server-side Gemini business intelligence inside a
                strictly isolated multi-tenant workspace built for growing companies.
              </p>

              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 sm:gap-4 mb-8">
                <button
                  type="button"
                  onClick={enterWorkspaceSandbox}
                  className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.99] rounded-xl shadow-md shadow-violet-600/20 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{firebaseUser ? 'Continue to Workspace' : 'Open Live Workspace'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                {!firebaseUser ? (
                  <button
                    type="button"
                    onClick={() => {
                      void signInWithGoogle().catch(() => {});
                    }}
                    className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 hover:border-violet-500/50 hover:bg-slate-50 dark:hover:bg-slate-800/80 active:scale-[0.99] rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-xs group"
                  >
                    <svg className="w-4 h-4 shrink-0 transition-transform group-hover:scale-105" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.19v3.15C3.17 21.32 7.23 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.19C.43 8.13 0 9.89 0 12s.43 3.87 1.19 5.42l4.09-3.15z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.23 0 3.17 2.68 1.19 6.58l4.09 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                      />
                    </svg>
                    <span>Sign In with Google</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveModule('overview')}
                    className="w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-violet-500/50 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Signed in as {firebaseUser.email || 'Active User'}</span>
                  </button>
                )}

                <PWAInstallButton variant="compact" className="min-h-[46px] px-4 rounded-xl" />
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
        className="scroll-mt-24 max-w-7xl mx-auto px-3.5 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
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
        className="scroll-mt-24 max-w-7xl mx-auto px-3.5 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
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
        className="scroll-mt-24 max-w-7xl mx-auto px-3.5 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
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
              type="button"
              key={mod.id}
              onClick={() => launchModuleDirectly(mod.id)}
              className="text-left p-4 rounded-xl bg-white dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-800/80 hover:border-violet-500/60 hover:shadow-md dark:hover:shadow-violet-950/20 hover:-translate-y-0.5 transition-all duration-200 group cursor-pointer flex flex-col justify-between"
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
        className="scroll-mt-24 max-w-7xl mx-auto px-3.5 sm:px-6 py-12 sm:py-16 border-t border-slate-200 dark:border-slate-800/80"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          {/* Configurable Commercial Beta Plans (Zero Fabricated Pricing) */}
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                <span>{launchConfig.launchStage} · Configurable Plan Architecture</span>
              </div>
            </div>

            <h2 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mb-2">
              Flexible Plans Configured for Commercial Beta
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
              Start with an isolated PostgreSQL workspace on the Free Starter tier or activate a configurable {launchConfig.defaultTrialDays}-day free trial. Commercial billing rates are configured by platform administration prior to paid launch.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="p-6 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 flex flex-col justify-between shadow-xs">
                <div>
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    For single-location teams evaluating NEXORA
                  </div>
                  <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
                    Starter Workspace
                  </h3>
                  <div className="mt-4 mb-2 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-2xl font-bold text-slate-900 dark:text-white">
                      Free Beta Access
                    </span>
                  </div>
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-5">
                    No payment card required · Server-enforced quotas
                  </div>
                  <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 mb-6">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Isolated Neon PostgreSQL organization workspace</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>4-tier RBAC (Owner, Admin, Manager &amp; Employee)</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Core CRM, invoicing, inventory, and team directory</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Configurable quota &amp; feature entitlements</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={enterWorkspaceSandbox}
                  className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-[0.99] rounded-xl transition-all cursor-pointer text-center"
                >
                  Create Starter Workspace
                </button>
              </div>

              <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border-2 border-violet-600 dark:border-violet-500 flex flex-col justify-between shadow-md relative">
                <span className="absolute -top-3 right-5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-violet-600 text-white shadow-xs">
                  {launchConfig.defaultTrialDays}-Day Free Trial
                </span>
                <div>
                  <div className="text-xs font-medium text-violet-600 dark:text-violet-400">
                    For growing &amp; multi-department businesses
                  </div>
                  <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
                    Commercial Beta Trial
                  </h3>
                  <div className="mt-4 mb-2 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-2xl font-bold text-slate-900 dark:text-white">
                      Custom Plan
                    </span>
                  </div>
                  <div className="text-[11px] font-medium text-violet-600 dark:text-violet-400 mb-5">
                    Configurable pricing set before commercial billing launch
                  </div>
                  <ul className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 mb-6">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Multi-workspace tenant isolation &amp; higher seat limits</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Expanded AI assistant, automation, and reporting quotas</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Audit log exports, CSV/PDF reports &amp; role governance</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 text-violet-500 shrink-0" />
                      <span>Multi-currency configuration (INR, USD, EUR, GBP)</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={enterWorkspaceSandbox}
                  className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold text-white bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 active:scale-[0.99] rounded-xl shadow-md shadow-violet-600/20 transition-all cursor-pointer text-center"
                >
                  Start {launchConfig.defaultTrialDays}-Day Beta Trial
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Onboarding Request Form */}
          <div className="lg:col-span-5 p-6 lg:p-8 rounded-2xl bg-white dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800/80 shadow-xs">
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white mb-2">
              Request Architecture Onboarding
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
              Need custom tenant migration, database seed assistance, or a compliance review? Let our engineering team assist you.
            </p>

            <form onSubmit={handleLeadSubmit} className="space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">
                  {formError}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  value={leadName}
                  onChange={(e) => setLeadName(e.target.value)}
                  placeholder="Elena Vance"
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-all"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Work Email
                </label>
                <input
                  type="email"
                  value={leadEmail}
                  onChange={(e) => setLeadEmail(e.target.value)}
                  placeholder="elena@company.com"
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-all"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Organization Name
                  </label>
                  <input
                    type="text"
                    value={leadCompany}
                    onChange={(e) => setLeadCompany(e.target.value)}
                    placeholder="Meridian Labs"
                    className="w-full px-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Team Size
                  </label>
                  <select
                    value={leadScale}
                    onChange={(e) => setLeadScale(e.target.value)}
                    className="nx-select w-full px-3.5 py-2.5 min-h-[44px] text-sm rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-all cursor-pointer"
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
                className="w-full min-h-[46px] py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-500 active:scale-[0.99] rounded-xl transition-all cursor-pointer shadow-xs"
              >
                Submit Onboarding Inquiry
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* Multi-Column Executive Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white/50 dark:bg-[#070A11] pt-14 pb-10 px-3.5 sm:px-6">
        <div className="max-w-7xl mx-auto space-y-12">
          {/* Main 4-Column Footer Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10 text-xs">
            {/* Column 1: Brand & Sovereign Identity */}
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 text-white font-mono text-xs font-bold inline-flex items-center justify-center shadow-xs">
                  NX
                </span>
                <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
                  NEXORA BUSINESS AI
                </span>
              </div>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Autonomous enterprise operating system unifying CRM, inventory, invoices, HR, and server-side Gemini intelligence on PostgreSQL.
              </p>
              <div className="pt-2 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void signInWithGoogle().catch(() => {})}
                  className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold transition-colors cursor-pointer text-xs"
                >
                  <span>Sign In with Google</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Verified Platform Super Admin · Role Governance Console
                </div>
              </div>
            </div>

            {/* Column 2: 20 Integrated Modules */}
            <div className="space-y-3">
              <div className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                20-Module Business Suite
              </div>
              <ul className="space-y-2 text-slate-600 dark:text-slate-400">
                <li>
                  <button type="button" onClick={() => launchModuleDirectly('crm')} className="hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer">
                    CRM & Customer Directory (03)
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => launchModuleDirectly('leads')} className="hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer">
                    Leads & Sales Pipeline (04)
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => launchModuleDirectly('products-inventory')} className="hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer">
                    Products & Inventory Ledger (06)
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => launchModuleDirectly('quotations-invoices')} className="hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer">
                    Quotations & Invoicing (07)
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => launchModuleDirectly('employees-hr')} className="hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer">
                    Workforce & HR Directory (09)
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => launchModuleDirectly('ai-assistant')} className="hover:text-violet-600 dark:hover:text-violet-400 transition-colors cursor-pointer">
                    Gemini 3.8 AI Assistant (02)
                  </button>
                </li>
              </ul>
            </div>

            {/* Column 3: Enterprise Architecture & Security */}
            <div className="space-y-3">
              <div className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                Security & Invariants
              </div>
              <ul className="space-y-2 text-slate-600 dark:text-slate-400">
                <li className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>PostgreSQL Tenant Isolation</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Verified Google OAuth Auth Gate</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>4-Tier Live Role Matrix (Owner, Admin, Mgr, Emp)</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Immutable Audit Log Streaming</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span>Super Admin Control Console (20)</span>
                </li>
              </ul>
            </div>

            {/* Column 4: Legal, Support & Appearance Mode */}
            <div className="space-y-4">
              <div className="font-display text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                Legal, Support &amp; Appearance
              </div>
              <p className="text-slate-600 dark:text-slate-400">
                {launchConfig.launchStage} · {launchConfig.defaultTrialDays}-day configurable trial available without payment card.
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                <button
                  type="button"
                  onClick={() => openLegalModal('privacy')}
                  className="hover:text-violet-600 dark:hover:text-violet-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  Privacy Policy
                </button>
                <button
                  type="button"
                  onClick={() => openLegalModal('terms')}
                  className="hover:text-violet-600 dark:hover:text-violet-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  Terms of Service
                </button>
                <button
                  type="button"
                  onClick={() => openLegalModal('retention')}
                  className="hover:text-violet-600 dark:hover:text-violet-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  Data Retention
                </button>
                <button
                  type="button"
                  onClick={() => openLegalModal('support')}
                  className="hover:text-violet-600 dark:hover:text-violet-400 underline-offset-2 hover:underline cursor-pointer"
                >
                  Contact &amp; Support
                </button>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={enterWorkspaceSandbox}
                  className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold transition-colors cursor-pointer text-center block"
                >
                  Open Business Workspace
                </button>
              </div>
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Appearance
                </span>
                <ThemeModeSelector
                  theme={theme}
                  resolvedTheme={resolvedTheme}
                  onChange={setTheme}
                  ariaLabel="Footer theme preference selector"
                  size="sm"
                />
              </div>
            </div>
          </div>

          {/* Bottom Bar: Copyright & Legal Links */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3">
              <span>© 2026 NEXORA BUSINESS AI. All rights reserved.</span>
              <span aria-hidden="true">·</span>
              <span>{launchConfig.launchStage}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => openLegalModal('support')}
                className="font-mono hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
              >
                {launchConfig.supportEmail}
              </button>
            </div>
            <div className="flex items-center gap-4">
              <a href="#top" onClick={(e) => scrollToSection('top', e)} className="hover:text-slate-900 dark:hover:text-white transition-colors">
                Back to Top ↑
              </a>
            </div>
          </div>
        </div>
      </footer>

      <LegalAndSupportModal
        isOpen={legalModalOpen}
        initialTab={legalModalTab}
        onClose={() => setLegalModalOpen(false)}
      />
    </div>
  );
};
