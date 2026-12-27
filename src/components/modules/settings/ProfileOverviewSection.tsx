import React from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Mail,
  Shield,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import { ModuleId, WorkspaceMembership } from '../../../types/nexora.ts';
import {
  formatSettingsTimestamp,
  ParsedUserProfileSummary,
  PROFILE_SETTINGS_CAPABILITIES,
  ProfileSettingsPermissions,
} from '../../../lib/profileSettingsModule.ts';
import { AlertBanner, Button, Card, CardHeader, StatusBadge } from '../../ui/index.ts';

export interface ProfileOverviewSectionProps {
  profile: ParsedUserProfileSummary;
  permissions: ProfileSettingsPermissions;
  workspaces: WorkspaceMembership[];
  activeOrgId: number | null;
  onSwitchOrganization: (orgId: number) => void;
  onNavigateModule: (moduleId: ModuleId) => void;
}

export const ProfileOverviewSection: React.FC<ProfileOverviewSectionProps> = ({
  profile,
  permissions,
  workspaces,
  activeOrgId,
  onSwitchOrganization,
  onNavigateModule,
}) => {
  return (
    <div className="space-y-5 min-w-0">
      {/* Primary Identity Card */}
      <Card>
        <CardHeader
          title="Personal Account Identity"
          subtitle="Verified profile synchronized from Firebase Authentication and PostgreSQL."
          icon={<User className="w-4 h-4" />}
          actions={
            <div className="flex items-center gap-2">
              <StatusBadge tone="info">{profile.effectiveRole.toUpperCase()}</StatusBadge>
              {profile.isSuperAdmin && <StatusBadge tone="warning">SUPER ADMIN</StatusBadge>}
            </div>
          }
        />

        <div className="pt-5 flex flex-col sm:flex-row sm:items-center gap-4">
          {profile.avatarUrl ? (
            <img
              src={profile.avatarUrl}
              alt={`${profile.fullName} avatar`}
              className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div
              aria-label={`${profile.fullName} initials`}
              className="w-16 h-16 rounded-xl bg-violet-600 text-white font-mono text-lg font-bold flex items-center justify-center shrink-0"
            >
              {profile.initials}
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-1">
            <h4 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
              {profile.fullName}
            </h4>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{profile.email || 'No email recorded'}</span>
              </span>
              {profile.emailVerified !== null && (
                <StatusBadge tone={profile.emailVerified ? 'success' : 'warning'}>
                  {profile.emailVerified ? 'Email Verified' : 'Email Unverified'}
                </StatusBadge>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {profile.userId ? `Account ID #${profile.userId}` : 'Account ID unavailable'}
              {profile.activeOrganizationName ? ` · Active Workspace: ${profile.activeOrganizationName}` : ''}
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Full Name (Read-only)
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1 break-words">
              {profile.fullName}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Primary Email Address (Read-only)
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1 break-all">
              {profile.email || 'Unavailable'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Phone Number
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Unavailable — not stored in user profile schema
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Account Activity Timestamps
            </div>
            <div className="text-xs text-slate-700 dark:text-slate-300 mt-1 space-y-0.5 tabular-nums">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                <span>Created: {formatSettingsTimestamp(profile.createdAt)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <UserCheck className="w-3 h-3 text-slate-400 shrink-0" />
                <span>Last Sign-In: {formatSettingsTimestamp(profile.lastSignInAt)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4">
          <AlertBanner tone="info" title="Read-Only Personal Profile">
            {PROFILE_SETTINGS_CAPABILITIES.profile.reasonProfileReadOnly}
          </AlertBanner>
        </div>
      </Card>

      {/* Profile Completion Summary (Real Fields Only) */}
      <Card>
        <CardHeader
          title="Profile Completeness"
          subtitle="Calculated strictly from verified account and membership records."
          icon={<CheckCircle2 className="w-4 h-4" />}
          actions={
            <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
              {profile.completionPercent}%
            </span>
          }
        />

        <div className="pt-4 space-y-4">
          <div
            className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"
            role="progressbar"
            aria-valuenow={profile.completionPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Profile completion percentage"
          >
            <div
              className="h-full rounded-full bg-violet-600 transition-all duration-300"
              style={{ width: `${profile.completionPercent}%` }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {profile.completionItems.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {item.label}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {item.detail}
                  </div>
                </div>
                <StatusBadge tone={item.completed ? 'success' : 'neutral'}>
                  {item.completed ? 'Complete' : 'Missing'}
                </StatusBadge>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Workspace Memberships & Quick Cross-Module Links */}
      <Card>
        <CardHeader
          title="Workspace Memberships"
          subtitle="Organizations linked to your authenticated account."
          icon={<Building2 className="w-4 h-4" />}
          actions={
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {workspaces.length} workspace{workspaces.length === 1 ? '' : 's'}
            </span>
          }
        />

        <div className="pt-4 space-y-2.5">
          {workspaces.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No active workspace memberships were returned for this account.
            </p>
          ) : (
            workspaces.map((membership) => {
              const isCurrent = membership.organization.id === activeOrgId;
              return (
                <div
                  key={membership.membershipId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {membership.organization.name}
                      </span>
                      {isCurrent && <StatusBadge tone="success">Active</StatusBadge>}
                      <StatusBadge tone="neutral">{membership.role.toUpperCase()}</StatusBadge>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {membership.organization.currency} · {membership.organization.timezone} · Joined{' '}
                      {formatSettingsTimestamp(membership.joinedAt)}
                    </div>
                  </div>
                  {!isCurrent && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onSwitchOrganization(membership.organization.id)}
                    >
                      Switch Workspace
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {(permissions.canViewTeam || permissions.canViewBilling || permissions.canViewSuperAdmin) && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            {permissions.canViewTeam && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Users className="w-3.5 h-3.5" />}
                onClick={() => onNavigateModule('team')}
              >
                Team &amp; Roles
              </Button>
            )}
            {permissions.canViewBilling && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<CreditCard className="w-3.5 h-3.5" />}
                onClick={() => onNavigateModule('subscription-billing')}
              >
                Subscription &amp; Billing
              </Button>
            )}
            {permissions.canViewSuperAdmin && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Shield className="w-3.5 h-3.5" />}
                onClick={() => onNavigateModule('super-admin')}
              >
                Super Admin Center
              </Button>
            )}
          </div>
        )}
      </Card>
    </div>
  );
};
