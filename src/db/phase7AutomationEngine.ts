import { GoogleGenAI, Type } from '@google/genai';
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutionLogs,
  automationExecutions,
  automationExecutionSteps,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  automationWorkflowVersions,
  businessInsights,
  conversationMessages,
  conversations,
  customers,
  emailTemplates,
  employees,
  invoices,
  leads,
  notifications,
  orders,
  organizationMemberships,
  organizations,
  platformSettings,
  products,
  projects,
  tasks,
  users,
  whatsappAccounts,
  whatsappTemplates,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { sendEmailWithResend } from '../lib/emailDelivery.ts';
import { sendSystemNotificationWorkflow, sendWhatsAppMessageWorkflow } from './phase6Workflows.ts';
import { interpolateSafeEmailTemplate } from '../lib/emailTemplates.ts';
import {
  computeInitialScheduleNextRunAt,
  DEFAULT_SCHEDULE_EVAL_BATCH_LIMIT,
  DEFAULT_SCHEDULE_EVAL_BUDGET_MS,
  evaluateDueScheduleTriggers,
  ScheduleEvaluationSummary,
} from './automationScheduleEvaluator.ts';
import {
  evaluateDueReportSchedules,
  releaseReportScheduleLocksForShutdown,
  type ReportScheduleTickSummary,
} from './reportingWorkflows.ts';
import {
  computeSafeDelayResumeAt,
  DELAY_UNIT_MULTIPLIERS_SECONDS,
  formatNormalizedDelaySummary,
  MAX_DELAY_BY_UNIT,
  MAX_DELAY_SECONDS,
  MIN_DELAY_SECONDS,
  normalizeDelayNodeConfig,
  SUPPORTED_DELAY_UNITS,
  type DelayConfigInput,
  type DelayUnit,
  type NormalizedDelayResult,
} from '../types/automation.ts';

export {
  computeSafeDelayResumeAt,
  DELAY_UNIT_MULTIPLIERS_SECONDS,
  formatNormalizedDelaySummary,
  MAX_DELAY_BY_UNIT,
  MAX_DELAY_SECONDS,
  MIN_DELAY_SECONDS,
  normalizeDelayNodeConfig,
  SUPPORTED_DELAY_UNITS,
  type DelayConfigInput,
  type DelayUnit,
  type NormalizedDelayResult,
};

// ============================================================================
// CONSTANTS & ALLOWLISTS (NO ARBITRARY CODE EXECUTION)
// ============================================================================

export const MAX_AUTOMATION_RECURSION_DEPTH = 3;
export const DEFAULT_ORG_HOURLY_QUOTA = 250;

export const DEFAULT_WORKER_TICK_MAX_JOBS = 10;
export const HARD_WORKER_TICK_MAX_JOBS = 25;
export const DEFAULT_WORKER_TICK_BUDGET_MS = 8_000;
export const HARD_WORKER_TICK_BUDGET_MS = 15_000;
export const DEFAULT_STALE_LOCK_THRESHOLD_SECONDS = 120;
export const DEFAULT_STALE_RECOVERY_BATCH_LIMIT = 25;
export const HARD_STALE_RECOVERY_BATCH_LIMIT = 100;
export const WORKER_HEARTBEAT_SETTINGS_KEY = 'worker_heartbeat_automation';
export const WORKER_HEARTBEAT_STALE_MS = 45 * 60 * 1000;
export const ATOMIC_CLAIM_LOCKING_CLAUSE = 'FOR UPDATE SKIP LOCKED';

// ============================================================================
// WORKER LIFECYCLE, SHUTDOWN COORDINATION & HEARTBEAT PERSISTENCE
// ============================================================================

let workerShuttingDown = false;
const activeWorkerJobPromises = new Set<Promise<unknown>>();
const activeWorkerLockOwners = new Set<string>();

export interface WorkerHeartbeatRecord {
  lastTickStartedAt: string;
  lastTickCompletedAt: string;
  lastTickDurationMs: number;
  lastTickStatus: 'ok' | 'error';
  workerId: string;
  claimedCount: number;
  recoveredCount: number;
  deadLetteredCount: number;
  reportSchedulesEvaluated?: number;
  reportSchedulesExecuted?: number;
  reportSchedulesFailed?: number;
}

export function isWorkerShuttingDown(): boolean {
  return workerShuttingDown;
}

export function beginWorkerShutdown(): void {
  workerShuttingDown = true;
}

export function resetWorkerShutdownForTesting(): void {
  workerShuttingDown = false;
  activeWorkerJobPromises.clear();
  activeWorkerLockOwners.clear();
}

export function getActiveWorkerJobCount(): number {
  return activeWorkerJobPromises.size;
}

export function trackActiveWorkerJobForTesting(promise: Promise<unknown>, workerId?: string): void {
  activeWorkerJobPromises.add(promise);
  if (workerId) activeWorkerLockOwners.add(workerId);
  promise.finally(() => {
    activeWorkerJobPromises.delete(promise);
    if (workerId && activeWorkerJobPromises.size === 0) {
      activeWorkerLockOwners.delete(workerId);
    }
  });
}

export async function waitForActiveWorkerJobs(timeoutMs = 5_000): Promise<{
  drained: boolean;
  remainingCount: number;
}> {
  if (activeWorkerJobPromises.size === 0) {
    return { drained: true, remainingCount: 0 };
  }
  const boundedTimeout = Math.max(50, Math.min(timeoutMs, 30_000));
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), boundedTimeout);
    if (typeof timer.unref === 'function') timer.unref();
  });

  try {
    const snapshots = Array.from(activeWorkerJobPromises);
    const raceResult = await Promise.race([
      Promise.allSettled(snapshots).then(() => 'drained' as const),
      timeoutPromise,
    ]);
    return {
      drained: raceResult === 'drained' && activeWorkerJobPromises.size === 0,
      remainingCount: activeWorkerJobPromises.size,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function releaseWorkerLocksForShutdown(
  workerIds?: string[]
): Promise<{ releasedCount: number }> {
  const owners = Array.from(
    new Set(
      (workerIds && workerIds.length > 0 ? workerIds : Array.from(activeWorkerLockOwners)).filter(
        Boolean
      )
    )
  );
  const reportReleased = await releaseReportScheduleLocksForShutdown();
  if (owners.length === 0) {
    return { releasedCount: reportReleased.releasedCount };
  }

  const now = new Date();
  const released = await db
    .update(automationJobs)
    .set({
      status: 'queued',
      lockedAt: null,
      lockedByWorker: null,
      runAt: now,
      lastError: 'Released worker lock during graceful shutdown.',
      updatedAt: now,
    })
    .where(
      and(
        eq(automationJobs.status, 'running'),
        inArray(automationJobs.lockedByWorker, owners),
        sql`${automationJobs.attempts} < ${automationJobs.maxAttempts}`
      )
    )
    .returning({ id: automationJobs.id });

  return { releasedCount: released.length + reportReleased.releasedCount };
}

export async function recordWorkerHeartbeat(record: WorkerHeartbeatRecord): Promise<void> {
  const valueJson = JSON.stringify({
    lastTickStartedAt: record.lastTickStartedAt,
    lastTickCompletedAt: record.lastTickCompletedAt,
    lastTickDurationMs: Math.max(0, Math.round(record.lastTickDurationMs)),
    lastTickStatus: record.lastTickStatus,
    workerId: sanitizeText(record.workerId, 80),
    claimedCount: Math.max(0, Math.floor(record.claimedCount)),
    recoveredCount: Math.max(0, Math.floor(record.recoveredCount)),
    deadLetteredCount: Math.max(0, Math.floor(record.deadLetteredCount)),
    reportSchedulesEvaluated: Math.max(0, Math.floor(record.reportSchedulesEvaluated ?? 0)),
    reportSchedulesExecuted: Math.max(0, Math.floor(record.reportSchedulesExecuted ?? 0)),
    reportSchedulesFailed: Math.max(0, Math.floor(record.reportSchedulesFailed ?? 0)),
  });

  await db
    .insert(platformSettings)
    .values({
      key: WORKER_HEARTBEAT_SETTINGS_KEY,
      valueJson,
      updatedByUserId: null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformSettings.key,
      set: {
        valueJson,
        updatedByUserId: null,
        updatedAt: new Date(),
      },
    });
}

export async function readWorkerHeartbeat(): Promise<
  (WorkerHeartbeatRecord & { updatedAt: Date }) | null
> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY))
    .limit(1);

  if (!row) return null;
  try {
    const parsed = JSON.parse(row.valueJson || '{}');
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.lastTickCompletedAt !== 'string'
    ) {
      return null;
    }
    return {
      lastTickStartedAt: String(parsed.lastTickStartedAt || parsed.lastTickCompletedAt),
      lastTickCompletedAt: String(parsed.lastTickCompletedAt),
      lastTickDurationMs: Number(parsed.lastTickDurationMs || 0),
      lastTickStatus: parsed.lastTickStatus === 'error' ? 'error' : 'ok',
      workerId: String(parsed.workerId || 'unknown'),
      claimedCount: Number(parsed.claimedCount || 0),
      recoveredCount: Number(parsed.recoveredCount || 0),
      deadLetteredCount: Number(parsed.deadLetteredCount || 0),
      reportSchedulesEvaluated: Number(parsed.reportSchedulesEvaluated || 0),
      reportSchedulesExecuted: Number(parsed.reportSchedulesExecuted || 0),
      reportSchedulesFailed: Number(parsed.reportSchedulesFailed || 0),
      updatedAt: row.updatedAt,
    };
  } catch {
    return null;
  }
}

export const ALLOWED_NODE_CATEGORIES = [
  'trigger',
  'condition',
  'action',
  'delay',
  'approval',
  'completion',
] as const;

export type WorkflowNodeCategory = (typeof ALLOWED_NODE_CATEGORIES)[number];

export const SUPPORTED_EVENT_TRIGGERS = [
  { key: 'customer.created', label: 'Customer created', module: 'crm' },
  { key: 'lead.created', label: 'Lead created', module: 'crm' },
  { key: 'lead.stage_changed', label: 'Lead stage changed', module: 'crm' },
  { key: 'lead.followup_due', label: 'Lead follow-up due', module: 'crm' },
  { key: 'order.created', label: 'Order created', module: 'sales' },
  { key: 'order.confirmed', label: 'Order confirmed', module: 'sales' },
  { key: 'order.cancelled', label: 'Order cancelled', module: 'sales' },
  { key: 'invoice.issued', label: 'Invoice issued', module: 'finance' },
  { key: 'invoice.overdue', label: 'Invoice overdue', module: 'finance' },
  { key: 'payment.received', label: 'Payment received', module: 'finance' },
  { key: 'inventory.low_stock', label: 'Inventory stock below threshold', module: 'inventory' },
  { key: 'employee.created', label: 'Employee created', module: 'hr' },
  { key: 'employee.attendance_event', label: 'Employee attendance event', module: 'hr' },
  { key: 'leave.submitted', label: 'Leave application submitted', module: 'hr' },
  { key: 'leave.decided', label: 'Leave approved or rejected', module: 'hr' },
  { key: 'task.created', label: 'Task created', module: 'projects' },
  { key: 'task.completed', label: 'Task completed', module: 'projects' },
  { key: 'project.deadline_approaching', label: 'Project deadline approaching', module: 'projects' },
  { key: 'campaign.completed', label: 'Campaign completed', module: 'marketing' },
  { key: 'whatsapp.inbound_message', label: 'WhatsApp inbound message received', module: 'whatsapp' },
] as const;

export const SUPPORTED_TIME_TRIGGERS = [
  { key: 'schedule.datetime', label: 'Specific date and time', module: 'schedule' },
  { key: 'schedule.daily', label: 'Recurring daily schedule', module: 'schedule' },
  { key: 'schedule.weekly', label: 'Recurring weekly schedule', module: 'schedule' },
  { key: 'schedule.monthly', label: 'Recurring monthly schedule', module: 'schedule' },
  { key: 'schedule.deadline_offset', label: 'Before or after a business deadline', module: 'schedule' },
] as const;

export const ALL_SUPPORTED_TRIGGERS = [
  ...SUPPORTED_EVENT_TRIGGERS,
  ...SUPPORTED_TIME_TRIGGERS,
];

export const ALLOWED_CONDITION_OPERATORS = [
  'equals',
  'not_equals',
  'greater_than',
  'less_than',
  'contains',
  'not_contains',
  'is_empty',
  'is_not_empty',
  'date_before',
  'date_after',
  'date_equals',
] as const;

export type ConditionOperator = (typeof ALLOWED_CONDITION_OPERATORS)[number];

export const SUPPORTED_ACTIONS = [
  // Communication Actions
  { key: 'send_whatsapp_message', label: 'Send WhatsApp message', category: 'Communication', requiresApprovalByDefault: false },
  { key: 'send_whatsapp_template', label: 'Send approved WhatsApp template', category: 'Communication', requiresApprovalByDefault: false },
  { key: 'send_email', label: 'Send email', category: 'Communication', requiresApprovalByDefault: false },
  { key: 'create_notification', label: 'Create in-app notification', category: 'Communication', requiresApprovalByDefault: false },
  { key: 'notify_assigned_employee', label: 'Notify assigned employee', category: 'Communication', requiresApprovalByDefault: false },
  // Business Operations
  { key: 'create_task', label: 'Create task', category: 'Business Operations', requiresApprovalByDefault: false },
  { key: 'assign_lead', label: 'Assign lead', category: 'Business Operations', requiresApprovalByDefault: false },
  { key: 'update_lead_stage', label: 'Update permitted lead stage', category: 'Business Operations', requiresApprovalByDefault: false },
  { key: 'create_followup_reminder', label: 'Create follow-up reminder', category: 'Business Operations', requiresApprovalByDefault: false },
  { key: 'add_customer_note', label: 'Add internal customer note', category: 'Business Operations', requiresApprovalByDefault: false },
  { key: 'create_approval_request', label: 'Create approval request', category: 'Business Operations', requiresApprovalByDefault: true },
  // Inventory Actions
  { key: 'create_low_stock_alert', label: 'Create low-stock alert', category: 'Inventory', requiresApprovalByDefault: false },
  { key: 'notify_inventory_manager', label: 'Notify inventory manager', category: 'Inventory', requiresApprovalByDefault: false },
  { key: 'create_purchase_recommendation', label: 'Create purchase recommendation', category: 'Inventory', requiresApprovalByDefault: false },
  // Finance Actions
  { key: 'create_payment_reminder', label: 'Create payment reminder', category: 'Finance', requiresApprovalByDefault: false },
  { key: 'notify_finance_team', label: 'Notify finance team', category: 'Finance', requiresApprovalByDefault: false },
  { key: 'create_finance_approval_request', label: 'Create finance approval request', category: 'Finance', requiresApprovalByDefault: true },
  // Projects & HR Actions
  { key: 'create_onboarding_tasks', label: 'Create onboarding tasks', category: 'Projects & HR', requiresApprovalByDefault: false },
  { key: 'send_deadline_reminder', label: 'Send deadline reminders', category: 'Projects & HR', requiresApprovalByDefault: false },
  { key: 'notify_manager_leave_approval', label: 'Notify managers about pending leave approvals', category: 'Projects & HR', requiresApprovalByDefault: false },
] as const;

export const SENSITIVE_ACTION_KEYS = new Set<string>([
  'create_approval_request',
  'create_finance_approval_request',
  'issue_invoice_mutation',
  'record_payment_mutation',
  'modify_payroll',
  'change_employee_permissions',
]);

// ============================================================================
// WORKFLOW GRAPH TYPES
// ============================================================================

export interface ConditionRule {
  field: string;
  operator: ConditionOperator;
  value?: string | number | boolean;
}

export interface WorkflowNode {
  id: string;
  type: WorkflowNodeCategory;
  label: string;
  position: { x: number; y: number };
  config: {
    // Trigger config
    triggerEvent?: string;
    triggerType?: 'event' | 'schedule';
    scheduleCron?: string;
    scheduleType?: string;
    // Condition config
    logic?: 'AND' | 'OR';
    conditions?: ConditionRule[];
    field?: string;
    operator?: ConditionOperator;
    value?: string | number | boolean;
    // Action config
    actionType?: string;
    requiresApproval?: boolean;
    SimulateFailure?: boolean;
    simulateTimeoutMs?: number;
    targetRole?: string;
    assigneeId?: number;
    leadStage?: string;
    templateName?: string;
    messageTemplate?: string;
    subject?: string;
    taskTitle?: string;
    taskPriority?: string;
    noteText?: string;
    // Delay config
    delaySeconds?: number;
    delayMinutes?: number;
    delayUnit?: 'seconds' | 'minutes' | 'hours' | 'days';
    delayValue?: number;
    // Approval config
    approverRole?: 'owner' | 'admin' | 'manager';
    approvalInstructions?: string;
    // Completion config
    completionStatus?: 'completed' | 'cancelled';
    summaryMessage?: string;
  };
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  branch?: 'true' | 'false' | 'default';
  label?: string;
}

// ============================================================================
// 10 PREBUILT WORKFLOW TEMPLATES (DISABLED BY DEFAULT)
// ============================================================================

