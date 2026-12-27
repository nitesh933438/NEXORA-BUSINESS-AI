import React, { useMemo, useState } from 'react';
import { Clock, Eye, History, Layers } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext.tsx';
import {
  AuditRecord,
  CATEGORY_BADGE_CONFIG,
  filterLogsByEntity,
  formatAuditActionTitle,
  formatAuditRelativeTime,
  getAuditActorDisplayName,
  getAuditActorInitials,
} from '../../../lib/auditLogsModule.ts';
import { Button, StatusBadge } from '../../ui/index.ts';
import { AuditLogDetailDrawer } from './AuditLogDetailDrawer.tsx';

export interface EntityActivityTimelineProps {
  entityType: string;
  entityId: string | number;
  organizationId?: number | null;
  auditLogs?: any[];
  maxItems?: number;
  className?: string;
}

export const EntityActivityTimeline: React.FC<EntityActivityTimelineProps> = ({
  entityType,
  entityId,
  organizationId,
  auditLogs = [],
  maxItems = 10,
  className = '',
}) => {
  const { activeOrg } = useWorkspace();
  const effectiveOrgId = organizationId ?? activeOrg?.id;
  const [selectedLog, setSelectedLog] = useState<AuditRecord | null>(null);

  const matchedLogs = useMemo(() => {
    const filtered = filterLogsByEntity(auditLogs, entityType, entityId, effectiveOrgId);
    return maxItems ? filtered.slice(0, maxItems) : filtered;
  }, [auditLogs, entityType, entityId, effectiveOrgId, maxItems]);

  if (matchedLogs.length === 0) {
    return (
      <div className={`p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400 ${className}`}>
        <History className="w-4 h-4 mx-auto mb-1.5 text-slate-400" />
        No audit activity recorded for this {entityType.replace(/_/g, ' ')} yet.
      </div>
    );
  }

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-medium pb-1 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-1.5">
          <History className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          <span>Activity Timeline ({matchedLogs.length})</span>
        </div>
        <span className="font-mono text-[11px] uppercase">{entityType} #{entityId}</span>
      </div>

      <div className="relative pl-5 space-y-3 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800">
        {matchedLogs.map((log) => {
          const catConfig = CATEGORY_BADGE_CONFIG[log.actionCategory] || {
            label: log.actionCategory,
            tone: 'neutral' as const,
          };
          const actorDisplay = getAuditActorDisplayName(log);
          const actorInit = getAuditActorInitials(log.actorName || log.actorEmail);

          return (
            <div
              key={log.id}
              className="relative flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 text-xs"
            >
              {/* Dot */}
              <div className="absolute -left-5 top-3 w-2.5 h-2.5 rounded-full bg-violet-600 border border-white dark:border-slate-900 shrink-0" />

              {/* Actor avatar */}
              <div className="w-6 h-6 rounded-full bg-violet-600/10 border border-violet-500/20 text-violet-600 dark:text-violet-400 font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                {actorInit}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-1 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {formatAuditActionTitle(log.action)}
                    </span>
                    <StatusBadge tone={catConfig.tone}>
                      {catConfig.label}
                    </StatusBadge>
                  </div>
                  <span className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatAuditRelativeTime(log.createdAt)}
                  </span>
                </div>

                <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                  {log.description || `Action executed by ${actorDisplay}.`}
                </p>

                <div className="flex items-center justify-between pt-0.5 text-[10px] text-slate-400">
                  <span>By: {actorDisplay} ({log.actorEmail})</span>
                  <button
                    type="button"
                    onClick={() => setSelectedLog(log)}
                    className="text-violet-600 dark:text-violet-400 hover:underline font-medium cursor-pointer inline-flex items-center gap-1"
                  >
                    <Eye className="w-3 h-3" /> Inspect
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <AuditLogDetailDrawer
        log={selectedLog}
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
      />
    </div>
  );
};
