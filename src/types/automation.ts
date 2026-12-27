// Client-safe constants, schemas, and types for Workflow Automation
// This file has NO server dependencies (no pg, no drizzle-orm, no Buffer, no node:* modules).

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
// CANONICAL IN-WORKFLOW DELAY NODE NORMALIZATION & BOUNDS (PHASE 4E-3B13-C)
// ============================================================================

export const SUPPORTED_DELAY_UNITS = ['seconds', 'minutes', 'hours', 'days'] as const;
export type DelayUnit = (typeof SUPPORTED_DELAY_UNITS)[number];

export const DELAY_UNIT_MULTIPLIERS_SECONDS: Record<DelayUnit, number> = {
  seconds: 1,
  minutes: 60,
  hours: 3600,
  days: 86400,
};

/** Minimum non-negative delay in seconds (0 = explicit zero-delay pass-through). */
export const MIN_DELAY_SECONDS = 0;

/** Maximum allowed delay in seconds: 30 days (2,592,000 seconds). */
export const MAX_DELAY_SECONDS = 30 * 24 * 60 * 60; // 2,592,000s

export const MAX_DELAY_BY_UNIT: Record<DelayUnit, number> = {
  seconds: MAX_DELAY_SECONDS, // 2,592,000
  minutes: 43200, // 30 * 24 * 60
  hours: 720, // 30 * 24
  days: 30,
};

export interface DelayConfigInput {
  delaySeconds?: unknown;
  delayMinutes?: unknown;
  delayValue?: unknown;
  delayUnit?: unknown;
}

export interface NormalizedDelayResult {
  valid: boolean;
  /** Canonical internal representation: non-negative integer total seconds in [0, MAX_DELAY_SECONDS]. */
  totalDelaySeconds: number;
  resolvedValue: number;
  resolvedUnit: DelayUnit;
  source: 'unit_value' | 'legacy_minutes_seconds' | 'empty';
  isZeroDelay: boolean;
  error?: string;
}

