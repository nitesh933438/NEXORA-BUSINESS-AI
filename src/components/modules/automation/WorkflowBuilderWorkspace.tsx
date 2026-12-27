import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Input,
  Select,
  StatusBadge,
  Textarea,
} from '../../ui/index.ts';
import {
  ALLOWED_CONDITION_OPERATORS,
  ConditionOperator,
  ConditionRule,
  DELAY_UNIT_MULTIPLIERS_SECONDS,
  DelayUnit,
  formatNormalizedDelaySummary,
  MAX_DELAY_BY_UNIT,
  MAX_DELAY_SECONDS,
  normalizeDelayNodeConfig,
  SUPPORTED_ACTIONS,
  SUPPORTED_DELAY_UNITS,
  SUPPORTED_EVENT_TRIGGERS,
  SUPPORTED_TIME_TRIGGERS,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeCategory,
} from '../../../types/automation.ts';
import {
  AutomationPermissions,
  buildWorkflowHumanPreview,
  getActionMeta,
  getNormalizedConditionRules,
  getTriggerMeta,
  validateWorkflowDraftClient,
} from '../../../lib/automationModule.ts';

export interface WorkflowBuilderWorkspaceProps {
  workflowId: number | null;
  workflowVersion: number | null;
  workflowStatus: string | null;
  name: string;
  description: string;
  triggerEvent: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  selectedNodeId: string | null;
  savingWorkflow: boolean;
  permissions: AutomationPermissions;
  onChangeName: (name: string) => void;
  onChangeDescription: (desc: string) => void;
  onChangeTrigger: (trigger: string) => void;
  onChangeNodes: React.Dispatch<React.SetStateAction<WorkflowNode[]>>;
  onChangeEdges: React.Dispatch<React.SetStateAction<WorkflowEdge[]>>;
  onSelectNode: (nodeId: string | null) => void;
  onAddNode: (category: WorkflowNodeCategory) => void;
  onDeleteNode: (nodeId: string) => void;
  onSaveWorkflow: (desiredStatus: 'draft' | 'active') => void;
}

