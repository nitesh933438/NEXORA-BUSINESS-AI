import { GoogleGenAI, Type } from '@google/genai';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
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
  products,
  projects,
  tasks,
  users,
  whatsappAccounts,
  whatsappTemplates,
} from './schema.ts';
import { AppSecurityError, sanitizeText } from '../lib/validation.ts';
import { sendSystemNotificationWorkflow, sendWhatsAppMessageWorkflow } from './phase6Workflows.ts';

// ============================================================================
// CONSTANTS & ALLOWLISTS (NO ARBITRARY CODE EXECUTION)
// ============================================================================

export const MAX_AUTOMATION_RECURSION_DEPTH = 3;
export const DEFAULT_ORG_HOURLY_QUOTA = 250;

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
  { key: 'schedule.relative_delay', label: 'Relative delay after an event', module: 'schedule' },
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

    const triggerNodes = nodes.filter((n) => n.type === 'trigger');
    for (const tNode of triggerNodes) {
      const evKey = normalizeTriggerKey(tNode.config?.triggerEvent || normalizedTrigger);
      const isSchedule = evKey.startsWith('schedule.') || tNode.config?.triggerType === 'schedule';
      await tx.insert(automationTriggers).values({
        organizationId,
        workflowId: wfRecord.id,
        triggerType: isSchedule ? 'schedule' : 'event',
        eventType: evKey,
        scheduleType: tNode.config?.scheduleType || (isSchedule ? evKey.replace('schedule.', '') : null),
        cronExpression: tNode.config?.scheduleCron || wfRecord.scheduleCron || null,
        nextRunAt: isSchedule && wfRecord.isActive ? new Date(Date.now() + 3600_000) : null,
        configJson: JSON.stringify(tNode.config || {}),
        isActive: wfRecord.isActive,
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

  await db
    .update(automationTriggers)
    .set({ isActive })
    .where(
      and(
        eq(automationTriggers.organizationId, organizationId),
        eq(automationTriggers.workflowId, existing.id)
      )
    );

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

async function resolveDefaultUserForOrg(organizationId: number): Promise<{ userId: number; email: string }> {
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
        eq(organizationMemberships.status, 'active')
      )
    )
    .limit(1);

  return member || { userId: 1, email: 'automation@nexora.ai' };
}

export async function executeControlledAction(
  organizationId: number,
  executionId: number,
  workflowId: number,
  node: WorkflowNode,
  payload: Record<string, any>,
  options?: { dryRun?: boolean; approvedByUserId?: number }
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

  // If this step requires approval and has not yet been approved, pause and enqueue an approval request
  if (requiresApproval && !options?.approvedByUserId) {
    const summaryText =
      interpolateTemplate(
        node.config?.approvalInstructions || node.config?.messageTemplate || node.label,
        payload
      ) || `Approval required for ${node.label}`;

    if (options?.dryRun) {
      return {
        status: 'waiting_approval',
        output: {
          approvalRequired: true,
          actionType: isApprovalNode ? 'workflow_approval_gate' : actionType,
          summary: summaryText,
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

  const defaultActor = await resolveDefaultUserForOrg(organizationId);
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
      const targetUserId = Number(node.config?.assigneeId || payload.userId || defaultActor.userId);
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
      const subject =
        interpolateTemplate(node.config?.subject, payload) ||
        sanitizeText(node.label || 'Automated Notification', 150);

      // Verify optional email template belongs to organization
      if (node.config?.templateName) {
        await db
          .select()
          .from(emailTemplates)
          .where(
            and(
              eq(emailTemplates.organizationId, organizationId),
              eq(emailTemplates.name, node.config.templateName)
            )
          );
      }

      const customerId = payload.customerId || (payload.entityType === 'customer' ? Number(payload.id) : null);
      if (customerId && Number.isFinite(Number(customerId))) {
        const [cust] = await db
          .select()
          .from(customers)
          .where(and(eq(customers.id, Number(customerId)), eq(customers.organizationId, organizationId)));
        if (cust) {
          await db.insert(auditLogs).values({
            organizationId,
            actorEmail: 'automation@nexora.ai',
            action: 'EMAIL_SENT',
            entityType: 'customer',
            entityId: String(cust.id),
            metadataJson: JSON.stringify({ subject, description: messageText }),
          });
        }
      }

      return {
        status: 'completed',
        output: {
          actionType: 'send_email',
          subject,
          message: messageText,
          recipientEmail: payload.email || 'customer@workspace.org',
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
        } catch {
          // If Meta token is not configured in sandbox, record system message in unified conversation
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

      await sendSystemNotificationWorkflow(
        organizationId,
        defaultActor.userId,
        'Follow-Up Reminder Scheduled',
        messageText,
        'automation'
      );

      return {
        status: 'completed',
        output: {
          actionType: 'create_followup_reminder',
          nextFollowUpDate: nextDate,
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

      await sendSystemNotificationWorkflow(
        organizationId,
        defaultActor.userId,
        insight.title,
        messageText,
        'automation'
      );

      return {
        status: 'completed',
        output: {
          actionType,
          insightId: insight.id,
          title: insight.title,
        },
      };
    }

    case 'create_payment_reminder': {
      await sendSystemNotificationWorkflow(
        organizationId,
        defaultActor.userId,
        `Payment Reminder: ${payload.invoiceNumber || 'Invoice'}`,
        messageText,
        'automation'
      );

      return {
        status: 'completed',
        output: {
          actionType: 'create_payment_reminder',
          invoiceNumber: payload.invoiceNumber || null,
          message: messageText,
        },
      };
    }

    default: {
      await sendSystemNotificationWorkflow(
        organizationId,
        defaultActor.userId,
        sanitizeText(node.label || 'Workflow Action', 120),
        messageText,
        'automation'
      );
      return {
        status: 'completed',
        output: {
          actionType,
          message: messageText,
        },
      };
    }
  }
}

// ============================================================================
// CENTRALIZED EVENT PUBLISHING & TRIGGER ENGINE (MODULE 2)
// ============================================================================

export async function publishBusinessEvent(params: {
  organizationId: number;
  eventType: string;
  sourceId?: string | number;
  payload: Record<string, any>;
  recursionDepth?: number;
  idempotencySalt?: string;
  executeImmediately?: boolean;
}) {
  const {
    organizationId,
    eventType,
    sourceId,
    payload,
    recursionDepth = 0,
    idempotencySalt = '',
    executeImmediately = true,
  } = params;

  // Safeguard 1: Loop & Recursion Prevention
  if (recursionDepth >= MAX_AUTOMATION_RECURSION_DEPTH) {
    return {
      triggeredCount: 0,
      skippedReason: 'MAX_RECURSION_DEPTH_EXCEEDED',
      executionIds: [] as number[],
    };
  }

  const normalizedEvent = normalizeTriggerKey(eventType);

  // Find all active workflows in this organization matching the trigger event
  const allActiveWorkflows = await db
    .select()
    .from(automationWorkflows)
    .where(
      and(
        eq(automationWorkflows.organizationId, organizationId),
        eq(automationWorkflows.isActive, true)
      )
    );

  const matchingWorkflows = allActiveWorkflows.filter((wf) => {
    if (wf.status === 'paused' || wf.status === 'archived') return false;
    if (normalizeTriggerKey(wf.triggerEvent) === normalizedEvent) return true;
    try {
      const nodes: WorkflowNode[] = JSON.parse(wf.nodesJson || '[]');
      return nodes.some(
        (n) =>
          n.type === 'trigger' &&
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
  const recentExecutions = await db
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

  for (const wf of matchingWorkflows) {
    const wfRecentCount = recentExecutions.filter((e) => e.workflowId === wf.id).length;
    if (wfRecentCount >= (wf.maxExecutionsPerHour || 100)) {
      continue;
    }

    const deterministicKey = `wf:${wf.id}:v:${wf.currentVersion}:ev:${normalizedEvent}:src:${
      sourceId ?? 'none'
    }:salt:${idempotencySalt || JSON.stringify(payload).slice(0, 80)}`;

    // Safeguard 3: Idempotency check to prevent duplicate execution for same event key
    const [existingExec] = await db
      .select()
      .from(automationExecutions)
      .where(
        and(
          eq(automationExecutions.organizationId, organizationId),
          eq(automationExecutions.idempotencyKey, deterministicKey)
        )
      );

    if (existingExec) {
      executionIds.push(existingExec.id);
      continue;
    }

    const [createdExec] = await db
      .insert(automationExecutions)
      .values({
        organizationId,
        workflowId: wf.id,
        workflowVersion: wf.currentVersion || 1,
        triggerEvent: normalizedEvent,
        triggerSourceId: sourceId !== undefined ? String(sourceId) : null,
        status: 'pending',
        idempotencyKey: deterministicKey,
        recursionDepth,
        payloadJson: JSON.stringify({
          ...payload,
          _organizationId: organizationId,
          _triggerEvent: normalizedEvent,
          _recursionDepth: recursionDepth,
        }),
      })
      .returning();

    await db.insert(automationJobs).values({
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

    await db.insert(automationExecutionLogs).values({
      organizationId,
      executionId: createdExec.id,
      level: 'info',
      message: `Workflow '${wf.name}' triggered by event '${normalizedEvent}'.`,
      metadataJson: JSON.stringify({ sourceId, recursionDepth }),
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
    throw new Error(`Execution ${job.executionId} not found.`);
  }

  if (execution.status === 'cancelled') {
    await db
      .update(automationJobs)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(eq(automationJobs.id, job.id));
    return { status: 'cancelled' };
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
    throw new Error(`Workflow ${execution.workflowId} not found.`);
  }

  let nodes: WorkflowNode[] = [];
  let edges: WorkflowEdge[] = [];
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

  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(execution.payloadJson || '{}');
  } catch {
    payload = {};
  }

  await db
    .update(automationExecutions)
    .set({ status: 'running', errorMessage: null })
    .where(eq(automationExecutions.id, execution.id));

  const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));
  const timeoutMs = (job.timeoutSeconds || workflow.timeoutSeconds || 60) * 1000;

  // Determine starting nodes
  let queueNodeIds: string[] = [];
  if (job.resumeFromNodeId && nodeMap.has(job.resumeFromNodeId)) {
    queueNodeIds = [job.resumeFromNodeId];
  } else {
    const triggerNodes = nodes.filter((n) => n.type === 'trigger');
    queueNodeIds = triggerNodes.length > 0 ? [triggerNodes[0].id] : [nodes[0].id];
  }

  const visitedInRun = new Set<string>();
  const stepResults: Record<string, any> = {};

  while (queueNodeIds.length > 0) {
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
      .where(eq(automationExecutions.id, execution.id));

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
      const delaySeconds = Number(node.config?.delaySeconds || 0);
      const delayMinutes = Number(node.config?.delayMinutes || 0);
      const totalDelaySec = delaySeconds + delayMinutes * 60;
      const nextEdges = findOrderedNextEdges(edges, node.id);
      const nextTargetId = nextEdges[0]?.target || null;

      await db.insert(automationExecutionSteps).values({
        organizationId: execution.organizationId,
        executionId: execution.id,
        nodeId: node.id,
        nodeType: 'delay',
        nodeLabel: node.label,
        status: 'completed',
        inputJson: JSON.stringify({ delaySeconds: totalDelaySec }),
        outputJson: JSON.stringify({ scheduledResumeNodeId: nextTargetId, delaySeconds: totalDelaySec }),
        branchTaken: 'default',
        durationMs: Math.max(1, Date.now() - stepStartMs),
        completedAt: new Date(),
      });

      // If delay > 0 and there is a downstream node, schedule a future job and pause current job
      if (totalDelaySec > 0 && nextTargetId) {
        const resumeAt = new Date(Date.now() + totalDelaySec * 1000);
        await db.insert(automationJobs).values({
          organizationId: execution.organizationId,
          executionId: execution.id,
          workflowId: workflow.id,
          jobType: 'resume_delay',
          status: 'queued',
          idempotencyKey: `delay:${execution.id}:${node.id}:${Date.now()}`,
          payloadJson: JSON.stringify(payload),
          resumeFromNodeId: nextTargetId,
          runAt: resumeAt,
          maxAttempts: workflow.retryLimit || 3,
          timeoutSeconds: workflow.timeoutSeconds || 60,
        });

        await db
          .update(automationExecutions)
          .set({
            status: 'delayed',
            durationMs: Math.max(1, Date.now() - startWallMs),
          })
          .where(eq(automationExecutions.id, execution.id));

        await db
          .update(automationJobs)
          .set({ status: 'completed', updatedAt: new Date() })
          .where(eq(automationJobs.id, job.id));

        return { status: 'delayed', resumeAt };
      }

      for (const e of nextEdges) queueNodeIds.push(e.target);
      continue;
    }

    if (node.type === 'action' || node.type === 'approval') {
      const isApprovedForThisStep =
        options?.approvedStepNodeId === node.id ? options?.approvedByUserId : undefined;

      const actionRes = await executeControlledAction(
        execution.organizationId,
        execution.id,
        workflow.id,
        node,
        payload,
        { approvedByUserId: isApprovedForThisStep }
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
          .set({ status: 'completed', updatedAt: new Date() })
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

  const totalDurationMs = Math.max(1, Date.now() - startWallMs);
  await db
    .update(automationExecutions)
    .set({
      status: 'completed',
      resultSummaryJson: JSON.stringify(stepResults),
      durationMs: totalDurationMs,
      completedAt: new Date(),
    })
    .where(eq(automationExecutions.id, execution.id));

  await db
    .update(automationJobs)
    .set({ status: 'completed', updatedAt: new Date() })
    .where(eq(automationJobs.id, job.id));

  await db.insert(automationExecutionLogs).values({
    organizationId: execution.organizationId,
    executionId: execution.id,
    level: 'info',
    message: `Workflow execution completed in ${totalDurationMs}ms.`,
    metadataJson: JSON.stringify({ stepsCompleted: visitedInRun.size }),
  });

  return { status: 'completed', durationMs: totalDurationMs };
}

export async function processAutomationJobQueue(options?: {
  organizationId?: number;
  maxJobs?: number;
  workerId?: string;
  approvedStepNodeId?: string;
  approvedByUserId?: number;
}) {
  const maxJobs = options?.maxJobs || 10;
  const workerId = options?.workerId || `worker-${process.pid}`;
  const now = new Date(Date.now() + 1000); // Allow 1-second clock margin for immediate jobs

  const conditions = [
    eq(automationJobs.status, 'queued'),
    lte(automationJobs.runAt, now),
  ];
  if (options?.organizationId) {
    conditions.push(eq(automationJobs.organizationId, options.organizationId));
  }

  const dueJobs = await db
    .select()
    .from(automationJobs)
    .where(and(...conditions))
    .orderBy(asc(automationJobs.runAt), asc(automationJobs.id))
    .limit(maxJobs);

  const results: Array<{ jobId: number; executionId: number; status: string; error?: string }> = [];

  for (const job of dueJobs) {
    // Claim job atomically
    const attemptNumber = (job.attempts || 0) + 1;
    const [claimed] = await db
      .update(automationJobs)
      .set({
        status: 'running',
        lockedAt: new Date(),
        lockedByWorker: workerId,
        attempts: attemptNumber,
        updatedAt: new Date(),
      })
      .where(and(eq(automationJobs.id, job.id), eq(automationJobs.status, 'queued')))
      .returning();

    if (!claimed) continue;

    try {
      const outcome = await runWorkflowExecutionGraph(claimed, {
        approvedStepNodeId: options?.approvedStepNodeId,
        approvedByUserId: options?.approvedByUserId,
      });
      results.push({
        jobId: claimed.id,
        executionId: claimed.executionId,
        status: outcome.status,
      });
    } catch (err: any) {
      const safeErrorMsg = sanitizeText(err?.message || 'Workflow step execution failed', 500);
      const maxAttempts = claimed.maxAttempts || 3;

      await db.insert(automationExecutionLogs).values({
        organizationId: claimed.organizationId,
        executionId: claimed.executionId,
        level: 'error',
        message: `Attempt ${attemptNumber}/${maxAttempts} failed: ${safeErrorMsg}`,
        metadataJson: JSON.stringify({ attempt: attemptNumber, maxAttempts }),
      });

      if (attemptNumber < maxAttempts) {
        // Exponential backoff retry: 2^attempt seconds
        const backoffSec = Math.pow(2, attemptNumber);
        const nextRunAt = new Date(Date.now() + backoffSec * 1000);

        await db
          .update(automationJobs)
          .set({
            status: 'queued',
            lastError: safeErrorMsg,
            runAt: nextRunAt,
            lockedAt: null,
            lockedByWorker: null,
            updatedAt: new Date(),
          })
          .where(eq(automationJobs.id, claimed.id));

        await db
          .update(automationExecutions)
          .set({
            status: 'pending',
            retryCount: attemptNumber,
            errorMessage: safeErrorMsg,
          })
          .where(eq(automationExecutions.id, claimed.executionId));

        results.push({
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
            updatedAt: new Date(),
          })
          .where(eq(automationJobs.id, claimed.id));

        await db
          .update(automationExecutions)
          .set({
            status: 'failed',
            retryCount: attemptNumber,
            errorMessage: safeErrorMsg,
            completedAt: new Date(),
          })
          .where(eq(automationExecutions.id, claimed.executionId));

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

        results.push({
          jobId: claimed.id,
          executionId: claimed.executionId,
          status: 'dead_letter',
          error: safeErrorMsg,
        });
      }
    }
  }

  return results;
}

/**
 * Worker restart recovery: recovers jobs that were stuck in 'running' state due to worker crash/restart.
 */
export async function recoverStaleWorkerJobs(staleThresholdSeconds = 120) {
  const cutoff = new Date(Date.now() - staleThresholdSeconds * 1000);
  const stuckJobs = await db
    .select()
    .from(automationJobs)
    .where(and(eq(automationJobs.status, 'running'), lte(automationJobs.lockedAt, cutoff)));

  let recoveredCount = 0;
  for (const job of stuckJobs) {
    await db
      .update(automationJobs)
      .set({
        status: 'queued',
        lockedAt: null,
        lockedByWorker: null,
        runAt: new Date(),
        lastError: 'Recovered from stale worker lock after restart.',
        updatedAt: new Date(),
      })
      .where(eq(automationJobs.id, job.id));
    recoveredCount++;
  }
  return { recoveredCount };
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
  decisionNote?: string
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

  const [updatedApproval] = await db
    .update(automationApprovals)
    .set({
      status: decision,
      decidedByUserId: userId,
      decidedByEmail: userEmail,
      decisionNote: sanitizeText(decisionNote || '', 400),
      decidedAt: new Date(),
    })
    .where(eq(automationApprovals.id, approval.id))
    .returning();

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
      .where(eq(automationExecutions.id, approval.executionId));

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

  // If approved, enqueue a resume job starting from the approved node with approvedByUserId
  const [exec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, approval.executionId));

  if (exec) {
    await db.insert(automationJobs).values({
      organizationId,
      executionId: exec.id,
      workflowId: exec.workflowId,
      jobType: 'resume_approval',
      status: 'queued',
      idempotencyKey: `resume_approval:${approval.id}:${Date.now()}`,
      payloadJson: exec.payloadJson,
      resumeFromNodeId: approval.stepNodeId,
      runAt: new Date(),
      maxAttempts: 3,
      timeoutSeconds: 60,
    });

    await processAutomationJobQueue({
      organizationId,
      maxJobs: 5,
      approvedStepNodeId: approval.stepNodeId,
      approvedByUserId: userId,
    });
  }

  const [refreshedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, approval.executionId));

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

  await db
    .update(automationExecutions)
    .set({
      status: 'cancelled',
      completedAt: new Date(),
    })
    .where(eq(automationExecutions.id, exec.id));

  await db
    .update(automationJobs)
    .set({
      status: 'cancelled',
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(automationJobs.executionId, exec.id),
        inArray(automationJobs.status, ['queued', 'running'])
      )
    );

  await db.insert(automationExecutionLogs).values({
    organizationId,
    executionId: exec.id,
    level: 'warn',
    message: `Workflow execution cancelled by ${userEmail}.`,
    metadataJson: JSON.stringify({ userId }),
  });

  return { executionId: exec.id, status: 'cancelled' };
}

/**
 * Retry a failed execution or requeue a dead-letter job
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

  await db
    .update(automationExecutions)
    .set({
      status: 'pending',
      errorMessage: null,
      completedAt: null,
    })
    .where(eq(automationExecutions.id, exec.id));

  await db
    .update(automationDeadLetterJobs)
    .set({
      status: 'requeued',
      requeuedAt: new Date(),
    })
    .where(
      and(
        eq(automationDeadLetterJobs.organizationId, organizationId),
        eq(automationDeadLetterJobs.executionId, exec.id)
      )
    );

  await db.insert(automationJobs).values({
    organizationId,
    executionId: exec.id,
    workflowId: exec.workflowId,
    jobType: 'execute_workflow',
    status: 'queued',
    idempotencyKey: `manual_retry:${exec.id}:${Date.now()}`,
    payloadJson: exec.payloadJson,
    runAt: new Date(),
    maxAttempts: 3,
    timeoutSeconds: 60,
  });

  await db.insert(automationExecutionLogs).values({
    organizationId,
    executionId: exec.id,
    level: 'info',
    message: `Manual retry initiated by ${userEmail}.`,
    metadataJson: JSON.stringify({ userId }),
  });

  await processAutomationJobQueue({ organizationId, maxJobs: 3 });

  const [updatedExec] = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.id, exec.id));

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
        model: 'gemini-3.8-flash',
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
