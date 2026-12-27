import {
  ALL_SUPPORTED_TRIGGERS,
  ALLOWED_CONDITION_OPERATORS,
  ALLOWED_NODE_CATEGORIES,
  ConditionOperator,
  ConditionRule,
  formatNormalizedDelaySummary,
  normalizeDelayNodeConfig,
  SENSITIVE_ACTION_KEYS,
  SUPPORTED_ACTIONS,
  SUPPORTED_EVENT_TRIGGERS,
  SUPPORTED_TIME_TRIGGERS,
  WorkflowEdge,
  WorkflowNode,
} from '../types/automation.ts';
import { ModuleId, RoleType, WorkspaceBundle } from '../types/nexora.ts';
import { buildCsvDocument } from './csv.ts';
import { parseRecordTimestamp } from './dashboardAnalytics.ts';

export type AutomationTabId =
  | 'overview'
  | 'workflows'
  | 'builder'
  | 'templates'
  | 'executions'
  | 'approvals'
  | 'failed_jobs'
  | 'ai_generator'
  | 'settings';

export type WorkflowLifecycleStatus = 'draft' | 'active' | 'paused' | 'archived';

export type ExecutionStatusId =
  | 'pending'
  | 'running'
  | 'waiting_approval'
  | 'delayed'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type WorkflowSortKey = 'updated_desc' | 'name_asc' | 'version_desc' | 'steps_desc';
export type ExecutionSortKey = 'started_desc' | 'duration_desc' | 'status_asc';

export const WORKFLOW_STATUSES: readonly WorkflowLifecycleStatus[] = [
  'draft',
  'active',
  'paused',
  'archived',
];

export const EXECUTION_STATUSES: readonly ExecutionStatusId[] = [
  'completed',
  'running',
  'waiting_approval',
  'delayed',
  'pending',
  'failed',
  'cancelled',
];

export interface AutomationPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canManage: boolean;
  isManagementRole: boolean;
  crossModuleView: Record<string, boolean>;
}

export interface TriggerCatalogEntry {
  key: string;
  label: string;
  module: string;
  moduleKey: ModuleId | null;
  category: 'event' | 'schedule';
  autoEmittedByBackend: boolean;
  suggestedFields: readonly string[];
  executionNote: string;
}

export interface ActionCatalogEntry {
  key: string;
  label: string;
  category: string;
  requiresApprovalByDefault: boolean;
  isSensitive: boolean;
  isExternalCommunication: boolean;
  supportedFields: readonly (
    | 'messageTemplate'
    | 'subject'
    | 'templateName'
    | 'taskTitle'
    | 'taskPriority'
    | 'leadStage'
    | 'targetRole'
    | 'noteText'
  )[];
  executionNote: string;
}

export interface EnrichedWorkflowRecord {
  id: number;
  organizationId: number | null;
  name: string;
  description: string;
  triggerEvent: string;
  triggerLabel: string;
  triggerModule: string;
  triggerCategory: 'event' | 'schedule';
  autoEmittedByBackend: boolean;
  actionSummary: string;
  status: WorkflowLifecycleStatus;
  isActive: boolean;
  currentVersion: number;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  scheduleCron: string | null;
  maxExecutionsPerHour: number;
  timeoutSeconds: number;
  retryLimit: number;
  isTemplate: boolean;
  templateCategory: string | null;
  updatedAt: string | null;
  updatedTimestamp: number;
  hasApprovalGate: boolean;
  hasExternalActions: boolean;
  hasSensitiveActions: boolean;
}

export interface EnrichedExecutionStep {
  id: number;
  nodeId: string;
  nodeType: string;
  nodeLabel: string;
  status: string;
  branchTaken: string | null;
  durationMs: number;
  errorMessage: string | null;
  input: Record<string, any>;
  output: Record<string, any>;
  startedAt: string | null;
}

export interface EnrichedExecutionLog {
  id: number;
  stepNodeId: string | null;
  level: string;
  message: string;
  createdAt: string | null;
}

export interface EnrichedExecutionRecord {
  id: number;
  organizationId: number | null;
  workflowId: number;
  workflowName: string;
  workflowVersion: number;
  triggerEvent: string;
  triggerSourceId: string | null;
  status: ExecutionStatusId;
  retryCount: number;
  durationMs: number;
  errorMessage: string | null;
  startedAt: string | null;
  startedTimestamp: number;
  completedAt: string | null;
  steps: EnrichedExecutionStep[];
  logs: EnrichedExecutionLog[];
}

export interface EnrichedApprovalRecord {
  id: number;
  organizationId: number | null;
  executionId: number;
  workflowId: number;
  workflowName: string;
  stepNodeId: string;
  actionType: string;
  actionSummary: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedByEmail: string;
  decidedByEmail: string | null;
  decisionNote: string | null;
  createdAt: string | null;
  createdTimestamp: number;
  decidedAt: string | null;
}

export interface EnrichedDeadLetterJob {
  id: number;
  organizationId: number | null;
  originalJobId: number | null;
  executionId: number;
  workflowId: number;
  workflowName: string;
  failureReason: string;
  attempts: number;
  status: 'dead_letter' | 'requeued' | 'resolved' | string;
  failedAt: string | null;
  failedTimestamp: number;
  requeuedAt: string | null;
}

export interface ScopedAutomationBundle {
  workflows: EnrichedWorkflowRecord[];
  executions: EnrichedExecutionRecord[];
  approvals: EnrichedApprovalRecord[];
  deadLetterJobs: EnrichedDeadLetterJob[];
  serverMetrics: {
    pendingOrRunningJobs: number;
    averageExecutionDurationMs: number;
    totalRetries: number;
  };
}

export interface AutomationOverviewMetrics {
  totalWorkflows: number;
  activeWorkflows: number;
  draftWorkflows: number;
  pausedWorkflows: number;
  archivedWorkflows: number;
  totalExecutions: number;
  successfulExecutions: number;
  failedExecutions: number;
  waitingApprovalExecutions: number;
  delayedExecutions: number;
  cancelledExecutions: number;
  inFlightExecutions: number;
  successRatePct: number | null;
  pendingOrRunningJobs: number;
  totalRetries: number;
  averageExecutionDurationMs: number;
  pendingApprovalsCount: number;
  deadLetterCount: number;
  statusDistribution: Array<{
    status: WorkflowLifecycleStatus;
    label: string;
    count: number;
    pct: number;
  }>;
  triggerModuleDistribution: Array<{
    module: string;
    count: number;
    pct: number;
  }>;
}