export interface PrebuiltWorkflowTemplate {
  key: string;
  name: string;
  category: string;
  description: string;
  triggerEvent: string;
  actionSummary: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export const PREBUILT_WORKFLOW_TEMPLATES: PrebuiltWorkflowTemplate[] = [
  {
    key: 'tpl_overdue_invoice_reminder',
    name: 'Overdue Invoice Reminder',
    category: 'Finance',
    description: 'When an invoice becomes overdue, evaluate balance > 0, notify the finance team, and send a payment reminder.',
    triggerEvent: 'invoice.overdue',
    actionSummary: 'Check overdue amount -> Create payment reminder -> Notify finance team',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'When Invoice Overdue',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'invoice.overdue', triggerType: 'event' },
      },
      {
        id: 'node_cond_1',
        type: 'condition',
        label: 'Amount Due > 0',
        position: { x: 340, y: 180 },
        config: {
          logic: 'AND',
          conditions: [{ field: 'amountDue', operator: 'greater_than', value: 0 }],
        },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Send Payment Reminder',
        position: { x: 620, y: 110 },
        config: {
          actionType: 'create_payment_reminder',
          messageTemplate: 'Reminder: Invoice {{invoiceNumber}} for {{customerName}} is overdue.',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Notify Finance Team',
        position: { x: 880, y: 110 },
        config: {
          actionType: 'notify_finance_team',
          messageTemplate: 'Overdue invoice {{invoiceNumber}} flagged for follow-up.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Workflow Complete',
        position: { x: 1140, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Overdue invoice reminder processed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_cond_1', branch: 'default' },
      { id: 'e2', source: 'node_cond_1', target: 'node_act_1', branch: 'true', label: 'True' },
      { id: 'e3', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e4', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
      { id: 'e5', source: 'node_cond_1', target: 'node_comp_1', branch: 'false', label: 'False' },
    ],
  },
  {
    key: 'tpl_new_lead_assignment',
    name: 'New Lead Assignment',
    category: 'CRM & Sales',
    description: 'Automatically evaluate incoming leads, assign high-value leads, and schedule a follow-up task.',
    triggerEvent: 'lead.created',
    actionSummary: 'Evaluate estimated value -> Assign lead -> Create follow-up reminder',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Lead Created',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'lead.created', triggerType: 'event' },
      },
      {
        id: 'node_cond_1',
        type: 'condition',
        label: 'Estimated Value >= 1000',
        position: { x: 350, y: 180 },
        config: {
          logic: 'AND',
          conditions: [{ field: 'estimatedValue', operator: 'greater_than', value: 999 }],
        },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Assign Lead & Qualify',
        position: { x: 640, y: 100 },
        config: {
          actionType: 'update_lead_stage',
          leadStage: 'Qualified',
          messageTemplate: 'High-value lead auto-qualified for immediate outreach.',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Create Follow-Up Reminder',
        position: { x: 640, y: 260 },
        config: {
          actionType: 'create_followup_reminder',
          messageTemplate: 'Follow up with new lead {{name}} from {{company}}.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 940, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Lead routed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_cond_1', branch: 'default' },
      { id: 'e2', source: 'node_cond_1', target: 'node_act_1', branch: 'true', label: 'True' },
      { id: 'e3', source: 'node_cond_1', target: 'node_act_2', branch: 'false', label: 'False' },
      { id: 'e4', source: 'node_act_1', target: 'node_comp_1', branch: 'default' },
      { id: 'e5', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_new_customer_welcome',
    name: 'New Customer Welcome',
    category: 'CRM & Sales',
    description: 'Send a welcome email, add an onboarding note, and create an account setup task when a new customer joins.',
    triggerEvent: 'customer.created',
    actionSummary: 'Send welcome email -> Add internal customer note -> Create onboarding task',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Customer Created',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'customer.created', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Send Welcome Email',
        position: { x: 360, y: 180 },
        config: {
          actionType: 'send_email',
          subject: 'Welcome to our workspace',
          messageTemplate: 'Welcome {{name}}! Your account profile is active.',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Add Welcome Note',
        position: { x: 640, y: 180 },
        config: {
          actionType: 'add_customer_note',
          noteText: 'Automated welcome sequence initiated.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 920, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Customer welcomed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e3', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_low_stock_alert',
    name: 'Low Stock Alert',
    category: 'Inventory',
    description: 'Trigger a low-stock alert, notify the inventory manager, and generate a purchase recommendation when stock drops below threshold.',
    triggerEvent: 'inventory.low_stock',
    actionSummary: 'Create low-stock alert -> Notify inventory manager -> Create purchase recommendation',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Stock Below Threshold',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'inventory.low_stock', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Create Low-Stock Alert',
        position: { x: 360, y: 180 },
        config: {
          actionType: 'create_low_stock_alert',
          messageTemplate: 'Product {{productName}} (SKU: {{sku}}) is below reorder threshold.',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Notify Inventory Manager',
        position: { x: 640, y: 180 },
        config: {
          actionType: 'notify_inventory_manager',
          messageTemplate: 'Urgent restock required for {{productName}}.',
        },
      },
      {
        id: 'node_act_3',
        type: 'action',
        label: 'Purchase Recommendation',
        position: { x: 900, y: 180 },
        config: {
          actionType: 'create_purchase_recommendation',
          messageTemplate: 'Recommended replenishment for {{productName}}.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 1160, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Inventory alert dispatched.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e3', source: 'node_act_2', target: 'node_act_3', branch: 'default' },
      { id: 'e4', source: 'node_act_3', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_payment_received_notification',
    name: 'Payment Received Notification',
    category: 'Finance',
    description: 'Notify the finance team and send an in-app confirmation when a customer payment is recorded.',
    triggerEvent: 'payment.received',
    actionSummary: 'Notify finance team -> Create customer receipt notification',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Payment Received',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'payment.received', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Notify Finance Team',
        position: { x: 380, y: 180 },
        config: {
          actionType: 'notify_finance_team',
          messageTemplate: 'Payment of {{amount}} received for invoice {{invoiceNumber}}.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 680, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Payment notification recorded.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_employee_onboarding',
    name: 'Employee Onboarding',
    category: 'HR & People',
    description: 'Generate standard IT, HR, and compliance onboarding tasks when a new employee record is created.',
    triggerEvent: 'employee.created',
    actionSummary: 'Create onboarding tasks -> Notify assigned employee',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Employee Created',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'employee.created', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Create Onboarding Tasks',
        position: { x: 360, y: 180 },
        config: {
          actionType: 'create_onboarding_tasks',
          taskTitle: 'Complete onboarding checklist for {{name}}',
          taskPriority: 'High',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Notify HR Team',
        position: { x: 640, y: 180 },
        config: {
          actionType: 'create_notification',
          messageTemplate: 'Onboarding checklist created for new employee {{name}}.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 920, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Onboarding workflow completed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e3', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_leave_approval_notification',
    name: 'Leave Approval Notification',
    category: 'HR & People',
    description: 'Alert reporting managers and HR when an employee submits a leave application.',
    triggerEvent: 'leave.submitted',
    actionSummary: 'Notify managers about pending leave approval -> Create review task',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Leave Application Submitted',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'leave.submitted', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Notify Manager',
        position: { x: 380, y: 180 },
        config: {
          actionType: 'notify_manager_leave_approval',
          messageTemplate: 'Leave request submitted by {{employeeName}} ({{leaveType}}).',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 680, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Manager notified of leave request.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_task_deadline_reminder',
    name: 'Task Deadline Reminder',
    category: 'Projects',
    description: 'Send deadline reminders to project owners and assignees when a project or task deadline is approaching.',
    triggerEvent: 'project.deadline_approaching',
    actionSummary: 'Send deadline reminder -> Notify assigned employee',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Deadline Approaching',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'project.deadline_approaching', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Send Deadline Reminder',
        position: { x: 380, y: 180 },
        config: {
          actionType: 'send_deadline_reminder',
          messageTemplate: 'Project/Task {{name}} deadline is approaching.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 680, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Deadline reminder sent.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_new_order_notification',
    name: 'New Order Notification',
    category: 'Sales & Orders',
    description: 'Create a fulfillment task and notify operations when a new sales order is created.',
    triggerEvent: 'order.created',
    actionSummary: 'Create fulfillment task -> Create in-app notification',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Order Created',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'order.created', triggerType: 'event' },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Create Fulfillment Task',
        position: { x: 360, y: 180 },
        config: {
          actionType: 'create_task',
          taskTitle: 'Verify & fulfill order {{orderNumber}}',
          taskPriority: 'High',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Notify Operations',
        position: { x: 640, y: 180 },
        config: {
          actionType: 'create_notification',
          messageTemplate: 'New sales order {{orderNumber}} created for {{customerName}}.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 920, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Order notification completed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
      { id: 'e2', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e3', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
    ],
  },
  {
    key: 'tpl_customer_followup_reminder',
    name: 'Customer Follow-up Reminder',
    category: 'CRM & Sales',
    description: 'Wait a relative delay after lead follow-up is due, then create a reminder and notify the assigned representative.',
    triggerEvent: 'lead.followup_due',
    actionSummary: 'Delay 15m -> Create follow-up reminder -> Notify assigned employee',
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: 'Follow-Up Due',
        position: { x: 80, y: 180 },
        config: { triggerEvent: 'lead.followup_due', triggerType: 'event' },
      },
      {
        id: 'node_delay_1',
        type: 'delay',
        label: 'Wait 15 Minutes',
        position: { x: 340, y: 180 },
        config: { delaySeconds: 0, delayMinutes: 15, delayUnit: 'minutes', delayValue: 15 },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Create Follow-Up Reminder',
        position: { x: 600, y: 180 },
        config: {
          actionType: 'create_followup_reminder',
          messageTemplate: 'Scheduled follow-up is due for {{name}}.',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Notify Assigned Employee',
        position: { x: 860, y: 180 },
        config: {
          actionType: 'notify_assigned_employee',
          messageTemplate: 'Please contact {{name}} regarding pending follow-up.',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 1120, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Follow-up reminder completed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_delay_1', branch: 'default' },
      { id: 'e2', source: 'node_delay_1', target: 'node_act_1', branch: 'default' },
      { id: 'e3', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e4', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
    ],
  },
];

// ============================================================================
// TRIGGER KEY NORMALIZATION & GRAPH VALIDATION
// ============================================================================

export function normalizeTriggerKey(rawTrigger: string): string {
  const trimmed = String(rawTrigger || '').trim();
  const exact = ALL_SUPPORTED_TRIGGERS.find(
    (t) => t.key.toLowerCase() === trimmed.toLowerCase() || t.label.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) return exact.key;

  const lower = trimmed.toLowerCase();
  if (lower.includes('customer') && lower.includes('creat')) return 'customer.created';
  if (lower.includes('lead') && lower.includes('stage')) return 'lead.stage_changed';
  if (lower.includes('lead') && lower.includes('follow')) return 'lead.followup_due';
  if (lower.includes('lead') && lower.includes('creat')) return 'lead.created';
  if (lower.includes('order') && lower.includes('confirm')) return 'order.confirmed';
  if (lower.includes('order') && lower.includes('cancel')) return 'order.cancelled';
  if (lower.includes('order')) return 'order.created';
  if (lower.includes('invoice') && lower.includes('overdue')) return 'invoice.overdue';
  if (lower.includes('invoice')) return 'invoice.issued';
  if (lower.includes('payment')) return 'payment.received';
  if (lower.includes('stock') || lower.includes('inventory')) return 'inventory.low_stock';
  if (lower.includes('attendance')) return 'employee.attendance_event';
  if (lower.includes('employee')) return 'employee.created';
  if (lower.includes('leave') && (lower.includes('approv') || lower.includes('reject') || lower.includes('decid'))) {
    return 'leave.decided';
  }
  if (lower.includes('leave')) return 'leave.submitted';
  if (lower.includes('task') && lower.includes('complet')) return 'task.completed';
  if (lower.includes('task')) return 'task.created';
  if (lower.includes('project') || lower.includes('deadline')) return 'project.deadline_approaching';
  if (lower.includes('campaign')) return 'campaign.completed';
  if (lower.includes('whatsapp') || lower.includes('inbound')) return 'whatsapp.inbound_message';
  if (lower.includes('daily')) return 'schedule.daily';
  if (lower.includes('weekly')) return 'schedule.weekly';
  if (lower.includes('monthly')) return 'schedule.monthly';
  return trimmed || 'customer.created';
}

export function buildDefaultGraphFromLegacy(
  name: string,
  triggerEvent: string,
  actionSummary: string
): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const normalizedTrigger = normalizeTriggerKey(triggerEvent);
  const nodes: WorkflowNode[] = [
    {
      id: 'node_trig_1',
      type: 'trigger',
      label: `Trigger: ${triggerEvent}`,
      position: { x: 100, y: 180 },
      config: { triggerEvent: normalizedTrigger, triggerType: 'event' },
    },
    {
      id: 'node_act_1',
      type: 'action',
      label: actionSummary || `Action for ${name}`,
      position: { x: 420, y: 180 },
      config: {
        actionType: 'create_notification',
        messageTemplate: actionSummary || `Executed workflow ${name}`,
      },
    },
    {
      id: 'node_comp_1',
      type: 'completion',
      label: 'Workflow Complete',
      position: { x: 740, y: 180 },
      config: { completionStatus: 'completed', summaryMessage: 'Completed successfully' },
    },
  ];
  const edges: WorkflowEdge[] = [
    { id: 'e_1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
    { id: 'e_2', source: 'node_act_1', target: 'node_comp_1', branch: 'default' },
  ];
  return { nodes, edges };
}

export interface WorkflowValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateWorkflowDefinition(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[]
): WorkflowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!Array.isArray(nodes) || nodes.length === 0) {
    errors.push('Workflow must contain at least one trigger node and one action/completion node.');
    return { valid: false, errors, warnings };
  }

  const triggerNodes = nodes.filter((n) => n.type === 'trigger');
  if (triggerNodes.length === 0) {
    errors.push('Workflow must have at least one Trigger node.');
  }

  const actionableNodes = nodes.filter((n) =>
    ['action', 'approval', 'condition', 'delay', 'completion'].includes(n.type)
  );
  if (actionableNodes.length === 0) {
    errors.push('Workflow must have at least one downstream node (Action, Condition, Approval, Delay, or Completion).');
  }

  const nodeIds = new Set<string>();
  const allowedActionKeys = new Set(SUPPORTED_ACTIONS.map((a) => a.key));
  const allowedOperators = new Set<string>(ALLOWED_CONDITION_OPERATORS);

  for (const node of nodes) {
    if (!node.id || typeof node.id !== 'string') {
      errors.push('Every node must have a valid string ID.');
      continue;
    }
    if (nodeIds.has(node.id)) {
      errors.push(`Duplicate node ID detected: ${node.id}`);
    }
    nodeIds.add(node.id);

    if (!ALLOWED_NODE_CATEGORIES.includes(node.type)) {
      errors.push(`Unsupported node category '${String(node.type)}' on node '${node.label || node.id}'.`);
    }

    // Security check against code injection in config keys/values
    const serializedConfig = JSON.stringify(node.config || {});
    if (
      serializedConfig.includes('__proto__') ||
      serializedConfig.includes('constructor.prototype') ||
      /eval\s*\(|new\s+Function\s*\(|child_process|require\s*\(/i.test(serializedConfig)
    ) {
      errors.push(`Node '${node.label}' contains prohibited executable code expressions.`);
    }

    if (node.type === 'trigger') {
      const rawEvent = String(node.config?.triggerEvent || '').trim();
      const normEvent = normalizeTriggerKey(rawEvent);
      if (rawEvent === 'schedule.relative_delay' || normEvent === 'schedule.relative_delay') {
        errors.push(
          "Trigger 'schedule.relative_delay' is unsupported as a standalone root trigger. Use a business event trigger followed by an in-workflow Delay step node."
        );
      }
    }

    if (node.type === 'condition') {
      const rules = node.config?.conditions || (node.config?.field ? [{
        field: node.config.field,
        operator: node.config.operator || 'equals',
        value: node.config.value,
      }] : []);
      if (rules.length === 0) {
        errors.push(`Condition node '${node.label}' must define at least one condition rule.`);
      }
      for (const rule of rules) {
        if (!rule.field) {
          errors.push(`Condition node '${node.label}' has a rule missing a field name.`);
        }
        if (!allowedOperators.has(rule.operator)) {
          errors.push(`Condition node '${node.label}' uses unsupported operator '${String(rule.operator)}'.`);
        }
      }
    }

    if (node.type === 'action') {
      const actType = node.config?.actionType || 'create_notification';
      if (!allowedActionKeys.has(actType as any)) {
        errors.push(`Action node '${node.label}' specifies unsupported action type '${actType}'.`);
      }
    }

    if (node.type === 'delay') {
      const delayNorm = normalizeDelayNodeConfig(node.config);
      if (!delayNorm.valid) {
        errors.push(`Delay node '${node.label || node.id}': ${delayNorm.error}`);
      } else if (delayNorm.isZeroDelay) {
        warnings.push(`Delay node '${node.label || node.id}' has 0 delay configured.`);
      }
    }
  }

  for (const edge of edges || []) {
    if (!nodeIds.has(edge.source)) {
      errors.push(`Edge '${edge.id}' references non-existent source node '${edge.source}'.`);
    }
    if (!nodeIds.has(edge.target)) {
      errors.push(`Edge '${edge.id}' references non-existent target node '${edge.target}'.`);
    }
    if (edge.source === edge.target) {
      errors.push(`Self-referencing loop edge detected on node '${edge.source}'.`);
    }
  }

  // Cycle detection in workflow DAG
  const adjacency = new Map<string, string[]>();
  for (const edge of edges || []) {
    const list = adjacency.get(edge.source) || [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();

  function hasCycle(curr: string): boolean {
    if (inStack.has(curr)) return true;
    if (visited.has(curr)) return false;
    visited.add(curr);
    inStack.add(curr);
    for (const next of adjacency.get(curr) || []) {
      if (hasCycle(next)) return true;
    }
    inStack.delete(curr);
    return false;
  }

  for (const id of nodeIds) {
    if (hasCycle(id)) {
      errors.push('Workflow graph contains a cycle (infinite loop). Workflows must be directed acyclic graphs (DAGs).');
      break;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

// ============================================================================
// SAFE SERVER-SIDE CONDITION EVALUATOR (MODULE 3)
// ============================================================================

function getNestedFieldValue(payload: Record<string, any>, fieldPath: string): any {
  if (!payload || !fieldPath) return undefined;
  const cleanPath = fieldPath.trim();
  if (cleanPath in payload) return payload[cleanPath];
  const parts = cleanPath.split('.');
  let current: any = payload;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (part === '__proto__' || part === 'prototype' || part === 'constructor') {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

export function evaluateSingleRule(rule: ConditionRule, payload: Record<string, any>): boolean {
  const rawLeft = getNestedFieldValue(payload, rule.field);
  const rawRight = rule.value;
  const op = rule.operator;

  switch (op) {
    case 'is_empty':
      return (
        rawLeft === undefined ||
        rawLeft === null ||
        String(rawLeft).trim() === '' ||
        (Array.isArray(rawLeft) && rawLeft.length === 0)
      );
    case 'is_not_empty':
      return !(
        rawLeft === undefined ||
        rawLeft === null ||
        String(rawLeft).trim() === '' ||
        (Array.isArray(rawLeft) && rawLeft.length === 0)
      );
    case 'equals': {
      if (rawLeft === undefined || rawLeft === null) return rawRight === '' || rawRight === null;
      const numL = Number(rawLeft);
      const numR = Number(rawRight);
      if (!Number.isNaN(numL) && !Number.isNaN(numR) && String(rawLeft).trim() !== '' && String(rawRight).trim() !== '') {
        return numL === numR;
      }
      return String(rawLeft).trim().toLowerCase() === String(rawRight ?? '').trim().toLowerCase();
    }
    case 'not_equals':
      return !evaluateSingleRule({ ...rule, operator: 'equals' }, payload);
    case 'greater_than': {
      const numL = Number(rawLeft);
      const numR = Number(rawRight);
      if (Number.isNaN(numL) || Number.isNaN(numR)) return false;
      return numL > numR;
    }
    case 'less_than': {
      const numL = Number(rawLeft);
      const numR = Number(rawRight);
      if (Number.isNaN(numL) || Number.isNaN(numR)) return false;
      return numL < numR;
    }
    case 'contains': {
      if (rawLeft === undefined || rawLeft === null) return false;
      return String(rawLeft).toLowerCase().includes(String(rawRight ?? '').toLowerCase());
    }
    case 'not_contains': {
      if (rawLeft === undefined || rawLeft === null) return true;
      return !String(rawLeft).toLowerCase().includes(String(rawRight ?? '').toLowerCase());
    }
    case 'date_before': {
      const dL = new Date(String(rawLeft)).getTime();
      const dR = rawRight === 'now' ? Date.now() : new Date(String(rawRight)).getTime();
      if (Number.isNaN(dL) || Number.isNaN(dR)) return false;
      return dL < dR;
    }
    case 'date_after': {
      const dL = new Date(String(rawLeft)).getTime();
      const dR = rawRight === 'now' ? Date.now() : new Date(String(rawRight)).getTime();
      if (Number.isNaN(dL) || Number.isNaN(dR)) return false;
      return dL > dR;
    }
    case 'date_equals': {
      const dL = new Date(String(rawLeft)).toISOString().slice(0, 10);
      const dR = (rawRight === 'now' ? new Date() : new Date(String(rawRight))).toISOString().slice(0, 10);
      return dL === dR;
    }
    default:
      return false;
  }
}

export function evaluateConditionNode(
  node: WorkflowNode,
  payload: Record<string, any>
): { passed: boolean; branch: 'true' | 'false'; details: Array<{ rule: ConditionRule; matched: boolean }> } {
  const logic = (node.config?.logic || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
  const rules: ConditionRule[] =
    Array.isArray(node.config?.conditions) && node.config.conditions.length > 0
      ? node.config.conditions
      : node.config?.field
      ? [
          {
            field: node.config.field,
            operator: (node.config.operator as ConditionOperator) || 'equals',
            value: node.config.value,
          },
        ]
      : [];

  if (rules.length === 0) {
    return { passed: true, branch: 'true', details: [] };
  }

  const details = rules.map((rule) => ({
    rule,
    matched: evaluateSingleRule(rule, payload),
  }));

  const passed =
    logic === 'OR'
      ? details.some((d) => d.matched)
      : details.every((d) => d.matched);

  return {
    passed,
    branch: passed ? 'true' : 'false',
    details,
  };
}

// ============================================================================
// TEMPLATE INTERPOLATION HELPER (SAFE PLACEHOLDER REPLACEMENT)
// ============================================================================

export function interpolateTemplate(template: string | undefined, payload: Record<string, any>): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]*)\s*\}\}/g, (_match, key) => {
    const val = getNestedFieldValue(payload, key);
    if (val === undefined || val === null) return '';
    return sanitizeText(String(val), 500);
  });
}

// ============================================================================
// WORKFLOW CRUD, VERSIONING, DUPLICATION & ACTIVATION (MODULE 1)
// ============================================================================

export async function createOrUpdateWorkflow(
  organizationId: number,
  userId: number,
  userEmail: string,
  input: {
    workflowId?: number;
    name: string;
    description?: string;
    triggerEvent?: string;
    actionSummary?: string;
    status?: 'draft' | 'active' | 'paused' | 'archived';
    isActive?: boolean;
    nodes?: WorkflowNode[];
    edges?: WorkflowEdge[];
    scheduleCron?: string | null;
    maxExecutionsPerHour?: number;
    timeoutSeconds?: number;
    retryLimit?: number;
    isTemplate?: boolean;
    templateCategory?: string;
  }
) {
  const cleanName = sanitizeText(input.name || 'Untitled Workflow', 140);
  if (!cleanName) {
    throw new AppSecurityError(400, 'INVALID_WORKFLOW_NAME', 'Workflow name is required.');
  }

  let nodes: WorkflowNode[] = Array.isArray(input.nodes) ? input.nodes : [];
  let edges: WorkflowEdge[] = Array.isArray(input.edges) ? input.edges : [];

  const primaryTrigger =
    nodes.find((n) => n.type === 'trigger')?.config?.triggerEvent ||
    input.triggerEvent ||
    'customer.created';
  const normalizedTrigger = normalizeTriggerKey(primaryTrigger);

  const computedSummary =
    sanitizeText(input.actionSummary || '', 260) ||
    nodes
      .filter((n) => n.type === 'action' || n.type === 'approval')
      .map((n) => n.label)
      .join(' -> ') ||
    'Automated workflow';

  if (nodes.length === 0) {
    const built = buildDefaultGraphFromLegacy(cleanName, normalizedTrigger, computedSummary);
    nodes = built.nodes;
    edges = built.edges;
  }

  const validation = validateWorkflowDefinition(nodes, edges);
  const desiredStatus = input.status || (input.isActive ? 'active' : 'draft');
  const shouldBeActive = desiredStatus === 'active' || Boolean(input.isActive && desiredStatus !== 'paused' && desiredStatus !== 'archived');

  if (shouldBeActive && !validation.valid) {
    throw new AppSecurityError(
      400,
      'INVALID_WORKFLOW_GRAPH',
      `Cannot activate workflow with validation errors: ${validation.errors.join('; ')}`
    );
  }

  return await db.transaction(async (tx) => {
    let wfRecord: typeof automationWorkflows.$inferSelect;

    if (input.workflowId) {
      const [existing] = await tx
        .select()
        .from(automationWorkflows)
        .where(
          and(
            eq(automationWorkflows.id, input.workflowId),
            eq(automationWorkflows.organizationId, organizationId)
          )
        );
      if (!existing) {
        throw new AppSecurityError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found in this organization.');
      }

      const nextVersion = (existing.currentVersion || 1) + 1;
      const [updated] = await tx
        .update(automationWorkflows)
        .set({
          name: cleanName,
          description: sanitizeText(input.description ?? existing.description ?? '', 600),
          triggerEvent: normalizedTrigger,
          actionSummary: computedSummary,
          status: shouldBeActive ? 'active' : desiredStatus,
          isActive: shouldBeActive,
          currentVersion: nextVersion,
          nodesJson: JSON.stringify(nodes),
          edgesJson: JSON.stringify(edges),
          scheduleCron: input.scheduleCron !== undefined ? input.scheduleCron : existing.scheduleCron,
          maxExecutionsPerHour: input.maxExecutionsPerHour ?? existing.maxExecutionsPerHour ?? 100,
          timeoutSeconds: input.timeoutSeconds ?? existing.timeoutSeconds ?? 60,
          retryLimit: input.retryLimit ?? existing.retryLimit ?? 3,
          updatedAt: new Date(),
        })
        .where(eq(automationWorkflows.id, existing.id))
        .returning();
      wfRecord = updated;
    } else {
      const [created] = await tx
        .insert(automationWorkflows)
        .values({
          organizationId,
          name: cleanName,
          description: sanitizeText(input.description || '', 600),
          triggerEvent: normalizedTrigger,
          actionSummary: computedSummary,
          status: shouldBeActive ? 'active' : desiredStatus,
          isActive: shouldBeActive,
          currentVersion: 1,
          nodesJson: JSON.stringify(nodes),
          edgesJson: JSON.stringify(edges),
          scheduleCron: input.scheduleCron || null,
          maxExecutionsPerHour: input.maxExecutionsPerHour ?? 100,
          timeoutSeconds: input.timeoutSeconds ?? 60,
          retryLimit: input.retryLimit ?? 3,
          isTemplate: Boolean(input.isTemplate),
          templateCategory: input.templateCategory || null,
          createdByUserId: userId,
        })
        .returning();
      wfRecord = created;
    }

    // Save immutable version snapshot
    await tx.insert(automationWorkflowVersions).values({
      organizationId,
      workflowId: wfRecord.id,
      versionNumber: wfRecord.currentVersion,
      nodesJson: JSON.stringify(nodes),
      edgesJson: JSON.stringify(edges),
      triggerConfigJson: JSON.stringify({
        triggerEvent: normalizedTrigger,
        scheduleCron: wfRecord.scheduleCron,
      }),
      createdByEmail: userEmail,
    });

    // Synchronize trigger registrations
    await tx
      .delete(automationTriggers)
      .where(
        and(
          eq(automationTriggers.organizationId, organizationId),
          eq(automationTriggers.workflowId, wfRecord.id)
        )
      );

    const [orgTzRow] = await tx
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const orgTimezone = orgTzRow?.timezone ?? null;

    const triggerNodes = nodes.filter((n) => n.type === 'trigger');
    for (const tNode of triggerNodes) {
      const evKey = normalizeTriggerKey(tNode.config?.triggerEvent || normalizedTrigger);
      const isSchedule = evKey.startsWith('schedule.') || tNode.config?.triggerType === 'schedule';
      const resolvedScheduleType =
        tNode.config?.scheduleType || (isSchedule ? evKey.replace('schedule.', '') : null);
      const resolvedCron = tNode.config?.scheduleCron || wfRecord.scheduleCron || null;
      const scheduleCalc = isSchedule
        ? computeInitialScheduleNextRunAt({
            scheduleType: resolvedScheduleType,
            eventType: evKey,
            cronExpression: resolvedCron,
            configJson: tNode.config || {},
            organizationTimezone: orgTimezone,
            isActive: wfRecord.isActive,
          })
        : { valid: true, nextRunAt: null };

      await tx.insert(automationTriggers).values({
        organizationId,
        workflowId: wfRecord.id,
        triggerType: isSchedule ? 'schedule' : 'event',
        eventType: evKey,
        scheduleType: resolvedScheduleType,
        cronExpression: resolvedCron,
        nextRunAt: isSchedule && wfRecord.isActive && scheduleCalc.valid ? scheduleCalc.nextRunAt : null,
        configJson: JSON.stringify(tNode.config || {}),
        isActive: isSchedule ? Boolean(wfRecord.isActive && scheduleCalc.valid && scheduleCalc.nextRunAt) : wfRecord.isActive,
      });
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId: userId,
      actorEmail: userEmail,
      action: input.workflowId ? 'automation.workflow.updated' : 'automation.workflow.created',
      entityType: 'automation_workflow',
      entityId: String(wfRecord.id),
      metadataJson: JSON.stringify({
        name: wfRecord.name,
        version: wfRecord.currentVersion,
        status: wfRecord.status,
        isActive: wfRecord.isActive,
      }),
    });

    return {
      workflow: formatWorkflowRecord(wfRecord),
      validation,
    };
  });
}

export async function duplicateWorkflow(
  organizationId: number,
  userId: number,
  userEmail: string,
  workflowId: number
) {
  const [existing] = await db
    .select()
    .from(automationWorkflows)
    .where(
      and(
        eq(automationWorkflows.id, workflowId),
        eq(automationWorkflows.organizationId, organizationId)
      )
    );
  if (!existing) {
    throw new AppSecurityError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found in this organization.');
  }

  let nodes: WorkflowNode[] = [];
  let edges: WorkflowEdge[] = [];
  try {
    nodes = JSON.parse(existing.nodesJson || '[]');
    edges = JSON.parse(existing.edgesJson || '[]');
  } catch {
    nodes = [];
    edges = [];
  }

  return await createOrUpdateWorkflow(organizationId, userId, userEmail, {
    name: `${existing.name} (Copy)`,
    description: existing.description || '',
    triggerEvent: existing.triggerEvent,
    actionSummary: existing.actionSummary,
    status: 'draft',
    isActive: false,
    nodes,
    edges,
    scheduleCron: existing.scheduleCron,
    maxExecutionsPerHour: existing.maxExecutionsPerHour,
    timeoutSeconds: existing.timeoutSeconds,
    retryLimit: existing.retryLimit,
  });
}

export async function setWorkflowLifecycleStatus(
  organizationId: number,
  userId: number,
  userEmail: string,
  workflowId: number,
  status: 'draft' | 'active' | 'paused' | 'archived'
) {
  const [existing] = await db
    .select()
    .from(automationWorkflows)
    .where(
      and(
        eq(automationWorkflows.id, workflowId),
        eq(automationWorkflows.organizationId, organizationId)
      )
    );
  if (!existing) {
    throw new AppSecurityError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found in this organization.');
  }

  let nodes: WorkflowNode[] = [];
  let edges: WorkflowEdge[] = [];
  try {
    nodes = JSON.parse(existing.nodesJson || '[]');
    edges = JSON.parse(existing.edgesJson || '[]');
  } catch {
    nodes = [];
    edges = [];
  }

  if (nodes.length === 0) {
    const built = buildDefaultGraphFromLegacy(existing.name, existing.triggerEvent, existing.actionSummary);
    nodes = built.nodes;
    edges = built.edges;
  }

  if (status === 'active') {
    const validation = validateWorkflowDefinition(nodes, edges);
    if (!validation.valid) {
      throw new AppSecurityError(
        400,
        'INVALID_WORKFLOW_GRAPH',
        `Workflow validation failed: ${validation.errors.join('; ')}`
      );
    }
  }

  const isActive = status === 'active';
  const [updated] = await db
    .update(automationWorkflows)
    .set({
      status,
      isActive,
      nodesJson: JSON.stringify(nodes),
      edgesJson: JSON.stringify(edges),
      updatedAt: new Date(),
    })
    .where(eq(automationWorkflows.id, existing.id))
    .returning();

  const [orgTzRow] = await db
    .select({ timezone: organizations.timezone })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  const orgTimezone = orgTzRow?.timezone ?? null;

  const workflowTriggers = await db
    .select()
    .from(automationTriggers)
    .where(
      and(
        eq(automationTriggers.organizationId, organizationId),
        eq(automationTriggers.workflowId, existing.id)
      )
    );

  for (const trig of workflowTriggers) {
    if (trig.triggerType === 'schedule') {
      if (!isActive) {
        await db
          .update(automationTriggers)
          .set({ isActive: false, nextRunAt: null })
          .where(eq(automationTriggers.id, trig.id));
      } else {
        const calc = computeInitialScheduleNextRunAt({
          scheduleType: trig.scheduleType,
          eventType: trig.eventType,
          cronExpression: trig.cronExpression,
          configJson: trig.configJson,
          organizationTimezone: orgTimezone,
          isActive: true,
          lastTriggeredAt: trig.lastTriggeredAt,
          existingNextRunAt: trig.nextRunAt,
        });
        await db
          .update(automationTriggers)
          .set({
            isActive: Boolean(calc.valid && calc.nextRunAt),
            nextRunAt: calc.valid ? calc.nextRunAt : null,
          })
          .where(eq(automationTriggers.id, trig.id));
      }
    } else {
      await db
        .update(automationTriggers)
        .set({ isActive })
        .where(eq(automationTriggers.id, trig.id));
    }
  }

  await db.insert(auditLogs).values({
    organizationId,
    actorUserId: userId,
    actorEmail: userEmail,
    action: `automation.workflow.${status}`,
    entityType: 'automation_workflow',
    entityId: String(existing.id),
    metadataJson: JSON.stringify({ status, isActive }),
  });

  return formatWorkflowRecord(updated);
}

export async function createWorkflowFromTemplate(
  organizationId: number,
  userId: number,
  userEmail: string,
  templateKey: string
) {
  const template = PREBUILT_WORKFLOW_TEMPLATES.find((t) => t.key === templateKey);
  if (!template) {
    throw new AppSecurityError(404, 'TEMPLATE_NOT_FOUND', `Workflow template '${templateKey}' not found.`);
  }

  // Templates are ALWAYS created as disabled drafts until the user reviews & activates them
  return await createOrUpdateWorkflow(organizationId, userId, userEmail, {
    name: template.name,
    description: template.description,
    triggerEvent: template.triggerEvent,
    actionSummary: template.actionSummary,
    status: 'draft',
    isActive: false,
    nodes: template.nodes,
    edges: template.edges,
    templateCategory: template.category,
  });
}

export function formatWorkflowRecord(row: typeof automationWorkflows.$inferSelect) {
  let nodes: WorkflowNode[] = [];
  let edges: WorkflowEdge[] = [];
  try {
    nodes = JSON.parse(row.nodesJson || '[]');
    edges = JSON.parse(row.edgesJson || '[]');
  } catch {
    nodes = [];
    edges = [];
  }
  if (nodes.length === 0) {
    const fallback = buildDefaultGraphFromLegacy(row.name, row.triggerEvent, row.actionSummary);
    nodes = fallback.nodes;
    edges = fallback.edges;
  }
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    description: row.description || '',
    trigger: row.triggerEvent,
    triggerEvent: row.triggerEvent,
    actionSummary: row.actionSummary,
    status: (row.status || (row.isActive ? 'active' : 'draft')) as 'draft' | 'active' | 'paused' | 'archived',
    isActive: row.isActive,
    currentVersion: row.currentVersion || 1,
    nodes,
    edges,
    scheduleCron: row.scheduleCron || null,
    maxExecutionsPerHour: row.maxExecutionsPerHour || 100,
    timeoutSeconds: row.timeoutSeconds || 60,
    retryLimit: row.retryLimit || 3,
    isTemplate: row.isTemplate || false,
    templateCategory: row.templateCategory || null,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : new Date().toISOString(),
  };
}

// ============================================================================
// CONTROLLED ACTION EXECUTOR (MODULE 4)
// ============================================================================

export async function resolveDefaultUserForOrg(
  organizationId: number
): Promise<{ userId: number; email: string } | null> {
  const [member] = await db
    .select({
      userId: organizationMemberships.userId,
      email: users.email,
    })
    .from(organizationMemberships)
    .innerJoin(users, eq(organizationMemberships.userId, users.id))
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.status, 'active'),
        eq(users.isSuspended, false)
      )
    )
    .orderBy(asc(organizationMemberships.id))
    .limit(1);

  return member ?? null;
}

async function resolveTenantRecipientUserId(
  organizationId: number,
  preferredUserId?: unknown
): Promise<number | null> {
  const candidateId = Number(preferredUserId);
  if (Number.isSafeInteger(candidateId) && candidateId > 0) {
    const [preferred] = await db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, candidateId),
          eq(organizationMemberships.status, 'active'),
          eq(users.isSuspended, false)
        )
      )
      .limit(1);

    if (preferred) {
      return preferred.userId;
    }
  }

  const defaultMember = await resolveDefaultUserForOrg(organizationId);
  return defaultMember ? defaultMember.userId : null;
}

async function findAuthoritativeStepApproval(
  organizationId: number,
  executionId: number,
  workflowId: number,
  stepNodeId: string,
  expectedApprovalId?: number
): Promise<typeof automationApprovals.$inferSelect | null> {
  const conditions = [
    eq(automationApprovals.organizationId, organizationId),
    eq(automationApprovals.executionId, executionId),
    eq(automationApprovals.workflowId, workflowId),
    eq(automationApprovals.stepNodeId, stepNodeId),
  ];
  if (expectedApprovalId !== undefined) {
    conditions.push(eq(automationApprovals.id, expectedApprovalId));
  }

  const rows = await db
    .select()
    .from(automationApprovals)
    .where(and(...conditions))
    .orderBy(desc(automationApprovals.decidedAt), desc(automationApprovals.id))
    .limit(5);

  return (
    rows.find((r) => r.status === 'approved') ||
    rows.find((r) => r.status === 'pending') ||
    rows[0] ||
    null
  );
}

export async function executeControlledAction(
  organizationId: number,
  executionId: number,
  workflowId: number,
  node: WorkflowNode,
  payload: Record<string, any>,
  options?: { dryRun?: boolean; approvedByUserId?: number; approvalId?: number; emailFetch?: typeof fetch }
): Promise<{
  status: 'completed' | 'waiting_approval';
  output: Record<string, any>;
}> {
  const actionType = node.config?.actionType || 'create_notification';
  const isApprovalNode = node.type === 'approval';
  const requiresApproval =
    isApprovalNode ||
    Boolean(node.config?.requiresApproval) ||
    SENSITIVE_ACTION_KEYS.has(actionType);

  // Authoritative DB check for approval-gated steps (never rely solely on in-memory options)
  if (requiresApproval) {
    const summaryText =
      interpolateTemplate(
        node.config?.approvalInstructions || node.config?.messageTemplate || node.label,
        payload
      ) || `Approval required for ${node.label}`;

    if (options?.dryRun) {
      if (!options.approvedByUserId) {
        return {
          status: 'waiting_approval',
          output: {
            approvalRequired: true,
            actionType: isApprovalNode ? 'workflow_approval_gate' : actionType,
            summary: summaryText,
          },
        };
      }
    } else {
      const existingApproval = await findAuthoritativeStepApproval(
        organizationId,
        executionId,
        workflowId,
        node.id,
        options?.approvalId
      );

      if (existingApproval?.status === 'rejected') {
        throw new AppSecurityError(
          409,
          'APPROVAL_REJECTED',
          `Approval for step '${node.label}' was rejected.`
        );
      }

      if (existingApproval?.status === 'approved') {
        if (isApprovalNode && !node.config?.actionType) {
          return {
            status: 'completed',
            output: {
              actionType: 'workflow_approval_gate',
              approvalId: existingApproval.id,
              approvedByUserId: existingApproval.decidedByUserId,
              approvedByEmail: existingApproval.decidedByEmail,
              approved: true,
            },
          };
        }
        // Sensitive action node is authoritatively approved in DB; continue to action execution below.
      } else {
        if (existingApproval?.status === 'pending') {
          return {
            status: 'waiting_approval',
            output: {
              approvalId: existingApproval.id,
              actionType: existingApproval.actionType,
              summary: existingApproval.actionSummary,
              alreadyPending: true,
            },
          };
        }

        const [approval] = await db
          .insert(automationApprovals)
          .values({
            organizationId,
            executionId,
            workflowId,
            stepNodeId: node.id,
            actionType: isApprovalNode ? 'workflow_approval_gate' : actionType,
            actionSummary: summaryText,
            payloadJson: JSON.stringify({
              nodeConfig: node.config,
              triggerPayload: payload,
            }),
            status: 'pending',
            requestedByEmail: 'automation@nexora.ai',
          })
          .returning();

        return {
          status: 'waiting_approval',
          output: {
            approvalId: approval.id,
            actionType: approval.actionType,
            summary: summaryText,
          },
        };
      }
    }
  }

  // Test hook for controlled retry / timeout / dead-letter verification
  if (node.config?.SimulateFailure) {
    throw new Error(`Controlled action failure triggered on node '${node.label}'`);
  }

  if (options?.dryRun) {
    return {
      status: 'completed',
      output: {
        dryRun: true,
        actionType,
        renderedMessage: interpolateTemplate(node.config?.messageTemplate || node.label, payload),
      },
    };
  }

  const messageText =
    interpolateTemplate(node.config?.messageTemplate, payload) ||
    `Automated action '${node.label}' executed for ${payload.name || payload.invoiceNumber || payload.orderNumber || 'record'}.`;

  switch (actionType) {
    case 'create_notification':
    case 'notify_assigned_employee':
    case 'notify_inventory_manager':
    case 'notify_finance_team':
    case 'send_deadline_reminder':
    case 'notify_manager_leave_approval': {
      const targetUserId = await resolveTenantRecipientUserId(
        organizationId,
        node.config?.assigneeId ?? payload.userId
      );
      if (targetUserId === null) {
        throw new AppSecurityError(
          409,
          'NO_ACTIVE_ORG_MEMBER',
          `Cannot execute '${actionType}': organization has no active member to receive notifications.`
        );
      }
      const notif = await sendSystemNotificationWorkflow(
        organizationId,
        targetUserId,
        sanitizeText(node.label || 'Automation Alert', 120),
        sanitizeText(messageText, 500),
        'automation'
      );
      return {
        status: 'completed',
        output: {
          actionType,
          notificationId: notif?.id || null,
          recipientUserId: targetUserId,
          message: messageText,
        },
      };
    }

    case 'send_email': {
      let subject =
        interpolateTemplate(node.config?.subject, payload) ||
        sanitizeText(node.label || 'Automated Notification', 150);
      let renderedBodyHtml: string | undefined;

      if (node.config?.templateName) {
        const [matchedTemplate] = await db
          .select()
          .from(emailTemplates)
          .where(
            and(
              eq(emailTemplates.organizationId, organizationId),
              eq(emailTemplates.name, node.config.templateName)
            )
          );
        if (!matchedTemplate) {
          throw new AppSecurityError(404, 'EMAIL_TEMPLATE_NOT_FOUND', 'The selected email template was not found in this workspace.');
        }
        const safeRendered = interpolateSafeEmailTemplate({
          subject: matchedTemplate.subject,
          bodyHtml: matchedTemplate.bodyHtml,
          variables: payload,
          fallbackToSamples: false,
        });
        if (!node.config?.subject && safeRendered.subject) subject = safeRendered.subject;
        renderedBodyHtml = safeRendered.html;
      }

      const rawCustomerId = payload.customerId || (payload.entityType === 'customer' ? Number(payload.id) : null);
      let customer: typeof customers.$inferSelect | undefined;
      if (rawCustomerId !== null && rawCustomerId !== undefined && rawCustomerId !== '') {
        const customerId = Number(rawCustomerId);
        if (!Number.isSafeInteger(customerId) || customerId <= 0) {
          throw new AppSecurityError(400, 'INVALID_EMAIL_CUSTOMER', 'A valid customer ID is required.');
        }
        const [matchedCustomer] = await db
          .select()
          .from(customers)
          .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
        if (!matchedCustomer) {
          throw new AppSecurityError(404, 'EMAIL_CUSTOMER_NOT_FOUND', 'The customer was not found in this workspace.');
        }
        customer = matchedCustomer;
      }

      const recipientEmail = typeof payload.email === 'string' ? payload.email.trim() : customer?.email?.trim();
      if (!recipientEmail) {
        throw new AppSecurityError(400, 'EMAIL_RECIPIENT_REQUIRED', 'A valid recipient email or workspace customer ID is required.');
      }

      const escapedMessage = messageText
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/\n/g, '<br>');
      const html = renderedBodyHtml ?? `<p>${escapedMessage}</p>`;
      const delivery = await sendEmailWithResend(
        {
          to: recipientEmail,
          subject,
          html,
          text: messageText,
          idempotencyKey: `nexora-email-${organizationId}-${executionId}-${sanitizeText(node.id, 80)}`,
        },
        options?.emailFetch
      );

      if (customer) {
        await db.insert(auditLogs).values({
          organizationId,
          actorEmail: 'automation@nexora.ai',
          action: 'EMAIL_SENT',
          entityType: 'customer',
          entityId: String(customer.id),
          metadataJson: JSON.stringify({
            subject,
            provider: delivery.provider,
            providerMessageId: delivery.messageId,
          }),
        });
      }

      return {
        status: 'completed',
        output: {
          actionType: 'send_email',
          subject,
          provider: delivery.provider,
          providerMessageId: delivery.messageId,
          recipientEmail,
        },
      };
    }

    case 'send_whatsapp_message':
    case 'send_whatsapp_template': {
      // Check if an approved template is requested
      if (actionType === 'send_whatsapp_template' && node.config?.templateName) {
        const [account] = await db
          .select()
          .from(whatsappAccounts)
          .where(eq(whatsappAccounts.organizationId, organizationId));

        if (account) {
          const [tpl] = await db
            .select()
            .from(whatsappTemplates)
            .where(
              and(
                eq(whatsappTemplates.whatsappAccountId, account.id),
                eq(whatsappTemplates.templateName, node.config.templateName)
              )
            );
          if (tpl && tpl.status !== 'approved') {
            throw new Error(`WhatsApp template '${node.config.templateName}' is not approved.`);
          }
        }
      }

      const conversationId = Number(payload.conversationId || 0);
      if (conversationId > 0) {
        try {
          const msg = await sendWhatsAppMessageWorkflow(organizationId, conversationId, messageText);
          return {
            status: 'completed',
            output: {
              actionType,
              conversationId,
              messageId: msg.id,
              content: messageText,
            },
          };
        } catch (err) {
          const isUnconfiguredSandbox =
            err instanceof AppSecurityError &&
            err.code === 'WHATSAPP_NOT_CONFIGURED' &&
            process.env.WHATSAPP_LIVE_API !== 'true';
          if (!isUnconfiguredSandbox) {
            throw err;
          }
          // Intentional sandbox fallback only when WhatsApp Cloud API is not configured for this workspace
        }
      }

      const customerId = Number(payload.customerId || (payload.entityType === 'customer' ? payload.id : 0)) || null;
      const leadId = Number(payload.leadId || (payload.entityType === 'lead' ? payload.id : 0)) || null;

      let [conv] = await db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            eq(conversations.channel, 'whatsapp')
          )
        )
        .limit(1);

      if (!conv) {
        [conv] = await db
          .insert(conversations)
          .values({
            organizationId,
            customerId,
            leadId,
            channel: 'whatsapp',
            status: 'open',
          })
          .returning();
      }

      const [recordedMsg] = await db
        .insert(conversationMessages)
        .values({
          conversationId: conv.id,
          senderRole: 'system',
          content: messageText,
          messageType: actionType === 'send_whatsapp_template' ? 'template' : 'text',
          metadataJson: JSON.stringify({ automated: true, workflowId, executionId }),
        })
        .returning();

      return {
        status: 'completed',
        output: {
          actionType,
          conversationId: conv.id,
          messageId: recordedMsg.id,
          content: messageText,
        },
      };
    }

    case 'create_task':
    case 'create_onboarding_tasks': {
      const taskTitle =
        interpolateTemplate(node.config?.taskTitle, payload) ||
        sanitizeText(node.label || 'Automated Task', 160);
      const priority = node.config?.taskPriority || 'High';

      const [createdTask] = await db
        .insert(tasks)
        .values({
          organizationId,
          title: taskTitle,
          description: messageText,
          assigneeName: payload.assigneeName || payload.name || 'Operations Team',
          priority,
          status: 'Todo',
          dueDate: new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10),
        })
        .returning();

      return {
        status: 'completed',
        output: {
          actionType,
          taskId: createdTask.id,
          title: createdTask.title,
          priority: createdTask.priority,
        },
      };
    }

    case 'assign_lead': {
      const leadId = Number(payload.leadId || payload.id || 0);
      const assigneeName = sanitizeText(
        node.config?.targetRole || payload.assignedTo || 'Senior Account Executive',
        100
      );

      if (leadId > 0) {
        const [leadRow] = await db
          .select()
          .from(leads)
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
        if (leadRow) {
          await db
            .update(leads)
            .set({
              assignedToName: assigneeName,
              assignedEmployeeId: node.config?.assigneeId ? Number(node.config.assigneeId) : leadRow.assignedEmployeeId,
            })
            .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));

          await db.insert(auditLogs).values({
            organizationId,
            actorEmail: 'automation@nexora.ai',
            action: 'LEAD_ASSIGNED',
            entityType: 'lead',
            entityId: String(leadId),
            metadataJson: JSON.stringify({ assigneeName }),
          });
        }
      }

      return {
        status: 'completed',
        output: {
          actionType: 'assign_lead',
          leadId,
          assignedTo: assigneeName,
        },
      };
    }

    case 'update_lead_stage': {
      const allowedStages = ['New', 'Contacted', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'];
      const targetStage = allowedStages.includes(node.config?.leadStage || '')
        ? (node.config!.leadStage as string)
        : 'Qualified';
      const leadId = Number(payload.leadId || payload.id || 0);

      if (leadId > 0) {
        const [leadRow] = await db
          .select()
          .from(leads)
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
        if (leadRow) {
          await db
            .update(leads)
            .set({ stage: targetStage.toLowerCase() })
            .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));

          await db.insert(auditLogs).values({
            organizationId,
            actorEmail: 'automation@nexora.ai',
            action: 'LEAD_STAGE_CHANGED',
            entityType: 'lead',
            entityId: String(leadId),
            metadataJson: JSON.stringify({ newStage: targetStage }),
          });
        }
      }

      return {
        status: 'completed',
        output: {
          actionType: 'update_lead_stage',
          leadId,
          newStage: targetStage,
        },
      };
    }

    case 'create_followup_reminder': {
      const nextDate = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
      const leadId = Number(payload.leadId || (payload.entityType === 'lead' ? payload.id : 0));
      const customerId = Number(payload.customerId || (payload.entityType === 'customer' ? payload.id : 0));

      if (leadId > 0) {
        await db
          .update(leads)
          .set({ followUpDate: nextDate })
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)));
      }
      if (customerId > 0) {
        await db
          .update(customers)
          .set({ followUpDate: nextDate })
          .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
      }

      const recipientUserId = await resolveTenantRecipientUserId(
        organizationId,
        node.config?.assigneeId ?? payload.userId
      );
      if (recipientUserId !== null) {
        await sendSystemNotificationWorkflow(
          organizationId,
          recipientUserId,
          'Follow-Up Reminder Scheduled',
          messageText,
          'automation'
        );
      } else {
        await db.insert(automationExecutionLogs).values({
          organizationId,
          executionId,
          stepNodeId: node.id,
          level: 'warn',
          message: 'Follow-up notification skipped: organization has no active member.',
          metadataJson: JSON.stringify({ code: 'NO_ACTIVE_ORG_MEMBER', actionType }),
        });
      }

      return {
        status: 'completed',
        output: {
          actionType: 'create_followup_reminder',
          nextFollowUpDate: nextDate,
          recipientUserId,
          ...(recipientUserId === null ? { notificationSkipped: true, notificationError: 'NO_ACTIVE_ORG_MEMBER' } : {}),
          message: messageText,
        },
      };
    }

    case 'add_customer_note': {
      const customerId = Number(payload.customerId || payload.id || 0);
      const noteText =
        interpolateTemplate(node.config?.noteText || node.config?.messageTemplate, payload) ||
        messageText;

      if (customerId > 0) {
        const [cust] = await db
          .select()
          .from(customers)
          .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
        if (!cust) {
          throw new AppSecurityError(403, 'CROSS_TENANT_CUSTOMER_ACCESS', 'Customer does not belong to this organization.');
        }

        const combinedNotes = [cust.notes, `[Automation] ${noteText}`].filter(Boolean).join('\n');
        await db
          .update(customers)
          .set({ notes: combinedNotes })
          .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));

        await db.insert(auditLogs).values({
          organizationId,
          actorEmail: 'automation@nexora.ai',
          action: 'CUSTOMER_NOTE_ADDED',
          entityType: 'customer',
          entityId: String(customerId),
          metadataJson: JSON.stringify({ note: noteText }),
        });
      }

      return {
        status: 'completed',
        output: {
          actionType: 'add_customer_note',
          customerId,
          note: noteText,
        },
      };
    }

    case 'create_low_stock_alert':
    case 'create_purchase_recommendation': {
      const isPurchaseRec = actionType === 'create_purchase_recommendation';
      const [insight] = await db
        .insert(businessInsights)
        .values({
          organizationId,
          type: 'inventory',
          title: isPurchaseRec
            ? `Purchase Recommendation: ${payload.productName || payload.name || 'Inventory Item'}`
            : `Low Stock Alert: ${payload.productName || payload.name || 'Inventory Item'}`,
          description: messageText,
          severity: 'high',
          status: 'active',
          suggestedAction: isPurchaseRec
            ? 'Create supplier purchase order for restock quantity.'
            : 'Review warehouse stock levels and initiate replenishment.',
        })
        .returning();

      const recipientUserId = await resolveTenantRecipientUserId(
        organizationId,
        node.config?.assigneeId ?? payload.userId
      );
      if (recipientUserId !== null) {
        await sendSystemNotificationWorkflow(
          organizationId,
          recipientUserId,
          insight.title,
          messageText,
          'automation'
        );
      } else {
        await db.insert(automationExecutionLogs).values({
          organizationId,
          executionId,
          stepNodeId: node.id,
          level: 'warn',
          message: 'Inventory alert notification skipped: organization has no active member.',
          metadataJson: JSON.stringify({ code: 'NO_ACTIVE_ORG_MEMBER', actionType }),
        });
      }

      return {
        status: 'completed',
        output: {
          actionType,
          insightId: insight.id,
          title: insight.title,
          recipientUserId,
          ...(recipientUserId === null ? { notificationSkipped: true, notificationError: 'NO_ACTIVE_ORG_MEMBER' } : {}),
        },
      };
    }

    case 'create_payment_reminder': {
      const recipientUserId = await resolveTenantRecipientUserId(
        organizationId,
        node.config?.assigneeId ?? payload.userId
      );
      if (recipientUserId === null) {
        throw new AppSecurityError(
          409,
          'NO_ACTIVE_ORG_MEMBER',
          'Cannot create payment reminder notification: organization has no active member.'
        );
      }
      await sendSystemNotificationWorkflow(
        organizationId,
        recipientUserId,
        `Payment Reminder: ${payload.invoiceNumber || 'Invoice'}`,
        messageText,
        'automation'
      );

      return {
        status: 'completed',
        output: {
          actionType: 'create_payment_reminder',
          invoiceNumber: payload.invoiceNumber || null,
          recipientUserId,
          message: messageText,
        },
      };
    }

    default: {
      const recipientUserId = await resolveTenantRecipientUserId(
        organizationId,
        node.config?.assigneeId ?? payload.userId
      );
      if (recipientUserId === null) {
        throw new AppSecurityError(
          409,
          'NO_ACTIVE_ORG_MEMBER',
          `Cannot execute '${actionType}': organization has no active member to receive notifications.`
        );
      }
      await sendSystemNotificationWorkflow(
        organizationId,
        recipientUserId,
        sanitizeText(node.label || 'Workflow Action', 120),
        messageText,
        'automation'
      );
      return {
        status: 'completed',
        output: {
          actionType,
          recipientUserId,
          message: messageText,
        },
      };
    }
  }
}

// ============================================================================
// CENTRALIZED EVENT PUBLISHING & TRIGGER ENGINE (MODULE 2)
// ============================================================================

const FORBIDDEN_EVENT_PAYLOAD_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'organizationId',
  'organization_id',
  'orgId',
  'password',
  'passwordHash',
  'password_hash',
  'token',
  'accessToken',
  'access_token',
  'refreshToken',
  'refresh_token',
  'secret',
  'apiKey',
  'api_key',
  'privateKey',
  'private_key',
  'providerSignature',
  'provider_signature',
  'razorpaySignature',
  'razorpay_signature',
  'razorpayKeySecret',
  'webhookSecret',
  'webhook_secret',
  'signature',
  'rawBody',
  'cardNumber',
  'card_number',
  'cvv',
  'bankAccount',
  'bank_account',
  'bankAccountNumber',
  'bank_account_number',
  'ifsc',
  'iban',
  'routingNumber',
  'routing_number',
  'salary',
  'compensation',
  'payroll',
  'ssn',
  'aadhaar',
  'taxId',
  'tax_id',
  'governmentId',
  'government_id',
  'passportNumber',
  'passport_number',
  'emergencyContact',
  'emergencyContactJson',
  'emergency_contact',
  'emergency_contact_json',
  'documentsJson',
  'documents_json',
  'location',
  'checkInLoc',
  'checkOutLoc',
  'check_in_loc',
  'check_out_loc',
  'gps',
  'latitude',
  'longitude',
  'lat',
  'lng',
  'biometric',
  'biometricData',
  'fingerprint',
  'faceData',
  'deviceId',
  'device_id',
  'deviceFingerprint',
  'ip',
  'ipAddress',
  'ip_address',
  'userAgent',
  'user_agent',
  'sessionId',
  'session_id',
  'cookie',
  'clientTaxId',
  'gstin',
  'pan',
  'recipients',
  'recipientList',
  'recipient_list',
  'contacts',
  'audience',
  'audienceList',
  'audience_list',
  'emails',
  'phones',
  'phoneNumbers',
  'phone_numbers',
  'messageBody',
  'message_body',
  'messageContent',
  'message_content',
  'whatsappMessage',
  'whatsapp_message',
  'metadataJson',
  'metadata_json',
  'phone',
  'senderPhone',
  'sender_phone',
  'from',
  'waId',
  'wa_id',
  'displayPhoneNumber',
  'display_phone_number',
  'phoneNumberId',
  'phone_number_id',
  'messageText',
  'message_text',
  'content',
  'body',
  'text',
  'conversationContent',
  'conversation_content',
  'mediaUrl',
  'media_url',
  'mediaId',
  'media_id',
  'mediaContent',
  'media_content',
  'attachment',
  'attachments',
  'fileUrl',
  'file_url',
  'mimeType',
  'mime_type',
  'caption',
  'rawWebhookPayload',
  'raw_webhook_payload',
  'webhookPayload',
  'webhook_payload',
  'entry',
  'changes',
  'xHubSignature256',
  'x_hub_signature_256',
  'hubSignature',
  'webhookVerificationToken',
  'webhook_verification_token',
  'accessTokenEncrypted',
  'access_token_encrypted',
]);

