import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Filter,
  History,
  ListFilter,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext.tsx';
import { auth } from '../../../lib/firebase.ts';
import { executeApiBlobRequest } from '../../../lib/apiClient.ts';
import {
  AuditActionCategory,
  AuditRecord,
  CATEGORY_BADGE_CONFIG,
  formatAuditActionTitle,
  formatAuditDateTime,
  formatAuditRelativeTime,
  getAuditActorDisplayName,
  getAuditActorInitials,
  groupLogsByDate,
} from '../../../lib/auditLogsModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  EmptyState,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
} from '../../ui/index.ts';
import { AuditLogDetailDrawer } from './AuditLogDetailDrawer.tsx';

export const AuditLogsDashboardView: React.FC = () => {
  const { activeOrg, apiRequest } = useWorkspace();
  const orgId = activeOrg?.id;

  const [logs, setLogs] = useState<AuditRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [entityType, setEntityType] = useState<string>('all');
  const [status, setStatus] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest'>('newest');
  const [viewMode, setViewMode] = useState<'timeline' | 'table'>('timeline');

  // Dynamic filter options
  const [availableEntityTypes, setAvailableEntityTypes] = useState<string[]>([]);

  // Selected for inspection
  const [selectedLog, setSelectedLog] = useState<AuditRecord | null>(null);

  const fetchFilters = useCallback(async () => {
    if (!orgId) return;
    try {
      const data = await apiRequest<{ entityTypes?: string[] }>(
        `/api/organizations/${orgId}/audit-logs/filters`,
        { method: 'GET', skipRefresh: true }
      );
      if (Array.isArray(data?.entityTypes)) {
        setAvailableEntityTypes(data.entityTypes);
      }
    } catch {
      // Non-fatal
    }
  }, [orgId, apiRequest]);

  const fetchLogs = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', String(limit));
      params.set('sortBy', sortBy);

      if (category !== 'all') params.set('category', category);
      if (entityType !== 'all') params.set('entityType', entityType);
      if (status !== 'all') params.set('status', status);
      if (search.trim()) params.set('search', search.trim());

      const data = await apiRequest<{ logs?: AuditRecord[]; total?: number }>(
        `/api/organizations/${orgId}/audit-logs?${params.toString()}`,
        { method: 'GET', skipRefresh: true }
      );
      const loadedLogs = Array.isArray(data?.logs) ? data.logs : [];
      setLogs(loadedLogs);
      setTotal(typeof data?.total === 'number' ? data.total : loadedLogs.length);
    } catch (err: any) {
      setError(err?.message || 'Failed to load organization audit logs.');
    } finally {
      setLoading(false);
    }
  }, [orgId, page, limit, category, entityType, status, search, sortBy, apiRequest]);

  useEffect(() => {
    void fetchFilters();
  }, [fetchFilters]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  const handleExportCsv = useCallback(async () => {
    if (!orgId) return;
    try {
      const params = new URLSearchParams();
      if (category !== 'all') params.set('category', category);
      if (entityType !== 'all') params.set('entityType', entityType);
      if (status !== 'all') params.set('status', status);
      if (search.trim()) params.set('search', search.trim());
      if (sortBy) params.set('sortBy', sortBy);

      const { blob, filename } = await executeApiBlobRequest(
        `/api/organizations/${orgId}/audit-logs/export?${params.toString()}`,
        {
          method: 'GET',
          activeOrgId: orgId,
          getAuthToken: async (forceRefresh) =>
            (await auth?.currentUser?.getIdToken(Boolean(forceRefresh))) || null,
        }
      );

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        filename ||
        `audit-logs-${activeOrg?.name || 'workspace'}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err?.message || 'Failed to export audit logs CSV.');
    }
  }, [orgId, activeOrg?.name, category, entityType, status, search, sortBy]);

  const groupedByDate = useMemo(() => groupLogsByDate(logs), [logs]);

  const handleResetFilters = () => {
    setSearch('');
    setCategory('all');
    setEntityType('all');
    setStatus('all');
    setSortBy('newest');
    setPage(1);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-6 min-w-0">
      {/* Header */}
      <Card>
        <CardHeader
          title="Workspace Audit Logs & Activity Timeline"
          subtitle={`Immutable tenant ledger tracking administrative actions, user mutations, and system state transitions (${total} total events).`}
          icon={<History className="w-5 h-5 text-violet-600 dark:text-violet-400" />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => setViewMode('timeline')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    viewMode === 'timeline'
                      ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Timeline
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    viewMode === 'table'
                      ? 'bg-white dark:bg-slate-800 text-violet-600 dark:text-violet-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                  }`}
                >
                  Table
                </button>
              </div>

              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
                onClick={() => void fetchLogs()}
                disabled={loading}
              >
                Refresh
              </Button>

              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="w-3.5 h-3.5" />}
                onClick={() => void handleExportCsv()}
                disabled={logs.length === 0}
              >
                Export CSV
              </Button>
            </div>
          }
        />

        {error && (
          <div className="pt-4">
            <AlertBanner
              tone="error"
              action={
                <Button variant="secondary" size="sm" onClick={() => void fetchLogs()}>
                  Retry
                </Button>
              }
            >
              {error}
            </AlertBanner>
          </div>
        )}

        {/* Filter Controls Bar */}
        <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-4">
            <SearchInput
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              onClear={() => {
                setSearch('');
                setPage(1);
              }}
              placeholder="Search action, actor, description, resource ID..."
              aria-label="Search audit records"
            />
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Categories</option>
              <option value="auth">Auth & Security</option>
              <option value="team">Team & RBAC</option>
              <option value="hr">HR & Attendance</option>
              <option value="finance">Finance & Billing</option>
              <option value="operations">Operations & Inventory</option>
              <option value="admin">Governance & Admin</option>
              <option value="general">General</option>
            </Select>
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by resource type"
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Resources</option>
              {availableEntityTypes.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ').toUpperCase()}
                </option>
              ))}
            </Select>
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Filter by outcome status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Outcomes</option>
              <option value="success">Success Only</option>
              <option value="failure">Failure / Blocked</option>
            </Select>
          </div>

          <div className="lg:col-span-2">
            <Select
              aria-label="Sort order"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as 'newest' | 'oldest');
                setPage(1);
              }}
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
            </Select>
          </div>
        </div>

        {/* Content View: Timeline or Table */}
        <div className="mt-5">
          {loading && logs.length === 0 ? (
            <SkeletonLoader rows={6} />
          ) : logs.length === 0 ? (
            <EmptyState
              icon={<History className="w-6 h-6 text-slate-400" />}
              title="No Audit Records Found"
              description="No immutable audit events matched your search or filter parameters."
              action={
                <Button variant="secondary" size="sm" onClick={handleResetFilters}>
                  Clear All Filters
                </Button>
              }
            />
          ) : viewMode === 'timeline' ? (
            /* Visual Activity Timeline */
            <div className="space-y-6 pt-2">
              {Object.entries(groupedByDate).map(([dateLabel, dayLogs]) => (
                <div key={dateLabel} className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                      {dateLabel}
                    </span>
                    <div className="h-px bg-slate-200 dark:bg-slate-800 flex-1" />
                    <span className="text-[11px] text-slate-400 font-mono">
                      {dayLogs.length} event{dayLogs.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="relative pl-6 space-y-3 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800">
                    {dayLogs.map((log) => {
                      const catConfig = CATEGORY_BADGE_CONFIG[log.actionCategory] || {
                        label: log.actionCategory,
                        tone: 'neutral' as const,
                      };
                      const actorDisplay = getAuditActorDisplayName(log);
                      const actorInit = getAuditActorInitials(log.actorName || log.actorEmail);

                      return (
                        <div
                          key={log.id}
                          className="relative flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          {/* Timeline node icon */}
                          <div className="absolute -left-6 top-4 w-3.5 h-3.5 rounded-full bg-violet-600 border-2 border-white dark:border-slate-900 shrink-0" />

                          {/* Actor avatar */}
                          <div className="w-8 h-8 rounded-full bg-violet-600/10 border border-violet-500/20 text-violet-600 dark:text-violet-400 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                            {actorInit}
                          </div>

                          {/* Event content */}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-xs text-slate-900 dark:text-white">
                                  {formatAuditActionTitle(log.action)}
                                </span>
                                <StatusBadge tone={catConfig.tone}>
                                  {catConfig.label}
                                </StatusBadge>
                                {log.status === 'failure' && (
                                  <StatusBadge tone="error">
                                    Failed
                                  </StatusBadge>
                                )}
                              </div>

                              <div className="flex items-center gap-2 text-[11px] text-slate-400 whitespace-nowrap">
                                <Clock className="w-3 h-3" />
                                <span>{formatAuditRelativeTime(log.createdAt)}</span>
                              </div>
                            </div>

                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              {log.description || `${actorDisplay} executed ${log.action} on ${log.entityType}${log.entityId ? ` #${log.entityId}` : ''}.`}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                              <div className="flex items-center gap-3">
                                <span>
                                  By: <span className="font-medium text-slate-700 dark:text-slate-300">{actorDisplay}</span> ({log.actorEmail})
                                </span>
                                {log.entityId && (
                                  <span>
                                    Resource: <span className="font-mono">{log.entityType}#{log.entityId}</span>
                                  </span>
                                )}
                              </div>

                              <Button
                                variant="ghost"
                                size="sm"
                                leftIcon={<Eye className="w-3 h-3" />}
                                onClick={() => setSelectedLog(log)}
                              >
                                Details & Diffs
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* High-Density Tabular Ledger */
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="p-3 font-medium">Timestamp</th>
                    <th className="p-3 font-medium">Category</th>
                    <th className="p-3 font-medium">Action</th>
                    <th className="p-3 font-medium">Resource</th>
                    <th className="p-3 font-medium">Actor</th>
                    <th className="p-3 font-medium">Status</th>
                    <th className="p-3 font-medium text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {logs.map((log) => {
                    const catConfig = CATEGORY_BADGE_CONFIG[log.actionCategory] || {
                      label: log.actionCategory,
                      tone: 'neutral' as const,
                    };
                    const actorDisplay = getAuditActorDisplayName(log);

                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="p-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatAuditDateTime(log.createdAt)}
                        </td>
                        <td className="p-3">
                          <StatusBadge tone={catConfig.tone}>
                            {catConfig.label}
                          </StatusBadge>
                        </td>
                        <td className="p-3 font-medium text-slate-900 dark:text-white">
                          {formatAuditActionTitle(log.action)}
                        </td>
                        <td className="p-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {log.entityType}{log.entityId ? ` #${log.entityId}` : ''}
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{actorDisplay}</div>
                          <div className="text-[11px] text-slate-400 truncate max-w-[150px]">{log.actorEmail}</div>
                        </td>
                        <td className="p-3">
                          <StatusBadge tone={log.status === 'success' ? 'success' : 'error'}>
                            {log.status === 'success' ? 'Success' : 'Failed'}
                          </StatusBadge>
                        </td>
                        <td className="p-3 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            leftIcon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() => setSelectedLog(log)}
                          >
                            Inspect
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {total > limit && (
            <div className="pt-4">
              <TablePagination
                currentPage={page}
                totalItems={total}
                pageSize={limit}
                onPageChange={(newPage) => setPage(newPage)}
              />
            </div>
          )}
        </div>
      </Card>

      {/* Inspect Detail Drawer */}
      <AuditLogDetailDrawer
        log={selectedLog}
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
      />
    </div>
  );
};