export interface WorkflowDraftValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface WorkflowPreviewSummary {
  triggerLabel: string;
  triggerEvent: string;
  autoEmittedByBackend: boolean;
  steps: Array<{
    order: number;
    nodeId: string;
    type: string;
    label: string;
    detail: string;
    branchLabel?: string;
    isExternal: boolean;
    requiresApproval: boolean;
  }>;
  hasApprovalGate: boolean;
  hasExternalActions: boolean;
  externalActionKeys: string[];
  sensitiveActionKeys: string[];
  edgeCount: number;
  summaryText: string;
}

export interface AiDraftSafetyReport {
  triggerKey: string;
  autoEmittedByBackend: boolean;
  conflictingWorkflows: Array<{ id: number; name: string; status: string }>;
  duplicateNameMatch: boolean;
  hasExternalActions: boolean;
  hasSensitiveActions: boolean;
  validation: WorkflowDraftValidationResult;
  enforcedDraftOnly: boolean;
}

export const AUTO_EMITTED_TRIGGER_KEYS = new Set<string>([
  'customer.created',
  'leave.submitted',
  'leave.decided',
]);

export const EXTERNAL_COMMUNICATION_ACTIONS = new Set<string>([
  'send_email',
  'send_whatsapp_message',
  'send_whatsapp_template',
]);

const TRIGGER_MODULE_MAP: Record<string, ModuleId | null> = {
  crm: 'crm',
  sales: 'sales-orders',
  finance: 'quotations-invoices',
  inventory: 'products-inventory',
  hr: 'employees-hr',
  projects: 'projects-tasks',
  marketing: 'marketing-campaigns',
  whatsapp: 'whatsapp',
  schedule: null,
};

const TRIGGER_SAMPLE_FIELDS: Record<string, readonly string[]> = {
  'customer.created': ['name', 'email', 'company', 'phone', 'status'],
  'lead.created': ['name', 'company', 'email', 'estimatedValue', 'source', 'stage'],
  'lead.stage_changed': ['name', 'stage', 'previousStage', 'estimatedValue'],
  'lead.followup_due': ['name', 'company', 'followUpDate', 'assignedTo'],
  'order.created': ['orderNumber', 'customerName', 'totalAmount', 'status'],
  'order.confirmed': ['orderNumber', 'customerName', 'totalAmount', 'paymentStatus'],
  'order.cancelled': ['orderNumber', 'customerName', 'totalAmount', 'reason'],
  'invoice.issued': ['invoiceNumber', 'customerName', 'totalAmount', 'amountDue', 'dueDate'],
  'invoice.overdue': ['invoiceNumber', 'customerName', 'amountDue', 'daysOverdue', 'status'],
  'payment.received': ['invoiceNumber', 'customerName', 'amount', 'method'],
  'inventory.low_stock': ['productName', 'sku', 'stockQuantity', 'reorderPoint'],
  'employee.created': ['name', 'email', 'department', 'designation'],
  'employee.attendance_event': ['employeeName', 'status', 'date', 'checkInTime'],
  'leave.submitted': ['employeeName', 'leaveType', 'totalDays', 'startDate', 'endDate'],
  'leave.decided': ['employeeName', 'decision', 'leaveApplicationId', 'approvedByEmail'],
  'task.created': ['title', 'priority', 'assigneeName', 'dueDate'],
  'task.completed': ['title', 'assigneeName', 'projectName'],
  'project.deadline_approaching': ['name', 'dueDate', 'managerName', 'status'],
  'campaign.completed': ['name', 'channel', 'conversions', 'budget'],
  'whatsapp.inbound_message': ['customerName', 'phone', 'messageText', 'conversationId'],
};

export const AUTOMATION_TRIGGER_CATALOG: readonly TriggerCatalogEntry[] = [
  ...SUPPORTED_EVENT_TRIGGERS.map((t) => {
    const autoEmitted = AUTO_EMITTED_TRIGGER_KEYS.has(t.key);
    return {
      key: t.key,
      label: t.label,
      module: t.module,
      moduleKey: TRIGGER_MODULE_MAP[t.module] ?? null,
      category: 'event' as const,
      autoEmittedByBackend: autoEmitted,
      suggestedFields: TRIGGER_SAMPLE_FIELDS[t.key] ?? ['id', 'name', 'status'],
      executionNote: autoEmitted
        ? 'Automatically emitted on live workspace record actions and supported by manual event dispatch.'
        : 'Supported by the workflow matcher and manual event dispatch API; module CRUD routes do not auto-emit this event yet.',
    };
  }),
  ...SUPPORTED_TIME_TRIGGERS.map((t) => ({
    key: t.key,
    label: t.label,
    module: t.module,
    moduleKey: null,
    category: 'schedule' as const,
    autoEmittedByBackend: false,
    suggestedFields: ['scheduleCron', 'runAt', 'name'],
    executionNote:
      'Stored in automationTriggers; no standalone cron daemon runs autonomously when idle—due queued jobs execute when automation endpoints run.',
  })),
];

export const AUTOMATION_ACTION_CATALOG: readonly ActionCatalogEntry[] = SUPPORTED_ACTIONS.map((a) => {
  const isSensitive = SENSITIVE_ACTION_KEYS.has(a.key);
  const isExternal = EXTERNAL_COMMUNICATION_ACTIONS.has(a.key);

  let supportedFields: ActionCatalogEntry['supportedFields'] = ['messageTemplate'];
  let executionNote = 'Creates a persisted in-app notification in the workspace.';

  switch (a.key) {
    case 'send_email':
      supportedFields = ['subject', 'templateName', 'messageTemplate'];
      executionNote =
        'Records an EMAIL_SENT audit trail and execution output; no external SMTP/ESP email transport is configured.';
      break;
    case 'send_whatsapp_message':
    case 'send_whatsapp_template':
      supportedFields = ['templateName', 'messageTemplate'];
      executionNote =
        'Dispatches via WhatsApp workflow when conversationId & Meta credentials exist; otherwise records a system conversation message.';
      break;
    case 'create_task':
    case 'create_onboarding_tasks':
      supportedFields = ['taskTitle', 'taskPriority', 'messageTemplate'];
      executionNote = 'Inserts a real task record into the Projects & Tasks workspace table.';
      break;
    case 'assign_lead':
      supportedFields = ['targetRole', 'messageTemplate'];
      executionNote = 'Updates lead assignment & writes a LEAD_ASSIGNED audit log when leadId/id is in payload.';
      break;
    case 'update_lead_stage':
      supportedFields = ['leadStage', 'messageTemplate'];
      executionNote = 'Updates lead stage to permitted pipeline value and writes LEAD_STAGE_CHANGED audit log.';
      break;
    case 'add_customer_note':
      supportedFields = ['noteText', 'messageTemplate'];
      executionNote = 'Appends an internal automation note to the customer record and logs CUSTOMER_NOTE_ADDED.';
      break;
    case 'create_followup_reminder':
      supportedFields = ['messageTemplate'];
      executionNote = 'Schedules next-day followUpDate on matching lead/customer and creates an in-app notification.';
      break;
    case 'create_low_stock_alert':
    case 'create_purchase_recommendation':
      supportedFields = ['messageTemplate'];
      executionNote = 'Creates a businessInsights record and dispatches an in-app notification.';
      break;
    case 'create_approval_request':
    case 'create_finance_approval_request':
      supportedFields = ['messageTemplate'];
      executionNote =
        'Pauses workflow execution in waiting_approval and queues an entry in the Approval Queue.';
      break;
    default:
      supportedFields = ['messageTemplate'];
      break;
  }

  return {
    key: a.key,
    label: a.label,
    category: a.category,
    requiresApprovalByDefault: a.requiresApprovalByDefault,
    isSensitive,
    isExternalCommunication: isExternal,
    supportedFields,
    executionNote,
  };
});