function sanitizeBusinessEventPayload(rawPayload: unknown): Record<string, any> | null {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    return null;
  }
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawPayload as Record<string, unknown>)) {
    if (FORBIDDEN_EVENT_PAYLOAD_KEYS.has(k) || k.startsWith('_')) {
      continue;
    }
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
      continue;
    }
    if (typeof v === 'string') {
      clean[k] = sanitizeText(v, 500);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      clean[k] = v;
    } else if (v instanceof Date) {
      clean[k] = Number.isFinite(v.getTime()) ? v.toISOString() : null;
    } else if (Array.isArray(v)) {
      clean[k] = v.slice(0, 25).map((item) =>
        typeof item === 'string'
          ? sanitizeText(item, 200)
          : typeof item === 'number' || typeof item === 'boolean' || item === null
            ? item
            : String(item)
      );
    }
  }
  return clean;
}

export async function publishBusinessEvent(params: {
  organizationId: number;
  eventType: string;
  sourceId?: string | number;
  payload: Record<string, any>;
  recursionDepth?: number;
  idempotencySalt?: string;
  executeImmediately?: boolean;
  tx?: any;
}) {
  const {
    organizationId,
    eventType,
    sourceId,
    payload,
    recursionDepth = 0,
    idempotencySalt = '',
    tx,
  } = params;

  const dbClient: typeof db = tx ?? db;
  // Never execute workflow graphs inline inside an open business transaction
  const executeImmediately = tx ? false : (params.executeImmediately ?? true);

  if (!Number.isSafeInteger(organizationId) || organizationId <= 0) {
    return {
      triggeredCount: 0,
      skippedReason: 'INVALID_ORGANIZATION',
      executionIds: [] as number[],
    };
  }

  // Safeguard 1: Loop & Recursion Prevention
  if (recursionDepth >= MAX_AUTOMATION_RECURSION_DEPTH) {
    return {
      triggeredCount: 0,
      skippedReason: 'MAX_RECURSION_DEPTH_EXCEEDED',
      executionIds: [] as number[],
    };
  }

  const rawEventType = typeof eventType === 'string' ? eventType.trim() : '';
  if (!rawEventType || rawEventType.length > 120) {
    return {
      triggeredCount: 0,
      skippedReason: 'INVALID_EVENT_TYPE',
      executionIds: [] as number[],
    };
  }

  const normalizedEvent = normalizeTriggerKey(rawEventType);
  if (!normalizedEvent || normalizedEvent.length > 120) {
    return {
      triggeredCount: 0,
      skippedReason: 'INVALID_EVENT_TYPE',
      executionIds: [] as number[],
    };
  }

  if (
    rawEventType.toLowerCase() === 'schedule.relative_delay' ||
    normalizedEvent === 'schedule.relative_delay'
  ) {
    return {
      triggeredCount: 0,
      skippedReason: 'UNSUPPORTED_TRIGGER_TYPE',
      executionIds: [] as number[],
    };
  }

  const sanitizedPayload = sanitizeBusinessEventPayload(payload);
  if (!sanitizedPayload) {
    return {
      triggeredCount: 0,
      skippedReason: 'INVALID_EVENT_PAYLOAD',
      executionIds: [] as number[],
    };
  }

  // Safeguard 1b: Organization must exist and not be suspended
  const [orgRow] = await dbClient
    .select({ id: organizations.id, isSuspended: organizations.isSuspended })
    .from(organizations)
    .where(eq(organizations.id, organizationId));

  if (!orgRow || orgRow.isSuspended) {
    return {
      triggeredCount: 0,
      skippedReason: 'ORGANIZATION_SUSPENDED_OR_MISSING',
      executionIds: [] as number[],
    };
  }

  // Find all active workflows in this organization matching the trigger event
  const allActiveWorkflows = await dbClient
    .select()
    .from(automationWorkflows)
    .where(
      and(
        eq(automationWorkflows.organizationId, organizationId),
        eq(automationWorkflows.isActive, true)
      )
    );

  const wfIds = allActiveWorkflows.map((wf) => wf.id);
  const triggerRows =
    wfIds.length > 0
      ? await dbClient
          .select()
          .from(automationTriggers)
          .where(
            and(
              eq(automationTriggers.organizationId, organizationId),
              inArray(automationTriggers.workflowId, wfIds)
            )
          )
      : [];

  const triggersByWorkflow = new Map<number, Array<typeof automationTriggers.$inferSelect>>();
  for (const t of triggerRows) {
    const list = triggersByWorkflow.get(t.workflowId) || [];
    list.push(t);
    triggersByWorkflow.set(t.workflowId, list);
  }

  const matchingWorkflows = allActiveWorkflows.filter((wf) => {
    if (wf.organizationId !== organizationId) return false;
    if (wf.status !== 'active' || !wf.isActive) return false;

    const registeredTriggers = triggersByWorkflow.get(wf.id);
    if (registeredTriggers && registeredTriggers.length > 0) {
      return registeredTriggers.some(
        (trig) =>
          trig.organizationId === organizationId &&
          trig.workflowId === wf.id &&
          trig.isActive === true &&
          trig.triggerType === 'event' &&
          normalizeTriggerKey(trig.eventType) === normalizedEvent
      );
    }

    if (normalizeTriggerKey(wf.triggerEvent) === normalizedEvent) return true;
    try {
      const nodes: WorkflowNode[] = JSON.parse(wf.nodesJson || '[]');
      return nodes.some(
        (n) =>
          n.type === 'trigger' &&
          (n.config?.triggerType === undefined || n.config?.triggerType === 'event') &&
          normalizeTriggerKey(n.config?.triggerEvent || '') === normalizedEvent
      );
    } catch {
      return false;
    }
  });

  if (matchingWorkflows.length === 0) {
    return {
      triggeredCount: 0,
      executionIds: [] as number[],
    };
  }

  // Safeguard 2: Per-organization hourly execution quota check
  const oneHourAgo = new Date(Date.now() - 3600_000);
  const recentExecutions = await dbClient
    .select({ id: automationExecutions.id, workflowId: automationExecutions.workflowId })
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.organizationId, organizationId),
        gte(automationExecutions.createdAt, oneHourAgo)
      )
    );

  if (recentExecutions.length >= DEFAULT_ORG_HOURLY_QUOTA) {
    return {
      triggeredCount: 0,
      skippedReason: 'ORGANIZATION_HOURLY_QUOTA_EXCEEDED',
      executionIds: [] as number[],
    };
  }

  const executionIds: number[] = [];
  const cleanSalt = sanitizeText(idempotencySalt || JSON.stringify(sanitizedPayload).slice(0, 80), 120);
  const cleanSourceId = sourceId !== undefined && sourceId !== null ? sanitizeText(String(sourceId), 80) : 'none';

  for (const wf of matchingWorkflows) {
    const wfRecentCount = recentExecutions.filter((e) => e.workflowId === wf.id).length;
    if (wfRecentCount >= (wf.maxExecutionsPerHour || 100)) {
      continue;
    }

    const deterministicKey = `wf:${wf.id}:v:${wf.currentVersion}:ev:${normalizedEvent}:src:${cleanSourceId}:salt:${cleanSalt}`;
    const storedPayloadJson = JSON.stringify({
      ...sanitizedPayload,
      _organizationId: organizationId,
      _triggerEvent: normalizedEvent,
      _recursionDepth: recursionDepth,
    });

    // Safeguard 3: Atomic ON CONFLICT idempotency check (prevents race/duplicate executions)
    const insertedExecs = await dbClient
      .insert(automationExecutions)
      .values({
        organizationId,
        workflowId: wf.id,
        workflowVersion: wf.currentVersion || 1,
        triggerEvent: normalizedEvent,
        triggerSourceId: sourceId !== undefined && sourceId !== null ? cleanSourceId : null,
        status: 'pending',
        idempotencyKey: deterministicKey,
        recursionDepth,
        payloadJson: storedPayloadJson,
      })
      .onConflictDoNothing({
        target: [automationExecutions.organizationId, automationExecutions.idempotencyKey],
      })
      .returning();

    if (insertedExecs.length === 0) {
      const [existingExec] = await dbClient
        .select({ id: automationExecutions.id })
        .from(automationExecutions)
        .where(
          and(
            eq(automationExecutions.organizationId, organizationId),
            eq(automationExecutions.idempotencyKey, deterministicKey)
          )
        );
      if (existingExec) {
        executionIds.push(existingExec.id);
      }
      continue;
    }

    const createdExec = insertedExecs[0];

    await dbClient.insert(automationJobs).values({
      organizationId,
      executionId: createdExec.id,
      workflowId: wf.id,
      jobType: 'execute_workflow',
      status: 'queued',
      idempotencyKey: `job:${deterministicKey}`,
      payloadJson: createdExec.payloadJson,
      runAt: new Date(),
      maxAttempts: wf.retryLimit || 3,
      timeoutSeconds: wf.timeoutSeconds || 60,
    });

    await dbClient.insert(automationExecutionLogs).values({
      organizationId,
      executionId: createdExec.id,
      level: 'info',
      message: `Workflow '${wf.name}' triggered by event '${normalizedEvent}'.`,
      metadataJson: JSON.stringify({
        sourceId: cleanSourceId === 'none' ? null : cleanSourceId,
        recursionDepth,
      }),
    });

    executionIds.push(createdExec.id);
  }

  if (executeImmediately && executionIds.length > 0) {
    await processAutomationJobQueue({ organizationId, maxJobs: executionIds.length * 2 });
  }

  return {
    triggeredCount: executionIds.length,
    executionIds,
  };
}

