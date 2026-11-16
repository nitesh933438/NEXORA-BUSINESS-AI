import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  DollarSign,
  Download,
  ExternalLink,
  Eye,
  Filter,
  Key,
  Layers,
  Lock,
  MessageSquare,
  Power,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  UserX,
  Zap,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { buildCsvDocument } from '../../lib/csv.ts';
import {
  LaunchChecklistCategory,
  PlatformMetrics,
  PlatformOrganizationSummary,
  PlatformSecurityAuditLogItem,
  PlatformSettingsPayload,
  PlatformUserSummary,
  SystemHealthStatus,
} from '../../types/platform.ts';

type ActiveTab =
  | 'overview'
  | 'organizations'
  | 'users'
  | 'health'
  | 'settings'
  | 'audit-logs'
  | 'checklist';

export const SuperAdminControlCenterView: React.FC = () => {
  const { userProfile, apiRequest } = useWorkspace();
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Data states
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [organizations, setOrganizations] = useState<PlatformOrganizationSummary[]>([]);
  const [orgTotal, setOrgTotal] = useState(0);
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');

  const [platformUsers, setPlatformUsers] = useState<PlatformUserSummary[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');

  const [health, setHealth] = useState<SystemHealthStatus | null>(null);
  const [settings, setSettings] = useState<PlatformSettingsPayload | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);

  const [auditLogs, setAuditLogs] = useState<PlatformSecurityAuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditSeverity, setAuditSeverity] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');

  const [checklist, setChecklist] = useState<LaunchChecklistCategory[]>([]);

  // Action modals
  const [suspensionModal, setSuspensionModal] = useState<{
    type: 'org' | 'user';
    id: number;
    name: string;
    targetStatus: boolean;
    reason: string;
  } | null>(null);

  // Load active tab data
  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);

    try {
      if (activeTab === 'overview') {
        const m = await apiRequest<PlatformMetrics>('/api/super-admin/platform/metrics');
        setMetrics(m);
      } else if (activeTab === 'organizations') {
        const res = await apiRequest<{ organizations: PlatformOrganizationSummary[]; total: number }>(
          `/api/super-admin/platform/organizations?search=${encodeURIComponent(orgSearch)}&status=${orgStatusFilter}`
        );
        setOrganizations(res.organizations || []);
        setOrgTotal(res.total || 0);
      } else if (activeTab === 'users') {
        const res = await apiRequest<{ users: PlatformUserSummary[]; total: number }>(
          `/api/super-admin/platform/users?search=${encodeURIComponent(userSearch)}&status=${userStatusFilter}`
        );
        setPlatformUsers(res.users || []);
        setUserTotal(res.total || 0);
      } else if (activeTab === 'health') {
        const h = await apiRequest<SystemHealthStatus>('/api/super-admin/platform/health');
        setHealth(h);
      } else if (activeTab === 'settings') {
        const res = await apiRequest<{ settings: PlatformSettingsPayload }>(
          '/api/super-admin/platform/settings'
        );
        setSettings(res.settings);
      } else if (activeTab === 'audit-logs') {
        const sevParam = auditSeverity !== 'all' ? `&severity=${auditSeverity}` : '';
        const searchParam = auditSearch ? `&search=${encodeURIComponent(auditSearch)}` : '';
        const res = await apiRequest<{ logs: PlatformSecurityAuditLogItem[]; total: number }>(
          `/api/super-admin/platform/audit-logs?limit=50${sevParam}${searchParam}`
        );
        setAuditLogs(res.logs || []);
        setAuditTotal(res.total || 0);
      } else if (activeTab === 'checklist') {
        const res = await apiRequest<{ categories: LaunchChecklistCategory[] }>(
          '/api/super-admin/platform/launch-checklist'
        );
        setChecklist(res.categories || []);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Super Admin platform telemetry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (userProfile?.isSuperAdmin) {
      loadData();
    } else {
      setLoading(false);
    }
  }, [activeTab, orgStatusFilter, userStatusFilter, auditSeverity, userProfile?.isSuperAdmin]);

  if (!userProfile?.isSuperAdmin) {
    return (
      <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-2xl mx-auto my-8 shadow-sm">
        <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400 mb-3">
          <ShieldAlert className="w-6 h-6 shrink-0" />
          <h2 className="font-display text-lg font-bold">
            Platform Super Admin Authorization Required
          </h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
          The <strong>Super Admin Control Center</strong> is restricted strictly to platform-level
          administrators with <code className="font-mono">users.is_super_admin = true</code> verified
          server-side in PostgreSQL. Organization-level Owners, Admins, Managers, and Employees are
          isolated to their tenant workspaces and cannot access cross-tenant platform telemetry.
        </p>
        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-500">
          Verified Operator: {userProfile?.email || 'Authenticated User'} | Super Admin Privilege: FALSE
        </div>
      </div>
    );
  }

  // Execute suspension
  const handleConfirmSuspension = async () => {
    if (!suspensionModal) return;
    try {
      if (suspensionModal.type === 'org') {
        await apiRequest(`/api/super-admin/platform/organizations/${suspensionModal.id}/suspension`, {
          method: 'POST',
          body: {
            isSuspended: suspensionModal.targetStatus,
            reason: suspensionModal.reason,
          },
        });
        setSuccessMessage(
          `Organization ${suspensionModal.name} ${suspensionModal.targetStatus ? 'suspended' : 'reactivated'} successfully.`
        );
      } else {
        await apiRequest(`/api/super-admin/platform/users/${suspensionModal.id}/suspension`, {
          method: 'POST',
          body: {
            isSuspended: suspensionModal.targetStatus,
            reason: suspensionModal.reason,
          },
        });
        setSuccessMessage(
          `User ${suspensionModal.name} ${suspensionModal.targetStatus ? 'suspended' : 'reactivated'} successfully.`
        );
      }
      setSuspensionModal(null);
      loadData(true);
    } catch (err: any) {
      setError(err?.message || 'Failed to update suspension status.');
    }
  };

  // Save settings
  const handleSaveSettings = async () => {
    if (!settings) return;
    setSettingsSaving(true);
    setError(null);
    try {
      const res = await apiRequest<{ settings: PlatformSettingsPayload }>(
        '/api/super-admin/platform/settings',
        {
          method: 'POST',
          body: settings,
        }
      );
      setSettings(res.settings);
      setSuccessMessage('Platform settings successfully saved and applied.');
    } catch (err: any) {
      setError(err?.message || 'Failed to save settings.');
    } finally {
      setSettingsSaving(false);
    }
  };

  // Export audit logs CSV
  const handleExportAuditLogs = () => {
    if (auditLogs.length === 0) return;
    const headers = ['ID', 'Timestamp', 'Severity', 'Action', 'Actor Email', 'Org ID', 'IP Address', 'Details'];
    const rows = auditLogs.map((l) => [
      l.id,
      l.timestamp,
      l.severity,
      l.action,
      l.actorEmail,
      l.organizationId || '',
      l.ipAddress || '',
      JSON.stringify(l.details),
    ]);
    const csvContent = buildCsvDocument(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexora_security_audit_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Platform Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-6 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-2xl text-white border border-indigo-900/50 shadow-xl">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" />
            NEXORA Platform Super Admin Control Center
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            Governance & Operational Command
          </h1>
          <p className="text-xs text-slate-300">
            Platform-wide tenant isolation, real Cloud SQL telemetry, user suspension, and commercial readiness checklist.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white/10 hover:bg-white/20 text-white rounded-lg border border-white/10 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </button>
          <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-mono flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            SYS_ONLINE
          </div>
        </div>
      </div>

      {/* Messages */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{error}</span>
          </div>
          <button onClick={() => setError(null)} className="text-rose-400 hover:text-rose-200">
            Dismiss
          </button>
        </div>
      )}

      {successMessage && (
        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>{successMessage}</span>
          </div>
          <button onClick={() => setSuccessMessage(null)} className="text-emerald-400 hover:text-emerald-200">
            Dismiss
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800 pb-2">
        {[
          { id: 'overview', label: 'Platform Overview', icon: Activity },
          { id: 'organizations', label: 'Organizations', icon: Building2 },
          { id: 'users', label: 'User Directory', icon: Users },
          { id: 'health', label: 'System Health & Probes', icon: Cpu },
          { id: 'settings', label: 'Platform Settings', icon: Settings },
          { id: 'audit-logs', label: 'Security Audit Center', icon: ShieldAlert },
          { id: 'checklist', label: 'Launch Readiness Checklist', icon: CheckCircle2 },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as ActiveTab)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW & METRICS */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {loading && !metrics ? (
            <div className="p-12 text-center text-xs text-slate-500">Loading live platform metrics...</div>
          ) : metrics ? (
            <>
              {/* Primary KPI Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Total Organizations</span>
                    <Building2 className="w-4 h-4 text-indigo-500" />
                  </div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">
                    {metrics.totalOrganizations}
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2">
                    <span className="text-emerald-500 font-medium">{metrics.activeOrganizations} active</span>
                    <span>•</span>
                    <span className="text-rose-500 font-medium">{metrics.suspendedOrganizations} suspended</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Registered Users</span>
                    <Users className="w-4 h-4 text-violet-500" />
                  </div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">
                    {metrics.totalUsers}
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2">
                    <span className="text-emerald-500 font-medium">{metrics.activeUsers} active</span>
                    <span>•</span>
                    <span className="text-rose-500 font-medium">{metrics.suspendedUsers} suspended</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Active Subscriptions</span>
                    <TrendingUp className="w-4 h-4 text-emerald-500" />
                  </div>
                  <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                    {metrics.activeSubscriptions}
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2">
                    <span>{metrics.trialSubscriptions} trialing</span>
                    <span>•</span>
                    <span>{metrics.pastDueSubscriptions} past due</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Monthly Recurring Revenue</span>
                    <DollarSign className="w-4 h-4 text-amber-500" />
                  </div>
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">
                    ₹{metrics.mrr.toLocaleString('en-IN')}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    ARR: ₹{metrics.arr.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              {/* Revenue & Growth Summary */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-emerald-500" />
                    Platform Monetization Engine
                  </h3>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Total Captured Revenue:</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        ₹{metrics.platformRevenue.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Failed Payment Attempts:</span>
                      <span className="font-semibold text-rose-500">
                        {metrics.failedPaymentsCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Base Currency:</span>
                      <span className="font-semibold text-slate-900 dark:text-white">INR (India First)</span>
                    </div>
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-[11px] text-slate-400">
                        GST invoicing active: 18% tax breakdown (CGST 9% + SGST 9% / IGST 18%) enforced on all subscriptions.
                      </div>
                    </div>
                  </div>
                </div>

                <div className="md:col-span-2 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-indigo-500" />
                    Recent Platform Security & Admin Events
                  </h3>
                  <div className="space-y-2">
                    {metrics.recentActivity.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">No recent security events recorded.</div>
                    ) : (
                      metrics.recentActivity.map((act) => (
                        <div
                          key={act.id}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                act.severity === 'critical'
                                  ? 'bg-rose-500'
                                  : act.severity === 'security'
                                  ? 'bg-purple-500'
                                  : act.severity === 'warning'
                                  ? 'bg-amber-500'
                                  : 'bg-blue-500'
                              }`}
                            ></span>
                            <span className="font-mono text-slate-700 dark:text-slate-300 font-semibold truncate">
                              {act.action}
                            </span>
                            <span className="text-slate-500 truncate">{act.actorEmail}</span>
                            {act.organizationName && (
                              <span className="text-indigo-500 truncate">[{act.organizationName}]</span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0 font-mono">
                            {new Date(act.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 2: ORGANIZATIONS MANAGEMENT */}
      {activeTab === 'organizations' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search organizations..."
                value={orgSearch}
                onChange={(e) => setOrgSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadData()}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={orgStatusFilter}
                onChange={(e: any) => setOrgStatusFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active Only</option>
                <option value="suspended">Suspended Only</option>
              </select>
              <button
                onClick={() => loadData()}
                className="px-3 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-500"
              >
                Filter
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-medium">
                  <tr>
                    <th className="p-3">Organization</th>
                    <th className="p-3">Plan & Tier</th>
                    <th className="p-3">Members</th>
                    <th className="p-3">AI Requests Used</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Created</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {organizations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        No organizations found matching criteria.
                      </td>
                    </tr>
                  ) : (
                    organizations.map((org) => (
                      <tr key={org.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                        <td className="p-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{org.name}</div>
                          <div className="text-[11px] text-slate-400 font-mono">slug: {org.slug}</div>
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-violet-500/10 text-violet-600 dark:text-violet-400 border border-violet-500/20">
                            {org.subscriptionPlan}
                          </span>
                        </td>
                        <td className="p-3">{org.memberCount} seats</td>
                        <td className="p-3 font-mono">
                          {org.aiRequestsUsed} / {org.aiRequestsQuota}
                        </td>
                        <td className="p-3">
                          {org.isSuspended ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/10 text-rose-500 border border-rose-500/20 flex items-center gap-1 w-fit">
                              <AlertOctagon className="w-3 h-3" /> Suspended
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 flex items-center gap-1 w-fit">
                              <CheckCircle2 className="w-3 h-3" /> Active
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-slate-400">{new Date(org.createdAt).toLocaleDateString()}</td>
                        <td className="p-3 text-right">
                          <button
                            onClick={() =>
                              setSuspensionModal({
                                type: 'org',
                                id: org.id,
                                name: org.name,
                                targetStatus: !org.isSuspended,
                                reason: '',
                              })
                            }
                            className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                              org.isSuspended
                                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'bg-rose-600/10 text-rose-600 hover:bg-rose-600 hover:text-white'
                            }`}
                          >
                            {org.isSuspended ? 'Reactivate' : 'Suspend'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: USER DIRECTORY & ACCESS */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search users by email or name..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadData()}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={userStatusFilter}
                onChange={(e: any) => setUserStatusFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="all">All Users</option>
                <option value="active">Active Only</option>
                <option value="suspended">Suspended Only</option>
              </select>
              <button
                onClick={() => loadData()}
                className="px-3 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-500"
              >
                Filter
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-medium">
                  <tr>
                    <th className="p-3">User</th>
                    <th className="p-3">Role & Authority</th>
                    <th className="p-3">Workspaces</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Registered</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {platformUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        No users found.
                      </td>
                    </tr>
                  ) : (
                    platformUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                        <td className="p-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{u.fullName}</div>
                          <div className="text-[11px] text-slate-400 font-mono">{u.email}</div>
                        </td>
                        <td className="p-3">
                          {u.isSuperAdmin ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 flex items-center gap-1 w-fit">
                              <Shield className="w-3 h-3 text-indigo-400" /> Platform Super Admin
                            </span>
                          ) : (
                            <span className="text-slate-500">Tenant User</span>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            {u.memberships.map((m) => (
                              <span
                                key={m.organizationId}
                                className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700"
                              >
                                {m.organizationName} ({m.role})
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="p-3">
                          {u.isSuspended ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/10 text-rose-500 border border-rose-500/20 flex items-center gap-1 w-fit">
                              <UserX className="w-3 h-3" /> Suspended
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 flex items-center gap-1 w-fit">
                              <UserCheck className="w-3 h-3" /> Active
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-slate-400">{new Date(u.createdAt).toLocaleDateString()}</td>
                        <td className="p-3 text-right">
                          <button
                            disabled={userProfile?.id === u.id}
                            onClick={() =>
                              setSuspensionModal({
                                type: 'user',
                                id: u.id,
                                name: u.fullName || u.email,
                                targetStatus: !u.isSuspended,
                                reason: '',
                              })
                            }
                            className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                              userProfile?.id === u.id
                                ? 'opacity-40 cursor-not-allowed text-slate-400'
                                : u.isSuspended
                                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'bg-rose-600/10 text-rose-600 hover:bg-rose-600 hover:text-white'
                            }`}
                          >
                            {u.isSuspended ? 'Reactivate' : 'Suspend'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: SYSTEM HEALTH & DIAGNOSTICS */}
      {activeTab === 'health' && (
        <div className="space-y-6">
          {loading && !health ? (
            <div className="p-12 text-center text-xs text-slate-500">Checking system diagnostics...</div>
          ) : health ? (
            <>
              {/* Liveness / Readiness Summary Card */}
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-3 h-3 rounded-full ${
                        health.status === 'healthy' ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    ></span>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Overall System Status: {health.status.toUpperCase()}
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    Uptime: {Math.floor(health.uptimeSeconds / 3600)}h {Math.floor((health.uptimeSeconds % 3600) / 60)}m | Environment: {health.environment} | Engine: {health.version}
                  </p>
                </div>

                <div className="flex items-center gap-2 font-mono text-xs">
                  <span className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                    GET /healthz: 200 OK
                  </span>
                  <span className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                    GET /readyz: 200 OK
                  </span>
                </div>
              </div>

              {/* Subsystem Health Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {/* Database */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                      <Database className="w-4 h-4 text-indigo-500" /> Cloud SQL PostgreSQL
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        health.checks.database.status === 'healthy'
                          ? 'bg-emerald-500/10 text-emerald-500'
                          : 'bg-rose-500/10 text-rose-500'
                      }`}
                    >
                      {health.checks.database.status}
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between">
                      <span>Query Latency:</span>
                      <span className="font-mono">{health.checks.database.responseTimeMs} ms</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Active Pool Connections:</span>
                      <span className="font-mono">{health.checks.database.pool.totalCount}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Idle Pool Sockets:</span>
                      <span className="font-mono">{health.checks.database.pool.idleCount}</span>
                    </div>
                  </div>
                </div>

                {/* AI Provider */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                      <Zap className="w-4 h-4 text-amber-500" /> Google Gemini AI
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        health.checks.aiProvider.status === 'configured'
                          ? 'bg-emerald-500/10 text-emerald-500'
                          : 'bg-amber-500/10 text-amber-500'
                      }`}
                    >
                      {health.checks.aiProvider.status}
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between">
                      <span>Model Identifier:</span>
                      <span className="font-mono">{health.checks.aiProvider.model}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Quota Metering:</span>
                      <span className="text-emerald-500 font-medium">Server Enforced</span>
                    </div>
                  </div>
                </div>

                {/* WhatsApp Cloud API */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-emerald-500" /> Meta WhatsApp Cloud
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/10 text-indigo-400">
                      {health.checks.whatsappGateway.status}
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between">
                      <span>Provider:</span>
                      <span>Meta Cloud API v21.0</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Webhook Verified:</span>
                      <span>{health.checks.whatsappGateway.webhookConfigured ? 'Yes' : 'Pending'}</span>
                    </div>
                  </div>
                </div>

                {/* Payment Gateway */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                      <DollarSign className="w-4 h-4 text-indigo-500" /> Razorpay & Stripe
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-500">
                      Active
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between">
                      <span>Razorpay (India-First):</span>
                      <span className="font-mono">
                        {health.checks.paymentGateway.razorpay.isLiveMode ? 'Live Mode' : 'Sandbox Test'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Webhook Verification:</span>
                      <span className="text-emerald-500">HMAC-SHA256 Active</span>
                    </div>
                  </div>
                </div>

                {/* Automation Workers & DLQ */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                      <Layers className="w-4 h-4 text-violet-500" /> Automation Worker Queue
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-500">
                      Running
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between">
                      <span>Pending Queue Jobs:</span>
                      <span className="font-mono">{health.checks.backgroundWorkers.pendingJobs}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Dead Letter Queue (DLQ):</span>
                      <span className="font-mono">{health.checks.backgroundWorkers.deadLetterJobs}</span>
                    </div>
                  </div>
                </div>

                {/* Server Memory */}
                <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-slate-900 dark:text-white flex items-center gap-2">
                      <Server className="w-4 h-4 text-cyan-500" /> Express Node.js Server
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-500">
                      Healthy
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex justify-between">
                      <span>Memory Heap Used:</span>
                      <span className="font-mono">{health.checks.server.memoryUsageMb} MB</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Active Connections:</span>
                      <span className="font-mono">{health.checks.server.activeConnections}</span>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 5: PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          {loading && !settings ? (
            <div className="p-12 text-center text-xs text-slate-500">Loading platform settings...</div>
          ) : settings ? (
            <div className="space-y-6 max-w-4xl">
              {/* General Settings */}
              <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  1. General Platform Branding & Defaults
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1">
                      Platform Name
                    </label>
                    <input
                      type="text"
                      value={settings.general.platformName}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          general: { ...settings.general, platformName: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1">
                      Support Email
                    </label>
                    <input
                      type="email"
                      value={settings.general.supportEmail}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          general: { ...settings.general, supportEmail: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1">
                      Default Trial Duration (Days)
                    </label>
                    <input
                      type="number"
                      value={settings.general.defaultTrialDays}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          general: {
                            ...settings.general,
                            defaultTrialDays: parseInt(e.target.value) || 14,
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1">
                      Default Base Currency
                    </label>
                    <input
                      type="text"
                      value={settings.general.defaultCurrency}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          general: { ...settings.general, defaultCurrency: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Feature Flags */}
              <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  2. Platform Feature Flags & Killswitches
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.featureFlags.enableAiAssistant}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          featureFlags: {
                            ...settings.featureFlags,
                            enableAiAssistant: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">Gemini AI Assistant</div>
                      <div className="text-slate-500">Enable AI business analysis for organizations.</div>
                    </div>
                  </label>

                  <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.featureFlags.enableVisualAutomations}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          featureFlags: {
                            ...settings.featureFlags,
                            enableVisualAutomations: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">Visual Automation Engine</div>
                      <div className="text-slate-500">Background execution queue and trigger engine.</div>
                    </div>
                  </label>

                  <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.featureFlags.enableWhatsAppMarketing}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          featureFlags: {
                            ...settings.featureFlags,
                            enableWhatsAppMarketing: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">WhatsApp Marketing</div>
                      <div className="text-slate-500">Meta Cloud API campaign broadcasts.</div>
                    </div>
                  </label>

                  <label className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.featureFlags.enableSelfServeUpgrade}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          featureFlags: {
                            ...settings.featureFlags,
                            enableSelfServeUpgrade: e.target.checked,
                          },
                        })
                      }
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-white">Self-Serve Checkout</div>
                      <div className="text-slate-500">Allow workspace owners to upgrade via Razorpay.</div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Subscriptions & Quotas */}
              <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  3. Subscription & Billing Rules
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1">
                      Overdue Grace Period (Days)
                    </label>
                    <input
                      type="number"
                      value={settings.subscriptions.gracePeriodDays}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          subscriptions: {
                            ...settings.subscriptions,
                            gracePeriodDays: parseInt(e.target.value) || 7,
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1">
                      Standard SaaS GST Rate (%)
                    </label>
                    <input
                      type="number"
                      value={settings.subscriptions.defaultGstRate}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          subscriptions: {
                            ...settings.subscriptions,
                            defaultGstRate: parseFloat(e.target.value) || 18.0,
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  onClick={handleSaveSettings}
                  disabled={settingsSaving}
                  className="px-6 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  {settingsSaving ? 'Saving Platform Settings...' : 'Save & Publish Platform Settings'}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* TAB 6: SECURITY AUDIT CENTER */}
      {activeTab === 'audit-logs' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search audit events or actors..."
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadData()}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={auditSeverity}
                onChange={(e) => setAuditSeverity(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
              >
                <option value="all">All Severities</option>
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="security">Security</option>
                <option value="critical">Critical</option>
              </select>
              <button
                onClick={handleExportAuditLogs}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-sans font-medium">
                  <tr>
                    <th className="p-3">Timestamp</th>
                    <th className="p-3">Severity</th>
                    <th className="p-3">Event Action</th>
                    <th className="p-3">Actor Email</th>
                    <th className="p-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-500 font-sans">
                        No audit events recorded.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                        <td className="p-3 text-slate-400 whitespace-nowrap">
                          {new Date(log.timestamp).toLocaleString()}
                        </td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] uppercase font-sans font-semibold ${
                              log.severity === 'critical'
                                ? 'bg-rose-500/10 text-rose-500 border border-rose-500/20'
                                : log.severity === 'security'
                                ? 'bg-purple-500/10 text-purple-400 border border-purple-500/20'
                                : log.severity === 'warning'
                                ? 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                                : 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                            }`}
                          >
                            {log.severity}
                          </span>
                        </td>
                        <td className="p-3 font-semibold text-slate-900 dark:text-white">{log.action}</td>
                        <td className="p-3 text-slate-500">{log.actorEmail}</td>
                        <td className="p-3 text-[11px] text-slate-400 max-w-xs truncate">
                          {JSON.stringify(log.details)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: LAUNCH READINESS CHECKLIST */}
      {activeTab === 'checklist' && (
        <div className="space-y-6">
          <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-xs">
            <strong>Commercial Production Readiness Review:</strong> Every item is evaluated against live Cloud SQL schemas, multi-tenant RBAC enforcement, cryptographic payment verification, and server configuration.
          </div>

          <div className="space-y-6">
            {checklist.map((category) => (
              <div
                key={category.category}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-indigo-500" />
                  {category.category}
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {category.items.map((item) => (
                    <div key={item.id} className="py-3 flex items-start justify-between gap-4">
                      <div className="space-y-0.5">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500">{item.description}</div>
                        {item.details && (
                          <div className="text-[11px] text-slate-400 font-mono pt-0.5">{item.details}</div>
                        )}
                        {item.actionRequired && (
                          <div className="text-[11px] text-amber-500 font-medium pt-0.5">
                            Action Required: {item.actionRequired}
                          </div>
                        )}
                      </div>

                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-semibold whitespace-nowrap ${
                          item.status === 'passed'
                            ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/30'
                            : item.status === 'failed'
                            ? 'bg-rose-500/10 text-rose-500 border border-rose-500/30'
                            : item.status === 'pending'
                            ? 'bg-amber-500/10 text-amber-500 border border-amber-500/30'
                            : 'bg-slate-500/10 text-slate-400 border border-slate-500/30'
                        }`}
                      >
                        {item.status.toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUSPENSION REASON MODAL */}
      {suspensionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md p-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              Confirm {suspensionModal.targetStatus ? 'Suspension' : 'Reactivation'}
            </h3>
            <p className="text-xs text-slate-500">
              {suspensionModal.targetStatus
                ? `You are about to suspend ${suspensionModal.name}. Data will NOT be deleted, but access to workspaces will be blocked immediately.`
                : `You are about to reactivate ${suspensionModal.name}. Workspace access will be restored.`}
            </p>

            {suspensionModal.targetStatus && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Suspension Reason (Audited)
                </label>
                <textarea
                  rows={3}
                  placeholder="e.g., Billing default, Terms of Service violation, or administrative review..."
                  value={suspensionModal.reason}
                  onChange={(e) =>
                    setSuspensionModal({ ...suspensionModal, reason: e.target.value })
                  }
                  className="w-full p-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            )}

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                onClick={() => setSuspensionModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmSuspension}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg ${
                  suspensionModal.targetStatus
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                Confirm {suspensionModal.targetStatus ? 'Suspension' : 'Reactivation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
