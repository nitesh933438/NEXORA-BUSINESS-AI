import React, { useMemo, useState } from 'react';
import { Download, Eye, ShieldAlert } from 'lucide-react';
import type { PlatformSecurityAuditLogItem } from '../../../types/platform.ts';
import {
  formatAdminDateTime,
  paginateItems,
  redactSensitivePayload,
  sanitizeAuditDetailsPreview,
} from '../../../lib/superAdminModule.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  Drawer,
  EmptyState,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
} from '../../ui/index.ts';

export interface SuperAdminAuditLogsPanelProps {
  logs: PlatformSecurityAuditLogItem[];
  totalFromServer: number;
  loading: boolean;
  onExportCsv: (rows: PlatformSecurityAuditLogItem[]) => void;
}

const PAGE_SIZE = 15;

export const SuperAdminAuditLogsPanel: React.FC<SuperAdminAuditLogsPanelProps> = ({
  logs,
  totalFromServer,
  loading,
  onExportCsv,
}) => {
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('all');
  const [page, setPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState<PlatformSecurityAuditLogItem | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((log) => {
      if (severity !== 'all' && log.severity !== severity) return false;
      if (q) {
        const actionMatch = String(log.action || '').toLowerCase().includes(q);
        const actorMatch = String(log.actorEmail || '').toLowerCase().includes(q);
        const preview = sanitizeAuditDetailsPreview(log.details, 200).toLowerCase();
        if (!actionMatch && !actorMatch && !preview.includes(q)) return false;
      }
      return true;
    });
  }, [logs, search, severity]);

  const paged = useMemo(() => paginateItems(filtered, page, PAGE_SIZE), [filtered, page]);

  if (loading && logs.length === 0) {
    return <SkeletonLoader rows={6} />;
  }

  return (
    <div className="space-y-5 min-w-0">
      <Card>
        <CardHeader
          title="Platform Security & Governance Audit Center"
          subtitle={`Showing ${filtered.length} matching audit event${filtered.length === 1 ? '' : 's'} (${totalFromServer} total). Sensitive credentials/tokens are automatically redacted.`}
          icon={<ShieldAlert className="w-4 h-4" />}
          actions={
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              disabled={filtered.length === 0}
              onClick={() => onExportCsv(filtered)}
            >
              Export Redacted CSV
            </Button>
          }
        />

        <div className="pt-4 grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-8">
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
              placeholder="Search audit events by action, actor email, or redacted details..."
              aria-label="Search platform audit logs"
            />
          </div>
          <div className="sm:col-span-4">
            <Select
              aria-label="Filter audit logs by severity"
              value={severity}
              onChange={(e) => {
                setSeverity(e.target.value);
                setPage(1);
              }}
            >
              <option value="all">All Severities</option>
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="security">Security</option>
              <option value="critical">Critical</option>
            </Select>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          {paged.items.length === 0 ? (
            <EmptyState
              icon={<ShieldAlert className="w-5 h-5" />}
              title="No Matching Audit Events"
              description="No immutable platform security events matched your filter criteria."
              className="border-0 rounded-none"
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="p-3 font-medium">Timestamp</th>
                  <th className="p-3 font-medium">Severity</th>
                  <th className="p-3 font-medium">Action</th>
                  <th className="p-3 font-medium">Actor</th>
                  <th className="p-3 font-medium">Redacted Details</th>
                  <th className="p-3 font-medium text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {paged.items.map((log) => {
                  const sevTone =
                    log.severity === 'critical'
                      ? 'error'
                      : log.severity === 'security' || log.severity === 'warning'
                        ? 'warning'
                        : 'info';
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="p-3 font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatAdminDateTime(log.timestamp)}
                      </td>
                      <td className="p-3">
                        <StatusBadge tone={sevTone}>{log.severity.toUpperCase()}</StatusBadge>
                      </td>
                      <td className="p-3 font-mono font-semibold text-slate-900 dark:text-white">
                        {log.action}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-300 truncate max-w-[180px]">
                        {log.actorEmail}
                      </td>
                      <td className="p-3 font-mono text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
                        {sanitizeAuditDetailsPreview(log.details)}
                      </td>
                      <td className="p-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          leftIcon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() => setSelectedLog(log)}
                        >
                          Details
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {paged.totalItems > PAGE_SIZE && (
          <div className="pt-4">
            <TablePagination
              totalItems={paged.totalItems}
              currentPage={paged.currentPage}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>

      {/* Redacted Audit Event Detail Drawer */}
      <Drawer
        isOpen={selectedLog !== null}
        onClose={() => setSelectedLog(null)}
        ariaLabel="Security audit event details"
        eyebrow={selectedLog ? `AUDIT EVENT #${selectedLog.id}` : undefined}
        title={selectedLog?.action || 'Audit Event'}
        badge={
          selectedLog ? (
            <StatusBadge
              tone={
                selectedLog.severity === 'critical'
                  ? 'error'
                  : selectedLog.severity === 'security' || selectedLog.severity === 'warning'
                    ? 'warning'
                    : 'info'
              }
            >
              {selectedLog.severity.toUpperCase()}
            </StatusBadge>
          ) : undefined
        }
        size="md"
      >
        {selectedLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500">Actor Email</div>
                <div className="font-mono text-slate-900 dark:text-white mt-0.5 break-all">
                  {selectedLog.actorEmail}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500">Timestamp</div>
                <div className="font-mono text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {formatAdminDateTime(selectedLog.timestamp)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500">Organization ID</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5 tabular-nums">
                  {selectedLog.organizationId ? `#${selectedLog.organizationId}` : 'Platform Scope'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="text-[11px] text-slate-500">Source IP</div>
                <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                  {selectedLog.ipAddress || 'Not recorded'}
                </div>
              </div>
            </div>

            <AlertBanner tone="info">
              Sensitive keys (tokens, secrets, passwords, cookies, hashes) are automatically
              redacted before rendering or CSV export.
            </AlertBanner>

            <div className="space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                Redacted Event Payload
              </div>
              <pre className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto whitespace-pre-wrap break-words">
                {JSON.stringify(redactSensitivePayload(selectedLog.details || {}), null, 2)}
              </pre>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
};