export function resolveValidLowStockThreshold(rawThreshold: unknown): number | null {
  if (rawThreshold === null || rawThreshold === undefined || rawThreshold === '') {
    return null;
  }
  const num = typeof rawThreshold === 'boolean' ? NaN : Number(rawThreshold);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0) {
    return null;
  }
  return num;
}

export async function maybeEmitInventoryLowStockEvent(params: {
  organizationId: number;
  beforeProduct: {
    id: number;
    sku: string;
    name: string;
    stockQuantity: number;
    reservedQuantity: number | null;
    reorderLevel: number | null;
    isArchived?: boolean;
  };
  afterProduct: {
    id: number;
    sku: string;
    name: string;
    stockQuantity: number;
    reservedQuantity: number | null;
    reorderLevel: number | null;
    isArchived?: boolean;
  };
  idempotencySalt: string;
  movementType: string;
  tx: any;
}) {
  const { organizationId, beforeProduct, afterProduct, idempotencySalt, movementType, tx } = params;
  if (!beforeProduct || !afterProduct) return null;
  if (beforeProduct.isArchived || afterProduct.isArchived) return null;

  const threshold = resolveValidLowStockThreshold(afterProduct.reorderLevel);
  if (threshold === null) return null;

  const previousAvailable =
    Number(beforeProduct.stockQuantity || 0) - Number(beforeProduct.reservedQuantity || 0);
  const currentAvailable =
    Number(afterProduct.stockQuantity || 0) - Number(afterProduct.reservedQuantity || 0);

  if (!(previousAvailable > threshold && currentAvailable <= threshold)) {
    return null;
  }

  return publishBusinessEvent({
    organizationId,
    eventType: 'inventory.low_stock',
    sourceId: `prod:${afterProduct.id}`,
    idempotencySalt,
    tx,
    executeImmediately: false,
    payload: {
      entityType: 'product',
      id: afterProduct.id,
      productId: afterProduct.id,
      sku: afterProduct.sku,
      productName: afterProduct.name,
      previousStock: previousAvailable,
      currentStock: currentAvailable,
      stockQuantity: currentAvailable,
      onHandQuantity: Number(afterProduct.stockQuantity || 0),
      reservedQuantity: Number(afterProduct.reservedQuantity || 0),
      threshold,
      reorderPoint: threshold,
      movementType,
    },
  });
}

// ============================================================================
// DURABLE DAG EXECUTION & QUEUE PROCESSOR (MODULE 5)
// ============================================================================

function findOrderedNextEdges(
  edges: WorkflowEdge[],
  sourceNodeId: string,
  branch?: 'true' | 'false'
): WorkflowEdge[] {
  const outgoing = edges.filter((e) => e.source === sourceNodeId);
  if (!branch) return outgoing;
  const branchMatched = outgoing.filter(
    (e) => (e.branch || '').toLowerCase() === branch || (e.label || '').toLowerCase() === branch
  );
  if (branchMatched.length > 0) return branchMatched;
  return outgoing.filter((e) => !e.branch || e.branch === 'default');
}

