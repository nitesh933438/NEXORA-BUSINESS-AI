import React, { useMemo } from 'react';
import {
  Archive,
  Clock,
  Copy,
  Edit2,
  ExternalLink,
  Eye,
  Pause,
  Play,
  Settings,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Drawer,
  StatusBadge,
} from '../../ui/index.ts';
import {
  AutomationPermissions,
  buildWorkflowHumanPreview,
  EnrichedExecutionRecord,
  EnrichedWorkflowRecord,
  getTriggerMeta,
} from '../../../lib/automationModule.ts';
import { ModuleId } from '../../../types/nexora.ts';
import {
  ExecutionStatusBadge,
  formatDurationMs,
  formatTimestampShort,
  WorkflowStatusBadge,
} from './AutomationHelpers.tsx';

export interface WorkflowDetailDrawerProps {
  workflow: EnrichedWorkflowRecord | null;
  executions: readonly EnrichedExecutionRecord[];
  permissions: AutomationPermissions;
  mutatingWorkflowId: number | null;
  onClose: () => void;
  onEditInBuilder: (wf: EnrichedWorkflowRecord) => void;
  onToggleStatus: (wf: EnrichedWorkflowRecord, nextStatus: 'active' | 'paused' | 'archived' | 'draft') => void;
  onDuplicate: (wfId: number) => void;
  onOpenSettings: (wf: EnrichedWorkflowRecord) => void;
  onOpenTestTrigger: (triggerEvent: string) => void;
  onInspectExecution: (exec: EnrichedExecutionRecord) => void;
  onNavigateModule?: (mod: ModuleId) => void;
}