const TRIGGER_LOOKUP = new Map<string, TriggerCatalogEntry>(
  AUTOMATION_TRIGGER_CATALOG.map((t) => [t.key, t])
);
const ACTION_LOOKUP = new Map<string, ActionCatalogEntry>(
  AUTOMATION_ACTION_CATALOG.map((a) => [a.key, a])
);

export function getTriggerMeta(triggerKey: string | undefined | null): TriggerCatalogEntry {
  const key = String(triggerKey || 'customer.created').trim();
  if (key === 'schedule.relative_delay') {
    return {
      key,
      label: 'Relative delay (Unsupported root trigger — use Delay step node)',
      module: 'schedule',
      moduleKey: null,
      category: 'schedule' as const,
      autoEmittedByBackend: false,
      suggestedFields: [],
      executionNote:
        'Standalone relative delay triggers are not supported. Use a Business Event trigger followed by an in-workflow Delay step node.',
    };
  }
  return (
    TRIGGER_LOOKUP.get(key) || {
      key,
      label: key,
      module: key.split('.')[0] || 'custom',
      moduleKey: null,
      category: key.startsWith('schedule.') ? 'schedule' : 'event',
      autoEmittedByBackend: AUTO_EMITTED_TRIGGER_KEYS.has(key),
      suggestedFields: ['name', 'status'],
      executionNote: 'Custom or legacy trigger key.',
    }
  );
}

export function getActionMeta(actionKey: string | undefined | null): ActionCatalogEntry {
  const key = String(actionKey || 'create_notification').trim();
  return (
    ACTION_LOOKUP.get(key) || {
      key,
      label: key,
      category: 'Business Operations',
      requiresApprovalByDefault: SENSITIVE_ACTION_KEYS.has(key),
      isSensitive: SENSITIVE_ACTION_KEYS.has(key),
      isExternalCommunication: EXTERNAL_COMMUNICATION_ACTIONS.has(key),
      supportedFields: ['messageTemplate'],
      executionNote: 'Executes configured workflow step.',
    }
  );
}

function normalizePermissionEntry(
  permissions: readonly any[],
  role: RoleType,
  moduleKey: string
): { canView: boolean; canCreate: boolean; canEdit: boolean; canDelete: boolean } {
  const match = permissions.find(
    (p) =>
      p &&
      String(p.moduleKey || '').toLowerCase() === moduleKey &&
      (!p.role || String(p.role).toLowerCase() === role)
  );
  if (match) {
    return {
      canView: match.canView === true,
      canCreate: match.canCreate === true,
      canEdit: match.canEdit === true,
      canDelete: match.canDelete === true,
    };
  }

  if (role === 'owner') {
    return { canView: true, canCreate: true, canEdit: true, canDelete: true };
  }

  return { canView: false, canCreate: false, canEdit: false, canDelete: false };
}

export function resolveAutomationPermissions(
  effectiveRole: RoleType,
  permissions: readonly any[] | undefined | null
): AutomationPermissions {
  const list = Array.isArray(permissions) ? permissions : [];
  if (list.length === 0 && effectiveRole !== 'owner') {
    return {
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canManage: false,
      isManagementRole: false,
      crossModuleView: {},
    };
  }

  const auto = normalizePermissionEntry(list, effectiveRole, 'automation');
  const crossModuleKeys: ModuleId[] = [
    'crm',
    'leads',
    'sales-orders',
    'quotations-invoices',
    'income-expenses',
    'products-inventory',
    'employees-hr',
    'attendance',
    'projects-tasks',
    'marketing-campaigns',
    'whatsapp',
    'notifications',
    'analytics-reports',
  ];

  const crossModuleView: Record<string, boolean> = {};
  for (const key of crossModuleKeys) {
    crossModuleView[key] = normalizePermissionEntry(list, effectiveRole, key).canView;
  }

  return {
    canView: auto.canView,
    // All server mutation routes under /automation/* enforce verifyTenantAccess(..., 'automation', 'edit').
    canCreate: auto.canCreate && auto.canEdit,
    canEdit: auto.canEdit,
    canDelete: auto.canDelete,
    canManage: auto.canEdit,
    isManagementRole:
      effectiveRole === 'owner' || effectiveRole === 'admin' || effectiveRole === 'manager',
    crossModuleView,
  };
}

function belongsToOrg(row: any, activeOrgId: number | null): boolean {
  if (!row || typeof row !== 'object') return false;
  if (!activeOrgId) return true;
  if (row.organizationId !== undefined && row.organizationId !== null) {
    return Number(row.organizationId) === Number(activeOrgId);
  }
  if (row.organization_id !== undefined && row.organization_id !== null) {
    return Number(row.organization_id) === Number(activeOrgId);
  }
  return true;
}

function safeParseJsonArray<T = any>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeParseJsonObject(raw: unknown): Record<string, any> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, any>;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function toIsoString(raw: unknown): string | null {
  const ts = parseRecordTimestamp(raw);
  if (ts === null) return null;
  return new Date(ts).toISOString();
}

export function normalizeWorkflowStatus(
  rawStatus: unknown,
  isActive?: unknown
): WorkflowLifecycleStatus {
  const str = String(rawStatus || '').trim().toLowerCase();
  if (str === 'active' || str === 'paused' || str === 'archived' || str === 'draft') {
    return str;
  }
  return isActive === true ? 'active' : 'draft';
}

export function normalizeExecutionStatus(rawStatus: unknown): ExecutionStatusId {
  const str = String(rawStatus || '').trim().toLowerCase();
  if (
    str === 'pending' ||
    str === 'running' ||
    str === 'waiting_approval' ||
    str === 'delayed' ||
    str === 'completed' ||
    str === 'failed' ||
    str === 'cancelled'
  ) {
    return str;
  }
  return 'pending';
}