export async function runWorkflowExecutionGraph(
  job: typeof automationJobs.$inferSelect,
  options?: { approvedStepNodeId?: string; approvedByUserId?: number }
) {
  const startWallMs = Date.now();
  const isDelayResume = job.jobType === 'resume_delay';

  const failDelayResumePermanently = async (
    reason: string,
    opts?: {
      executionRecord?: typeof automationExecutions.$inferSelect;
      stepNodeId?: string | null;
      metadata?: Record<string, any>;
      markExecutionFailed?: boolean;
    }
  ) => {
    const safeReason = sanitizeText(reason, 500);
    const now = new Date();

    await db
      .update(automationJobs)
      .set({
        status: 'failed',
        lockedAt: null,
        lockedByWorker: null,
        lastError: safeReason,
        updatedAt: now,
      })
      .where(eq(automationJobs.id, job.id));

    const targetExecution = opts?.executionRecord;
    if (targetExecution) {
      if (opts?.markExecutionFailed !== false) {
        await db
          .update(automationExecutions)
          .set({
            status: 'failed',
            errorMessage: safeReason,
            completedAt: now,
          })
          .where(
            and(
              eq(automationExecutions.id, targetExecution.id),
              eq(automationExecutions.organizationId, targetExecution.organizationId)
            )
          );
      }

      await db.insert(automationExecutionLogs).values({
        organizationId: targetExecution.organizationId,
        executionId: targetExecution.id,
        stepNodeId: opts?.stepNodeId ?? null,
        level: 'error',
        message: `Delayed resume rejected: ${safeReason}`,
        metadataJson: JSON.stringify({
          jobId: job.id,
          jobType: job.jobType,
          jobWorkflowId: job.workflowId,
          executionWorkflowId: targetExecution.workflowId,
          workflowVersion: targetExecution.workflowVersion ?? null,
          resumeFromNodeId: job.resumeFromNodeId ?? null,
          ...(opts?.metadata || {}),
        }),
      });
    }

    return { status: 'failed' as const, error: safeReason };
  };

  if (job.status === 'cancelled') {
    await db
      .update(automationJobs)
      .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
      .where(eq(automationJobs.id, job.id));
    return { status: 'cancelled' as const };
  }

  const [execution] = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.id, job.executionId),
        eq(automationExecutions.organizationId, job.organizationId)
      )
    );

  if (!execution) {
    if (isDelayResume) {
      return await failDelayResumePermanently(
        'Execution not found for job organization (invalid or cross-tenant).',
        { markExecutionFailed: false, metadata: { reasonCode: 'CROSS_TENANT_OR_MISSING_EXECUTION' } }
      );
    }
    if (job.jobType === 'resume_approval') {
      const rejectionReason = 'Execution not found for job organization (invalid or cross-tenant).';
      await db
        .update(automationJobs)
        .set({
          status: 'failed',
          lockedAt: null,
          lockedByWorker: null,
          lastError: sanitizeText(rejectionReason, 500),
          updatedAt: new Date(),
        })
        .where(eq(automationJobs.id, job.id));
      return { status: 'failed', error: rejectionReason };
    }
    throw new Error(`Execution ${job.executionId} not found.`);
  }

  if (execution.status === 'cancelled') {
    await db
      .update(automationJobs)
      .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
      .where(eq(automationJobs.id, job.id));
    return { status: 'cancelled' };
  }

  // Idempotent handling: if execution already completed (e.g. replayed resume_approval), do not re-run steps
  if (execution.status === 'completed') {
    await db
      .update(automationJobs)
      .set({ status: 'completed', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
      .where(eq(automationJobs.id, job.id));
    return { status: 'completed', idempotent: true };
  }

  if (isDelayResume && job.workflowId !== execution.workflowId) {
    return await failDelayResumePermanently(
      `Workflow mismatch on resume_delay job #${job.id}: job workflow #${job.workflowId} does not match execution workflow #${execution.workflowId}.`,
      {
        executionRecord: execution,
        stepNodeId: job.resumeFromNodeId || null,
        markExecutionFailed: false,
        metadata: { reasonCode: 'CROSS_WORKFLOW_JOB_MISMATCH' },
      }
    );
  }

  const [workflow] = await db
    .select()
    .from(automationWorkflows)
    .where(
      and(
        eq(automationWorkflows.id, execution.workflowId),
        eq(automationWorkflows.organizationId, execution.organizationId)
      )
    );

  if (!workflow) {
    if (isDelayResume) {
      return await failDelayResumePermanently(
        'Workflow not found for job organization (invalid or cross-tenant).',
        {
          executionRecord: execution,
          stepNodeId: job.resumeFromNodeId || null,
          markExecutionFailed: true,
          metadata: { reasonCode: 'WORKFLOW_NOT_FOUND' },
        }
      );
    }
    if (job.jobType === 'resume_approval') {
      const rejectionReason = 'Workflow not found for job organization (invalid or cross-tenant).';
      await db
        .update(automationJobs)
        .set({
          status: 'failed',
          lockedAt: null,
          lockedByWorker: null,
          lastError: sanitizeText(rejectionReason, 500),
          updatedAt: new Date(),
        })
        .where(eq(automationJobs.id, job.id));
      return { status: 'failed', error: rejectionReason };
    }
    throw new Error(`Workflow ${execution.workflowId} not found.`);
  }

  let nodes: WorkflowNode[] = [];
  let edges: WorkflowEdge[] = [];

  if (isDelayResume) {
    const rawVersion = execution.workflowVersion;
    const pinnedVersion =
      rawVersion !== null && rawVersion !== undefined ? Number(rawVersion) : NaN;

    if (!Number.isSafeInteger(pinnedVersion) || pinnedVersion <= 0) {
      return await failDelayResumePermanently(
        'Delayed execution cannot resume: execution.workflowVersion is missing or invalid; refusing to fall back to latest workflow definition.',
        {
          executionRecord: execution,
          stepNodeId: job.resumeFromNodeId || null,
          metadata: { reasonCode: 'MISSING_WORKFLOW_VERSION', rawVersion: rawVersion ?? null },
        }
      );
    }

    const [pinnedSnapshot] = await db
      .select()
      .from(automationWorkflowVersions)
      .where(
        and(
          eq(automationWorkflowVersions.organizationId, execution.organizationId),
          eq(automationWorkflowVersions.workflowId, execution.workflowId),
          eq(automationWorkflowVersions.versionNumber, pinnedVersion)
        )
      )
      .orderBy(desc(automationWorkflowVersions.id))
      .limit(1);

    if (!pinnedSnapshot) {
      return await failDelayResumePermanently(
        `Pinned workflow version v${pinnedVersion} snapshot not found for workflow #${execution.workflowId}; refusing to fall back to latest workflow definition.`,
        {
          executionRecord: execution,
          stepNodeId: job.resumeFromNodeId || null,
          metadata: { reasonCode: 'MISSING_PINNED_SNAPSHOT', pinnedVersion },
        }
      );
    }

    if (
      pinnedSnapshot.organizationId !== execution.organizationId ||
      pinnedSnapshot.workflowId !== execution.workflowId ||
      pinnedSnapshot.workflowId !== job.workflowId ||
      pinnedSnapshot.versionNumber !== pinnedVersion
    ) {
      return await failDelayResumePermanently(
        'Pinned workflow snapshot ownership or version verification failed.',
        {
          executionRecord: execution,
          stepNodeId: job.resumeFromNodeId || null,
          metadata: {
            reasonCode: 'SNAPSHOT_OWNERSHIP_MISMATCH',
            snapshotId: pinnedSnapshot.id,
            snapshotOrgId: pinnedSnapshot.organizationId,
            snapshotWorkflowId: pinnedSnapshot.workflowId,
            snapshotVersion: pinnedSnapshot.versionNumber,
          },
        }
      );
    }

    let parsedNodes: unknown;
    let parsedEdges: unknown;
    try {
      parsedNodes = JSON.parse(pinnedSnapshot.nodesJson || '[]');
      parsedEdges = JSON.parse(pinnedSnapshot.edgesJson || '[]');
    } catch {
      return await failDelayResumePermanently(
        `Pinned workflow version v${pinnedVersion} snapshot contains malformed graph JSON.`,
        {
          executionRecord: execution,
          stepNodeId: job.resumeFromNodeId || null,
          metadata: { reasonCode: 'MALFORMED_SNAPSHOT_JSON', pinnedVersion },
        }
      );
    }

    if (!Array.isArray(parsedNodes) || !Array.isArray(parsedEdges) || parsedNodes.length === 0) {
      return await failDelayResumePermanently(
        `Pinned workflow version v${pinnedVersion} snapshot has an empty or invalid graph; refusing to fall back to latest workflow definition.`,
        {
          executionRecord: execution,
          stepNodeId: job.resumeFromNodeId || null,
          metadata: { reasonCode: 'EMPTY_PINNED_SNAPSHOT', pinnedVersion },
        }
      );
    }

    nodes = parsedNodes as WorkflowNode[];
    edges = parsedEdges as WorkflowEdge[];
  } else {
    try {
      nodes = JSON.parse(workflow.nodesJson || '[]');
      edges = JSON.parse(workflow.edgesJson || '[]');
    } catch {
      nodes = [];
      edges = [];
    }
    if (nodes.length === 0) {
      const built = buildDefaultGraphFromLegacy(workflow.name, workflow.triggerEvent, workflow.actionSummary);
      nodes = built.nodes;
      edges = built.edges;
    }
  }

  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(execution.payloadJson || '{}');
  } catch {
    payload = {};
  }

  let jobPayloadMeta: Record<string, any> = {};
  try {
    jobPayloadMeta = JSON.parse(job.payloadJson || '{}');
  } catch {
    jobPayloadMeta = {};
  }

  const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));

  const resumeNodeId = typeof job.resumeFromNodeId === 'string' ? job.resumeFromNodeId.trim() : '';
  if (isDelayResume) {
    if (!resumeNodeId) {
      return await failDelayResumePermanently(
        'Delayed resume rejected: resumeFromNodeId is missing; refusing to restart from trigger node.',
        {
          executionRecord: execution,
          stepNodeId: null,
          metadata: { reasonCode: 'MISSING_RESUME_NODE_ID' },
        }
      );
    }
    if (!nodeMap.has(resumeNodeId)) {
      return await failDelayResumePermanently(
        `Delayed resume rejected: resumeFromNodeId '${resumeNodeId}' does not exist in pinned workflow version v${execution.workflowVersion}; refusing to restart from trigger node.`,
        {
          executionRecord: execution,
          stepNodeId: resumeNodeId,
          metadata: { reasonCode: 'MISSING_RESUME_NODE_IN_SNAPSHOT', resumeNodeId },
        }
      );
    }
  }

  // Authoritative verification for resume_approval jobs (never trust in-memory options or unverified payload IDs)
  let verifiedApproval: {
    approvalId: number;
    stepNodeId: string;
    approvedByUserId?: number;
  } | null = null;

  if (job.jobType === 'resume_approval') {
    const resumeStepId = job.resumeFromNodeId || null;
    const rawApprovalId = jobPayloadMeta?._approvalId;
    const expectedApprovalId =
      rawApprovalId !== undefined && rawApprovalId !== null && rawApprovalId !== ''
        ? Number(rawApprovalId)
        : undefined;

    let rejectionReason: string | null = null;
    if (!resumeStepId || !nodeMap.has(resumeStepId)) {
      rejectionReason = 'Invalid or missing resumeFromNodeId on resume_approval job.';
    } else if (
      expectedApprovalId !== undefined &&
      (!Number.isSafeInteger(expectedApprovalId) || expectedApprovalId <= 0)
    ) {
      rejectionReason = 'Invalid approval ID metadata on resume_approval job.';
    } else {
      const approvalConditions = [
        eq(automationApprovals.organizationId, execution.organizationId),
        eq(automationApprovals.executionId, execution.id),
        eq(automationApprovals.workflowId, execution.workflowId),
        eq(automationApprovals.stepNodeId, resumeStepId),
      ];
      if (expectedApprovalId !== undefined) {
        approvalConditions.push(eq(automationApprovals.id, expectedApprovalId));
      }

      const [matchedApproval] = await db
        .select()
        .from(automationApprovals)
        .where(and(...approvalConditions))
        .orderBy(desc(automationApprovals.decidedAt), desc(automationApprovals.id))
        .limit(1);

      if (!matchedApproval) {
        rejectionReason =
          'Approval record not found or mismatched for this organization, execution, workflow, and step.';
      } else if (matchedApproval.status !== 'approved') {
        rejectionReason = `Approval #${matchedApproval.id} is '${matchedApproval.status}', not 'approved'.`;
      } else {
        verifiedApproval = {
          approvalId: matchedApproval.id,
          stepNodeId: matchedApproval.stepNodeId,
          approvedByUserId: matchedApproval.decidedByUserId ?? undefined,
        };
      }
    }

    if (rejectionReason) {
      await db
        .update(automationJobs)
        .set({
          status: 'failed',
          lockedAt: null,
          lockedByWorker: null,
          lastError: sanitizeText(rejectionReason, 500),
          updatedAt: new Date(),
        })
        .where(eq(automationJobs.id, job.id));

      await db.insert(automationExecutionLogs).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        stepNodeId: resumeStepId,
        level: 'error',
        message: `Approval resume rejected: ${rejectionReason}`,
        metadataJson: JSON.stringify({
          jobId: job.id,
          expectedApprovalId: expectedApprovalId ?? null,
        }),
      });

      return { status: 'failed', error: rejectionReason };
    }
  }

  const [movedToRunning] = await db
    .update(automationExecutions)
    .set({ status: 'running', errorMessage: null })
    .where(
      and(
        eq(automationExecutions.id, execution.id),
        eq(automationExecutions.organizationId, execution.organizationId),
        sql`${automationExecutions.status} NOT IN ('cancelled', 'completed')`
      )
    )
    .returning({ id: automationExecutions.id, status: automationExecutions.status });

  if (!movedToRunning) {
    const [latestExec] = await db
      .select({ status: automationExecutions.status })
      .from(automationExecutions)
      .where(
        and(
          eq(automationExecutions.id, execution.id),
          eq(automationExecutions.organizationId, execution.organizationId)
        )
      );
    if (latestExec?.status === 'completed') {
      await db
        .update(automationJobs)
        .set({ status: 'completed', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
        .where(eq(automationJobs.id, job.id));
      return { status: 'completed', idempotent: true };
    }
    await db
      .update(automationJobs)
      .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
      .where(eq(automationJobs.id, job.id));
    return { status: 'cancelled' };
  }

  const isExecutionOrJobCancelledNow = async (): Promise<boolean> => {
    const [execState] = await db
      .select({ status: automationExecutions.status })
      .from(automationExecutions)
      .where(
        and(
          eq(automationExecutions.id, execution.id),
          eq(automationExecutions.organizationId, execution.organizationId)
        )
      );
    if (!execState || execState.status === 'cancelled') {
      await db
        .update(automationJobs)
        .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
        .where(
          and(
            eq(automationJobs.id, job.id),
            eq(automationJobs.organizationId, execution.organizationId)
          )
        );
      return true;
    }
    const [jobState] = await db
      .select({ status: automationJobs.status })
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.id, job.id),
          eq(automationJobs.organizationId, execution.organizationId)
        )
      );
    if (!jobState || jobState.status === 'cancelled') {
      return true;
    }
    return false;
  };

  const timeoutMs = (job.timeoutSeconds || workflow.timeoutSeconds || 60) * 1000;

  // Determine starting nodes
  let queueNodeIds: string[] = [];
  if (isDelayResume) {
    queueNodeIds = [resumeNodeId];
  } else if (job.resumeFromNodeId && nodeMap.has(job.resumeFromNodeId)) {
    queueNodeIds = [job.resumeFromNodeId];
  } else {
    const triggerNodes = nodes.filter((n) => n.type === 'trigger');
    queueNodeIds = triggerNodes.length > 0 ? [triggerNodes[0].id] : [nodes[0].id];
  }

  const visitedInRun = new Set<string>();
  const stepResults: Record<string, any> = {};

  while (queueNodeIds.length > 0) {
    if (await isExecutionOrJobCancelledNow()) {
      return { status: 'cancelled' };
    }

    const currentNodeId = queueNodeIds.shift()!;
    if (visitedInRun.has(currentNodeId)) continue;
    visitedInRun.add(currentNodeId);

    const node = nodeMap.get(currentNodeId);
    if (!node) continue;

    // Enforce execution timeout
    const elapsedMs = Date.now() - startWallMs + (node.config?.simulateTimeoutMs || 0);
    if (elapsedMs > timeoutMs) {
      throw new Error(`Workflow execution exceeded timeout of ${Math.round(timeoutMs / 1000)}s at step '${node.label}'.`);
    }

    const stepStartMs = Date.now();
    await db
      .update(automationExecutions)
      .set({ currentStepId: node.id })
      .where(
        and(
          eq(automationExecutions.id, execution.id),
          eq(automationExecutions.organizationId, execution.organizationId),
          sql`${automationExecutions.status} <> 'cancelled'`
        )
      );

    if (node.type === 'trigger') {
      await db.insert(automationExecutionSteps).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        nodeId: node.id,
        nodeType: 'trigger',
        nodeLabel: node.label,
        status: 'completed',
        inputJson: JSON.stringify(payload),
        outputJson: JSON.stringify({ triggered: true, event: execution.triggerEvent }),
        branchTaken: 'default',
        durationMs: Math.max(1, Date.now() - stepStartMs),
        completedAt: new Date(),
      });

      const nextEdges = findOrderedNextEdges(edges, node.id);
      for (const e of nextEdges) queueNodeIds.push(e.target);
      continue;
    }

    if (node.type === 'condition') {
      const evalResult = evaluateConditionNode(node, payload);
      await db.insert(automationExecutionSteps).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        nodeId: node.id,
        nodeType: 'condition',
        nodeLabel: node.label,
        status: 'completed',
        inputJson: JSON.stringify(payload),
        outputJson: JSON.stringify(evalResult),
        branchTaken: evalResult.branch,
        durationMs: Math.max(1, Date.now() - stepStartMs),
        completedAt: new Date(),
      });

      await db.insert(automationExecutionLogs).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        stepNodeId: node.id,
        level: 'info',
        message: `Condition '${node.label}' evaluated to ${evalResult.branch.toUpperCase()}.`,
        metadataJson: JSON.stringify(evalResult.details),
      });

      stepResults[node.id] = evalResult;
      const nextEdges = findOrderedNextEdges(edges, node.id, evalResult.branch);
      for (const e of nextEdges) queueNodeIds.push(e.target);
      continue;
    }

    if (node.type === 'delay') {
      const delayNorm = normalizeDelayNodeConfig(node.config);
      if (!delayNorm.valid) {
        const reason = `Invalid delay configuration on step '${node.label || node.id}': ${delayNorm.error || 'Malformed delay settings.'}`;
        const safeReason = sanitizeText(reason, 500);
        const now = new Date();

        await db.insert(automationExecutionSteps).values({
          organizationId: execution.organizationId,
          executionId: execution.id,
          nodeId: node.id,
          nodeType: 'delay',
          nodeLabel: node.label,
          status: 'failed',
          inputJson: JSON.stringify(node.config || {}),
          outputJson: JSON.stringify({ error: safeReason }),
          branchTaken: 'default',
          errorMessage: safeReason,
          durationMs: Math.max(1, Date.now() - stepStartMs),
          completedAt: now,
        });

        await db.insert(automationExecutionLogs).values({
          organizationId: execution.organizationId,
          executionId: execution.id,
          stepNodeId: node.id,
          level: 'error',
          message: safeReason,
          metadataJson: JSON.stringify({
            jobId: job.id,
            nodeId: node.id,
            rawConfig: node.config || {},
          }),
        });

        await db
          .update(automationExecutions)
          .set({
            status: 'failed',
            errorMessage: safeReason,
            durationMs: Math.max(1, Date.now() - startWallMs),
            completedAt: now,
          })
          .where(eq(automationExecutions.id, execution.id));

        await db
          .update(automationJobs)
          .set({
            status: 'failed',
            lockedAt: null,
            lockedByWorker: null,
            lastError: safeReason,
            updatedAt: now,
          })
          .where(eq(automationJobs.id, job.id));

        return { status: 'failed' as const, error: safeReason };
      }

      const totalDelaySec = delayNorm.totalDelaySeconds;
      const nextEdges = findOrderedNextEdges(edges, node.id);
      const nextTargetId = nextEdges[0]?.target || null;

      // If delay > 0 and there is a downstream node, validate resumeAt BEFORE recording completed step or inserting job
      let resumeAt: Date | null = null;
      if (totalDelaySec > 0 && nextTargetId) {
        const resumeCalc = computeSafeDelayResumeAt(totalDelaySec, Date.now());
        if (!resumeCalc.valid || !resumeCalc.resumeAt) {
          const reason = `Invalid delay schedule on step '${node.label || node.id}': ${resumeCalc.error || 'Could not compute resume timestamp.'}`;
          const safeReason = sanitizeText(reason, 500);
          const now = new Date();

          await db.insert(automationExecutionSteps).values({
            organizationId: execution.organizationId,
            executionId: execution.id,
            nodeId: node.id,
            nodeType: 'delay',
            nodeLabel: node.label,
            status: 'failed',
            inputJson: JSON.stringify(node.config || {}),
            outputJson: JSON.stringify({ error: safeReason }),
            branchTaken: 'default',
            errorMessage: safeReason,
            durationMs: Math.max(1, Date.now() - stepStartMs),
            completedAt: now,
          });

          await db.insert(automationExecutionLogs).values({
            organizationId: execution.organizationId,
            executionId: execution.id,
            stepNodeId: node.id,
            level: 'error',
            message: safeReason,
            metadataJson: JSON.stringify({
              jobId: job.id,
              nodeId: node.id,
              totalDelaySeconds: totalDelaySec,
            }),
          });

          await db
            .update(automationExecutions)
            .set({
              status: 'failed',
              errorMessage: safeReason,
              durationMs: Math.max(1, Date.now() - startWallMs),
              completedAt: now,
            })
            .where(eq(automationExecutions.id, execution.id));

          await db
            .update(automationJobs)
            .set({
              status: 'failed',
              lockedAt: null,
              lockedByWorker: null,
              lastError: safeReason,
              updatedAt: now,
            })
            .where(eq(automationJobs.id, job.id));

          return { status: 'failed' as const, error: safeReason };
        }
        resumeAt = resumeCalc.resumeAt;
      }

      await db.insert(automationExecutionSteps).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        nodeId: node.id,
        nodeType: 'delay',
        nodeLabel: node.label,
        status: 'completed',
        inputJson: JSON.stringify({
          delaySeconds: totalDelaySec,
          delayUnit: delayNorm.resolvedUnit,
          delayValue: delayNorm.resolvedValue,
        }),
        outputJson: JSON.stringify({
          scheduledResumeNodeId: nextTargetId,
          delaySeconds: totalDelaySec,
          delayUnit: delayNorm.resolvedUnit,
          delayValue: delayNorm.resolvedValue,
        }),
        branchTaken: 'default',
        durationMs: Math.max(1, Date.now() - stepStartMs),
        completedAt: new Date(),
      });

      // If delay > 0 and there is a downstream node, schedule a future job and pause current job
      if (totalDelaySec > 0 && nextTargetId && resumeAt) {
        const scheduledDelayOutcome = await enqueueOrReuseResumeDelayJob({
          organizationId: execution.organizationId,
          executionId: execution.id,
          workflowId: workflow.id,
          delayNodeId: node.id,
          resumeFromNodeId: nextTargetId,
          payloadJson: JSON.stringify(payload),
          resumeAt,
          maxAttempts: workflow.retryLimit || 3,
          timeoutSeconds: workflow.timeoutSeconds || 60,
          sourceJobId: job.id,
          elapsedDurationMs: Math.max(1, Date.now() - startWallMs),
        });

        if (scheduledDelayOutcome.status === 'cancelled') {
          return { status: 'cancelled' };
        }

        return {
          status: 'delayed',
          resumeAt: scheduledDelayOutcome.resumeAt,
          jobId: scheduledDelayOutcome.jobId,
          reusedExisting: scheduledDelayOutcome.reusedExisting,
        };
      }

      for (const e of nextEdges) queueNodeIds.push(e.target);
      continue;
    }

    if (node.type === 'action' || node.type === 'approval') {
      const approvalForStep =
        verifiedApproval && verifiedApproval.stepNodeId === node.id
          ? {
              approvedByUserId: verifiedApproval.approvedByUserId,
              approvalId: verifiedApproval.approvalId,
            }
          : options?.approvedStepNodeId === node.id
          ? { approvedByUserId: options?.approvedByUserId }
          : undefined;

      const actionRes = await executeControlledAction(
        execution.organizationId,
        execution.id,
        workflow.id,
        node,
        payload,
        approvalForStep
      );

      await db.insert(automationExecutionSteps).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        nodeId: node.id,
        nodeType: node.type,
        nodeLabel: node.label,
        status: actionRes.status,
        inputJson: JSON.stringify(node.config || {}),
        outputJson: JSON.stringify(actionRes.output),
        branchTaken: 'default',
        durationMs: Math.max(1, Date.now() - stepStartMs),
        completedAt: actionRes.status === 'completed' ? new Date() : null,
      });

      if (actionRes.status === 'waiting_approval') {
        await db.insert(automationExecutionLogs).values({
          organizationId: execution.organizationId,
          executionId: execution.id,
          stepNodeId: node.id,
          level: 'warn',
          message: `Execution paused at '${node.label}' awaiting authorized approval.`,
          metadataJson: JSON.stringify(actionRes.output),
        });

        await db
          .update(automationExecutions)
          .set({
            status: 'waiting_approval',
            currentStepId: node.id,
            durationMs: Math.max(1, Date.now() - startWallMs),
          })
          .where(eq(automationExecutions.id, execution.id));

        await db
          .update(automationJobs)
          .set({ status: 'completed', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
          .where(eq(automationJobs.id, job.id));

        return { status: 'waiting_approval', approvalId: actionRes.output.approvalId };
      }

      await db.insert(automationExecutionLogs).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        stepNodeId: node.id,
        level: 'info',
        message: `Action '${node.label}' completed successfully.`,
        metadataJson: JSON.stringify(actionRes.output),
      });

      stepResults[node.id] = actionRes.output;
      const nextEdges = findOrderedNextEdges(edges, node.id);
      for (const e of nextEdges) queueNodeIds.push(e.target);
      continue;
    }

    if (node.type === 'completion') {
      await db.insert(automationExecutionSteps).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        nodeId: node.id,
        nodeType: 'completion',
        nodeLabel: node.label,
        status: 'completed',
        inputJson: JSON.stringify({}),
        outputJson: JSON.stringify({
          completionStatus: node.config?.completionStatus || 'completed',
          summaryMessage: node.config?.summaryMessage || 'Workflow completed',
        }),
        branchTaken: 'default',
        durationMs: Math.max(1, Date.now() - stepStartMs),
        completedAt: new Date(),
      });
    }
  }

  if (await isExecutionOrJobCancelledNow()) {
    return { status: 'cancelled' };
  }

  const totalDurationMs = Math.max(1, Date.now() - startWallMs);
  const [completedExec] = await db
    .update(automationExecutions)
    .set({
      status: 'completed',
      resultSummaryJson: JSON.stringify(stepResults),
      durationMs: totalDurationMs,
      completedAt: new Date(),
    })
    .where(
      and(
        eq(automationExecutions.id, execution.id),
        eq(automationExecutions.organizationId, execution.organizationId),
        sql`${automationExecutions.status} <> 'cancelled'`
      )
    )
    .returning({ id: automationExecutions.id });

  if (!completedExec) {
    await db
      .update(automationJobs)
      .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
      .where(eq(automationJobs.id, job.id));
    return { status: 'cancelled' };
  }

  await db
    .update(automationJobs)
    .set({ status: 'completed', lockedAt: null, lockedByWorker: null, updatedAt: new Date() })
    .where(
      and(
        eq(automationJobs.id, job.id),
        sql`${automationJobs.status} <> 'cancelled'`
      )
    );

  await db.insert(automationExecutionLogs).values({
    organizationId: execution.organizationId,
    executionId: execution.id,
    level: 'info',
    message: `Workflow execution completed in ${totalDurationMs}ms.`,
    metadataJson: JSON.stringify({ stepsCompleted: visitedInRun.size }),
  });

  return { status: 'completed', durationMs: totalDurationMs };
}