const LEAD_STAGES = ['New', 'Contacted', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'] as const;
const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const;

export const WorkflowBuilderWorkspace: React.FC<WorkflowBuilderWorkspaceProps> = ({
  workflowId,
  workflowVersion,
  workflowStatus,
  name,
  description,
  triggerEvent,
  nodes,
  edges,
  selectedNodeId,
  savingWorkflow,
  permissions,
  onChangeName,
  onChangeDescription,
  onChangeTrigger,
  onChangeNodes,
  onChangeEdges,
  onSelectNode,
  onAddNode,
  onDeleteNode,
  onSaveWorkflow,
}) => {
  const [connectingSourceId, setConnectingSourceId] = useState<string | null>(null);
  const [connectingBranch, setConnectingBranch] = useState<'default' | 'true' | 'false'>('default');
  const [showPreview, setShowPreview] = useState(false);

  const validation = useMemo(
    () =>
      validateWorkflowDraftClient({
        name,
        triggerEvent,
        nodes,
        edges,
      }),
    [name, triggerEvent, nodes, edges]
  );

  const preview = useMemo(
    () =>
      buildWorkflowHumanPreview({
        triggerEvent,
        nodes,
        edges,
      }),
    [triggerEvent, nodes, edges]
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId]
  );

  const connectingSourceNode = useMemo(
    () => nodes.find((n) => n.id === connectingSourceId) || null,
    [nodes, connectingSourceId]
  );

  const triggerMeta = getTriggerMeta(triggerEvent);

  const startConnecting = (sourceNode: WorkflowNode) => {
    setConnectingSourceId(sourceNode.id);
    setConnectingBranch(sourceNode.type === 'condition' ? 'true' : 'default');
  };

  const connectToTarget = (targetId: string) => {
    if (!connectingSourceId || connectingSourceId === targetId) {
      setConnectingSourceId(null);
      return;
    }
    const alreadyExists = edges.some(
      (e) =>
        e.source === connectingSourceId &&
        e.target === targetId &&
        (e.branch || 'default') === connectingBranch
    );
    if (!alreadyExists) {
      const nextEdge: WorkflowEdge = {
        id: `e_${Date.now()}_${edges.length + 1}`,
        source: connectingSourceId,
        target: targetId,
        branch: connectingBranch,
        label: connectingBranch !== 'default' ? connectingBranch.toUpperCase() : undefined,
      };
      onChangeEdges((prev) => [...prev, nextEdge]);
    }
    setConnectingSourceId(null);
  };

  const removeEdge = (edgeId: string) => {
    onChangeEdges((prev) => prev.filter((e) => e.id !== edgeId));
  };

  const updateSelectedNode = (updater: (node: WorkflowNode) => WorkflowNode) => {
    if (!selectedNode) return;
    onChangeNodes((prev) => prev.map((n) => (n.id === selectedNode.id ? updater(n) : n)));
  };

  const updateConditionRules = (nextRules: ConditionRule[]) => {
    updateSelectedNode((n) => ({
      ...n,
      config: {
        ...n.config,
        logic: n.config?.logic || 'AND',
        conditions: nextRules,
        field: nextRules[0]?.field,
        operator: nextRules[0]?.operator,
        value: nextRules[0]?.value,
      },
    }));
  };

  const getNodeTone = (type: WorkflowNodeCategory) => {
    switch (type) {
      case 'trigger':
        return 'warning' as const;
      case 'condition':
        return 'info' as const;
      case 'approval':
        return 'error' as const;
      case 'completion':
        return 'success' as const;
      default:
        return 'neutral' as const;
    }
  };

  return (
    <div className="space-y-4">
      {/* Builder Metadata & Save Bar */}
      <Card>
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 flex-1">
            <Input
              label="Workflow Name"
              required
              disabled={!permissions.canEdit}
              value={name}
              onChange={(e) => onChangeName(e.target.value)}
              placeholder="e.g., High-Value Lead Auto-Assignment"
            />
            <Input
              label="Description"
              disabled={!permissions.canEdit}
              value={description}
              onChange={(e) => onChangeDescription(e.target.value)}
              placeholder="Describe trigger conditions and outcomes..."
            />
            <Select
              label="Primary Trigger Event"
              disabled={!permissions.canEdit}
              value={triggerEvent}
              onChange={(e) => {
                const ev = e.target.value;
                onChangeTrigger(ev);
                onChangeNodes((prev) =>
                  prev.map((n) =>
                    n.type === 'trigger'
                      ? { ...n, config: { ...n.config, triggerEvent: ev } }
                      : n
                  )
                );
              }}
            >
              <optgroup label="Business Event Triggers">
                {SUPPORTED_EVENT_TRIGGERS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label} ({t.key})
                  </option>
                ))}
              </optgroup>
              <optgroup label="Schedule / Time Triggers">
                {SUPPORTED_TIME_TRIGGERS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label} ({t.key})
                  </option>
                ))}
              </optgroup>
              {triggerEvent === 'schedule.relative_delay' && (
                <option value="schedule.relative_delay" disabled>
                  Relative delay (Unsupported legacy root trigger — select another trigger)
                </option>
              )}
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {workflowId && (
              <StatusBadge tone="neutral">
                v{workflowVersion || 1} • {(workflowStatus || 'draft').toUpperCase()}
              </StatusBadge>
            )}
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Eye className="w-3.5 h-3.5" />}
              onClick={() => setShowPreview((p) => !p)}
            >
              {showPreview ? 'Hide Flow Preview' : 'Preview Flow'}
            </Button>
            {permissions.canEdit && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={savingWorkflow}
                  disabled={!name.trim() || nodes.length === 0}
                  leftIcon={<Save className="w-3.5 h-3.5" />}
                  onClick={() => onSaveWorkflow('draft')}
                >
                  Save Draft
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={savingWorkflow}
                  disabled={!validation.valid || savingWorkflow}
                  leftIcon={<Play className="w-3.5 h-3.5" />}
                  onClick={() => onSaveWorkflow('active')}
                >
                  Activate Workflow
                </Button>
              </>
            )}
          </div>
        </div>
      </Card>

      {/* Live Validation & Trigger Execution Honesty */}
      {!validation.valid && (
        <AlertBanner tone="error" title={`Workflow Validation (${validation.errors.length} error${validation.errors.length === 1 ? '' : 's'})`}>
          <ul className="list-disc pl-4 space-y-0.5">
            {validation.errors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </AlertBanner>
      )}

      {validation.valid && validation.warnings.length > 0 && (
        <AlertBanner tone="warning" title="Workflow Safety & Execution Notes">
          <ul className="list-disc pl-4 space-y-0.5">
            {validation.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </AlertBanner>
      )}

      {/* Human-Readable Flow Preview Panel */}
      {showPreview && (
        <Card>
          <CardHeader
            title="Human-Readable Execution Preview"
            subtitle={preview.summaryText}
            icon={<CheckCircle2 className="w-4 h-4" />}
          />
          <div className="pt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {preview.steps.map((s) => (
              <div
                key={s.nodeId}
                className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-violet-600 dark:text-violet-400 tabular-nums">
                    Step {s.order} • {s.type.toUpperCase()}
                  </span>
                  {s.branchLabel && <StatusBadge tone="info">{s.branchLabel}</StatusBadge>}
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">{s.label}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                  {s.detail}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Step Palette Bar */}
      {permissions.canEdit && (
        <Card padded={false} className="p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
              Add Step:
            </span>
            {(
              [
                { type: 'trigger', label: 'Trigger' },
                { type: 'condition', label: 'Condition' },
                { type: 'action', label: 'Action' },
                { type: 'delay', label: 'Delay' },
                { type: 'approval', label: 'Approval Gate' },
                { type: 'completion', label: 'Completion' },
              ] as const
            ).map((item) => (
              <Button
                key={item.type}
                variant="outline"
                size="sm"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => onAddNode(item.type)}
              >
                {item.label}
              </Button>
            ))}

            {connectingSourceNode && (
              <div className="ml-auto flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
                <span>
                  Connecting from <strong>{connectingSourceNode.label}</strong>
                </span>
                {connectingSourceNode.type === 'condition' && (
                  <select
                    aria-label="Condition branch"
                    value={connectingBranch}
                    onChange={(e) => setConnectingBranch(e.target.value as 'true' | 'false' | 'default')}
                    className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-500/40 text-xs font-semibold"
                  >
                    <option value="true">Branch: TRUE</option>
                    <option value="false">Branch: FALSE</option>
                    <option value="default">Branch: DEFAULT</option>
                  </select>
                )}
                <Button variant="ghost" size="sm" onClick={() => setConnectingSourceId(null)}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Builder Grid: Structured Step Canvas + Step Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Step Canvas (8 cols) */}
        <Card className="lg:col-span-8">
          <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Structured Workflow Graph
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any step to configure parameters. Use the arrow icon to link steps into a valid acyclic graph (DAG).
              </p>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {nodes.length} steps • {edges.length} links
            </span>
          </div>

          {/* Active Edges / Connections */}
          {edges.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-1.5">
              {edges.map((edge) => {
                const srcLabel = nodes.find((n) => n.id === edge.source)?.label || edge.source;
                const tgtLabel = nodes.find((n) => n.id === edge.target)?.label || edge.target;
                return (
                  <span
                    key={edge.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                  >
                    <span className="truncate max-w-[220px]">
                      {srcLabel}
                      {edge.branch && edge.branch !== 'default' ? ` [${edge.branch.toUpperCase()}]` : ''}
                      {' -> '}
                      {tgtLabel}
                    </span>
                    {permissions.canEdit && (
                      <button
                        type="button"
                        aria-label={`Remove connection from ${srcLabel} to ${tgtLabel}`}
                        onClick={() => removeEdge(edge.id)}
                        className="text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          )}

          {/* Node Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {nodes.map((node, idx) => {
              const isSelected = selectedNodeId === node.id;
              const isSource = connectingSourceId === node.id;
              const actionMeta =
                node.type === 'action' ? getActionMeta(node.config?.actionType) : null;
              const conditionRules =
                node.type === 'condition' ? getNormalizedConditionRules(node) : [];

              return (
                <div
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (connectingSourceId) {
                      connectToTarget(node.id);
                    } else {
                      onSelectNode(node.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (connectingSourceId) {
                        connectToTarget(node.id);
                      } else {
                        onSelectNode(node.id);
                      }
                    }
                  }}
                  className={`rounded-xl border p-3.5 transition-all cursor-pointer bg-slate-50/50 dark:bg-slate-950/60 ${
                    isSelected
                      ? 'border-violet-600 ring-2 ring-violet-500/20'
                      : isSource
                        ? 'border-amber-500 ring-2 ring-amber-500/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-slate-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] font-bold text-slate-400 tabular-nums">
                        #{idx + 1}
                      </span>
                      <StatusBadge tone={getNodeTone(node.type)}>
                        {node.type.toUpperCase()}
                      </StatusBadge>
                      {actionMeta?.isExternalCommunication && (
                        <StatusBadge tone="warning">External</StatusBadge>
                      )}
                    </div>

                    {permissions.canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startConnecting(node);
                          }}
                          title="Connect to next step"
                          aria-label={`Connect ${node.label} to another step`}
                          className="p-1.5 rounded-md text-slate-500 hover:text-violet-600 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteNode(node.id);
                          }}
                          title="Delete step"
                          aria-label={`Delete step ${node.label}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 space-y-1">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {node.label}
                    </div>
                    {node.type === 'trigger' && (
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {node.config?.triggerEvent || triggerEvent}
                      </div>
                    )}
                    {node.type === 'condition' && (
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {conditionRules.length > 0
                          ? `${conditionRules.length} rule(s) (${node.config?.logic || 'AND'}): ${conditionRules[0].field || 'field'} ${conditionRules[0].operator}`
                          : 'No rules configured'}
                      </div>
                    )}
                    {node.type === 'action' && actionMeta && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {actionMeta.label}
                      </div>
                    )}
                    {node.type === 'delay' && (
                      <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                        {formatNormalizedDelaySummary(node.config)}
                      </div>
                    )}
                    {node.type === 'approval' && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        Approver: {node.config?.approverRole || 'manager'}
                      </div>
                    )}
                    {node.type === 'completion' && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {node.config?.summaryMessage || 'Workflow completion'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Step Inspector (4 cols) */}
        <Card className="lg:col-span-4">
          <CardHeader
            title="Step Inspector"
            subtitle={selectedNode ? `${selectedNode.type.toUpperCase()} configuration` : 'Select a step'}
          />

          {!selectedNode ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Click any step on the workflow graph to edit its trigger, conditions, action parameters, delay, or approval gate.
            </div>
          ) : (
            <div className="pt-4 space-y-4">
              <Input
                label="Step Label"
                disabled={!permissions.canEdit}
                value={selectedNode.label}
                onChange={(e) => {
                  const label = e.target.value;
                  updateSelectedNode((n) => ({ ...n, label }));
                }}
              />

              {/* TRIGGER CONFIG */}
              {selectedNode.type === 'trigger' && (
                <div className="space-y-3">
                  <Select
                    label="Trigger Event"
                    disabled={!permissions.canEdit}
                    value={selectedNode.config?.triggerEvent || triggerEvent}
                    onChange={(e) => {
                      const ev = e.target.value;
                      onChangeTrigger(ev);
                      updateSelectedNode((n) => ({
                        ...n,
                        config: {
                          ...n.config,
                          triggerEvent: ev,
                          triggerType: ev.startsWith('schedule.') ? 'schedule' : 'event',
                        },
                      }));
                    }}
                  >
                    <optgroup label="Business Event Triggers">
                      {SUPPORTED_EVENT_TRIGGERS.map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.label} ({t.key})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Schedule / Time Triggers">
                      {SUPPORTED_TIME_TRIGGERS.map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.label} ({t.key})
                        </option>
                      ))}
                    </optgroup>
                    {(selectedNode.config?.triggerEvent || triggerEvent) === 'schedule.relative_delay' && (
                      <option value="schedule.relative_delay" disabled>
                        Relative delay (Unsupported legacy root trigger — select another trigger)
                      </option>
                    )}
                  </Select>

                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      {(selectedNode.config?.triggerEvent || triggerEvent) === 'schedule.relative_delay'
                        ? 'Unsupported Root Trigger'
                        : getTriggerMeta(selectedNode.config?.triggerEvent || triggerEvent).autoEmittedByBackend
                        ? 'Auto-Emitted Live Hook'
                        : 'Manual Dispatch / Queue Execution'}
                    </div>
                    <p>{getTriggerMeta(selectedNode.config?.triggerEvent || triggerEvent).executionNote}</p>
                  </div>
                </div>
              )}

              {/* CONDITION CONFIG (MULTI-RULE AND/OR) */}
              {selectedNode.type === 'condition' && (
                <div className="space-y-3">
                  <Select
                    label="Match Logic"
                    disabled={!permissions.canEdit}
                    value={selectedNode.config?.logic || 'AND'}
                    onChange={(e) => {
                      const logic = e.target.value === 'OR' ? 'OR' : 'AND';
                      updateSelectedNode((n) => ({
                        ...n,
                        config: { ...n.config, logic },
                      }));
                    }}
                  >
                    <option value="AND">Match ALL rules (AND)</option>
                    <option value="OR">Match ANY rule (OR)</option>
                  </Select>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Suggested payload fields:{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {triggerMeta.suggestedFields.join(', ')}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {getNormalizedConditionRules(selectedNode).map((rule, rIdx) => {
                      const rules = getNormalizedConditionRules(selectedNode);
                      const hideValue =
                        rule.operator === 'is_empty' || rule.operator === 'is_not_empty';

                      return (
                        <div
                          key={rIdx}
                          className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                              Rule #{rIdx + 1}
                            </span>
                            {permissions.canEdit && rules.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateConditionRules(rules.filter((_, i) => i !== rIdx))
                                }
                                className="text-[11px] text-red-600 hover:underline cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>

                          <Input
                            label="Payload Field"
                            disabled={!permissions.canEdit}
                            value={rule.field}
                            placeholder="e.g. estimatedValue or customer.tier"
                            onChange={(e) => {
                              const next = rules.map((r, i) =>
                                i === rIdx ? { ...r, field: e.target.value } : r
                              );
                              updateConditionRules(next);
                            }}
                          />

                          <Select
                            label="Operator"
                            disabled={!permissions.canEdit}
                            value={rule.operator}
                            onChange={(e) => {
                              const op = e.target.value as ConditionOperator;
                              const next = rules.map((r, i) =>
                                i === rIdx ? { ...r, operator: op } : r
                              );
                              updateConditionRules(next);
                            }}
                          >
                            {ALLOWED_CONDITION_OPERATORS.map((op) => (
                              <option key={op} value={op}>
                                {op}
                              </option>
                            ))}
                          </Select>

                          {!hideValue && (
                            <Input
                              label="Value"
                              disabled={!permissions.canEdit}
                              value={String(rule.value ?? '')}
                              placeholder="e.g. 10000 or overdue"
                              onChange={(e) => {
                                const next = rules.map((r, i) =>
                                  i === rIdx ? { ...r, value: e.target.value } : r
                                );
                                updateConditionRules(next);
                              }}
                            />
                          )}
                        </div>
                      );
                    })}

                    {permissions.canEdit && (
                      <Button
                        variant="outline"
                        size="sm"
                        fullWidth
                        leftIcon={<Plus className="w-3.5 h-3.5" />}
                        onClick={() => {
                          const rules = getNormalizedConditionRules(selectedNode);
                          updateConditionRules([
                            ...rules,
                            {
                              field: triggerMeta.suggestedFields[0] || 'status',
                              operator: 'equals',
                              value: '',
                            },
                          ]);
                        }}
                      >
                        Add Condition Rule
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {/* ACTION CONFIG */}
              {selectedNode.type === 'action' && (() => {
                const actionKey = selectedNode.config?.actionType || 'create_notification';
                const actionMeta = getActionMeta(actionKey);
                const categories = Array.from(new Set(SUPPORTED_ACTIONS.map((a) => a.category)));

                return (
                  <div className="space-y-3">
                    <Select
                      label="Action Type"
                      disabled={!permissions.canEdit}
                      value={actionKey}
                      onChange={(e) => {
                        const act = e.target.value;
                        updateSelectedNode((n) => ({
                          ...n,
                          config: { ...n.config, actionType: act },
                        }));
                      }}
                    >
                      {categories.map((cat) => (
                        <optgroup key={cat} label={cat}>
                          {SUPPORTED_ACTIONS.filter((a) => a.category === cat).map((a) => (
                            <option key={a.key} value={a.key}>
                              {a.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>

                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                      <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        {actionMeta.isExternalCommunication && (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                        <span>Execution Behavior</span>
                      </div>
                      <p>{actionMeta.executionNote}</p>
                    </div>

                    {actionMeta.supportedFields.includes('subject') && (
                      <Input
                        label="Email Subject"
                        disabled={!permissions.canEdit}
                        value={selectedNode.config?.subject || ''}
                        placeholder="e.g. Welcome to our workspace"
                        onChange={(e) => {
                          const subject = e.target.value;
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, subject },
                          }));
                        }}
                      />
                    )}

                    {actionMeta.supportedFields.includes('templateName') && (
                      <Input
                        label="Template Name (Optional)"
                        disabled={!permissions.canEdit}
                        value={selectedNode.config?.templateName || ''}
                        placeholder="e.g. payment_reminder_v1"
                        onChange={(e) => {
                          const templateName = e.target.value;
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, templateName },
                          }));
                        }}
                      />
                    )}

                    {actionMeta.supportedFields.includes('taskTitle') && (
                      <>
                        <Input
                          label="Task Title"
                          disabled={!permissions.canEdit}
                          value={selectedNode.config?.taskTitle || ''}
                          placeholder="e.g. Follow up with {{name}}"
                          onChange={(e) => {
                            const taskTitle = e.target.value;
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, taskTitle },
                            }));
                          }}
                        />
                        <Select
                          label="Task Priority"
                          disabled={!permissions.canEdit}
                          value={selectedNode.config?.taskPriority || 'High'}
                          onChange={(e) => {
                            const taskPriority = e.target.value;
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, taskPriority },
                            }));
                          }}
                        >
                          {TASK_PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </Select>
                      </>
                    )}

                    {actionMeta.supportedFields.includes('leadStage') && (
                      <Select
                        label="Target Lead Stage"
                        disabled={!permissions.canEdit}
                        value={selectedNode.config?.leadStage || 'Qualified'}
                        onChange={(e) => {
                          const leadStage = e.target.value;
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, leadStage },
                          }));
                        }}
                      >
                        {LEAD_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </Select>
                    )}

                    {actionMeta.supportedFields.includes('targetRole') && (
                      <Input
                        label="Target Role / Assignee Label"
                        disabled={!permissions.canEdit}
                        value={selectedNode.config?.targetRole || ''}
                        placeholder="e.g. Senior Account Executive"
                        onChange={(e) => {
                          const targetRole = e.target.value;
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, targetRole },
                          }));
                        }}
                      />
                    )}

                    {actionMeta.supportedFields.includes('noteText') && (
                      <Textarea
                        rows={2}
                        label="Customer Note Text"
                        disabled={!permissions.canEdit}
                        value={selectedNode.config?.noteText || ''}
                        placeholder="Internal note appended to customer profile..."
                        onChange={(e) => {
                          const noteText = e.target.value;
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, noteText },
                          }));
                        }}
                      />
                    )}

                    <Textarea
                      rows={3}
                      label="Message / Payload Template"
                      description={`Available placeholders: ${triggerMeta.suggestedFields.map((f) => `{{${f}}}`).join(', ')}`}
                      disabled={!permissions.canEdit}
                      value={selectedNode.config?.messageTemplate || ''}
                      placeholder="Use {{name}}, {{company}}, {{amountDue}} placeholders..."
                      onChange={(e) => {
                        const messageTemplate = e.target.value;
                        updateSelectedNode((n) => ({
                          ...n,
                          config: { ...n.config, messageTemplate },
                        }));
                      }}
                    />

                    <Checkbox
                      label="Require Human Approval Before Executing"
                      description="Pauses execution in Approval Queue until a manager/owner approves."
                      disabled={!permissions.canEdit || actionMeta.requiresApprovalByDefault}
                      checked={Boolean(
                        selectedNode.config?.requiresApproval || actionMeta.requiresApprovalByDefault
                      )}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateSelectedNode((n) => ({
                          ...n,
                          config: { ...n.config, requiresApproval: checked },
                        }));
                      }}
                    />
                  </div>
                );
              })()}

              {/* DELAY CONFIG */}
              {selectedNode.type === 'delay' && (() => {
                const delayNorm = normalizeDelayNodeConfig(selectedNode.config);
                const activeUnit: DelayUnit = delayNorm.valid
                  ? delayNorm.resolvedUnit
                  : (SUPPORTED_DELAY_UNITS as readonly string[]).includes(String(selectedNode.config?.delayUnit || ''))
                  ? (selectedNode.config?.delayUnit as DelayUnit)
                  : 'minutes';
                const maxForUnit = MAX_DELAY_BY_UNIT[activeUnit];
                const rawDisplayValue =
                  selectedNode.config?.delayValue !== undefined
                    ? selectedNode.config.delayValue
                    : delayNorm.valid
                    ? delayNorm.resolvedValue
                    : selectedNode.config?.delayMinutes ?? 15;

                const syncCanonicalDelayConfig = (nextValueRaw: number, nextUnit: DelayUnit) => {
                  const totalSec = nextValueRaw * DELAY_UNIT_MULTIPLIERS_SECONDS[nextUnit];
                  updateSelectedNode((n) => ({
                    ...n,
                    config: {
                      ...n.config,
                      delayUnit: nextUnit,
                      delayValue: nextValueRaw,
                      delayMinutes: nextUnit === 'minutes' ? nextValueRaw : Math.floor(totalSec / 60),
                      delaySeconds: nextUnit === 'seconds' ? nextValueRaw : 0,
                    },
                  }));
                };

                return (
                  <div className="space-y-3">
                    <Select
                      label="Delay Unit"
                      disabled={!permissions.canEdit}
                      value={activeUnit}
                      onChange={(e) => {
                        const nextUnit = e.target.value as DelayUnit;
                        const currentVal = Number(rawDisplayValue);
                        const safeVal = Number.isInteger(currentVal) && currentVal >= 0 ? currentVal : 1;
                        syncCanonicalDelayConfig(Math.min(safeVal, MAX_DELAY_BY_UNIT[nextUnit]), nextUnit);
                      }}
                    >
                      <option value="seconds">Seconds (max {MAX_DELAY_BY_UNIT.seconds.toLocaleString()}s / 30d)</option>
                      <option value="minutes">Minutes (max {MAX_DELAY_BY_UNIT.minutes.toLocaleString()}m / 30d)</option>
                      <option value="hours">Hours (max {MAX_DELAY_BY_UNIT.hours}h / 30d)</option>
                      <option value="days">Days (max {MAX_DELAY_BY_UNIT.days}d)</option>
                    </Select>

                    <Input
                      type="number"
                      mono
                      min={0}
                      max={maxForUnit}
                      step={1}
                      label={`Delay Duration (${activeUnit})`}
                      disabled={!permissions.canEdit}
                      value={String(rawDisplayValue ?? 0)}
                      onChange={(e) => {
                        const rawStr = e.target.value;
                        const parsed = rawStr.trim() === '' ? 0 : Number(rawStr);
                        syncCanonicalDelayConfig(parsed, activeUnit);
                      }}
                    />

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                      <div className="flex items-center justify-between font-mono">
                        <span>Resolved Duration:</span>
                        <span className="font-semibold">
                          {delayNorm.valid ? `${delayNorm.totalDelaySeconds.toLocaleString()}s (${formatNormalizedDelaySummary(selectedNode.config)})` : 'Invalid'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        Allowed range: 0s to {MAX_DELAY_SECONDS.toLocaleString()}s (30 days maximum). Whole integers only.
                      </div>
                    </div>

                    {!delayNorm.valid && delayNorm.error && (
                      <AlertBanner tone="error" title="Invalid Delay Configuration">
                        {delayNorm.error}
                      </AlertBanner>
                    )}
                  </div>
                );
              })()}

              {/* APPROVAL CONFIG */}
              {selectedNode.type === 'approval' && (
                <div className="space-y-3">
                  <Select
                    label="Required Approver Role"
                    disabled={!permissions.canEdit}
                    value={selectedNode.config?.approverRole || 'manager'}
                    onChange={(e) => {
                      const approverRole = e.target.value as 'owner' | 'admin' | 'manager';
                      updateSelectedNode((n) => ({
                        ...n,
                        config: { ...n.config, approverRole },
                      }));
                    }}
                  >
                    <option value="owner">Organization Owner</option>
                    <option value="admin">Administrator</option>
                    <option value="manager">Manager</option>
                  </Select>
                  <Textarea
                    rows={3}
                    label="Approval Instructions"
                    disabled={!permissions.canEdit}
                    value={selectedNode.config?.approvalInstructions || ''}
                    placeholder="Instructions displayed to approvers in the Approval Queue..."
                    onChange={(e) => {
                      const approvalInstructions = e.target.value;
                      updateSelectedNode((n) => ({
                        ...n,
                        config: { ...n.config, approvalInstructions },
                      }));
                    }}
                  />
                </div>
              )}

              {/* COMPLETION CONFIG */}
              {selectedNode.type === 'completion' && (
                <div className="space-y-3">
                  <Select
                    label="Completion Status"
                    disabled={!permissions.canEdit}
                    value={selectedNode.config?.completionStatus || 'completed'}
                    onChange={(e) => {
                      const completionStatus =
                        e.target.value === 'cancelled' ? 'cancelled' : 'completed';
                      updateSelectedNode((n) => ({
                        ...n,
                        config: { ...n.config, completionStatus },
                      }));
                    }}
                  >
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </Select>
                  <Textarea
                    rows={2}
                    label="Completion Summary Message"
                    disabled={!permissions.canEdit}
                    value={selectedNode.config?.summaryMessage || ''}
                    onChange={(e) => {
                      const summaryMessage = e.target.value;
                      updateSelectedNode((n) => ({
                        ...n,
                        config: { ...n.config, summaryMessage },
                      }));
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
