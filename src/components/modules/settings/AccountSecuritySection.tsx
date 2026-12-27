import React, { useState } from 'react';
import {
  CheckCircle2,
  FileText,
  History,
  KeyRound,
  LifeBuoy,
  Lock,
  LogOut,
  MailCheck,
  MonitorSmartphone,
  Shield,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  formatSettingsTimestamp,
  ParsedUserProfileSummary,
  SettingsAuditEntry,
} from '../../../lib/profileSettingsModule.ts';
import { getLaunchLegalConfig } from '../../../config/launchConfig.ts';
import { LegalAndSupportModal, type LegalTabId } from '../../LegalAndSupportModal.tsx';
import { AlertBanner, Button, Card, CardHeader, StatusBadge } from '../../ui/index.ts';

export interface AccountDeletionRequestSummary {
  requestId: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'executed' | 'failed';
  scope: 'account_and_personal_data' | 'organization_and_account';
  reason: string;
  estimatedReviewDays: number;
  retentionNotice: string;
  requestedAt: string;
}

export interface VerifiedSessionInfo {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  signInProvider: string;
  secondFactor: string | null;
  authenticatedAt: string | null;
  tokenIssuedAt: string | null;
  tokenExpiresAt: string | null;
  secondsUntilExpiry: number | null;
  revocationCheckEnabled: boolean;
  adminCredentialsConfigured: boolean;
  mfaImplemented: boolean;
  mfaStatusNote: string;
}

export interface AccountSecuritySectionProps {
  profile: ParsedUserProfileSummary;
  auditEntries: SettingsAuditEntry[];
  sessionInfo?: VerifiedSessionInfo | null;
  deletionRequests?: AccountDeletionRequestSummary[];
  onSubmitDeletionRequest?: (params: {
    reason: string;
    scope: 'account_and_personal_data' | 'organization_and_account';
  }) => Promise<void>;
  onRevokeAllSessions?: () => Promise<void>;
  onSendPasswordReset: () => Promise<void>;
  onSendEmailVerification: () => Promise<void>;
  onRequestSignOut: () => void;
}