/**
 * Deterministic idempotency key for an in-workflow delay step resume job.
 * Format: `delay:<executionId>:<delayNodeId>`
 * Scoped by organizationId + executionId + delayNodeId so separate executions of the same
 * workflow node produce distinct keys while retries/races within the same execution produce the same key.
 */
export function buildDelayJobIdempotencyKey(executionId: number, delayNodeId: string): string {
  return `delay:${Number(executionId)}:${String(delayNodeId).trim()}`;
}

/**
 * Enqueues or reuses a `resume_delay` job for `(organizationId, executionId, delayNodeId)`
 * inside a database transaction that acquires a PostgreSQL row-level `FOR UPDATE` lock
 * on the owning `automation_executions` row.
 *
 * Cross-instance guarantee under frozen schema:
 * - Locking the parent `automation_executions` row (`SELECT ... FROM automation_executions WHERE id = ... AND organization_id = ... FOR UPDATE`)
 *   serializes all concurrent transactions across all application instances for that execution before reading or inserting `automation_jobs`.
 * - Limitation note: Because `automation_jobs` does not have a DB-level `UNIQUE (organization_id, idempotency_key)` index in the frozen schema,
 *   direct ad-hoc inserts bypassing this locked transaction helper would not be blocked by a DDL constraint.
 */
export async function enqueueOrReuseResumeDelayJob(params: {
  organizationId: number;
  executionId: number;
  workflowId: number;
  delayNodeId: string;
  resumeFromNodeId: string;
  payloadJson: string;
  resumeAt: Date;
  maxAttempts?: number;
  timeoutSeconds?: number;
  sourceJobId?: number;
  elapsedDurationMs?: number;
}): Promise<{
  status: 'delayed' | 'cancelled';
  jobId: number | null;
  idempotencyKey: string;
  resumeAt: Date;
  reusedExisting: boolean;
}> {
  const idempotencyKey = buildDelayJobIdempotencyKey(params.executionId, params.delayNodeId);
  const now = new Date();

  return await db.transaction(async (tx) => {
    // Acquire cross-instance PostgreSQL row-level lock on the owning execution row
    const lockedExecRes = (await tx.execute(sql`
      SELECT id, organization_id, workflow_id, status
      FROM automation_executions
      WHERE id = ${params.executionId}
        AND organization_id = ${params.organizationId}
      FOR UPDATE
    `)) as { rows?: Array<Record<string, any>> };

    const lockedExec = lockedExecRes?.rows?.[0];
    if (!lockedExec || String(lockedExec.status) === 'cancelled') {
      if (params.sourceJobId) {
        await tx
          .update(automationJobs)
          .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: now })
          .where(
            and(
              eq(automationJobs.id, params.sourceJobId),
              eq(automationJobs.organizationId, params.organizationId)
            )
          );
      }
      return {
        status: 'cancelled' as const,
        jobId: null,
        idempotencyKey,
        resumeAt: params.resumeAt,
        reusedExisting: false,
      };
    }

    if (params.sourceJobId) {
      const [sourceJob] = await tx
        .select({ status: automationJobs.status })
        .from(automationJobs)
        .where(
          and(
            eq(automationJobs.id, params.sourceJobId),
            eq(automationJobs.organizationId, params.organizationId)
          )
        );
      if (sourceJob?.status === 'cancelled') {
        return {
          status: 'cancelled' as const,
          jobId: null,
          idempotencyKey,
          resumeAt: params.resumeAt,
          reusedExisting: false,
        };
      }
    }

    const existingJobs = await tx
      .select()
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.organizationId, params.organizationId),
          eq(automationJobs.executionId, params.executionId),
          eq(automationJobs.idempotencyKey, idempotencyKey)
        )
      )
      .orderBy(asc(automationJobs.id));

    let targetJobId: number;
    let targetResumeAt = params.resumeAt;
    let reusedExisting = false;

    if (existingJobs.length > 0) {
      const primaryJob = existingJobs[0];
      targetJobId = primaryJob.id;
      reusedExisting = true;

      if (primaryJob.status === 'cancelled') {
        if (params.sourceJobId) {
          await tx
            .update(automationJobs)
            .set({ status: 'cancelled', lockedAt: null, lockedByWorker: null, updatedAt: now })
            .where(
              and(
                eq(automationJobs.id, params.sourceJobId),
                eq(automationJobs.organizationId, params.organizationId)
              )
            );
        }
        return {
          status: 'cancelled' as const,
          jobId: primaryJob.id,
          idempotencyKey,
          resumeAt: primaryJob.runAt,
          reusedExisting: true,
        };
      }

      if (
        primaryJob.status === 'queued' ||
        primaryJob.status === 'running' ||
        primaryJob.status === 'completed'
      ) {
        targetResumeAt = primaryJob.runAt;
      } else if (primaryJob.status === 'failed' || primaryJob.status === 'dead_letter') {
        // Re-activate existing failed/dead_letter delay job in-place instead of inserting a duplicate row
        await tx
          .update(automationJobs)
          .set({
            status: 'queued',
            resumeFromNodeId: params.resumeFromNodeId,
            payloadJson: params.payloadJson,
            runAt: params.resumeAt,
            lockedAt: null,
            lockedByWorker: null,
            attempts: 0,
            lastError: null,
            updatedAt: now,
          })
          .where(
            and(
              eq(automationJobs.id, primaryJob.id),
              eq(automationJobs.organizationId, params.organizationId)
            )
          );
        targetResumeAt = params.resumeAt;
      }
    } else {
      const [inserted] = await tx
        .insert(automationJobs)
        .values({
          organizationId: params.organizationId,
          executionId: params.executionId,
          workflowId: params.workflowId,
          jobType: 'resume_delay',
          status: 'queued',
          idempotencyKey,
          payloadJson: params.payloadJson,
          resumeFromNodeId: params.resumeFromNodeId,
          runAt: params.resumeAt,
          maxAttempts: params.maxAttempts || 3,
          timeoutSeconds: params.timeoutSeconds || 60,
        })
        .returning({ id: automationJobs.id });
      targetJobId = inserted.id;
    }

    await tx
      .update(automationExecutions)
      .set({
        status: 'delayed',
        ...(params.elapsedDurationMs !== undefined ? { durationMs: params.elapsedDurationMs } : {}),
      })
      .where(
        and(
          eq(automationExecutions.id, params.executionId),
          eq(automationExecutions.organizationId, params.organizationId),
          sql`${automationExecutions.status} <> 'cancelled'`
        )
      );

    if (params.sourceJobId && params.sourceJobId !== targetJobId) {
      await tx
        .update(automationJobs)
        .set({ status: 'completed', lockedAt: null, lockedByWorker: null, updatedAt: now })
        .where(
          and(
            eq(automationJobs.id, params.sourceJobId),
            eq(automationJobs.organizationId, params.organizationId),
            sql`${automationJobs.status} <> 'cancelled'`
          )
        );
    }

    return {
      status: 'delayed' as const,
      jobId: targetJobId,
      idempotencyKey,
      resumeAt: targetResumeAt,
      reusedExisting,
    };
  });
}

function mapRawAutomationJobRow(row: Record<string, any>): typeof automationJobs.$inferSelect {
  return {
    id: Number(row.id),
    organizationId: Number(row.organization_id),
    executionId: Number(row.execution_id),
    workflowId: Number(row.workflow_id),
    jobType: String(row.job_type),
    status: String(row.status),
    idempotencyKey: String(row.idempotency_key),
    payloadJson: String(row.payload_json ?? '{}'),
    resumeFromNodeId: row.resume_from_node_id ? String(row.resume_from_node_id) : null,
    runAt: row.run_at instanceof Date ? row.run_at : new Date(row.run_at),
    lockedAt: row.locked_at ? (row.locked_at instanceof Date ? row.locked_at : new Date(row.locked_at)) : null,
    lockedByWorker: row.locked_by_worker ? String(row.locked_by_worker) : null,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 3),
    lastError: row.last_error ? String(row.last_error) : null,
    timeoutSeconds: Number(row.timeout_seconds ?? 60),
    createdAt: row.created_at instanceof Date ? row.created_at : new Date(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at),
  };
}

/**
 * Builds the parameterized PostgreSQL atomic claim SQL using FOR UPDATE SKIP LOCKED.
 * Compatible with both PostgreSQL (node-postgres) and PGlite in tests.
 */
export function buildAtomicClaimAutomationJobSql(params: {
  cutoffRunAt: Date;
  lockTime: Date;
  workerId: string;
  organizationId?: number;
  maxEligibleJobId?: number;
}) {
  const cutoffIso = params.cutoffRunAt.toISOString();
  const lockIso = params.lockTime.toISOString();
  const orgFilter =
    params.organizationId !== undefined
      ? sql`AND organization_id = ${params.organizationId}`
      : sql``;
  const maxIdFilter =
    params.maxEligibleJobId !== undefined
      ? sql`AND id <= ${params.maxEligibleJobId}`
      : sql``;

  return sql`
    WITH next_job AS (
      SELECT id
      FROM automation_jobs
      WHERE status = 'queued'
        AND run_at <= ${cutoffIso}::timestamp
        AND NOT EXISTS (
          SELECT 1
          FROM automation_executions AS e
          WHERE e.id = automation_jobs.execution_id
            AND e.organization_id = automation_jobs.organization_id
            AND e.status = 'cancelled'
        )
        ${orgFilter}
        ${maxIdFilter}
      ORDER BY run_at ASC, id ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE automation_jobs AS j
    SET
      status = 'running',
      locked_at = ${lockIso}::timestamp,
      locked_by_worker = ${params.workerId},
      attempts = COALESCE(j.attempts, 0) + 1,
      updated_at = ${lockIso}::timestamp
    FROM next_job
    WHERE j.id = next_job.id
      AND j.status = 'queued'
    RETURNING
      j.id,
      j.organization_id,
      j.execution_id,
      j.workflow_id,
      j.job_type,
      j.status,
      j.idempotency_key,
      j.payload_json,
      j.resume_from_node_id,
      j.run_at,
      j.locked_at,
      j.locked_by_worker,
      j.attempts,
      j.max_attempts,
      j.last_error,
      j.timeout_seconds,
      j.created_at,
      j.updated_at
  `;
}

export async function claimNextAutomationJob(params: {
  cutoffRunAt: Date;
  lockTime: Date;
  workerId: string;
  organizationId?: number;
  maxEligibleJobId?: number;
}): Promise<typeof automationJobs.$inferSelect | null> {
  const claimQuery = buildAtomicClaimAutomationJobSql(params);
  const res = (await db.execute(claimQuery)) as { rows?: Array<Record<string, any>> };
  const row = res?.rows?.[0];
  return row ? mapRawAutomationJobRow(row) : null;
}

export interface ProcessQueueDetailedResult {
  results: Array<{ jobId: number; executionId: number; status: string; error?: string }>;
  claimedCount: number;
  completedCount: number;
  retriedCount: number;
  deadLetteredCount: number;
  delayedCount: number;
  waitingApprovalCount: number;
  cancelledCount: number;
  failedCount: number;
  budgetExhausted: boolean;
  stoppedForShutdown: boolean;
  durationMs: number;
  maxJobs: number;
  maxDurationMs: number;
}

export async function processAutomationJobQueueDetailed(options?: {
  organizationId?: number;
  maxJobs?: number;
  maxDurationMs?: number;
  workerId?: string;
  approvedStepNodeId?: string;
  approvedByUserId?: number;
  nowFn?: () => number;
  jobRunner?: (
    job: typeof automationJobs.$inferSelect,
    opts?: { approvedStepNodeId?: string; approvedByUserId?: number }
  ) => Promise<{ status: string; error?: string }>;
}): Promise<ProcessQueueDetailedResult> {
  const nowFn = options?.nowFn || Date.now;
  const tickStartMs = nowFn();
  const maxJobs = Math.max(
    1,
    Math.min(Math.floor(options?.maxJobs ?? DEFAULT_WORKER_TICK_MAX_JOBS), HARD_WORKER_TICK_MAX_JOBS)
  );
  const maxDurationMs = Math.max(
    1,
    Math.min(
      Math.floor(options?.maxDurationMs ?? DEFAULT_WORKER_TICK_BUDGET_MS),
      HARD_WORKER_TICK_BUDGET_MS
    )
  );
  const workerId = sanitizeText(options?.workerId || `worker-${process.pid}`, 80);
  const cutoffRunAt = new Date(tickStartMs + 1000); // Allow 1-second clock margin for immediate jobs
  const runner = options?.jobRunner || runWorkflowExecutionGraph;

  const summary: ProcessQueueDetailedResult = {
    results: [],
    claimedCount: 0,
    completedCount: 0,
    retriedCount: 0,
    deadLetteredCount: 0,
    delayedCount: 0,
    waitingApprovalCount: 0,
    cancelledCount: 0,
    failedCount: 0,
    budgetExhausted: false,
    stoppedForShutdown: false,
    durationMs: 0,
    maxJobs,
    maxDurationMs,
  };

  if (workerShuttingDown) {
    summary.stoppedForShutdown = true;
    summary.durationMs = Math.max(0, nowFn() - tickStartMs);
    return summary;
  }

  // Snapshot the maximum queued job ID at tick start so jobs newly enqueued mid-tick
  // cannot cause an unbounded processing loop within this tick.
  const snapshotConditions = [
    eq(automationJobs.status, 'queued'),
    lte(automationJobs.runAt, cutoffRunAt),
  ];
  if (options?.organizationId !== undefined) {
    snapshotConditions.push(eq(automationJobs.organizationId, options.organizationId));
  }
  const [snapshotRow] = await db
    .select({ maxId: sql<number>`COALESCE(MAX(${automationJobs.id}), 0)::int` })
    .from(automationJobs)
    .where(and(...snapshotConditions));

  const maxEligibleJobId = Number(snapshotRow?.maxId || 0);
  if (maxEligibleJobId <= 0) {
    summary.durationMs = Math.max(0, nowFn() - tickStartMs);
    return summary;
  }

  for (let i = 0; i < maxJobs; i++) {
    if (workerShuttingDown) {
      summary.stoppedForShutdown = true;
      break;
    }

    if (nowFn() - tickStartMs >= maxDurationMs) {
      summary.budgetExhausted = true;
      break;
    }

    const claimed = await claimNextAutomationJob({
      cutoffRunAt,
      lockTime: new Date(nowFn()),
      workerId,
      organizationId: options?.organizationId,
      maxEligibleJobId,
    });

    if (!claimed) {
      break;
    }

    summary.claimedCount += 1;
    const attemptNumber = claimed.attempts;

    const executeClaimedJob = async () => {
      try {
        const outcome = await runner(claimed, {
          approvedStepNodeId: options?.approvedStepNodeId,
          approvedByUserId: options?.approvedByUserId,
        });
        const status = outcome?.status || 'completed';
        summary.results.push({
          jobId: claimed.id,
          executionId: claimed.executionId,
          status,
          ...(outcome?.error ? { error: outcome.error } : {}),
        });
        if (status === 'completed') summary.completedCount += 1;
        else if (status === 'delayed') summary.delayedCount += 1;
        else if (status === 'waiting_approval') summary.waitingApprovalCount += 1;
        else if (status === 'cancelled') summary.cancelledCount += 1;
        else if (status === 'failed') summary.failedCount += 1;
      } catch (err: any) {
        // Check if the execution or job was cancelled concurrently while the step was running
        const [currentExecState] = await db
          .select({ status: automationExecutions.status })
          .from(automationExecutions)
          .where(
            and(
              eq(automationExecutions.id, claimed.executionId),
              eq(automationExecutions.organizationId, claimed.organizationId)
            )
          );
        const [currentJobState] = await db
          .select({ status: automationJobs.status })
          .from(automationJobs)
          .where(
            and(
              eq(automationJobs.id, claimed.id),
              eq(automationJobs.organizationId, claimed.organizationId)
            )
          );

        if (currentExecState?.status === 'cancelled' || currentJobState?.status === 'cancelled') {
          await db
            .update(automationJobs)
            .set({
              status: 'cancelled',
              lockedAt: null,
              lockedByWorker: null,
              updatedAt: new Date(nowFn()),
            })
            .where(
              and(
                eq(automationJobs.id, claimed.id),
                eq(automationJobs.organizationId, claimed.organizationId)
              )
            );
          summary.cancelledCount += 1;
          summary.results.push({
            jobId: claimed.id,
            executionId: claimed.executionId,
            status: 'cancelled',
          });
          return;
        }

        const safeErrorMsg = sanitizeText(err?.message || 'Workflow step execution failed', 500);
        const maxAttempts = Math.max(1, claimed.maxAttempts || 3);

        await db.insert(automationExecutionLogs).values({
          organizationId: claimed.organizationId,
          executionId: claimed.executionId,
          stepNodeId: claimed.resumeFromNodeId || null,
          level: 'error',
          message: `Attempt ${attemptNumber}/${maxAttempts} failed: ${safeErrorMsg}`,
          metadataJson: JSON.stringify({
            attempt: attemptNumber,
            maxAttempts,
            jobId: claimed.id,
            jobType: claimed.jobType,
            resumeFromNodeId: claimed.resumeFromNodeId || null,
          }),
        });

        if (attemptNumber < maxAttempts) {
          // Exponential backoff retry: 2^attempt seconds (preserves jobType & resumeFromNodeId on claimed row)
          const backoffSec = Math.pow(2, attemptNumber);
          const nextRunAt = new Date(nowFn() + backoffSec * 1000);

          await db
            .update(automationJobs)
            .set({
              status: 'queued',
              lastError: safeErrorMsg,
              runAt: nextRunAt,
              lockedAt: null,
              lockedByWorker: null,
              updatedAt: new Date(nowFn()),
            })
            .where(
              and(
                eq(automationJobs.id, claimed.id),
                eq(automationJobs.organizationId, claimed.organizationId),
                sql`${automationJobs.status} <> 'cancelled'`
              )
            );

          await db
            .update(automationExecutions)
            .set({
              status: claimed.jobType === 'resume_delay' ? 'delayed' : 'pending',
              retryCount: attemptNumber,
              errorMessage: safeErrorMsg,
            })
            .where(
              and(
                eq(automationExecutions.id, claimed.executionId),
                eq(automationExecutions.organizationId, claimed.organizationId),
                sql`${automationExecutions.status} <> 'cancelled'`
              )
            );

          summary.retriedCount += 1;
          summary.results.push({
            jobId: claimed.id,
            executionId: claimed.executionId,
            status: 'retrying',
            error: safeErrorMsg,
          });
        } else {
          // Move to Dead-Letter Queue
          await db
            .update(automationJobs)
            .set({
              status: 'dead_letter',
              lastError: safeErrorMsg,
              lockedAt: null,
              lockedByWorker: null,
              updatedAt: new Date(nowFn()),
            })
            .where(
              and(
                eq(automationJobs.id, claimed.id),
                eq(automationJobs.organizationId, claimed.organizationId),
                sql`${automationJobs.status} <> 'cancelled'`
              )
            );

          await db
            .update(automationExecutions)
            .set({
              status: 'failed',
              retryCount: attemptNumber,
              errorMessage: safeErrorMsg,
              completedAt: new Date(nowFn()),
            })
            .where(
              and(
                eq(automationExecutions.id, claimed.executionId),
                eq(automationExecutions.organizationId, claimed.organizationId),
                sql`${automationExecutions.status} <> 'cancelled'`
              )
            );

          await db.insert(automationDeadLetterJobs).values({
            organizationId: claimed.organizationId,
            originalJobId: claimed.id,
            executionId: claimed.executionId,
            workflowId: claimed.workflowId,
            payloadJson: claimed.payloadJson,
            failureReason: safeErrorMsg,
            attempts: attemptNumber,
            status: 'dead_letter',
          });

          summary.deadLetteredCount += 1;
          summary.results.push({
            jobId: claimed.id,
            executionId: claimed.executionId,
            status: 'dead_letter',
            error: safeErrorMsg,
          });
        }
      }
    };

    activeWorkerLockOwners.add(workerId);
    const jobPromise = executeClaimedJob();
    activeWorkerJobPromises.add(jobPromise);
    try {
      await jobPromise;
    } finally {
      activeWorkerJobPromises.delete(jobPromise);
      if (activeWorkerJobPromises.size === 0) {
        activeWorkerLockOwners.delete(workerId);
      }
    }
  }

  summary.durationMs = Math.max(0, nowFn() - tickStartMs);
  return summary;
}