export function enrichWorkflowRecord(raw: any): EnrichedWorkflowRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  if (!Number.isFinite(id) || id <= 0) return null;

  const nodes = safeParseJsonArray<WorkflowNode>(raw.nodes ?? raw.nodesJson);
  const edges = safeParseJsonArray<WorkflowEdge>(raw.edges ?? raw.edgesJson);
  const triggerEvent = String(
    raw.triggerEvent ||
      raw.trigger ||
      nodes.find((n) => n.type === 'trigger')?.config?.triggerEvent ||
      'customer.created'
  ).trim();
  const triggerMeta = getTriggerMeta(triggerEvent);
  const status = normalizeWorkflowStatus(raw.status, raw.isActive);
  const updatedIso = toIsoString(raw.updatedAt ?? raw.createdAt);
  const updatedTs = parseRecordTimestamp(raw.updatedAt ?? raw.createdAt) ?? 0;

  let hasApprovalGate = false;
  let hasExternalActions = false;
  let hasSensitiveActions = false;

  for (const node of nodes) {
    if (node.type === 'approval') {
      hasApprovalGate = true;
    }
    if (node.type === 'action') {
      const actionKey = String(node.config?.actionType || 'create_notification');
      if (node.config?.requiresApproval) hasApprovalGate = true;
      if (EXTERNAL_COMMUNICATION_ACTIONS.has(actionKey)) hasExternalActions = true;
      if (SENSITIVE_ACTION_KEYS.has(actionKey)) hasSensitiveActions = true;
    }
  }

  return {
    id,
    organizationId:
      raw.organizationId !== undefined && raw.organizationId !== null
        ? Number(raw.organizationId)
        : raw.organization_id !== undefined && raw.organization_id !== null
          ? Number(raw.organization_id)
          : null,
    name: String(raw.name || `Workflow #${id}`),
    description: String(raw.description || ''),
    triggerEvent,
    triggerLabel: triggerMeta.label,
    triggerModule: triggerMeta.module,
    triggerCategory: triggerMeta.category,
    autoEmittedByBackend: triggerMeta.autoEmittedByBackend,
    actionSummary:
      String(raw.actionSummary || '').trim() ||
      nodes
        .filter((n) => n.type === 'action' || n.type === 'approval')
        .map((n) => n.label)
        .join(' -> ') ||
      'Automated workflow',
    status,
    isActive: status === 'active' && raw.isActive !== false,
    currentVersion: Number(raw.currentVersion || 1),
    nodes,
    edges,
    scheduleCron: raw.scheduleCron ? String(raw.scheduleCron) : null,
    maxExecutionsPerHour: Number(raw.maxExecutionsPerHour || 100),
    timeoutSeconds: Number(raw.timeoutSeconds || 60),
    retryLimit: Number(raw.retryLimit || 3),
    isTemplate: Boolean(raw.isTemplate),
    templateCategory: raw.templateCategory ? String(raw.templateCategory) : null,
    updatedAt: updatedIso,
    updatedTimestamp: updatedTs,
    hasApprovalGate,
    hasExternalActions,
    hasSensitiveActions,
  };
}

export function scopeAutomationDataByOrg(
  serverBundle: any,
  workspaceBundle: WorkspaceBundle | null | undefined,
  activeOrgId: number | null
): ScopedAutomationBundle {
  const rawWorkflows = Array.isArray(serverBundle?.workflows)
    ? serverBundle.workflows
    : Array.isArray(workspaceBundle?.automationWorkflows)
      ? workspaceBundle.automationWorkflows
      : [];

  const workflows = rawWorkflows
    .filter((w: any) => belongsToOrg(w, activeOrgId))
    .map(enrichWorkflowRecord)
    .filter((w: EnrichedWorkflowRecord | null): w is EnrichedWorkflowRecord => w !== null);

  const wfNameMap = new Map<number, string>(
    workflows.map((w: EnrichedWorkflowRecord) => [w.id, w.name])
  );

  const rawExecutions = Array.isArray(serverBundle?.executions) ? serverBundle.executions : [];
  const executions: EnrichedExecutionRecord[] = rawExecutions
    .filter((e: any) => belongsToOrg(e, activeOrgId))
    .map((e: any) => {
      const id = Number(e.id);
      const workflowId = Number(e.workflowId);
      const startedIso = toIsoString(e.startedAt ?? e.createdAt);
      const startedTs = parseRecordTimestamp(e.startedAt ?? e.createdAt) ?? 0;
      const steps: EnrichedExecutionStep[] = Array.isArray(e.steps)
        ? e.steps.map((s: any, idx: number) => ({
            id: Number(s.id || idx + 1),
            nodeId: String(s.nodeId || ''),
            nodeType: String(s.nodeType || 'action'),
            nodeLabel: String(s.nodeLabel || s.nodeId || 'Step'),
            status: String(s.status || 'completed'),
            branchTaken: s.branchTaken ? String(s.branchTaken) : null,
            durationMs: Math.max(0, Number(s.durationMs || 0)),
            errorMessage: s.errorMessage ? String(s.errorMessage) : null,
            input: safeParseJsonObject(s.input ?? s.inputJson),
            output: safeParseJsonObject(s.output ?? s.outputJson),
            startedAt: toIsoString(s.startedAt),
          }))
        : [];
      const logs: EnrichedExecutionLog[] = Array.isArray(e.logs)
        ? e.logs.map((l: any, idx: number) => ({
            id: Number(l.id || idx + 1),
            stepNodeId: l.stepNodeId ? String(l.stepNodeId) : null,
            level: String(l.level || 'info'),
            message: String(l.message || ''),
            createdAt: toIsoString(l.createdAt),
          }))
        : [];
      return {
        id,
        organizationId:
          e.organizationId !== undefined && e.organizationId !== null
            ? Number(e.organizationId)
            : null,
        workflowId,
        workflowName: String(
          e.workflowName || wfNameMap.get(workflowId) || `Workflow #${workflowId}`
        ),
        workflowVersion: Number(e.workflowVersion || 1),
        triggerEvent: String(e.triggerEvent || 'unknown'),
        triggerSourceId: e.triggerSourceId ? String(e.triggerSourceId) : null,
        status: normalizeExecutionStatus(e.status),
        retryCount: Math.max(0, Number(e.retryCount || 0)),
        durationMs: Math.max(0, Number(e.durationMs || 0)),
        errorMessage: e.errorMessage ? String(e.errorMessage) : null,
        startedAt: startedIso,
        startedTimestamp: startedTs,
        completedAt: toIsoString(e.completedAt),
        steps,
        logs,
      };
    })
    .filter((e: EnrichedExecutionRecord) => Number.isFinite(e.id) && e.id > 0);

  const rawApprovals = Array.isArray(serverBundle?.approvals) ? serverBundle.approvals : [];
  const approvals: EnrichedApprovalRecord[] = rawApprovals
    .filter((a: any) => belongsToOrg(a, activeOrgId))
    .map((a: any) => {
      const workflowId = Number(a.workflowId);
      const st = String(a.status || 'pending').toLowerCase();
      return {
        id: Number(a.id),
        organizationId:
          a.organizationId !== undefined && a.organizationId !== null
            ? Number(a.organizationId)
            : null,
        executionId: Number(a.executionId),
        workflowId,
        workflowName: String(
          a.workflowName || wfNameMap.get(workflowId) || `Workflow #${workflowId}`
        ),
        stepNodeId: String(a.stepNodeId || ''),
        actionType: String(a.actionType || 'workflow_approval_gate'),
        actionSummary: String(a.actionSummary || 'Approval required'),
        status: (st === 'approved' || st === 'rejected' ? st : 'pending') as
          | 'pending'
          | 'approved'
          | 'rejected',
        requestedByEmail: String(a.requestedByEmail || 'automation@nexora.ai'),
        decidedByEmail: a.decidedByEmail ? String(a.decidedByEmail) : null,
        decisionNote: a.decisionNote ? String(a.decisionNote) : null,
        createdAt: toIsoString(a.createdAt),
        createdTimestamp: parseRecordTimestamp(a.createdAt) ?? 0,
        decidedAt: toIsoString(a.decidedAt),
      };
    })
    .filter((a: EnrichedApprovalRecord) => Number.isFinite(a.id) && a.id > 0);

  const rawDlq = Array.isArray(serverBundle?.deadLetterJobs) ? serverBundle.deadLetterJobs : [];
  const deadLetterJobs: EnrichedDeadLetterJob[] = rawDlq
    .filter((d: any) => belongsToOrg(d, activeOrgId))
    .map((d: any) => {
      const workflowId = Number(d.workflowId);
      return {
        id: Number(d.id),
        organizationId:
          d.organizationId !== undefined && d.organizationId !== null
            ? Number(d.organizationId)
            : null,
        originalJobId: d.originalJobId ? Number(d.originalJobId) : null,
        executionId: Number(d.executionId),
        workflowId,
        workflowName: String(
          d.workflowName || wfNameMap.get(workflowId) || `Workflow #${workflowId}`
        ),
        failureReason: String(d.failureReason || 'Unknown failure'),
        attempts: Math.max(0, Number(d.attempts || 0)),
        status: String(d.status || 'dead_letter'),
        failedAt: toIsoString(d.failedAt),
        failedTimestamp: parseRecordTimestamp(d.failedAt) ?? 0,
        requeuedAt: toIsoString(d.requeuedAt),
      };
    })
    .filter((d: EnrichedDeadLetterJob) => Number.isFinite(d.id) && d.id > 0);

  return {
    workflows,
    executions,
    approvals,
    deadLetterJobs,
    serverMetrics: {
      pendingOrRunningJobs: Math.max(0, Number(serverBundle?.metrics?.pendingOrRunningJobs || 0)),
      averageExecutionDurationMs: Math.max(
        0,
        Number(serverBundle?.metrics?.averageExecutionDurationMs || 0)
      ),
      totalRetries: Math.max(0, Number(serverBundle?.metrics?.totalRetries || 0)),
    },
  };
}

