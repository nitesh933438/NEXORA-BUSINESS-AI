import React, { useEffect, useState } from 'react';
import {
  Database,
  FileText,
  LifeBuoy,
  Mail,
  Scale,
  Shield,
  Trash2,
} from 'lucide-react';
import { getLaunchLegalConfig } from '../config/launchConfig.ts';
import { Modal } from './ui/Modal.tsx';

export type LegalTabId = 'privacy' | 'terms' | 'retention' | 'support';

interface LegalAndSupportModalProps {
  isOpen: boolean;
  initialTab?: LegalTabId;
  onClose: () => void;
}

const TABS: Array<{ id: LegalTabId; label: string; icon: React.ReactNode }> = [
  { id: 'privacy', label: 'Privacy Policy', icon: <Shield className="w-3.5 h-3.5" /> },
  { id: 'terms', label: 'Terms of Service', icon: <Scale className="w-3.5 h-3.5" /> },
  { id: 'retention', label: 'Data Retention', icon: <Database className="w-3.5 h-3.5" /> },
  { id: 'support', label: 'Contact & Support', icon: <LifeBuoy className="w-3.5 h-3.5" /> },
];

export const LegalAndSupportModal: React.FC<LegalAndSupportModalProps> = ({
  isOpen,
  initialTab = 'privacy',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<LegalTabId>(initialTab);
  const config = getLaunchLegalConfig();

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${config.productName} — Legal, Privacy & Support`}
      icon={<FileText className="w-4 h-4" />}
      size="lg"
    >
      <div className="space-y-4">
        {/* Beta Legal Notice Banner */}
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
          <span className="font-semibold">{config.launchStage} Draft Template:</span> These legal
          and support disclosures are configurable launch placeholders. Review and finalize with
          qualified legal counsel before accepting general public commercial customers.
        </div>

        {/* Accessible Tab Navigation */}
        <div
          role="tablist"
          aria-label="Legal and support sections"
          className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-3"
        >
          {TABS.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  selected
                    ? 'bg-violet-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Panels */}
        <div className="max-h-[55vh] overflow-y-auto pr-1 space-y-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {activeTab === 'privacy' && (
            <div role="tabpanel" className="space-y-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                  Privacy Policy (Configurable Beta Draft)
                </h3>
                <p>
                  Operator: <span className="font-semibold text-slate-900 dark:text-white">{config.legalEntityName}</span>
                </p>
              </div>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  1. Information Processed
                </h4>
                <p>
                  We process account identity information provided via Firebase Authentication
                  (name, email address, authentication provider identifier) and workspace business
                  records entered by authorized organization users (CRM contacts, invoices,
                  inventory, HR/attendance, tasks, and configuration settings) stored in isolated
                  PostgreSQL tenant tables.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  2. Sub-Processors &amp; Infrastructure
                </h4>
                <p>
                  Authentication is handled through Google Firebase Authentication. Primary
                  business records are stored in PostgreSQL (Neon). Optional AI workflows invoke
                  server-side Gemini APIs only when explicitly triggered by an authorized user.
                  No third-party advertising trackers are embedded.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  3. Tenant Isolation &amp; Access Controls
                </h4>
                <p>
                  Every workspace API verifies the caller&apos;s Firebase ID token and checks
                  organization membership and role permissions in PostgreSQL before returning or
                  modifying records.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  4. Privacy Inquiries &amp; Deletion Requests
                </h4>
                <p>
                  Signed-in users may submit an audited account or data deletion request directly
                  from <span className="font-semibold">Settings &rarr; Account Security</span> or
                  contact <span className="font-mono">{config.privacyEmail}</span>.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'terms' && (
            <div role="tabpanel" className="space-y-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                  Terms of Service (Configurable Beta Draft)
                </h3>
                <p>
                  Governing Jurisdiction:{' '}
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {config.jurisdictionPlaceholder}
                  </span>
                </p>
              </div>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  1. Controlled Commercial Beta Access
                </h4>
                <p>
                  {config.productName} is currently provided under a {config.launchStage} program.
                  Subscription tiers, usage quotas, and trial periods (default{' '}
                  {config.defaultTrialDays} days, configurable by platform administration) may be
                  adjusted prior to general commercial availability with advance notice.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  2. Organization Ownership &amp; Authorized Users
                </h4>
                <p>
                  The business owner creating a workspace is responsible for managing invited team
                  members, assigning appropriate roles (Owner, Admin, Manager, Employee), and
                  maintaining accuracy of business and tax records entered into the platform.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  3. Acceptable Use &amp; Suspension
                </h4>
                <p>
                  Accounts or organizations attempting unauthorized cross-tenant access, automated
                  abuse, or unlawful activity may be suspended by platform administration.
                  Suspended workspaces retain read-protected records pending review or export.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  4. No Unverified Compliance Claims
                </h4>
                <p>
                  Unless separately executed in a signed enterprise agreement, beta usage does not
                  include independent third-party compliance certifications (such as SOC 2, ISO
                  27001, or HIPAA). Customers should evaluate suitability before storing regulated
                  personal data.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'retention' && (
            <div role="tabpanel" className="space-y-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                  Data Retention &amp; Deletion Policy (Configurable Draft)
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Standard Backup &amp; Soft-Retention Window
                  </div>
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                    {config.dataRetentionDays} days (configurable)
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Deletion Request Review Target
                  </div>
                  <div className="text-sm font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                    Up to {config.deletionReviewDays} days
                  </div>
                </div>
              </div>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  1. Active Workspace Data
                </h4>
                <p>
                  Workspace operational records remain stored in PostgreSQL while an organization
                  account is active or in trial. Authorized Owners and Admins can export CRM,
                  report, and audit data in CSV format at any time.
                </p>
              </section>
              <section className="space-y-1">
                <h4 className="font-semibold text-slate-900 dark:text-white">
                  2. Account &amp; Organization Deletion Handling
                </h4>
                <p>
                  Deletion requests submitted in Settings or via email are logged with an immutable
                  audit reference ID. Personal account credentials are scheduled for removal after
                  ownership verification; shared organization invoices and security audit records
                  may be retained for statutory accounting or fraud-prevention windows before
                  permanent purge from primary tables and rolling database backups.
                </p>
              </section>
            </div>
          )}

          {activeTab === 'support' && (
            <div role="tabpanel" className="space-y-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                  Contact &amp; Beta Support
                </h3>
                <p>
                  Need help onboarding your business workspace, configuring roles, or reporting a
                  security issue? Reach our support desk using the configured channels below.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                    <Mail className="w-3.5 h-3.5 text-violet-500" />
                    <span>General &amp; Onboarding Support</span>
                  </div>
                  <div className="font-mono text-xs text-violet-600 dark:text-violet-400 break-all">
                    {config.supportEmail}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Include your organization name and browser/device details for faster resolution.
                  </p>
                </div>

                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    <span>Privacy &amp; Data Deletion Desk</span>
                  </div>
                  <div className="font-mono text-xs text-violet-600 dark:text-violet-400 break-all">
                    {config.privacyEmail}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Signed-in users can also submit a tracked deletion request directly in Settings.
                  </p>
                </div>
              </div>
              {config.supportUrl && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs">
                  Support Portal:{' '}
                  <a
                    href={config.supportUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-violet-600 dark:text-violet-400 underline"
                  >
                    {config.supportUrl}
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