export async function processAutomationJobQueue(options?: {
  organizationId?: number;
  maxJobs?: number;
  maxDurationMs?: number;
  workerId?: string;
  approvedStepNodeId?: string;
  approvedByUserId?: number;
  nowFn?: () => number;
}) {
  const detailed = await processAutomationJobQueueDetailed(options);
  return detailed.results;
}

/**
 * Worker restart recovery: recovers jobs stuck in 'running' state using strict CAS
 * conditions and transitions attempt-exhausted stale jobs to the Dead-Letter Queue.
 */
export async function recoverStaleWorkerJobs(
  staleThresholdOrOptions:
    | number
    | {
        staleThresholdSeconds?: number;
        batchLimit?: number;
        organizationId?: number;
        nowMs?: number;
      } = DEFAULT_STALE_LOCK_THRESHOLD_SECONDS
): Promise<{ recoveredCount: number; deadLetteredCount: number; inspectedCount: number }> {
  const opts =
    typeof staleThresholdOrOptions === 'number'
      ? { staleThresholdSeconds: staleThresholdOrOptions }
      : staleThresholdOrOptions || {};

  const staleThresholdSeconds = Math.max(
    1,
    Math.floor(opts.staleThresholdSeconds ?? DEFAULT_STALE_LOCK_THRESHOLD_SECONDS)
  );
  const batchLimit = Math.max(
    1,
    Math.min(
      Math.floor(opts.batchLimit ?? DEFAULT_STALE_RECOVERY_BATCH_LIMIT),
      HARD_STALE_RECOVERY_BATCH_LIMIT
    )
  );
  const nowMs = opts.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const cutoff = new Date(nowMs - staleThresholdSeconds * 1000);

  const selectConditions = [
    eq(automationJobs.status, 'running'),
    isNotNull(automationJobs.lockedAt),
    lte(automationJobs.lockedAt, cutoff),
  ];
  if (opts.organizationId !== undefined) {
    selectConditions.push(eq(automationJobs.organizationId, opts.organizationId));
  }

  const stuckJobs = await db
    .select()
    .from(automationJobs)
    .where(and(...selectConditions))
    .orderBy(asc(automationJobs.lockedAt), asc(automationJobs.id))
    .limit(batchLimit);

  let recoveredCount = 0;
  let deadLetteredCount = 0;

  for (const job of stuckJobs) {
    if (!job.lockedAt) continue;
    const maxAttempts = Math.max(1, job.maxAttempts || 3);
    const attempts = Math.max(0, job.attempts || 0);
    const isExhausted = attempts >= maxAttempts;

    const casConditions = [
      eq(automationJobs.id, job.id),
      eq(automationJobs.organizationId, job.organizationId),
      eq(automationJobs.status, 'running'),
      eq(automationJobs.lockedAt, job.lockedAt),
      lte(automationJobs.lockedAt, cutoff),
    ];

    if (isExhausted) {
      const failureReason = `Job exhausted max attempts (${attempts}/${maxAttempts}) after stale worker lock.`;
      const transitioned = await db.transaction(async (tx) => {
        const [updatedJob] = await tx
          .update(automationJobs)
          .set({
            status: 'dead_letter',
            lockedAt: null,
            lockedByWorker: null,
            lastError: failureReason,
            updatedAt: now,
          })
          .where(and(...casConditions))
          .returning();

        if (!updatedJob) {
          return false;
        }

        await tx
          .update(automationExecutions)
          .set({
            status: 'failed',
            retryCount: attempts,
            errorMessage: failureReason,
            completedAt: now,
          })
          .where(
            and(
              eq(automationExecutions.id, updatedJob.executionId),
              eq(automationExecutions.organizationId, updatedJob.organizationId)
            )
          );

        await tx.insert(automationDeadLetterJobs).values({
          organizationId: updatedJob.organizationId,
          originalJobId: updatedJob.id,
          executionId: updatedJob.executionId,
          workflowId: updatedJob.workflowId,
          payloadJson: updatedJob.payloadJson,
          failureReason,
          attempts,
          status: 'dead_letter',
        });

        await tx.insert(automationExecutionLogs).values({
          organizationId: updatedJob.organizationId,
          executionId: updatedJob.executionId,
          level: 'error',
          message: failureReason,
          metadataJson: JSON.stringify({
            originalJobId: updatedJob.id,
            attempts,
            maxAttempts,
          }),
        });

        return true;
      });

      if (transitioned) {
        deadLetteredCount += 1;
      }
    } else {
      const recoveryMsg = 'Recovered from stale worker lock after restart or timeout.';
      const recovered = await db.transaction(async (tx) => {
        const [updatedJob] = await tx
          .update(automationJobs)
          .set({
            status: 'queued',
            lockedAt: null,
            lockedByWorker: null,
            runAt: now,
            lastError: recoveryMsg,
            updatedAt: now,
          })
          .where(and(...casConditions))
          .returning();

        if (!updatedJob) {
          return false;
        }

        await tx
          .update(automationExecutions)
          .set({
            status: 'pending',
            retryCount: attempts,
            errorMessage: recoveryMsg,
          })
          .where(
            and(
              eq(automationExecutions.id, updatedJob.executionId),
              eq(automationExecutions.organizationId, updatedJob.organizationId),
              eq(automationExecutions.status, 'running')
            )
          );

        await tx.insert(automationExecutionLogs).values({
          organizationId: updatedJob.organizationId,
          executionId: updatedJob.executionId,
          level: 'warn',
          message: recoveryMsg,
          metadataJson: JSON.stringify({
            jobId: updatedJob.id,
            attempts,
            maxAttempts,
          }),
        });

        return true;
      });

      if (recovered) {
        recoveredCount += 1;
      }
    }
  }

  return {
    recoveredCount,
    deadLetteredCount,
    inspectedCount: stuckJobs.length,
  };
}

export interface BoundedWorkerTickSummary {
  status: 'ok' | 'shutting_down';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  staleRecovery: {
    recoveredCount: number;
    deadLetteredCount: number;
  };
  scheduleEvaluation: {
    evaluatedCount: number;
    enqueuedCount: number;
    duplicateSkippedCount: number;
    invalidCount: number;
    inactiveSkippedCount: number;
    quotaSkippedCount: number;
    lockedSkippedCount: number;
    budgetExhausted: boolean;
  };
  reportScheduling?: ReportScheduleTickSummary;
  queue: {
    claimedCount: number;
    completedCount: number;
    retriedCount: number;
    deadLetteredCount: number;
    delayedCount: number;
    waitingApprovalCount: number;
    cancelledCount: number;
    failedCount: number;
    budgetExhausted: boolean;
    maxJobs: number;
    maxDurationMs: number;
  };
}

/**
 * Executes a single bounded, externally triggered worker tick across all tenants:
 * 1) Recovers stale locked jobs with CAS & DLQ exhaustion safety
 * 2) Evaluates due scheduled automation triggers (datetime/daily/weekly/monthly) with duplicate protection
 * 3) Drains due queued jobs using FOR UPDATE SKIP LOCKED within a strict time & job budget
 * 4) Persists truthful worker heartbeat metadata in platform_settings
 * Returns a strictly sanitized summary with zero tenant IDs, payloads, or secrets.
 */
export async function runBoundedWorkerTick(options?: {
  maxJobs?: number;
  maxDurationMs?: number;
  maxScheduleTriggers?: number;
  maxScheduleDurationMs?: number;
  staleThresholdSeconds?: number;
  workerId?: string;
  nowFn?: () => number;
}): Promise<BoundedWorkerTickSummary> {
  const nowFn = options?.nowFn || Date.now;
  const startedMs = nowFn();
  const startedAt = new Date(startedMs).toISOString();
  const maxJobs = Math.max(
    1,
    Math.min(Math.floor(options?.maxJobs ?? DEFAULT_WORKER_TICK_MAX_JOBS), HARD_WORKER_TICK_MAX_JOBS)
  );
  const maxDurationMs = Math.max(
    1,
    Math.min(
      Math.floor(options?.maxDurationMs ?? DEFAULT_WORKER_TICK_BUDGET_MS),
      HARD_WORKER_TICK_BUDGET_MS
    )
  );
  const workerId = sanitizeText(options?.workerId || `tick-worker-${process.pid}`, 80);

  const emptyScheduleEval: ScheduleEvaluationSummary = {
    evaluatedCount: 0,
    enqueuedCount: 0,
    duplicateSkippedCount: 0,
    invalidCount: 0,
    inactiveSkippedCount: 0,
    quotaSkippedCount: 0,
    lockedSkippedCount: 0,
    budgetExhausted: false,
    durationMs: 0,
  };

  const emptyReportEval: ReportScheduleTickSummary = {
    evaluatedCount: 0,
    executedSuccessCount: 0,
    executedFailureCount: 0,
    duplicateSkippedCount: 0,
    lockedSkippedCount: 0,
    recoveredStaleCount: 0,
    purgedExpiredArtifactsCount: 0,
    durationMs: 0,
  };

  if (workerShuttingDown) {
    const finishedMs = nowFn();
    return {
      status: 'shutting_down',
      startedAt,
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: Math.max(0, finishedMs - startedMs),
      staleRecovery: { recoveredCount: 0, deadLetteredCount: 0 },
      scheduleEvaluation: {
        evaluatedCount: 0,
        enqueuedCount: 0,
        duplicateSkippedCount: 0,
        invalidCount: 0,
        inactiveSkippedCount: 0,
        quotaSkippedCount: 0,
        lockedSkippedCount: 0,
        budgetExhausted: false,
      },
      reportScheduling: emptyReportEval,
      queue: {
        claimedCount: 0,
        completedCount: 0,
        retriedCount: 0,
        deadLetteredCount: 0,
        delayedCount: 0,
        waitingApprovalCount: 0,
        cancelledCount: 0,
        failedCount: 0,
        budgetExhausted: false,
        maxJobs,
        maxDurationMs,
      },
    };
  }

  const staleRecovery = await recoverStaleWorkerJobs({
    staleThresholdSeconds: options?.staleThresholdSeconds ?? DEFAULT_STALE_LOCK_THRESHOLD_SECONDS,
    batchLimit: DEFAULT_STALE_RECOVERY_BATCH_LIMIT,
    nowMs: nowFn(),
  });

  const elapsedAfterRecovery = Math.max(0, nowFn() - startedMs);
  const remainingAfterRecovery = maxDurationMs - elapsedAfterRecovery;

  let scheduleEval: ScheduleEvaluationSummary = emptyScheduleEval;
  let reportScheduleEval: ReportScheduleTickSummary = emptyReportEval;
  if (remainingAfterRecovery <= 0 || workerShuttingDown) {
    scheduleEval = {
      ...emptyScheduleEval,
      budgetExhausted: remainingAfterRecovery <= 0,
    };
  } else {
    const boundedScheduleBudgetMs = Math.min(
      options?.maxScheduleDurationMs ?? DEFAULT_SCHEDULE_EVAL_BUDGET_MS,
      Math.max(1, Math.floor(remainingAfterRecovery * 0.4))
    );
    scheduleEval = await evaluateDueScheduleTriggers({
      maxTriggers: options?.maxScheduleTriggers ?? DEFAULT_SCHEDULE_EVAL_BATCH_LIMIT,
      maxDurationMs: boundedScheduleBudgetMs,
      nowFn,
      shouldStop: () => workerShuttingDown,
    });

    if (!workerShuttingDown) {
      reportScheduleEval = await evaluateDueReportSchedules({
        maxSchedules: 10,
        maxDurationMs: Math.max(50, boundedScheduleBudgetMs),
        nowFn,
        shouldStop: () => workerShuttingDown,
      });
    }
  }

  const elapsedAfterSchedules = Math.max(0, nowFn() - startedMs);
  const remainingBudgetMs = maxDurationMs - elapsedAfterSchedules;

  let queueResult: ProcessQueueDetailedResult;
  if (remainingBudgetMs <= 0 || workerShuttingDown) {
    queueResult = {
      results: [],
      claimedCount: 0,
      completedCount: 0,
      retriedCount: 0,
      deadLetteredCount: 0,
      delayedCount: 0,
      waitingApprovalCount: 0,
      cancelledCount: 0,
      failedCount: 0,
      budgetExhausted: remainingBudgetMs <= 0,
      stoppedForShutdown: workerShuttingDown,
      durationMs: 0,
      maxJobs,
      maxDurationMs,
    };
  } else {
    queueResult = await processAutomationJobQueueDetailed({
      maxJobs,
      maxDurationMs: remainingBudgetMs,
      workerId,
      nowFn,
    });
  }

  const finishedMs = nowFn();
  const finishedAt = new Date(finishedMs).toISOString();
  const durationMs = Math.max(0, finishedMs - startedMs);

  await recordWorkerHeartbeat({
    lastTickStartedAt: startedAt,
    lastTickCompletedAt: finishedAt,
    lastTickDurationMs: durationMs,
    lastTickStatus: 'ok',
    workerId,
    claimedCount: queueResult.claimedCount,
    recoveredCount: staleRecovery.recoveredCount + reportScheduleEval.recoveredStaleCount,
    deadLetteredCount: staleRecovery.deadLetteredCount + queueResult.deadLetteredCount,
    reportSchedulesEvaluated: reportScheduleEval.evaluatedCount,
    reportSchedulesExecuted: reportScheduleEval.executedSuccessCount,
    reportSchedulesFailed: reportScheduleEval.executedFailureCount,
  });

  return {
    status: queueResult.stoppedForShutdown ? 'shutting_down' : 'ok',
    startedAt,
    finishedAt,
    durationMs,
    staleRecovery: {
      recoveredCount: staleRecovery.recoveredCount,
      deadLetteredCount: staleRecovery.deadLetteredCount,
    },
    scheduleEvaluation: {
      evaluatedCount: scheduleEval.evaluatedCount,
      enqueuedCount: scheduleEval.enqueuedCount,
      duplicateSkippedCount: scheduleEval.duplicateSkippedCount,
      invalidCount: scheduleEval.invalidCount,
      inactiveSkippedCount: scheduleEval.inactiveSkippedCount,
      quotaSkippedCount: scheduleEval.quotaSkippedCount,
      lockedSkippedCount: scheduleEval.lockedSkippedCount,
      budgetExhausted: scheduleEval.budgetExhausted,
    },
    reportScheduling: reportScheduleEval,
    queue: {
      claimedCount: queueResult.claimedCount,
      completedCount: queueResult.completedCount,
      retriedCount: queueResult.retriedCount,
      deadLetteredCount: queueResult.deadLetteredCount,
      delayedCount: queueResult.delayedCount,
      waitingApprovalCount: queueResult.waitingApprovalCount,
      cancelledCount: queueResult.cancelledCount,
      failedCount: queueResult.failedCount,
      budgetExhausted: queueResult.budgetExhausted,
      maxJobs,
      maxDurationMs,
    },
  };
}

/**
 * Approval Decision Handler (Approve or Reject a paused workflow step)
 */
export async function decideWorkflowApproval(
  organizationId: number,
  userId: number,
  userEmail: string,
  approvalId: number,
  decision: 'approved' | 'rejected',
  decisionNote?: string,
  options?: { executeImmediately?: boolean }
) {
  const [approval] = await db
    .select()
    .from(automationApprovals)
    .where(
      and(
        eq(automationApprovals.id, approvalId),
        eq(automationApprovals.organizationId, organizationId)
      )
    );

  if (!approval) {
    throw new AppSecurityError(404, 'APPROVAL_NOT_FOUND', 'Approval request not found in this organization.');
  }
  if (approval.status !== 'pending') {
    throw new AppSecurityError(400, 'APPROVAL_ALREADY_DECIDED', `Approval is already ${approval.status}.`);
  }

  // Atomic CAS transition so concurrent approval requests cannot both decide or enqueue duplicates
  const [updatedApproval] = await db
    .update(automationApprovals)
    .set({
      status: decision,
      decidedByUserId: userId,
      decidedByEmail: userEmail,
      decisionNote: sanitizeText(decisionNote || '', 400),
      decidedAt: new Date(),
    })
    .where(
      and(
        eq(automationApprovals.id, approval.id),
        eq(automationApprovals.organizationId, organizationId),
        eq(automationApprovals.status, 'pending')
      )
    )
    .returning();

  if (!updatedApproval) {
    throw new AppSecurityError(400, 'APPROVAL_ALREADY_DECIDED', 'Approval has already been decided.');
  }

  await db.insert(auditLogs).values({
    organizationId,
    actorUserId: userId,
    actorEmail: userEmail,
    action: `automation.approval.${decision}`,
    entityType: 'automation_approval',
    entityId: String(approval.id),
    metadataJson: JSON.stringify({
      executionId: approval.executionId,
      workflowId: approval.workflowId,
      stepNodeId: approval.stepNodeId,
      decisionNote,
    }),
  });

  if (decision === 'rejected') {
    await db
      .update(automationExecutions)
      .set({
        status: 'cancelled',
        errorMessage: `Rejected by ${userEmail}: ${decisionNote || 'Approval denied'}`,
        completedAt: new Date(),
      })
      .where(
        and(
          eq(automationExecutions.id, approval.executionId),
          eq(automationExecutions.organizationId, organizationId)
        )
      );

    await db.insert(automationExecutionLogs).values({
      organizationId,
      executionId: approval.executionId,
      stepNodeId: approval.stepNodeId,
      level: 'warn',
      message: `Approval rejected by ${userEmail}. Workflow execution cancelled.`,
      metadataJson: JSON.stringify({ decisionNote }),
    });

    return { approval: updatedApproval, executionStatus: 'cancelled' };
  }

  // If approved, enqueue a single deterministic resume job referencing the persisted approval ID
  const [exec] = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.id, approval.executionId),
        eq(automationExecutions.organizationId, organizationId)
      )
    );

  if (exec) {
    const resumeIdempotencyKey = `resume_approval:${approval.id}`;
    const [existingResumeJob] = await db
      .select({ id: automationJobs.id })
      .from(automationJobs)
      .where(
        and(
          eq(automationJobs.organizationId, organizationId),
          eq(automationJobs.executionId, exec.id),
          eq(automationJobs.idempotencyKey, resumeIdempotencyKey)
        )
      )
      .limit(1);

    if (!existingResumeJob) {
      let basePayload: Record<string, any> = {};
      try {
        basePayload = JSON.parse(exec.payloadJson || '{}');
      } catch {
        basePayload = {};
      }

      await db.insert(automationJobs).values({
        organizationId,
        executionId: exec.id,
        workflowId: exec.workflowId,
        jobType: 'resume_approval',
        status: 'queued',
        idempotencyKey: resumeIdempotencyKey,
        payloadJson: JSON.stringify({
          ...basePayload,
          _approvalId: approval.id,
          _approvedStepNodeId: approval.stepNodeId,
        }),
        resumeFromNodeId: approval.stepNodeId,
        runAt: new Date(),
        maxAttempts: 3,
        timeoutSeconds: 60,
      });
    }

    if (options?.executeImmediately !== false) {
      await processAutomationJobQueue({
        organizationId,
        maxJobs: 5,
      });
    }
  }

  const [refreshedExec] = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.id, approval.executionId),
        eq(automationExecutions.organizationId, organizationId)
      )
    );

  return {
    approval: updatedApproval,
    executionStatus: refreshedExec?.status || 'completed',
  };
}

/**
 * Cancel an in-flight or waiting workflow execution
 */
export async function cancelWorkflowExecution(
  organizationId: number,
  userId: number,
  userEmail: string,
  executionId: number
) {
  const [exec] = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.id, executionId),
        eq(automationExecutions.organizationId, organizationId)
      )
    );
  if (!exec) {
    throw new AppSecurityError(404, 'EXECUTION_NOT_FOUND', 'Workflow execution not found.');
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(automationExecutions)
      .set({
        status: 'cancelled',
        completedAt: now,
      })
      .where(
        and(
          eq(automationExecutions.id, exec.id),
          eq(automationExecutions.organizationId, organizationId)
        )
      );

    await tx
      .update(automationJobs)
      .set({
        status: 'cancelled',
        lockedAt: null,
        lockedByWorker: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(automationJobs.organizationId, organizationId),
          eq(automationJobs.executionId, exec.id),
          inArray(automationJobs.status, ['queued', 'running'])
        )
      );

    await tx.insert(automationExecutionLogs).values({
      organizationId,
      executionId: exec.id,
      level: 'warn',
      message: `Workflow execution cancelled by ${userEmail}.`,
      metadataJson: JSON.stringify({ userId }),
    });
  });

  return { executionId: exec.id, status: 'cancelled' };
}

/**
 * Retry a failed execution or requeue a dead-letter job.
 * Preserves `resume_delay` jobType, `resumeFromNodeId`, and pinned `execution.workflowVersion`
 * so retrying a post-delay failure never restarts from the trigger node.
 */