export const WorkflowDetailDrawer: React.FC<WorkflowDetailDrawerProps> = ({
  workflow,
  executions,
  permissions,
  mutatingWorkflowId,
  onClose,
  onEditInBuilder,
  onToggleStatus,
  onDuplicate,
  onOpenSettings,
  onOpenTestTrigger,
  onInspectExecution,
  onNavigateModule,
}) => {
  const preview = useMemo(() => {
    if (!workflow) return null;
    return buildWorkflowHumanPreview({
      triggerEvent: workflow.triggerEvent,
      nodes: workflow.nodes,
      edges: workflow.edges,
    });
  }, [workflow]);

  const relatedExecutions = useMemo(() => {
    if (!workflow) return [];
    return executions.filter((e) => e.workflowId === workflow.id).slice(0, 8);
  }, [workflow, executions]);

  const triggerMeta = workflow ? getTriggerMeta(workflow.triggerEvent) : null;
  const isBusy = workflow !== null && mutatingWorkflowId === workflow.id;

  return (
    <Drawer
      isOpen={Boolean(workflow)}
      onClose={onClose}
      ariaLabel="Workflow rule details"
      eyebrow={workflow ? `${workflow.triggerModule.toUpperCase()} • v${workflow.currentVersion}` : undefined}
      title={workflow?.name || 'Workflow Details'}
      badge={workflow ? <WorkflowStatusBadge status={workflow.status} /> : undefined}
      size="lg"
    >
      {workflow && preview && triggerMeta && (
        <div className="space-y-6">
          {workflow.description && (
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {workflow.description}
            </p>
          )}

          {!triggerMeta.autoEmittedByBackend && (
            <AlertBanner tone="warning" title="Manual or Scheduled Trigger Behavior">
              {triggerMeta.executionNote}
            </AlertBanner>
          )}

          {preview.hasExternalActions && !preview.hasApprovalGate && (
            <AlertBanner tone="info" title="External Communication Step">
              This workflow dispatches external messages ({preview.externalActionKeys.join(', ')}) without an Approval Gate.
            </AlertBanner>
          )}

          {/* Action Bar */}
          {(permissions.canEdit ||
            (onNavigateModule &&
              triggerMeta.moduleKey &&
              permissions.crossModuleView[triggerMeta.moduleKey])) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {permissions.canEdit && (
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Edit2 className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onClose();
                      onEditInBuilder(workflow);
                    }}
                  >
                    Edit in Builder
                  </Button>

                  {workflow.status === 'active' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={isBusy}
                      leftIcon={<Pause className="w-3.5 h-3.5" />}
                      onClick={() => onToggleStatus(workflow, 'paused')}
                    >
                      Pause
                    </Button>
                  ) : workflow.status !== 'archived' ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={isBusy}
                      leftIcon={<Play className="w-3.5 h-3.5" />}
                      onClick={() => onToggleStatus(workflow, 'active')}
                    >
                      Activate
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={isBusy}
                      onClick={() => onToggleStatus(workflow, 'draft')}
                    >
                      Restore to Draft
                    </Button>
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    loading={isBusy}
                    leftIcon={<Copy className="w-3.5 h-3.5" />}
                    onClick={() => onDuplicate(workflow.id)}
                  >
                    Duplicate
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Zap className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onClose();
                      onOpenTestTrigger(workflow.triggerEvent);
                    }}
                  >
                    Simulate Event
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Settings className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onClose();
                      onOpenSettings(workflow);
                    }}
                  >
                    Policies
                  </Button>

                  {workflow.status !== 'archived' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={isBusy}
                      leftIcon={<Archive className="w-3.5 h-3.5" />}
                      onClick={() => onToggleStatus(workflow, 'archived')}
                    >
                      Archive
                    </Button>
                  )}
                </>
              )}

              {onNavigateModule &&
                triggerMeta.moduleKey &&
                permissions.crossModuleView[triggerMeta.moduleKey] && (
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
                    onClick={() => {
                      onClose();
                      onNavigateModule(triggerMeta.moduleKey!);
                    }}
                  >
                    Open {workflow.triggerModule.toUpperCase()} Module
                  </Button>
                )}
            </div>
          )}

          {/* Trigger & Policy Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Trigger Key</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate mt-1">
                {workflow.triggerEvent}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Max Runs / Hr</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white mt-1">
                {workflow.maxExecutionsPerHour}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Step Timeout</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white mt-1">
                {workflow.timeoutSeconds}s
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Retry Limit</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white mt-1">
                {workflow.retryLimit} attempts
              </div>
            </div>
          </div>

          {/* Step-by-Step Execution Flow Preview */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Execution Flow ({preview.steps.length} Steps, {preview.edgeCount} Connections)
              </h3>
              {preview.hasApprovalGate && (
                <StatusBadge tone="warning">
                  <ShieldAlert className="w-3 h-3" /> Approval Gate
                </StatusBadge>
              )}
            </div>

            <div className="space-y-2">
              {preview.steps.map((step) => (
                <div
                  key={step.nodeId}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-violet-500/15 text-violet-700 dark:text-violet-300 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {step.order}
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">
                          {step.label}
                        </span>
                        <StatusBadge tone="neutral">{step.type.toUpperCase()}</StatusBadge>
                        {step.branchLabel && (
                          <StatusBadge tone={step.branchLabel === 'TRUE' ? 'success' : 'info'}>
                            IF {step.branchLabel}
                          </StatusBadge>
                        )}
                        {step.isExternal && <StatusBadge tone="warning">External</StatusBadge>}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                        {step.detail}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Recent Rule Executions */}
          <div className="space-y-3">
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Recent Executions for This Workflow ({relatedExecutions.length})
            </h3>
            {relatedExecutions.length === 0 ? (
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 text-center">
                No execution runs recorded for this workflow yet.
              </div>
            ) : (
              <div className="space-y-2">
                {relatedExecutions.map((exec) => (
                  <div
                    key={exec.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                          #{exec.id}
                        </span>
                        <ExecutionStatusBadge status={exec.status} />
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDurationMs(exec.durationMs)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span className="tabular-nums">{formatTimestampShort(exec.startedAt)}</span>
                        <span>• {exec.steps.length} step(s)</span>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      leftIcon={<Eye className="w-3.5 h-3.5" />}
                      onClick={() => {
                        onClose();
                        onInspectExecution(exec);
                      }}
                    >
                      Trace
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
};