export function computeAutomationOverviewMetrics(
  scoped: ScopedAutomationBundle
): AutomationOverviewMetrics {
  const totalWorkflows = scoped.workflows.length;
  const activeWorkflows = scoped.workflows.filter((w) => w.status === 'active').length;
  const draftWorkflows = scoped.workflows.filter((w) => w.status === 'draft').length;
  const pausedWorkflows = scoped.workflows.filter((w) => w.status === 'paused').length;
  const archivedWorkflows = scoped.workflows.filter((w) => w.status === 'archived').length;

  const totalExecutions = scoped.executions.length;
  const successfulExecutions = scoped.executions.filter((e) => e.status === 'completed').length;
  const failedExecutions = scoped.executions.filter((e) => e.status === 'failed').length;
  const waitingApprovalExecutions = scoped.executions.filter(
    (e) => e.status === 'waiting_approval'
  ).length;
  const delayedExecutions = scoped.executions.filter((e) => e.status === 'delayed').length;
  const cancelledExecutions = scoped.executions.filter((e) => e.status === 'cancelled').length;
  const inFlightExecutions = scoped.executions.filter(
    (e) => e.status === 'pending' || e.status === 'running'
  ).length;

  const terminalCount = successfulExecutions + failedExecutions;
  const successRatePct =
    terminalCount > 0 ? Math.round((successfulExecutions / terminalCount) * 100) : null;

  const completedWithDuration = scoped.executions.filter(
    (e) => e.status === 'completed' && e.durationMs > 0
  );
  const averageExecutionDurationMs =
    scoped.serverMetrics.averageExecutionDurationMs > 0
      ? scoped.serverMetrics.averageExecutionDurationMs
      : completedWithDuration.length > 0
        ? Math.round(
            completedWithDuration.reduce((sum, e) => sum + e.durationMs, 0) /
              completedWithDuration.length
          )
        : 0;

  const totalRetries =
    scoped.serverMetrics.totalRetries > 0
      ? scoped.serverMetrics.totalRetries
      : scoped.executions.reduce((sum, e) => sum + e.retryCount, 0);

  const pendingApprovalsCount = scoped.approvals.filter((a) => a.status === 'pending').length;
  const deadLetterCount = scoped.deadLetterJobs.filter((d) => d.status === 'dead_letter').length;

  const statusLabels: Record<WorkflowLifecycleStatus, string> = {
    active: 'Active',
    draft: 'Draft',
    paused: 'Paused',
    archived: 'Archived',
  };
  const statusCounts: Record<WorkflowLifecycleStatus, number> = {
    active: activeWorkflows,
    draft: draftWorkflows,
    paused: pausedWorkflows,
    archived: archivedWorkflows,
  };
  const statusDistribution = WORKFLOW_STATUSES.map((status) => ({
    status,
    label: statusLabels[status],
    count: statusCounts[status],
    pct: totalWorkflows > 0 ? Math.round((statusCounts[status] / totalWorkflows) * 100) : 0,
  }));

  const moduleCounts = new Map<string, number>();
  for (const wf of scoped.workflows) {
    const mod = wf.triggerModule || 'custom';
    moduleCounts.set(mod, (moduleCounts.get(mod) || 0) + 1);
  }
  const triggerModuleDistribution = Array.from(moduleCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([module, count]) => ({
      module,
      count,
      pct: totalWorkflows > 0 ? Math.round((count / totalWorkflows) * 100) : 0,
    }));

  return {
    totalWorkflows,
    activeWorkflows,
    draftWorkflows,
    pausedWorkflows,
    archivedWorkflows,
    totalExecutions,
    successfulExecutions,
    failedExecutions,
    waitingApprovalExecutions,
    delayedExecutions,
    cancelledExecutions,
    inFlightExecutions,
    successRatePct,
    pendingOrRunningJobs: scoped.serverMetrics.pendingOrRunningJobs,
    totalRetries,
    averageExecutionDurationMs,
    pendingApprovalsCount,
    deadLetterCount,
    statusDistribution,
    triggerModuleDistribution,
  };
}