function parseStrictNonNegativeInteger(
  raw: unknown,
  fieldName: string
): { present: boolean; valid: boolean; value: number; error?: string } {
  if (raw === undefined || raw === null) {
    return { present: false, valid: true, value: 0 };
  }
  if (typeof raw === 'boolean' || typeof raw === 'object' || typeof raw === 'function' || typeof raw === 'symbol') {
    return {
      present: true,
      valid: false,
      value: 0,
      error: `Invalid ${fieldName}: must be a whole integer number.`,
    };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: value cannot be empty.`,
      };
    }
    if (!/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: '${trimmed}' is malformed.`,
      };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: value is not finite.`,
      };
    }
    if (!Number.isInteger(parsed) || trimmed.includes('.')) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: fractional delay values are not supported.`,
      };
    }
    if (!Number.isSafeInteger(parsed)) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: integer overflow exceeds safe integer bounds.`,
      };
    }
    if (parsed < 0) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: delay cannot be negative.`,
      };
    }
    return { present: true, valid: true, value: parsed };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: value is not finite.`,
      };
    }
    if (!Number.isInteger(raw)) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: fractional delay values are not supported.`,
      };
    }
    if (!Number.isSafeInteger(raw)) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: integer overflow exceeds safe integer bounds.`,
      };
    }
    if (raw < 0) {
      return {
        present: true,
        valid: false,
        value: 0,
        error: `Invalid ${fieldName}: delay cannot be negative.`,
      };
    }
    return { present: true, valid: true, value: raw };
  }
  return {
    present: true,
    valid: false,
    value: 0,
    error: `Invalid ${fieldName}: unsupported value type.`,
  };
}

/**
 * Canonical Delay Normalization Strategy & Precedence Rules:
 *
 * 1. Canonical internal representation: `totalDelaySeconds` (integer seconds in [0, 2_592_000]).
 * 2. Supported units: `seconds` (1s), `minutes` (60s), `hours` (3600s), `days` (86400s).
 * 3. Precedence & Anti-Double-Counting:
 *    - Every provided field (`delayUnit`, `delayValue`, `delayMinutes`, `delaySeconds`) is validated
 *      for malformed, negative, fractional, or overflow values first so corrupt fields never fail silently.
 *    - Mode A (Legacy Composite Override): If `delayUnit` is omitted or `'minutes'` AND `delaySeconds > 0`
 *      AND (`delayValue === undefined` OR `delayValue === delayMinutes`), total delay is computed as
 *      `delayMinutes * 60 + delaySeconds`. This preserves legacy builder nodes where editing `delayMinutes`
 *      mirrored `delayValue = delayMinutes` while also setting additional `delaySeconds`.
 *    - Mode B (Explicit Unit + Value Precedence): Whenever `delayValue` is provided (with `delayUnit`
 *      defaulting to `'minutes'` if omitted), `totalDelaySeconds = delayValue * multiplier(delayUnit)`.
 *      Legacy `delayMinutes` and `delaySeconds` are NOT added on top, preventing double-counting when
 *      both `delayValue: 15, delayUnit: 'minutes'` and `delayMinutes: 15` coexist.
 *    - Mode C (Legacy Minutes/Seconds Fallback): When `delayValue` is not provided:
 *      - If `delayUnit` is explicitly `'seconds' | 'hours' | 'days'` and only `delayMinutes` or `delaySeconds`
 *        was set without `delayValue`, legacy fields still resolve as `delayMinutes * 60 + delaySeconds`
 *        unless neither is provided.
 *      - Otherwise `totalDelaySeconds = delayMinutes * 60 + delaySeconds`.
 * 4. Bounds:
 *    - Minimum: `0` seconds (`isZeroDelay = true`).
 *    - Maximum: `MAX_DELAY_SECONDS` = `2,592,000` seconds (30 days / 720 hours / 43,200 minutes).
 *    - Values above `MAX_DELAY_SECONDS` are rejected (never silently clamped).
 */
export function normalizeDelayNodeConfig(
  config: DelayConfigInput | null | undefined
): NormalizedDelayResult {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return {
      valid: true,
      totalDelaySeconds: 0,
      resolvedValue: 0,
      resolvedUnit: 'minutes',
      source: 'empty',
      isZeroDelay: true,
    };
  }

  // 1. Validate delayUnit if provided
  let resolvedUnit: DelayUnit = 'minutes';
  const hasExplicitUnit = config.delayUnit !== undefined && config.delayUnit !== null;
  if (hasExplicitUnit) {
    if (typeof config.delayUnit !== 'string') {
      return {
        valid: false,
        totalDelaySeconds: 0,
        resolvedValue: 0,
        resolvedUnit: 'minutes',
        source: 'unit_value',
        isZeroDelay: false,
        error: "Invalid delayUnit: must be one of 'seconds', 'minutes', 'hours', or 'days'.",
      };
    }
    const normUnit = config.delayUnit.trim().toLowerCase();
    if (!(SUPPORTED_DELAY_UNITS as readonly string[]).includes(normUnit)) {
      return {
        valid: false,
        totalDelaySeconds: 0,
        resolvedValue: 0,
        resolvedUnit: 'minutes',
        source: 'unit_value',
        isZeroDelay: false,
        error: `Unsupported delayUnit '${config.delayUnit}'. Allowed units: seconds, minutes, hours, days.`,
      };
    }
    resolvedUnit = normUnit as DelayUnit;
  }

  // 2. Parse & validate all present numeric fields (never ignore malformed/negative values)
  const parsedValue = parseStrictNonNegativeInteger(config.delayValue, 'delayValue');
  if (!parsedValue.valid) {
    return {
      valid: false,
      totalDelaySeconds: 0,
      resolvedValue: 0,
      resolvedUnit,
      source: 'unit_value',
      isZeroDelay: false,
      error: parsedValue.error,
    };
  }

  const parsedMinutes = parseStrictNonNegativeInteger(config.delayMinutes, 'delayMinutes');
  if (!parsedMinutes.valid) {
    return {
      valid: false,
      totalDelaySeconds: 0,
      resolvedValue: 0,
      resolvedUnit,
      source: 'legacy_minutes_seconds',
      isZeroDelay: false,
      error: parsedMinutes.error,
    };
  }

  const parsedSeconds = parseStrictNonNegativeInteger(config.delaySeconds, 'delaySeconds');
  if (!parsedSeconds.valid) {
    return {
      valid: false,
      totalDelaySeconds: 0,
      resolvedValue: 0,
      resolvedUnit,
      source: 'legacy_minutes_seconds',
      isZeroDelay: false,
      error: parsedSeconds.error,
    };
  }

  if (!parsedValue.present && !parsedMinutes.present && !parsedSeconds.present) {
    return {
      valid: true,
      totalDelaySeconds: 0,
      resolvedValue: 0,
      resolvedUnit,
      source: 'empty',
      isZeroDelay: true,
    };
  }

  // 3. Determine resolution mode with anti-double-counting precedence
  const isLegacyCompositeWithSeconds =
    (!hasExplicitUnit || resolvedUnit === 'minutes') &&
    parsedSeconds.present &&
    parsedSeconds.value > 0 &&
    (!parsedValue.present || (parsedMinutes.present && parsedValue.value === parsedMinutes.value));

  let totalDelaySeconds = 0;
  let finalValue = 0;
  let finalUnit: DelayUnit = resolvedUnit;
  let source: 'unit_value' | 'legacy_minutes_seconds' = 'unit_value';

  if (parsedValue.present && !isLegacyCompositeWithSeconds) {
    const multiplier = DELAY_UNIT_MULTIPLIERS_SECONDS[resolvedUnit];
    const computed = parsedValue.value * multiplier;
    if (!Number.isSafeInteger(computed)) {
      return {
        valid: false,
        totalDelaySeconds: 0,
        resolvedValue: parsedValue.value,
        resolvedUnit,
        source: 'unit_value',
        isZeroDelay: false,
        error: 'Invalid delay configuration: computed delay seconds overflow safe integer bounds.',
      };
    }
    totalDelaySeconds = computed;
    finalValue = parsedValue.value;
    finalUnit = resolvedUnit;
    source = 'unit_value';
  } else {
    const minsPart = parsedMinutes.present ? parsedMinutes.value * 60 : 0;
    const secsPart = parsedSeconds.present ? parsedSeconds.value : 0;
    const computed = minsPart + secsPart;
    if (!Number.isSafeInteger(minsPart) || !Number.isSafeInteger(computed)) {
      return {
        valid: false,
        totalDelaySeconds: 0,
        resolvedValue: 0,
        resolvedUnit: 'seconds',
        source: 'legacy_minutes_seconds',
        isZeroDelay: false,
        error: 'Invalid delay configuration: computed delay seconds overflow safe integer bounds.',
      };
    }
    totalDelaySeconds = computed;
    source = 'legacy_minutes_seconds';

    if (parsedSeconds.present && parsedSeconds.value > 0 && (!parsedMinutes.present || parsedMinutes.value === 0)) {
      finalUnit = 'seconds';
      finalValue = parsedSeconds.value;
    } else if (parsedSeconds.present && parsedSeconds.value > 0) {
      finalUnit = 'seconds';
      finalValue = totalDelaySeconds;
    } else {
      finalUnit = 'minutes';
      finalValue = parsedMinutes.value;
    }
  }

  // 4. Enforce explicit minimum and maximum bounds
  if (totalDelaySeconds < MIN_DELAY_SECONDS) {
    return {
      valid: false,
      totalDelaySeconds: 0,
      resolvedValue: finalValue,
      resolvedUnit: finalUnit,
      source,
      isZeroDelay: false,
      error: 'Delay duration cannot be negative.',
    };
  }

  if (totalDelaySeconds > MAX_DELAY_SECONDS) {
    return {
      valid: false,
      totalDelaySeconds,
      resolvedValue: finalValue,
      resolvedUnit: finalUnit,
      source,
      isZeroDelay: false,
      error: `Delay duration of ${totalDelaySeconds}s exceeds maximum allowed delay of ${MAX_DELAY_SECONDS} seconds (30 days).`,
    };
  }

  return {
    valid: true,
    totalDelaySeconds,
    resolvedValue: finalValue,
    resolvedUnit: finalUnit,
    source,
    isZeroDelay: totalDelaySeconds === 0,
  };
}

/**
 * Computes a validated future `resumeAt` Date from a normalized delay in seconds.
 * Guarantees no Date overflow or NaN timestamp.
 */
export function computeSafeDelayResumeAt(
  totalDelaySeconds: number,
  nowMs: number = Date.now()
): { valid: boolean; resumeAt: Date | null; error?: string } {
  if (
    !Number.isSafeInteger(totalDelaySeconds) ||
    totalDelaySeconds < MIN_DELAY_SECONDS ||
    totalDelaySeconds > MAX_DELAY_SECONDS
  ) {
    return {
      valid: false,
      resumeAt: null,
      error: `Cannot schedule delay resume: delaySeconds (${String(totalDelaySeconds)}) is outside valid bounds [${MIN_DELAY_SECONDS}, ${MAX_DELAY_SECONDS}].`,
    };
  }
  if (!Number.isFinite(nowMs) || nowMs <= 0) {
    return {
      valid: false,
      resumeAt: null,
      error: 'Cannot schedule delay resume: base timestamp is invalid.',
    };
  }
  const delayMs = totalDelaySeconds * 1000;
  const targetMs = nowMs + delayMs;
  if (!Number.isSafeInteger(targetMs) || targetMs > 8_640_000_000_000_000) {
    return {
      valid: false,
      resumeAt: null,
      error: 'Cannot schedule delay resume: computed timestamp overflows Date bounds.',
    };
  }
  const resumeAt = new Date(targetMs);
  if (Number.isNaN(resumeAt.getTime())) {
    return {
      valid: false,
      resumeAt: null,
      error: 'Cannot schedule delay resume: computed Date is invalid.',
    };
  }
  return { valid: true, resumeAt };
}

/**
 * Formats a normalized delay config into a concise human-readable label for UI cards & previews.
 */
export function formatNormalizedDelaySummary(config: DelayConfigInput | null | undefined): string {
  const norm = normalizeDelayNodeConfig(config);
  if (!norm.valid) {
    return 'Invalid delay configuration';
  }
  if (norm.isZeroDelay) {
    return 'Wait 0s (immediate)';
  }
  if (norm.source === 'unit_value') {
    const unitAbbrev: Record<DelayUnit, string> = {
      seconds: 's',
      minutes: 'm',
      hours: 'h',
      days: 'd',
    };
    return `Wait ${norm.resolvedValue}${unitAbbrev[norm.resolvedUnit]}`;
  }
  const mins = Math.floor(norm.totalDelaySeconds / 60);
  const secs = norm.totalDelaySeconds % 60;
  if (mins > 0 && secs > 0) return `Wait ${mins}m ${secs}s`;
  if (mins > 0) return `Wait ${mins}m`;
  return `Wait ${secs}s`;
}