export async function retryFailedExecution(
  organizationId: number,
  userId: number,
  userEmail: string,
  executionId: number
) {
  const [exec] = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.id, executionId),
        eq(automationExecutions.organizationId, organizationId)
      )
    );
  if (!exec) {
    throw new AppSecurityError(404, 'EXECUTION_NOT_FOUND', 'Workflow execution not found.');
  }
  if (exec.status === 'cancelled') {
    throw new AppSecurityError(400, 'EXECUTION_CANCELLED', 'Cancelled workflow executions cannot be retried.');
  }

  // Locate the most recent failed or dead-lettered job for this execution
  const [failedJob] = await db
    .select()
    .from(automationJobs)
    .where(
      and(
        eq(automationJobs.organizationId, organizationId),
        eq(automationJobs.executionId, exec.id),
        inArray(automationJobs.status, ['dead_letter', 'failed'])
      )
    )
    .orderBy(desc(automationJobs.id))
    .limit(1);

  const isResumeDelayRetry = failedJob?.jobType === 'resume_delay';
  const now = new Date();

  await db
    .update(automationExecutions)
    .set({
      status: isResumeDelayRetry ? 'delayed' : 'pending',
      errorMessage: null,
      completedAt: null,
    })
    .where(
      and(
        eq(automationExecutions.id, exec.id),
        eq(automationExecutions.organizationId, organizationId)
      )
    );

  await db
    .update(automationDeadLetterJobs)
    .set({
      status: 'requeued',
      requeuedAt: now,
    })
    .where(
      and(
        eq(automationDeadLetterJobs.organizationId, organizationId),
        eq(automationDeadLetterJobs.executionId, exec.id)
      )
    );

  if (failedJob && isResumeDelayRetry) {
    // Requeue existing resume_delay job in place so resumeFromNodeId & idempotencyKey are preserved
    await db
      .update(automationJobs)
      .set({
        status: 'queued',
        attempts: 0,
        lastError: null,
        lockedAt: null,
        lockedByWorker: null,
        runAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(automationJobs.id, failedJob.id),
          eq(automationJobs.organizationId, organizationId)
        )
      );
  } else if (failedJob) {
    await db
      .update(automationJobs)
      .set({
        status: 'queued',
        attempts: 0,
        lastError: null,
        lockedAt: null,
        lockedByWorker: null,
        runAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(automationJobs.id, failedJob.id),
          eq(automationJobs.organizationId, organizationId)
        )
      );
  } else {
    await db.insert(automationJobs).values({
      organizationId,
      executionId: exec.id,
      workflowId: exec.workflowId,
      jobType: 'execute_workflow',
      status: 'queued',
      idempotencyKey: `manual_retry:${exec.id}:${Date.now()}`,
      payloadJson: exec.payloadJson,
      runAt: now,
      maxAttempts: 3,
      timeoutSeconds: 60,
    });
  }

  await db.insert(automationExecutionLogs).values({
    organizationId,
    executionId: exec.id,
    stepNodeId: failedJob?.resumeFromNodeId || null,
    level: 'info',
    message: `Manual retry initiated by ${userEmail}.`,
    metadataJson: JSON.stringify({
      userId,
      requeuedJobId: failedJob?.id ?? null,
      jobType: failedJob?.jobType ?? 'execute_workflow',
      resumeFromNodeId: failedJob?.resumeFromNodeId ?? null,
    }),
  });

  await processAutomationJobQueue({ organizationId, maxJobs: 3 });

  const [updatedExec] = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.id, exec.id),
        eq(automationExecutions.organizationId, organizationId)
      )
    );

  return updatedExec;
}

// ============================================================================
// WORKFLOW MONITORING & OBSERVABILITY (MODULE 6)
// ============================================================================

export async function getAutomationDashboardBundle(organizationId: number) {
  const [
    workflowRows,
    executionRows,
    stepRows,
    jobRows,
    dlqRows,
    approvalRows,
    logRows,
  ] = await Promise.all([
    db
      .select()
      .from(automationWorkflows)
      .where(eq(automationWorkflows.organizationId, organizationId))
      .orderBy(desc(automationWorkflows.updatedAt), desc(automationWorkflows.id)),
    db
      .select()
      .from(automationExecutions)
      .where(eq(automationExecutions.organizationId, organizationId))
      .orderBy(desc(automationExecutions.createdAt))
      .limit(100),
    db
      .select()
      .from(automationExecutionSteps)
      .where(eq(automationExecutionSteps.organizationId, organizationId))
      .orderBy(asc(automationExecutionSteps.id))
      .limit(400),
    db
      .select()
      .from(automationJobs)
      .where(eq(automationJobs.organizationId, organizationId))
      .orderBy(desc(automationJobs.createdAt))
      .limit(100),
    db
      .select()
      .from(automationDeadLetterJobs)
      .where(eq(automationDeadLetterJobs.organizationId, organizationId))
      .orderBy(desc(automationDeadLetterJobs.failedAt))
      .limit(50),
    db
      .select()
      .from(automationApprovals)
      .where(eq(automationApprovals.organizationId, organizationId))
      .orderBy(desc(automationApprovals.createdAt))
      .limit(50),
    db
      .select()
      .from(automationExecutionLogs)
      .where(eq(automationExecutionLogs.organizationId, organizationId))
      .orderBy(desc(automationExecutionLogs.createdAt))
      .limit(150),
  ]);

  const workflows = workflowRows.map(formatWorkflowRecord);
  const wfNameMap = new Map<number, string>(workflows.map((w) => [w.id, w.name]));

  const totalWorkflows = workflows.length;
  const activeWorkflows = workflows.filter((w) => w.isActive && w.status === 'active').length;
  const inactiveWorkflows = totalWorkflows - activeWorkflows;

  const successfulExecutions = executionRows.filter((e) => e.status === 'completed').length;
  const failedExecutions = executionRows.filter((e) => e.status === 'failed').length;
  const pendingOrRunningJobs = jobRows.filter((j) => j.status === 'queued' || j.status === 'running').length;
  const totalRetries = executionRows.reduce((acc, e) => acc + Number(e.retryCount || 0), 0);

  const completedWithDuration = executionRows.filter((e) => e.status === 'completed' && e.durationMs > 0);
  const averageExecutionDurationMs =
    completedWithDuration.length > 0
      ? Math.round(
          completedWithDuration.reduce((sum, e) => sum + Number(e.durationMs || 0), 0) /
            completedWithDuration.length
        )
      : 0;

  const stepsByExec = new Map<number, Array<typeof automationExecutionSteps.$inferSelect>>();
  for (const s of stepRows) {
    const arr = stepsByExec.get(s.executionId) || [];
    arr.push(s);
    stepsByExec.set(s.executionId, arr);
  }

  const logsByExec = new Map<number, Array<typeof automationExecutionLogs.$inferSelect>>();
  for (const l of logRows) {
    const arr = logsByExec.get(l.executionId) || [];
    arr.push(l);
    logsByExec.set(l.executionId, arr);
  }

  const executions = executionRows.map((e) => ({
    id: e.id,
    workflowId: e.workflowId,
    workflowName: wfNameMap.get(e.workflowId) || `Workflow #${e.workflowId}`,
    workflowVersion: e.workflowVersion,
    triggerEvent: e.triggerEvent,
    triggerSourceId: e.triggerSourceId,
    status: e.status as
      | 'pending'
      | 'running'
      | 'waiting_approval'
      | 'delayed'
      | 'completed'
      | 'failed'
      | 'cancelled',
    retryCount: e.retryCount,
    durationMs: e.durationMs,
    errorMessage: e.errorMessage || null,
    startedAt: e.startedAt.toISOString(),
    completedAt: e.completedAt ? e.completedAt.toISOString() : null,
    steps: (stepsByExec.get(e.id) || []).map((s) => ({
      id: s.id,
      nodeId: s.nodeId,
      nodeType: s.nodeType,
      nodeLabel: s.nodeLabel,
      status: s.status,
      branchTaken: s.branchTaken,
      durationMs: s.durationMs,
      errorMessage: s.errorMessage,
      input: safeJsonParse(s.inputJson),
      output: safeJsonParse(s.outputJson),
      startedAt: s.startedAt.toISOString(),
    })),
    logs: (logsByExec.get(e.id) || []).map((l) => ({
      id: l.id,
      stepNodeId: l.stepNodeId,
      level: l.level,
      message: l.message,
      createdAt: l.createdAt.toISOString(),
    })),
  }));

  const deadLetterJobs = dlqRows.map((d) => ({
    id: d.id,
    originalJobId: d.originalJobId,
    executionId: d.executionId,
    workflowId: d.workflowId,
    workflowName: wfNameMap.get(d.workflowId) || `Workflow #${d.workflowId}`,
    failureReason: d.failureReason,
    attempts: d.attempts,
    status: d.status,
    failedAt: d.failedAt.toISOString(),
    requeuedAt: d.requeuedAt ? d.requeuedAt.toISOString() : null,
  }));

  const approvals = approvalRows.map((a) => ({
    id: a.id,
    executionId: a.executionId,
    workflowId: a.workflowId,
    workflowName: wfNameMap.get(a.workflowId) || `Workflow #${a.workflowId}`,
    stepNodeId: a.stepNodeId,
    actionType: a.actionType,
    actionSummary: a.actionSummary,
    status: a.status as 'pending' | 'approved' | 'rejected',
    requestedByEmail: a.requestedByEmail,
    decidedByEmail: a.decidedByEmail || null,
    decisionNote: a.decisionNote || null,
    createdAt: a.createdAt.toISOString(),
    decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
  }));

  return {
    metrics: {
      totalWorkflows,
      activeWorkflows,
      inactiveWorkflows,
      successfulExecutions,
      failedExecutions,
      pendingOrRunningJobs,
      totalRetries,
      averageExecutionDurationMs,
      pendingApprovalsCount: approvals.filter((a) => a.status === 'pending').length,
      deadLetterCount: deadLetterJobs.filter((d) => d.status === 'dead_letter').length,
    },
    workflows,
    executions,
    deadLetterJobs,
    approvals,
    templates: PREBUILT_WORKFLOW_TEMPLATES,
    catalog: {
      eventTriggers: SUPPORTED_EVENT_TRIGGERS,
      timeTriggers: SUPPORTED_TIME_TRIGGERS,
      conditionOperators: ALLOWED_CONDITION_OPERATORS,
      actions: SUPPORTED_ACTIONS,
    },
  };
}

function safeJsonParse(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

// ============================================================================
// AI WORKFLOW GENERATOR (MODULE 7 - GEMINI STRUCTURED WORKFLOW SYNTHESIS)
// ============================================================================

export async function generateWorkflowWithAi(
  organizationId: number,
  promptText: string,
  apiKey?: string
): Promise<{
  name: string;
  description: string;
  explanation: string;
  triggerEvent: string;
  actionSummary: string;
  status: 'draft';
  isActive: false;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  validation: WorkflowValidationResult;
}> {
  const cleanPrompt = sanitizeText(promptText, 800);
  if (!cleanPrompt) {
    throw new AppSecurityError(400, 'EMPTY_AI_PROMPT', 'Please provide a natural language description of the workflow.');
  }

  let generated: {
    name: string;
    description: string;
    explanation: string;
    triggerEvent: string;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
  } | null = null;

  const effectiveKey = apiKey || process.env.GEMINI_API_KEY;
  if (effectiveKey && process.env.NODE_ENV !== 'test') {
    try {
      const ai = new GoogleGenAI({ apiKey: effectiveKey });
      const systemInstruction = `You are the NEXORA Enterprise Workflow Architect.
Convert the user's natural language request into a valid, safe, structured workflow DAG.
Rules:
1. Allowed node types: trigger, condition, action, delay, approval, completion.
2. Allowed triggerEvent keys: ${ALL_SUPPORTED_TRIGGERS.map((t) => t.key).join(', ')}.
3. Allowed condition operators: ${ALLOWED_CONDITION_OPERATORS.join(', ')}.
4. Allowed actionType keys: ${SUPPORTED_ACTIONS.map((a) => a.key).join(', ')}.
5. Any financial, invoice, payment, or sensitive operation MUST include an 'approval' node or requiresApproval=true.
6. Always end with a 'completion' node.`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: cleanPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              description: { type: Type.STRING },
              explanation: { type: Type.STRING },
              triggerEvent: { type: Type.STRING },
              nodes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    type: { type: Type.STRING },
                    label: { type: Type.STRING },
                    positionX: { type: Type.NUMBER },
                    positionY: { type: Type.NUMBER },
                    triggerEvent: { type: Type.STRING },
                    actionType: { type: Type.STRING },
                    field: { type: Type.STRING },
                    operator: { type: Type.STRING },
                    value: { type: Type.STRING },
                    delayMinutes: { type: Type.NUMBER },
                    requiresApproval: { type: Type.BOOLEAN },
                    messageTemplate: { type: Type.STRING },
                  },
                  required: ['id', 'type', 'label'],
                },
              },
              edges: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    source: { type: Type.STRING },
                    target: { type: Type.STRING },
                    branch: { type: Type.STRING },
                    label: { type: Type.STRING },
                  },
                  required: ['id', 'source', 'target'],
                },
              },
            },
            required: ['name', 'description', 'explanation', 'triggerEvent', 'nodes', 'edges'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}');
      if (parsed && Array.isArray(parsed.nodes) && parsed.nodes.length >= 2) {
        const mappedNodes: WorkflowNode[] = parsed.nodes.map((n: any, idx: number) => ({
          id: String(n.id || `node_${idx + 1}`),
          type: ALLOWED_NODE_CATEGORIES.includes(n.type) ? n.type : 'action',
          label: sanitizeText(n.label || `Step ${idx + 1}`, 100),
          position: {
            x: Number(n.positionX) || 80 + idx * 270,
            y: Number(n.positionY) || 180,
          },
          config: {
            triggerEvent: n.triggerEvent ? normalizeTriggerKey(n.triggerEvent) : undefined,
            actionType: SUPPORTED_ACTIONS.some((a) => a.key === n.actionType)
              ? n.actionType
              : n.type === 'action'
              ? 'create_notification'
              : undefined,
            conditions:
              n.type === 'condition' && n.field
                ? [
                    {
                      field: n.field,
                      operator: ALLOWED_CONDITION_OPERATORS.includes(n.operator) ? n.operator : 'equals',
                      value: n.value ?? '',
                    },
                  ]
                : undefined,
            delayMinutes: n.delayMinutes ? Number(n.delayMinutes) : undefined,
            requiresApproval: Boolean(n.requiresApproval),
            messageTemplate: n.messageTemplate || undefined,
          },
        }));

        generated = {
          name: sanitizeText(parsed.name || 'AI Generated Workflow', 120),
          description: sanitizeText(parsed.description || cleanPrompt, 400),
          explanation: sanitizeText(parsed.explanation || 'Generated and validated against workspace schema.', 600),
          triggerEvent: normalizeTriggerKey(parsed.triggerEvent || 'customer.created'),
          nodes: mappedNodes,
          edges: parsed.edges.map((e: any, idx: number) => ({
            id: String(e.id || `edge_${idx + 1}`),
            source: String(e.source),
            target: String(e.target),
            branch: e.branch === 'true' || e.branch === 'false' ? e.branch : 'default',
            label: e.label || undefined,
          })),
        };
      }
    } catch {
      // Fall through to deterministic structured synthesizer
    }
  }

  if (!generated) {
    generated = synthesizeDeterministicWorkflowFromPrompt(cleanPrompt);
  }

  const validation = validateWorkflowDefinition(generated.nodes, generated.edges);
  const actionSummary = generated.nodes
    .filter((n) => n.type === 'action' || n.type === 'approval')
    .map((n) => n.label)
    .join(' -> ');

  // CRITICAL RULE: AI must NEVER activate or execute a workflow without explicit user approval.
  return {
    name: generated.name,
    description: generated.description,
    explanation: generated.explanation,
    triggerEvent: generated.triggerEvent,
    actionSummary: actionSummary || 'AI synthesized workflow',
    status: 'draft',
    isActive: false,
    nodes: generated.nodes,
    edges: generated.edges,
    validation,
  };
}

function synthesizeDeterministicWorkflowFromPrompt(prompt: string): {
  name: string;
  description: string;
  explanation: string;
  triggerEvent: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
} {
  const lower = prompt.toLowerCase();

  if (lower.includes('invoice') && lower.includes('overdue')) {
    return {
      name: 'Overdue Invoice WhatsApp & Finance Escalation',
      description: prompt,
      explanation:
        'Triggers when an invoice becomes overdue, checks if the overdue days exceed 3 days, sends a WhatsApp payment reminder to the customer, and notifies the finance team.',
      triggerEvent: 'invoice.overdue',
      nodes: [
        {
          id: 'node_trig_1',
          type: 'trigger',
          label: 'Invoice Overdue',
          position: { x: 80, y: 180 },
          config: { triggerEvent: 'invoice.overdue', triggerType: 'event' },
        },
        {
          id: 'node_cond_1',
          type: 'condition',
          label: 'Overdue Days >= 3',
          position: { x: 350, y: 180 },
          config: {
            logic: 'AND',
            conditions: [{ field: 'daysOverdue', operator: 'greater_than', value: 2 }],
          },
        },
        {
          id: 'node_act_1',
          type: 'action',
          label: 'Send WhatsApp Reminder',
          position: { x: 630, y: 110 },
          config: {
            actionType: 'send_whatsapp_message',
            messageTemplate: 'Hello {{customerName}}, invoice {{invoiceNumber}} is overdue by 3+ days.',
          },
        },
        {
          id: 'node_act_2',
          type: 'action',
          label: 'Notify Finance Team',
          position: { x: 900, y: 110 },
          config: {
            actionType: 'notify_finance_team',
            messageTemplate: 'Overdue invoice {{invoiceNumber}} escalated after 3 days.',
          },
        },
        {
          id: 'node_comp_1',
          type: 'completion',
          label: 'Complete',
          position: { x: 1160, y: 180 },
          config: { completionStatus: 'completed', summaryMessage: 'Overdue reminder workflow finished.' },
        },
      ],
      edges: [
        { id: 'e1', source: 'node_trig_1', target: 'node_cond_1', branch: 'default' },
        { id: 'e2', source: 'node_cond_1', target: 'node_act_1', branch: 'true', label: 'True' },
        { id: 'e3', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
        { id: 'e4', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
        { id: 'e5', source: 'node_cond_1', target: 'node_comp_1', branch: 'false', label: 'False' },
      ],
    };
  }

  if (lower.includes('stock') || lower.includes('inventory')) {
    return {
      name: 'Low Stock Threshold Alert & Restock Task',
      description: prompt,
      explanation:
        'Triggers when product stock falls below threshold, evaluates quantity < 10, notifies the inventory manager, and creates a high-priority restock task.',
      triggerEvent: 'inventory.low_stock',
      nodes: [
        {
          id: 'node_trig_1',
          type: 'trigger',
          label: 'Stock Below Threshold',
          position: { x: 80, y: 180 },
          config: { triggerEvent: 'inventory.low_stock', triggerType: 'event' },
        },
        {
          id: 'node_cond_1',
          type: 'condition',
          label: 'Stock Quantity < 10',
          position: { x: 350, y: 180 },
          config: {
            logic: 'AND',
            conditions: [{ field: 'stockQuantity', operator: 'less_than', value: 10 }],
          },
        },
        {
          id: 'node_act_1',
          type: 'action',
          label: 'Notify Inventory Manager',
          position: { x: 630, y: 110 },
          config: {
            actionType: 'notify_inventory_manager',
            messageTemplate: 'Stock for {{productName}} dropped below 10 units.',
          },
        },
        {
          id: 'node_act_2',
          type: 'action',
          label: 'Create Restock Task',
          position: { x: 900, y: 110 },
          config: {
            actionType: 'create_task',
            taskTitle: 'Restock {{productName}} (Below 10 units)',
            taskPriority: 'High',
          },
        },
        {
          id: 'node_comp_1',
          type: 'completion',
          label: 'Complete',
          position: { x: 1160, y: 180 },
          config: { completionStatus: 'completed', summaryMessage: 'Low stock workflow completed.' },
        },
      ],
      edges: [
        { id: 'e1', source: 'node_trig_1', target: 'node_cond_1', branch: 'default' },
        { id: 'e2', source: 'node_cond_1', target: 'node_act_1', branch: 'true', label: 'True' },
        { id: 'e3', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
        { id: 'e4', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
        { id: 'e5', source: 'node_cond_1', target: 'node_comp_1', branch: 'false', label: 'False' },
      ],
    };
  }

  if (lower.includes('employee') || lower.includes('onboard')) {
    return {
      name: 'Automated Employee Onboarding Sequence',
      description: prompt,
      explanation:
        'Triggers when a new employee is created, generates onboarding tasks for HR & IT, and sends an in-app welcome notification.',
      triggerEvent: 'employee.created',
      nodes: [
        {
          id: 'node_trig_1',
          type: 'trigger',
          label: 'Employee Created',
          position: { x: 80, y: 180 },
          config: { triggerEvent: 'employee.created', triggerType: 'event' },
        },
        {
          id: 'node_act_1',
          type: 'action',
          label: 'Create Onboarding Tasks',
          position: { x: 380, y: 180 },
          config: {
            actionType: 'create_onboarding_tasks',
            taskTitle: 'Onboarding setup for {{name}}',
            taskPriority: 'High',
          },
        },
        {
          id: 'node_act_2',
          type: 'action',
          label: 'Send Welcome Notification',
          position: { x: 680, y: 180 },
          config: {
            actionType: 'notify_assigned_employee',
            messageTemplate: 'Welcome aboard {{name}}! Your onboarding tasks are ready.',
          },
        },
        {
          id: 'node_comp_1',
          type: 'completion',
          label: 'Complete',
          position: { x: 960, y: 180 },
          config: { completionStatus: 'completed', summaryMessage: 'Onboarding sequence completed.' },
        },
      ],
      edges: [
        { id: 'e1', source: 'node_trig_1', target: 'node_act_1', branch: 'default' },
        { id: 'e2', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
        { id: 'e3', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
      ],
    };
  }

  // Default: Lead / CRM automation with value check
  const isLead = lower.includes('lead') || lower.includes('sales');
  const triggerKey = isLead ? 'lead.created' : normalizeTriggerKey(prompt);
  return {
    name: isLead ? 'High-Value Lead Qualification & Assignment' : 'Automated Business Workflow',
    description: prompt,
    explanation:
      'Triggers on incoming business event, evaluates the configured condition rules, assigns ownership, and creates a follow-up task.',
    triggerEvent: triggerKey,
    nodes: [
      {
        id: 'node_trig_1',
        type: 'trigger',
        label: isLead ? 'New Lead Created' : `Trigger: ${triggerKey}`,
        position: { x: 80, y: 180 },
        config: { triggerEvent: triggerKey, triggerType: 'event' },
      },
      {
        id: 'node_cond_1',
        type: 'condition',
        label: 'Estimated Value > 50,000',
        position: { x: 350, y: 180 },
        config: {
          logic: 'AND',
          conditions: [{ field: 'estimatedValue', operator: 'greater_than', value: 50000 }],
        },
      },
      {
        id: 'node_act_1',
        type: 'action',
        label: 'Assign to Senior Sales Rep',
        position: { x: 640, y: 110 },
        config: {
          actionType: 'assign_lead',
          targetRole: 'Senior Sales Executive',
        },
      },
      {
        id: 'node_act_2',
        type: 'action',
        label: 'Create Follow-Up Task',
        position: { x: 910, y: 110 },
        config: {
          actionType: 'create_task',
          taskTitle: 'Immediate executive outreach for {{name}}',
          taskPriority: 'High',
        },
      },
      {
        id: 'node_comp_1',
        type: 'completion',
        label: 'Complete',
        position: { x: 1180, y: 180 },
        config: { completionStatus: 'completed', summaryMessage: 'Workflow execution completed.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trig_1', target: 'node_cond_1', branch: 'default' },
      { id: 'e2', source: 'node_cond_1', target: 'node_act_1', branch: 'true', label: 'True' },
      { id: 'e3', source: 'node_act_1', target: 'node_act_2', branch: 'default' },
      { id: 'e4', source: 'node_act_2', target: 'node_comp_1', branch: 'default' },
      { id: 'e5', source: 'node_cond_1', target: 'node_comp_1', branch: 'false', label: 'False' },
    ],
  };
}