export function filterAndSortWorkflows(
  workflows: readonly EnrichedWorkflowRecord[],
  criteria: {
    search?: string;
    status?: 'all' | WorkflowLifecycleStatus;
    module?: string;
    triggerCategory?: 'all' | 'event' | 'schedule';
    sortBy?: WorkflowSortKey;
  }
): EnrichedWorkflowRecord[] {
  const q = String(criteria.search || '').trim().toLowerCase();
  const statusFilter = criteria.status || 'all';
  const moduleFilter = criteria.module || 'all';
  const categoryFilter = criteria.triggerCategory || 'all';
  const sortBy = criteria.sortBy || 'updated_desc';

  const filtered = workflows.filter((wf) => {
    if (statusFilter !== 'all' && wf.status !== statusFilter) return false;
    if (moduleFilter !== 'all' && wf.triggerModule !== moduleFilter) return false;
    if (categoryFilter !== 'all' && wf.triggerCategory !== categoryFilter) return false;
    if (q) {
      const hay = `${wf.name} ${wf.description} ${wf.triggerEvent} ${wf.triggerLabel} ${wf.actionSummary} ${wf.triggerModule}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'version_desc':
        return b.currentVersion - a.currentVersion || b.updatedTimestamp - a.updatedTimestamp;
      case 'steps_desc':
        return b.nodes.length - a.nodes.length || b.updatedTimestamp - a.updatedTimestamp;
      case 'updated_desc':
      default:
        return b.updatedTimestamp - a.updatedTimestamp || b.id - a.id;
    }
  });
}

export function filterAndSortExecutions(
  executions: readonly EnrichedExecutionRecord[],
  criteria: {
    search?: string;
    status?: 'all' | ExecutionStatusId;
    workflowId?: string | number;
    sortBy?: ExecutionSortKey;
  }
): EnrichedExecutionRecord[] {
  const q = String(criteria.search || '').trim().toLowerCase();
  const statusFilter = criteria.status || 'all';
  const workflowIdFilter =
    criteria.workflowId && criteria.workflowId !== 'all' ? Number(criteria.workflowId) : null;
  const sortBy = criteria.sortBy || 'started_desc';

  const filtered = executions.filter((exec) => {
    if (statusFilter !== 'all' && exec.status !== statusFilter) return false;
    if (workflowIdFilter && exec.workflowId !== workflowIdFilter) return false;
    if (q) {
      const hay = `#${exec.id} ${exec.workflowName} ${exec.triggerEvent} ${exec.triggerSourceId || ''} ${exec.errorMessage || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'duration_desc':
        return b.durationMs - a.durationMs || b.startedTimestamp - a.startedTimestamp;
      case 'status_asc':
        return a.status.localeCompare(b.status) || b.startedTimestamp - a.startedTimestamp;
      case 'started_desc':
      default:
        return b.startedTimestamp - a.startedTimestamp || b.id - a.id;
    }
  });
}

