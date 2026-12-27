import React, { useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Copy,
  FileCode,
  Globe,
  Layers,
  Shield,
  User,
  XCircle,
} from 'lucide-react';
import {
  AuditRecord,
  CATEGORY_BADGE_CONFIG,
  computeValueDiff,
  formatAuditActionTitle,
  formatAuditDateTime,
  getAuditActorDisplayName,
  getAuditActorInitials,
} from '../../../lib/auditLogsModule.ts';
import { Button, Drawer, StatusBadge } from '../../ui/index.ts';

export interface AuditLogDetailDrawerProps {
  log: AuditRecord | null;
  open: boolean;
  onClose: () => void;
}

export const AuditLogDetailDrawer: React.FC<AuditLogDetailDrawerProps> = ({
  log,
  open,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'diff' | 'raw'>('diff');
  const [copied, setCopied] = useState(false);

  if (!log) return null;

  const categoryConfig = CATEGORY_BADGE_CONFIG[log.actionCategory] || {
    label: log.actionCategory,
    tone: 'neutral' as const,
  };

  const diffFields = computeValueDiff(log.oldValues, log.newValues);
  const actorName = getAuditActorDisplayName(log);
  const actorInitials = getAuditActorInitials(log.actorName || log.actorEmail);

  const handleCopyRaw = () => {
    navigator.clipboard.writeText(JSON.stringify(log, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Drawer
      isOpen={open}
      onClose={onClose}
      title={`${formatAuditActionTitle(log.action)} (#${log.id})`}
      ariaLabel="Audit event detail inspection"
      size="lg"
    >
      <div className="space-y-6 text-xs text-slate-700 dark:text-slate-300">
        {/* Top Badges & Status */}
        <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <StatusBadge tone={categoryConfig.tone}>
            {categoryConfig.label}
          </StatusBadge>
          <StatusBadge tone={log.status === 'success' ? 'success' : 'error'}>
            {log.status === 'success' ? 'Completed Successfully' : 'Failed / Blocked'}
          </StatusBadge>
          <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
            Source: {log.source.toUpperCase()}
          </span>
          {log.requestId && (
            <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
              Req: {log.requestId}
            </span>
          )}
        </div>

        {/* Description / Summary */}
        {log.description && (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
              Action Description
            </div>
            <p className="text-slate-900 dark:text-slate-100 leading-relaxed">
              {log.description}
            </p>
          </div>
        )}

        {/* Actor & Entity Context Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Actor Profile */}
          <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 font-medium">
              <User className="w-3.5 h-3.5" />
              <span>Actor Identity</span>
            </div>
            <div className="flex items-center gap-3 pt-1">
              <div className="w-8 h-8 rounded-full bg-violet-600/10 border border-violet-500/20 text-violet-600 dark:text-violet-400 font-bold flex items-center justify-center shrink-0">
                {actorInitials}
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-white truncate">
                  {actorName}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {log.actorEmail}
                </div>
              </div>
            </div>
            {log.actorUserId && (
              <div className="text-[11px] font-mono text-slate-400 pt-1">
                User ID: #{log.actorUserId}
              </div>
            )}
          </div>

          {/* Entity Context */}
          <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 font-medium">
              <Layers className="w-3.5 h-3.5" />
              <span>Target Resource</span>
            </div>
            <div className="pt-1 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Resource Type:</span>
                <span className="font-mono font-medium text-slate-900 dark:text-white uppercase">
                  {log.entityType}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Resource ID:</span>
                <span className="font-mono text-violet-600 dark:text-violet-400 font-medium">
                  {log.entityId || '—'}
                </span>
              </div>
              {log.ipAddress && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">IP Address:</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {log.ipAddress}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* View Switcher: Diff vs Raw JSON */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('diff')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  activeTab === 'diff'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Value Changes ({diffFields.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('raw')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  activeTab === 'raw'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Raw JSON
              </button>
            </div>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Copy className="w-3.5 h-3.5" />}
              onClick={handleCopyRaw}
            >
              {copied ? 'Copied' : 'Copy JSON'}
            </Button>
          </div>

          {activeTab === 'diff' ? (
            diffFields.length === 0 ? (
              <div className="p-4 text-center text-slate-500 dark:text-slate-400 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                No state modifications or value diffs recorded for this event.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="p-2.5 font-medium">Field</th>
                      <th className="p-2.5 font-medium">Prior Value</th>
                      <th className="p-2.5 font-medium">New Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {diffFields.map((field) => (
                      <tr
                        key={field.key}
                        className={`hover:bg-slate-50/50 dark:hover:bg-slate-800/30 ${
                          field.isModified
                            ? 'bg-amber-50/30 dark:bg-amber-950/20'
                            : ''
                        }`}
                      >
                        <td className="p-2.5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {field.label}
                          {field.isModified && (
                            <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                              (changed)
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 max-w-[200px] break-all">
                          {field.oldValue !== undefined ? (
                            <span className="bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 px-1 py-0.5 rounded">
                              {typeof field.oldValue === 'object'
                                ? JSON.stringify(field.oldValue)
                                : String(field.oldValue)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 max-w-[200px] break-all">
                          {field.newValue !== undefined ? (
                            <span className="bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 px-1 py-0.5 rounded">
                              {typeof field.newValue === 'object'
                                ? JSON.stringify(field.newValue)
                                : String(field.newValue)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-[350px]">
              {JSON.stringify(log, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </Drawer>
  );
};