export const AccountSecuritySection: React.FC<AccountSecuritySectionProps> = ({
  profile,
  auditEntries,
  sessionInfo = null,
  deletionRequests = [],
  onSubmitDeletionRequest,
  onRevokeAllSessions,
  onSendPasswordReset,
  onSendEmailVerification,
  onRequestSignOut,
}) => {
  const [resetBusy, setResetBusy] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTabId>('privacy');
  const [deletionFormOpen, setDeletionFormOpen] = useState(false);
  const [deletionScope, setDeletionScope] = useState<
    'account_and_personal_data' | 'organization_and_account'
  >('account_and_personal_data');
  const [deletionReason, setDeletionReason] = useState('');
  const [deletionBusy, setDeletionBusy] = useState(false);
  const launchConfig = getLaunchLegalConfig();

  const handleRevokeAll = async () => {
    if (!onRevokeAllSessions || revokeBusy) return;
    setRevokeBusy(true);
    try {
      await onRevokeAllSessions();
    } finally {
      setRevokeBusy(false);
    }
  };

  const openLegal = (tab: LegalTabId) => {
    setLegalTab(tab);
    setLegalModalOpen(true);
  };

  const handleDeletionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSubmitDeletionRequest || deletionBusy) return;
    setDeletionBusy(true);
    try {
      await onSubmitDeletionRequest({
        reason: deletionReason.trim() || 'User requested account deletion from Settings.',
        scope: deletionScope,
      });
      setDeletionReason('');
      setDeletionFormOpen(false);
    } finally {
      setDeletionBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    if (resetBusy || !profile.hasPasswordProvider) return;
    setResetBusy(true);
    try {
      await onSendPasswordReset();
    } finally {
      setResetBusy(false);
    }
  };

  const handleEmailVerify = async () => {
    if (verifyBusy || profile.emailVerified !== false) return;
    setVerifyBusy(true);
    try {
      await onSendEmailVerification();
    } finally {
      setVerifyBusy(false);
    }
  };

  return (
    <div className="space-y-5 min-w-0">
      {/* Authentication Providers & Email Verification */}
      <Card>
        <CardHeader
          title="Authentication & Sign-In Providers"
          subtitle="Active Firebase Authentication credentials linked to your account."
          icon={<Shield className="w-4 h-4" />}
          actions={
            profile.emailVerified !== null ? (
              <StatusBadge tone={profile.emailVerified ? 'success' : 'warning'}>
                {profile.emailVerified ? 'Verified Account' : 'Verification Pending'}
              </StatusBadge>
            ) : undefined
          }
        />

        <div className="pt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Linked Sign-In Provider(s)
              </div>
              {profile.providers.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {profile.providers.map((provider) => (
                    <StatusBadge key={provider.providerId} tone="info">
                      {provider.label}
                    </StatusBadge>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Firebase Authentication session active
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Email Verification Status
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  {profile.emailVerified === true
                    ? 'Email address verified'
                    : profile.emailVerified === false
                      ? 'Email address not yet verified'
                      : 'Verification status unavailable'}
                </span>
                {profile.emailVerified === true && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                )}
              </div>
              {profile.emailVerified === false && (
                <div className="pt-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={verifyBusy}
                    leftIcon={<MailCheck className="w-3.5 h-3.5" />}
                    onClick={handleEmailVerify}
                  >
                    Send Verification Email
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Password Management (Honest Provider Detection) */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Password Reset
                </div>
                {profile.hasPasswordProvider ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Send a Firebase password reset link to <span className="font-mono">{profile.email}</span>.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Your account signs in through Google OAuth rather than an email/password credential.
                    Manage your password directly in your Google Account security settings.
                  </p>
                )}
              </div>
            </div>

            {profile.hasPasswordProvider ? (
              <Button
                variant="secondary"
                size="sm"
                loading={resetBusy}
                onClick={handlePasswordReset}
                className="shrink-0"
              >
                Send Reset Email
              </Button>
            ) : (
              <StatusBadge tone="neutral">Managed by Google</StatusBadge>
            )}
          </div>

          {/* Sign Out Control */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                <LogOut className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Sign Out of Current Session
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ends your active Firebase session on this browser and clears in-memory auth tokens.
                </p>
              </div>
            </div>

            <Button
              variant="danger"
              size="sm"
              leftIcon={<LogOut className="w-3.5 h-3.5" />}
              onClick={onRequestSignOut}
              className="shrink-0"
            >
              Sign Out
            </Button>
          </div>
        </div>
      </Card>

      {/* Session Management & MFA Honest Status */}
      <Card>
        <CardHeader
          title="Session Verification & Security Controls"
          subtitle="Live Firebase token metadata verified by the server, refresh-token revocation, and honest MFA disclosure."
          icon={<Lock className="w-4 h-4" />}
        />

        <div className="pt-4 space-y-3">
          {sessionInfo && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <MonitorSmartphone className="w-4 h-4 text-violet-500 shrink-0" />
                  <span>Current Server-Verified Session</span>
                </div>
                <StatusBadge tone={sessionInfo.revocationCheckEnabled ? 'success' : 'info'}>
                  {sessionInfo.revocationCheckEnabled
                    ? 'Revocation Check Active'
                    : 'Standard Token Expiry'}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Authenticated At</div>
                  <div className="font-mono text-slate-900 dark:text-white mt-0.5">
                    {sessionInfo.authenticatedAt
                      ? formatSettingsTimestamp(sessionInfo.authenticatedAt)
                      : 'Verified'}
                  </div>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">ID Token Expires</div>
                  <div className="font-mono text-slate-900 dark:text-white mt-0.5">
                    {sessionInfo.tokenExpiresAt
                      ? formatSettingsTimestamp(sessionInfo.tokenExpiresAt)
                      : 'Short-lived (1h)'}
                  </div>
                </div>
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Sign-In Provider</div>
                  <div className="font-mono text-slate-900 dark:text-white mt-0.5">
                    {sessionInfo.signInProvider}
                  </div>
                </div>
              </div>
              {onRevokeAllSessions && (
                <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-slate-200/80 dark:border-slate-800">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Revoke Firebase refresh tokens across all browsers and devices, then sign out here.
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={revokeBusy}
                    onClick={handleRevokeAll}
                    className="shrink-0"
                  >
                    Revoke All Sessions
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Multi-Factor Authentication (MFA / 2FA)
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {sessionInfo?.mfaStatusNote ||
                    'In-app MFA enrollment is not enabled in this release. If signing in via Google, enable 2-Step Verification in Google Account settings.'}
                </p>
              </div>
            </div>
            <StatusBadge tone="neutral">Not Enabled</StatusBadge>
          </div>
        </div>
      </Card>

      {/* Recent Workspace Settings & Security Audit Activity */}
      <Card>
        <CardHeader
          title="Recent Settings & Governance Audit Trail"
          subtitle="Server-recorded configuration events scoped strictly to your active workspace."
          icon={<History className="w-4 h-4" />}
          actions={
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {auditEntries.length} event{auditEntries.length === 1 ? '' : 's'}
            </span>
          }
        />

        <div className="pt-4">
          {auditEntries.length === 0 ? (
            <AlertBanner tone="info">
              No recent workspace configuration or role governance audit events were recorded for this workspace yet.
            </AlertBanner>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {auditEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white font-mono">
                        {entry.action}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        by {entry.actorEmail}
                      </span>
                    </div>
                    {entry.metadataSummary && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {entry.metadataSummary}
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {formatSettingsTimestamp(entry.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* Legal Policies, Support & Account Deletion Requests */}
      <Card>
        <CardHeader
          title="Legal Policies, Support & Data Deletion"
          subtitle={`Review ${launchConfig.launchStage} legal templates, reach support, or submit an audited account deletion request.`}
          icon={<FileText className="w-4 h-4" />}
        />

        <div className="pt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => openLegal('privacy')}>
              Privacy Policy
            </Button>
            <Button variant="secondary" size="sm" onClick={() => openLegal('terms')}>
              Terms of Service
            </Button>
            <Button variant="secondary" size="sm" onClick={() => openLegal('retention')}>
              Data Retention Policy
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<LifeBuoy className="w-3.5 h-3.5" />}
              onClick={() => openLegal('support')}
            >
              Support ({launchConfig.supportEmail})
            </Button>
          </div>

          <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Request Account or Data Deletion
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Submit an audited deletion request reviewed within {launchConfig.deletionReviewDays} days. Shared organization invoices and statutory audit trails remain governed by the {launchConfig.dataRetentionDays}-day retention policy.
                  </p>
                </div>
              </div>
              {onSubmitDeletionRequest && (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setDeletionFormOpen((prev) => !prev)}
                  className="shrink-0"
                >
                  {deletionFormOpen ? 'Cancel Request' : 'Request Deletion'}
                </Button>
              )}
            </div>

            {deletionFormOpen && onSubmitDeletionRequest && (
              <form
                onSubmit={handleDeletionSubmit}
                className="pt-3 border-t border-rose-500/20 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Deletion Scope
                    </label>
                    <select
                      value={deletionScope}
                      onChange={(e) =>
                        setDeletionScope(
                          e.target.value === 'organization_and_account'
                            ? 'organization_and_account'
                            : 'account_and_personal_data'
                        )
                      }
                      className="nx-select w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    >
                      <option value="account_and_personal_data">
                        Personal Account &amp; Profile Data
                      </option>
                      <option value="organization_and_account">
                        Active Organization &amp; Account (Owner Only)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Reason (Optional)
                    </label>
                    <input
                      type="text"
                      value={deletionReason}
                      onChange={(e) => setDeletionReason(e.target.value)}
                      placeholder="e.g., Completed beta evaluation"
                      maxLength={300}
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="danger" size="sm" loading={deletionBusy}>
                    Confirm &amp; Record Deletion Request
                  </Button>
                </div>
              </form>
            )}

            {deletionRequests.length > 0 && (
              <div className="pt-2 border-t border-rose-500/20 space-y-2">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Recorded Deletion Requests
                </div>
                {deletionRequests.map((item) => (
                  <div
                    key={item.requestId}
                    className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {item.requestId} ·{' '}
                        <span className="text-amber-600 dark:text-amber-400 uppercase">
                          {item.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 truncate">
                        {item.reason}
                      </div>
                    </div>
                    <span className="font-mono text-slate-400 shrink-0">
                      {formatSettingsTimestamp(item.requestedAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>

      <LegalAndSupportModal
        isOpen={legalModalOpen}
        initialTab={legalTab}
        onClose={() => setLegalModalOpen(false)}
      />
    </div>
  );
};