export function filterApprovals(
  approvals: readonly EnrichedApprovalRecord[],
  criteria: { search?: string; status?: 'all' | 'pending' | 'approved' | 'rejected' }
): EnrichedApprovalRecord[] {
  const q = String(criteria.search || '').trim().toLowerCase();
  const status = criteria.status || 'all';
  return approvals.filter((appr) => {
    if (status !== 'all' && appr.status !== status) return false;
    if (q) {
      const hay = `${appr.workflowName} ${appr.actionSummary} ${appr.actionType} ${appr.requestedByEmail} #${appr.executionId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function filterDeadLetterJobs(
  jobs: readonly EnrichedDeadLetterJob[],
  criteria: { search?: string; status?: string }
): EnrichedDeadLetterJob[] {
  const q = String(criteria.search || '').trim().toLowerCase();
  const status = criteria.status || 'all';
  return jobs.filter((job) => {
    if (status !== 'all' && job.status !== status) return false;
    if (q) {
      const hay = `${job.workflowName} ${job.failureReason} #${job.executionId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function getNormalizedConditionRules(node: WorkflowNode): ConditionRule[] {
  if (Array.isArray(node.config?.conditions) && node.config.conditions.length > 0) {
    return node.config.conditions;
  }
  if (node.config?.field) {
    return [
      {
        field: node.config.field,
        operator: (node.config.operator as ConditionOperator) || 'equals',
        value: node.config.value,
      },
    ];
  }
  return [];
}

export function validateWorkflowDraftClient(input: {
  name: string;
  triggerEvent: string;
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
  maxExecutionsPerHour?: number;
  timeoutSeconds?: number;
  retryLimit?: number;
}): WorkflowDraftValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const cleanName = String(input.name || '').trim();
  if (!cleanName) {
    errors.push('Workflow name is required.');
  } else if (cleanName.length > 140) {
    errors.push('Workflow name cannot exceed 140 characters.');
  }

  const supportedTriggerKeys = new Set<string>(ALL_SUPPORTED_TRIGGERS.map((t) => t.key));
  const supportedActionKeys = new Set<string>(SUPPORTED_ACTIONS.map((a) => a.key));
  const supportedOperators = new Set<string>(ALLOWED_CONDITION_OPERATORS);

  if (input.triggerEvent && !supportedTriggerKeys.has(input.triggerEvent)) {
    warnings.push(
      `Trigger '${input.triggerEvent}' is not in the standard catalog and may rely on legacy matching.`
    );
  }

  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const edges = Array.isArray(input.edges) ? input.edges : [];

  if (nodes.length === 0) {
    errors.push('Workflow must contain at least one Trigger node and one downstream step.');
    return { valid: false, errors, warnings };
  }

  const triggerNodes = nodes.filter((n) => n.type === 'trigger');
  if (triggerNodes.length === 0) {
    errors.push('Workflow must include at least one Trigger node.');
  }

  const downstreamNodes = nodes.filter((n) =>
    ['condition', 'action', 'delay', 'approval', 'completion'].includes(n.type)
  );
  if (downstreamNodes.length === 0) {
    errors.push('Workflow must contain at least one downstream node (Condition, Action, Delay, Approval, or Completion).');
  }

  const nodeIds = new Set<string>();
  let hasExternal = false;
  let hasApproval = false;

  for (const node of nodes) {
    if (!node.id || typeof node.id !== 'string') {
      errors.push('Every step must have a valid string ID.');
      continue;
    }
    if (nodeIds.has(node.id)) {
      errors.push(`Duplicate step ID '${node.id}' detected.`);
    }
    nodeIds.add(node.id);

    if (!ALLOWED_NODE_CATEGORIES.includes(node.type)) {
      errors.push(`Unsupported step category '${String(node.type)}' on '${node.label || node.id}'.`);
    }

    if (!String(node.label || '').trim()) {
      warnings.push(`Step '${node.id}' has an empty label.`);
    }

    if (node.type === 'trigger') {
      const trigKey = String(node.config?.triggerEvent || input.triggerEvent || '').trim();
      if (trigKey === 'schedule.relative_delay') {
        errors.push(
          "Trigger 'schedule.relative_delay' is unsupported as a standalone root trigger. Use a business event trigger followed by an in-workflow Delay step node."
        );
      } else if (!trigKey) {
        errors.push(`Trigger step '${node.label || node.id}' must select a trigger event.`);
      } else {
        const meta = getTriggerMeta(trigKey);
        if (!meta.autoEmittedByBackend) {
          warnings.push(
            `Trigger '${meta.key}' is not auto-emitted on module CRUD yet; it fires via manual Event Dispatch or queue execution.`
          );
        }
      }
    }

    if (node.type === 'condition') {
      const rules = getNormalizedConditionRules(node);
      if (rules.length === 0) {
        errors.push(`Condition '${node.label || node.id}' must define at least one condition rule.`);
      }
      for (const rule of rules) {
        if (!String(rule.field || '').trim()) {
          errors.push(`Condition '${node.label || node.id}' has a rule with an empty field name.`);
        }
        if (!supportedOperators.has(rule.operator)) {
          errors.push(`Condition '${node.label || node.id}' uses unsupported operator '${String(rule.operator)}'.`);
        }
        if (
          rule.operator !== 'is_empty' &&
          rule.operator !== 'is_not_empty' &&
          (rule.value === undefined || rule.value === null || String(rule.value).trim() === '')
        ) {
          warnings.push(
            `Condition '${node.label || node.id}' rule on '${rule.field || 'field'}' has an empty comparison value.`
          );
        }
      }
    }

    if (node.type === 'action') {
      const actionKey = node.config?.actionType || '';
      if (!actionKey || !supportedActionKeys.has(actionKey)) {
        errors.push(`Action step '${node.label || node.id}' selects an unsupported action type.`);
      } else {
        if (EXTERNAL_COMMUNICATION_ACTIONS.has(actionKey)) hasExternal = true;
        if (node.config?.requiresApproval || SENSITIVE_ACTION_KEYS.has(actionKey)) hasApproval = true;
        if (actionKey === 'send_email') {
          warnings.push(
            `Action '${node.label}' uses 'send_email', which records an EMAIL_SENT audit entry without external SMTP delivery.`
          );
        }
      }
    }

    if (node.type === 'approval') {
      hasApproval = true;
    }

    if (node.type === 'delay') {
      const delayNorm = normalizeDelayNodeConfig(node.config);
      if (!delayNorm.valid) {
        errors.push(`Delay step '${node.label || node.id}': ${delayNorm.error}`);
      } else if (delayNorm.isZeroDelay) {
        warnings.push(`Delay step '${node.label || node.id}' has 0 delay configured.`);
      }
    }
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.source)) {
      errors.push(`Connection '${edge.id}' references missing source step '${edge.source}'.`);
    }
    if (!nodeIds.has(edge.target)) {
      errors.push(`Connection '${edge.id}' references missing target step '${edge.target}'.`);
    }
    if (edge.source === edge.target) {
      errors.push(`Self-referencing loop connection detected on step '${edge.source}'.`);
    }
  }

  // Cycle check (DAG) & reachability
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeIds) {
    adjacency.set(id, []);
    inDegree.set(id, 0);
  }
  for (const edge of edges) {
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      adjacency.get(edge.source)!.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
    }
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();
  const hasCycle = (curr: string): boolean => {
    if (inStack.has(curr)) return true;
    if (visited.has(curr)) return false;
    visited.add(curr);
    inStack.add(curr);
    for (const next of adjacency.get(curr) || []) {
      if (hasCycle(next)) return true;
    }
    inStack.delete(curr);
    return false;
  };

  for (const id of nodeIds) {
    if (hasCycle(id)) {
      errors.push('Workflow graph contains a cycle (infinite loop). Workflows must be acyclic (DAG).');
      break;
    }
  }

  if (triggerNodes.length > 0 && errors.length === 0) {
    const reachable = new Set<string>();
    const queue = [triggerNodes[0].id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (reachable.has(curr)) continue;
      reachable.add(curr);
      for (const next of adjacency.get(curr) || []) {
        queue.push(next);
      }
    }
    const unreachable = nodes.filter((n) => !reachable.has(n.id));
    if (unreachable.length > 0) {
      warnings.push(
        `${unreachable.length} step(s) are not connected downstream of '${triggerNodes[0].label}': ${unreachable.map((u) => u.label).join(', ')}.`
      );
    }
  }

  if (hasExternal && !hasApproval) {
    warnings.push(
      'Workflow sends external customer communication without an Approval Gate. Review templates carefully before activating.'
    );
  }

  if (input.maxExecutionsPerHour !== undefined && input.maxExecutionsPerHour > 500) {
    warnings.push('Hourly execution cap exceeds 500/hr; ensure loop safeguards are intended.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function buildWorkflowHumanPreview(input: {
  triggerEvent: string;
  nodes: readonly WorkflowNode[];
  edges: readonly WorkflowEdge[];
}): WorkflowPreviewSummary {
  const nodes = Array.isArray(input.nodes) ? input.nodes : [];
  const edges = Array.isArray(input.edges) ? input.edges : [];
  const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));
  const triggerNode = nodes.find((n) => n.type === 'trigger') || nodes[0];
  const triggerKey = triggerNode?.config?.triggerEvent || input.triggerEvent || 'customer.created';
  const triggerMeta = getTriggerMeta(triggerKey);

  // Deterministic topological / BFS traversal from trigger for human-readable flow preview
  const orderedIds: string[] = [];
  const edgeBranchByTarget = new Map<string, string>();
  const visited = new Set<string>();
  if (triggerNode) {
    const queue = [triggerNode.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      orderedIds.push(curr);
      for (const edge of edges.filter((e) => e.source === curr)) {
        if (edge.branch && edge.branch !== 'default' && !edgeBranchByTarget.has(edge.target)) {
          edgeBranchByTarget.set(edge.target, edge.branch.toUpperCase());
        }
        if (!visited.has(edge.target)) {
          queue.push(edge.target);
        }
      }
    }
  }
  for (const node of nodes) {
    if (!visited.has(node.id)) {
      orderedIds.push(node.id);
    }
  }

  const externalKeys = new Set<string>();
  const sensitiveKeys = new Set<string>();
  let hasApprovalGate = false;

  const steps = orderedIds
    .map((id, index) => {
      const node = nodeMap.get(id);
      if (!node) return null;
      let detail = '';
      let isExternal = false;
      let requiresApproval = false;

      if (node.type === 'trigger') {
        const tm = getTriggerMeta(node.config?.triggerEvent || triggerKey);
        detail = `When "${tm.label}" (${tm.key}) fires`;
      } else if (node.type === 'condition') {
        const logic = (node.config?.logic || 'AND').toUpperCase();
        const rules = getNormalizedConditionRules(node);
        detail =
          rules.length > 0
            ? rules
                .map((r) =>
                  r.operator === 'is_empty' || r.operator === 'is_not_empty'
                    ? `${r.field} ${r.operator}`
                    : `${r.field} ${r.operator} "${String(r.value ?? '')}"`
                )
                .join(` ${logic} `)
            : 'No condition rules configured';
      } else if (node.type === 'action') {
        const actKey = String(node.config?.actionType || 'create_notification');
        const meta = getActionMeta(actKey);
        isExternal = meta.isExternalCommunication;
        requiresApproval = Boolean(node.config?.requiresApproval || meta.isSensitive);
        if (isExternal) externalKeys.add(actKey);
        if (meta.isSensitive) sensitiveKeys.add(actKey);
        if (requiresApproval) hasApprovalGate = true;
        detail = `${meta.label}${node.config?.messageTemplate ? ` — "${node.config.messageTemplate.slice(0, 72)}"` : ''}`;
      } else if (node.type === 'delay') {
        detail = formatNormalizedDelaySummary(node.config);
      } else if (node.type === 'approval') {
        hasApprovalGate = true;
        requiresApproval = true;
        detail = `Require ${node.config?.approverRole || 'manager'} approval`;
      } else if (node.type === 'completion') {
        detail = node.config?.summaryMessage || `Finish (${node.config?.completionStatus || 'completed'})`;
      }

      return {
        order: index + 1,
        nodeId: node.id,
        type: node.type,
        label: node.label,
        detail,
        branchLabel: edgeBranchByTarget.get(node.id),
        isExternal,
        requiresApproval,
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  const summaryText = steps.map((s) => `${s.order}. [${s.type.toUpperCase()}] ${s.label}`).join(' -> ');

  return {
    triggerLabel: triggerMeta.label,
    triggerEvent: triggerMeta.key,
    autoEmittedByBackend: triggerMeta.autoEmittedByBackend,
    steps,
    hasApprovalGate,
    hasExternalActions: externalKeys.size > 0,
    externalActionKeys: Array.from(externalKeys),
    sensitiveActionKeys: Array.from(sensitiveKeys),
    edgeCount: edges.length,
    summaryText,
  };
}

export function analyzeAiWorkflowDraft(
  draft: any,
  existingWorkflows: readonly EnrichedWorkflowRecord[]
): AiDraftSafetyReport {
  const triggerKey = String(draft?.triggerEvent || 'customer.created');
  const triggerMeta = getTriggerMeta(triggerKey);
  const draftName = String(draft?.name || '').trim().toLowerCase();
  const nodes: WorkflowNode[] = Array.isArray(draft?.nodes) ? draft.nodes : [];
  const edges: WorkflowEdge[] = Array.isArray(draft?.edges) ? draft.edges : [];

  const conflictingWorkflows = existingWorkflows
    .filter((w) => w.triggerEvent === triggerKey && w.status === 'active')
    .map((w) => ({ id: w.id, name: w.name, status: w.status }));

  const duplicateNameMatch = existingWorkflows.some(
    (w) => w.name.trim().toLowerCase() === draftName
  );

  const hasExternalActions = nodes.some(
    (n) =>
      n.type === 'action' &&
      EXTERNAL_COMMUNICATION_ACTIONS.has(String(n.config?.actionType || ''))
  );
  const hasSensitiveActions = nodes.some(
    (n) =>
      n.type === 'action' &&
      SENSITIVE_ACTION_KEYS.has(String(n.config?.actionType || ''))
  );

  const validation = validateWorkflowDraftClient({
    name: String(draft?.name || 'AI Draft'),
    triggerEvent: triggerKey,
    nodes,
    edges,
  });

  return {
    triggerKey,
    autoEmittedByBackend: triggerMeta.autoEmittedByBackend,
    conflictingWorkflows,
    duplicateNameMatch,
    hasExternalActions,
    hasSensitiveActions,
    validation,
    enforcedDraftOnly: draft?.status === 'draft' && draft?.isActive === false,
  };
}

export function buildWorkflowsCsv(workflows: readonly EnrichedWorkflowRecord[]): string {
  const headers = [
    'ID',
    'Name',
    'Status',
    'Trigger Event',
    'Module',
    'Steps',
    'Version',
    'Max Runs/Hr',
    'Timeout (s)',
    'Retry Limit',
    'Action Summary',
    'Updated At',
  ];
  const rows = workflows.map((wf) => [
    wf.id,
    wf.name,
    wf.status,
    wf.triggerEvent,
    wf.triggerModule,
    wf.nodes.length,
    wf.currentVersion,
    wf.maxExecutionsPerHour,
    wf.timeoutSeconds,
    wf.retryLimit,
    wf.actionSummary,
    wf.updatedAt || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function buildExecutionsCsv(executions: readonly EnrichedExecutionRecord[]): string {
  const headers = [
    'Execution ID',
    'Workflow',
    'Version',
    'Trigger Event',
    'Source ID',
    'Status',
    'Steps Count',
    'Retries',
    'Duration (ms)',
    'Error Message',
    'Started At',
    'Completed At',
  ];
  const rows = executions.map((ex) => [
    ex.id,
    ex.workflowName,
    ex.workflowVersion,
    ex.triggerEvent,
    ex.triggerSourceId || '',
    ex.status,
    ex.steps.length,
    ex.retryCount,
    ex.durationMs,
    ex.errorMessage || '',
    ex.startedAt || '',
    ex.completedAt || '',
  ]);
  return buildCsvDocument(headers, rows);
}
