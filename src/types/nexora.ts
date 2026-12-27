export type ModuleId =
  | 'overview'
  | 'ai-assistant'
  | 'crm'
  | 'leads'
  | 'sales-orders'
  | 'products-inventory'
  | 'quotations-invoices'
  | 'income-expenses'
  | 'employees-hr'
  | 'attendance'
  | 'projects-tasks'
  | 'marketing-campaigns'
  | 'whatsapp'
  | 'automation'
  | 'analytics-reports'
  | 'team'
  | 'subscription-billing'
  | 'notifications'
  | 'profile-settings'
  | 'super-admin';

export type RoleType = 'owner' | 'admin' | 'manager' | 'employee';

export type ModuleCategory =
  | 'Core & Intelligence'
  | 'CRM & Revenue'
  | 'Commerce & Finance'
  | 'People & Operations'
  | 'Growth & Automation'
  | 'Governance & Admin';

export interface ModuleConfig {
  id: ModuleId;
  number: string;
  title: string;
  shortTitle: string;
  category: ModuleCategory;
  description: string;
  phaseStatus: 'Phase 1 Live Foundation' | 'Phase 2 Scheduled Module' | 'Phase 5 Live Intelligence' | 'Phase 6 Live Marketing' | 'Phase 6 Live Communication' | 'Phase 6 Live Core' | 'Phase 7 Live Automation' | 'Phase 8 Live Monetization' | 'Phase 9 Live Control Center';
  dbTables: string[];
  quickEntityType?: 'customer' | 'lead' | 'product' | 'order' | 'invoice' | 'expense' | 'employee' | 'task' | 'campaign' | 'segment';
  quickActionLabel?: string;
  allowedRoles: RoleType[];
  architecturalSpecs: string[];
  plannedDeliverables: string[];
}

export interface Organization {
  id: number;
  name: string;
  slug: string;
  industry: string;
  currency: string;
  timezone: string;
  tier: string;
  businessAddress?: string | null;
  taxId?: string | null;
  logoUrl?: string | null;
  defaultTaxRate?: string | null;
  allowNegativeStock?: boolean;
  costingMethod?: string;
  createdAt: string;
}

export interface WorkspaceMembership {
  membershipId: number;
  role: RoleType;
  status: string;
  joinedAt: string;
  organization: Organization;
}

export interface WorkspaceBundle {
  organization: Organization | null;
  effectiveRole: RoleType;
  customers: any[];
  leads: any[];
  products: any[];
  warehouses?: any[];
  warehouseStock?: any[];
  stockTransfers?: any[];
  stockTransferItems?: any[];
  inventoryTransactions: any[];
  suppliers?: any[];
  purchaseOrders?: any[];
  purchaseOrderItems?: any[];
  goodsReceipts?: any[];
  purchaseReturns?: any[];
  supplierPayments?: any[];
  orders: any[];
  orderItems: any[];
  quotations: any[];
  quotationItems: any[];
  invoices: any[];
  invoiceItems: any[];
  payments: any[];
  incomes?: any[];
  expenses: any[];
  employees: any[];
  departments: any[];
  employeeDocuments: any[];
  shifts: any[];
  attendance: any[];
  attendanceBreaks: any[];
  leaveTypes: any[];
  leaveApplications: any[];
  holidays: any[];
  projects: any[];
  projectMembers: any[];
  tasks: any[];
  taskComments: any[];
  taskAttachments: any[];
  taskDependencies: any[];
  campaigns: any[];
  automationWorkflows: any[];
  notifications: any[];
  subscriptions: any[];
  auditLogs: any[];
  permissions: any[];
  members: any[];
  invitations: any[];
  aiConversations?: any[];
  businessInsights?: any[];
  savedReports?: any[];
  marketingSegments?: any[];
  whatsappAccounts?: any[];
  whatsappTemplates?: any[];
  conversations?: any[];
  messages?: any[];
  contactConsents?: any[];
  emailTemplates?: any[];
  notificationPreferences?: any[];
  automationExecutions?: any[];
  automationDeadLetterJobs?: any[];
  automationApprovals?: any[];
}

