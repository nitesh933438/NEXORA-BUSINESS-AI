import { relations } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Users
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    fullName: text('full_name').notNull().default('Workspace User'),
    avatarUrl: text('avatar_url'),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    isSuspended: boolean('is_suspended').notNull().default(false),
    suspendedAt: timestamp('suspended_at'),
    suspendedReason: text('suspended_reason'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_email_idx').on(table.email),
    index('users_suspended_idx').on(table.isSuspended),
  ]
);

// 2. Organizations (Multi-Tenant Workspaces)
export const organizations = pgTable(
  'organizations',
  {
    id: serial('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    industry: text('industry').notNull().default('Technology & Services'),
    currency: text('currency').notNull().default('USD'),
    timezone: text('timezone').notNull().default('UTC'),
    tier: text('tier').notNull().default('Growth'),
    businessAddress: text('business_address'),
    taxId: text('tax_id'),
    logoUrl: text('logo_url'),
    defaultTaxRate: numeric('default_tax_rate', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    allowNegativeStock: boolean('allow_negative_stock').notNull().default(false),
    costingMethod: text('costing_method').notNull().default('WEIGHTED_AVERAGE'),
    isSuspended: boolean('is_suspended').notNull().default(false),
    suspendedAt: timestamp('suspended_at'),
    suspendedReason: text('suspended_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('organizations_created_at_idx').on(table.createdAt),
    index('organizations_suspended_idx').on(table.isSuspended),
  ]
);

// 3. Organization Memberships
export const organizationMemberships = pgTable(
  'organization_memberships',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('owner'), // owner | admin | manager | employee
    status: text('status').notNull().default('active'), // active | inactive | suspended
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('org_memberships_org_user_uidx').on(table.organizationId, table.userId),
    index('org_memberships_org_idx').on(table.organizationId),
    index('org_memberships_user_idx').on(table.userId),
  ]
);

// 4. Roles and Permissions
export const rolesPermissions = pgTable(
  'roles_permissions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(), // owner | admin | manager | employee
    moduleKey: text('module_key').notNull(),
    canView: boolean('can_view').notNull().default(true),
    canCreate: boolean('can_create').notNull().default(false),
    canEdit: boolean('can_edit').notNull().default(false),
    canDelete: boolean('can_delete').notNull().default(false),
  },
  (table) => [
    uniqueIndex('roles_perms_org_role_mod_uidx').on(
      table.organizationId,
      table.role,
      table.moduleKey
    ),
    index('roles_perms_org_idx').on(table.organizationId),
  ]
);

// 5. Customers
export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    company: text('company'),
    address: text('address'),
    taxId: text('tax_id'),
    notes: text('notes'),
    followUpDate: text('follow_up_date'),
    isArchived: boolean('is_archived').notNull().default(false),
    status: text('status').notNull().default('active'), // active | onboarding | churn_risk | archived
    lifetimeValue: numeric('lifetime_value', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('customers_org_idx').on(table.organizationId),
    index('customers_org_email_idx').on(table.organizationId, table.email),
  ]
);

// 6. Employees
export const employees = pgTable(
  'employees',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    employeeCode: text('employee_code').notNull(),
    fullName: text('full_name').notNull(),
    email: text('email'),
    phone: text('phone'),
    departmentId: integer('department_id'), // Reference to new departments table
    designation: text('designation').notNull(),
    reportingManagerId: integer('reporting_manager_id'), // Self-reference
    shiftId: integer('shift_id').references(() => shifts.id, { onDelete: 'set null' }),
    employmentType: text('employment_type').notNull().default('full_time'), // full_time | part_time | contract | intern
    workLocation: text('work_location'),
    joiningDate: text('joining_date').notNull(),
    status: text('status').notNull().default('active'), // active | inactive | on_leave | terminated
    profileImageUrl: text('profile_image_url'),
    emergencyContactJson: text('emergency_contact_json'),
    salary: numeric('salary', { precision: 12, scale: 2 }).notNull().default('0.00'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('employees_org_code_uidx').on(table.organizationId, table.employeeCode),
    index('employees_org_idx').on(table.organizationId),
    index('employees_dept_idx').on(table.departmentId),
    index('employees_manager_idx').on(table.reportingManagerId),
    index('employees_shift_idx').on(table.shiftId),
  ]
);

// 6b. Departments
export const departments = pgTable(
  'departments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    managerId: integer('manager_id').references(() => employees.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('departments_org_idx').on(table.organizationId)]
);

// 6c. Employee Documents
export const employeeDocuments = pgTable(
  'employee_documents',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    fileUrl: text('file_url').notNull(),
    fileType: text('file_type'),
    expiryDate: text('expiry_date'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('employee_docs_org_idx').on(table.organizationId),
    index('employee_docs_emp_idx').on(table.employeeId),
  ]
);

// 7. Leads
export const leads = pgTable(
  'leads',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    contactName: text('contact_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    company: text('company'),
    source: text('source').notNull().default('Inbound Web'),
    stage: text('stage').notNull().default('qualified'), // new | qualified | proposal | negotiation | won | lost
    priority: text('priority').notNull().default('medium'), // low | medium | high | urgent
    estimatedValue: numeric('estimated_value', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    assignedEmployeeId: integer('assigned_employee_id').references(() => employees.id, {
      onDelete: 'set null',
    }),
    assignedToName: text('assigned_to_name'),
    followUpDate: text('follow_up_date'),
    notes: text('notes'),
    activityTimelineJson: text('activity_timeline_json').notNull().default('[]'),
    convertedCustomerId: integer('converted_customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    convertedAt: timestamp('converted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('leads_org_idx').on(table.organizationId),
    index('leads_org_stage_idx').on(table.organizationId, table.stage),
    index('leads_assigned_emp_idx').on(table.assignedEmployeeId),
  ]
);

// 8. Products
export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    name: text('name').notNull(),
    category: text('category').notNull().default('General'),
    description: text('description'),
    imageUrl: text('image_url'),
    purchasePrice: numeric('purchase_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    stockQuantity: integer('stock_quantity').notNull().default(0),
    reservedQuantity: integer('reserved_quantity').notNull().default(0),
    reorderLevel: integer('reorder_level').notNull().default(10),
    isArchived: boolean('is_archived').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('products_org_sku_uidx').on(table.organizationId, table.sku),
    index('products_org_idx').on(table.organizationId),
    index('products_org_barcode_idx').on(table.organizationId, table.barcode),
  ]
);

// 8b. Warehouses (Multi-Location Inventory Management)
export const warehouses = pgTable(
  'warehouses',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    location: text('location').notNull(),
    managerName: text('manager_name'),
    isDefault: boolean('is_default').notNull().default(false),
    status: text('status').notNull().default('active'), // active | archived
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('warehouses_org_code_uidx').on(table.organizationId, table.code),
    index('warehouses_org_idx').on(table.organizationId),
  ]
);

// 8c. Warehouse Stock Matrix (Per-Location Product Balances)
export const warehouseStock = pgTable(
  'warehouse_stock',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id')
      .references(() => warehouses.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    quantity: integer('quantity').notNull().default(0),
    reservedQuantity: integer('reserved_quantity').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('warehouse_stock_org_wh_prod_uidx').on(
      table.organizationId,
      table.warehouseId,
      table.productId
    ),
    index('warehouse_stock_org_idx').on(table.organizationId),
    index('warehouse_stock_wh_idx').on(table.warehouseId),
    index('warehouse_stock_prod_idx').on(table.productId),
  ]
);

// 9. Inventory Transactions (Immutable Stock Movement Ledger)
export const inventoryTransactions = pgTable(
  'inventory_transactions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    toWarehouseId: integer('to_warehouse_id').references(() => warehouses.id, {
      onDelete: 'set null',
    }),
    type: text('type').notNull().default('in'), // in | out | adjustment | transfer
    quantity: integer('quantity').notNull(),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    reason: text('reason'),
    referenceType: text('reference_type'), // initial | adjustment | stock_in | stock_out | transfer | sales_order | goods_receipt | purchase_return
    referenceId: text('reference_id'),
    referenceNote: text('reference_note'),
    actorEmail: text('actor_email'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('inventory_tx_org_idx').on(table.organizationId),
    index('inventory_tx_product_idx').on(table.productId),
    index('inventory_tx_wh_idx').on(table.warehouseId),
  ]
);

// 9b. Stock Transfers (Two-Stage Inter-Warehouse Transfers)
export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    transferNumber: text('transfer_number').notNull(),
    fromWarehouseId: integer('from_warehouse_id')
      .references(() => warehouses.id, { onDelete: 'restrict' })
      .notNull(),
    toWarehouseId: integer('to_warehouse_id')
      .references(() => warehouses.id, { onDelete: 'restrict' })
      .notNull(),
    status: text('status').notNull().default('draft'), // draft | dispatched | in_transit | partially_received | received | cancelled
    carrierName: text('carrier_name'),
    trackingNumber: text('tracking_number'),
    estimatedArrival: text('estimated_arrival'),
    dispatchedAt: timestamp('dispatched_at'),
    dispatchedByEmail: text('dispatched_by_email'),
    receivedAt: timestamp('received_at'),
    receivedByEmail: text('received_by_email'),
    notes: text('notes'),
    discrepancyReason: text('discrepancy_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('stock_transfers_org_number_uidx').on(table.organizationId, table.transferNumber),
    index('stock_transfers_org_idx').on(table.organizationId),
    index('stock_transfers_from_wh_idx').on(table.fromWarehouseId),
    index('stock_transfers_to_wh_idx').on(table.toWarehouseId),
    index('stock_transfers_status_idx').on(table.status),
  ]
);

// 9c. Stock Transfer Line Items
export const stockTransferItems = pgTable(
  'stock_transfer_items',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    stockTransferId: integer('stock_transfer_id')
      .references(() => stockTransfers.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'restrict' })
      .notNull(),
    sku: text('sku'),
    productName: text('product_name').notNull(),
    requestedQuantity: integer('requested_quantity').notNull().default(1),
    dispatchedQuantity: integer('dispatched_quantity').notNull().default(0),
    receivedQuantity: integer('received_quantity').notNull().default(0),
    damagedQuantity: integer('damaged_quantity').notNull().default(0),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
  },
  (table) => [
    index('stock_transfer_items_org_idx').on(table.organizationId),
    index('stock_transfer_items_transfer_idx').on(table.stockTransferId),
    index('stock_transfer_items_product_idx').on(table.productId),
  ]
);

// 10. Orders
export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    orderNumber: text('order_number').notNull(),
    customerName: text('customer_name').notNull(),
    status: text('status').notNull().default('confirmed'), // draft | confirmed | processing | completed | fulfilled | cancelled
    subtotalAmount: numeric('subtotal_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    stockDeducted: boolean('stock_deducted').notNull().default(false),
    statusHistoryJson: text('status_history_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('orders_org_number_uidx').on(table.organizationId, table.orderNumber),
    index('orders_org_idx').on(table.organizationId),
    index('orders_customer_idx').on(table.customerId),
  ]
);

// 10b. Order Line Items
export const orderItems = pgTable(
  'order_items',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    sku: text('sku'),
    productName: text('product_name').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  },
  (table) => [
    index('order_items_org_idx').on(table.organizationId),
    index('order_items_order_idx').on(table.orderId),
  ]
);

// 10c. Quotations
export const quotations = pgTable(
  'quotations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    quotationNumber: text('quotation_number').notNull(),
    clientName: text('client_name').notNull(),
    clientEmail: text('client_email'),
    clientAddress: text('client_address'),
    clientTaxId: text('client_tax_id'),
    status: text('status').notNull().default('draft'), // draft | sent | accepted | rejected | converted
    validUntil: text('valid_until').notNull(),
    subtotalAmount: numeric('subtotal_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    convertedOrderId: integer('converted_order_id').references(() => orders.id, {
      onDelete: 'set null',
    }),
    convertedInvoiceId: integer('converted_invoice_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('quotations_org_number_uidx').on(table.organizationId, table.quotationNumber),
    index('quotations_org_idx').on(table.organizationId),
    index('quotations_customer_idx').on(table.customerId),
  ]
);

// 10d. Quotation Line Items
export const quotationItems = pgTable(
  'quotation_items',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    quotationId: integer('quotation_id')
      .references(() => quotations.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    sku: text('sku'),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  },
  (table) => [
    index('quotation_items_org_idx').on(table.organizationId),
    index('quotation_items_quotation_idx').on(table.quotationId),
  ]
);

// 11. Invoices
export const invoices = pgTable(
  'invoices',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
    quotationId: integer('quotation_id').references(() => quotations.id, { onDelete: 'set null' }),
    invoiceNumber: text('invoice_number').notNull(),
    clientName: text('client_name').notNull(),
    clientEmail: text('client_email'),
    clientAddress: text('client_address'),
    clientTaxId: text('client_tax_id'),
    status: text('status').notNull().default('issued'), // draft | issued | sent | partially_paid | paid | overdue | cancelled
    dueDate: text('due_date').notNull(),
    subtotalAmount: numeric('subtotal_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    amountPaid: numeric('amount_paid', { precision: 12, scale: 2 }).notNull().default('0.00'),
    balanceDue: numeric('balance_due', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('invoices_org_number_uidx').on(table.organizationId, table.invoiceNumber),
    index('invoices_org_idx').on(table.organizationId),
    index('invoices_customer_idx').on(table.customerId),
    index('invoices_order_idx').on(table.orderId),
  ]
);

// 11b. Invoice Line Items
export const invoiceItems = pgTable(
  'invoice_items',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceId: integer('invoice_id')
      .references(() => invoices.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    sku: text('sku'),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  },
  (table) => [
    index('invoice_items_org_idx').on(table.organizationId),
    index('invoice_items_invoice_idx').on(table.invoiceId),
  ]
);

// 12. Payments
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    method: text('method').notNull().default('Bank Transfer'),
    referenceNumber: text('reference_number'),
    notes: text('notes'),
    paidAt: timestamp('paid_at').defaultNow().notNull(),
  },
  (table) => [
    index('payments_org_idx').on(table.organizationId),
    index('payments_invoice_idx').on(table.invoiceId),
  ]
);

// 12b. Suppliers (Phase 3 Module 2)
export const suppliers = pgTable(
  'suppliers',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    supplierCode: text('supplier_code').notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    email: text('email'),
    phone: text('phone'),
    company: text('company'),
    taxId: text('tax_id'),
    address: text('address'),
    notes: text('notes'),
    status: text('status').notNull().default('active'), // active | archived
    outstandingBalance: numeric('outstanding_balance', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    totalPurchased: numeric('total_purchased', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('suppliers_org_code_uidx').on(table.organizationId, table.supplierCode),
    index('suppliers_org_idx').on(table.organizationId),
  ]
);

// 12c. Purchase Orders (Phase 3 Module 2)
export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'restrict' })
      .notNull(),
    warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    poNumber: text('po_number').notNull(),
    supplierName: text('supplier_name').notNull(),
    supplierInvoiceNumber: text('supplier_invoice_number'),
    status: text('status').notNull().default('draft'), // draft | submitted | partially_received | received | cancelled
    expectedDate: text('expected_date'),
    subtotalAmount: numeric('subtotal_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    amountPaid: numeric('amount_paid', { precision: 12, scale: 2 }).notNull().default('0.00'),
    balanceDue: numeric('balance_due', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    auditHistoryJson: text('audit_history_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('purchase_orders_org_number_uidx').on(table.organizationId, table.poNumber),
    index('purchase_orders_org_idx').on(table.organizationId),
    index('purchase_orders_supplier_idx').on(table.supplierId),
  ]
);

// 12d. Purchase Order Line Items
export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    sku: text('sku'),
    productName: text('product_name').notNull(),
    orderedQuantity: integer('ordered_quantity').notNull().default(1),
    receivedQuantity: integer('received_quantity').notNull().default(0),
    returnedQuantity: integer('returned_quantity').notNull().default(0),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
  },
  (table) => [
    index('po_items_org_idx').on(table.organizationId),
    index('po_items_po_idx').on(table.purchaseOrderId),
  ]
);

// 12e. Goods Receipts (GRN — Stock Updates Only When Goods Are Received)
export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    grnNumber: text('grn_number').notNull(),
    supplierDeliveryNote: text('supplier_delivery_note'),
    receivedByEmail: text('received_by_email').notNull(),
    itemsJson: text('items_json').notNull().default('[]'),
    notes: text('notes'),
    receivedAt: timestamp('received_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('goods_receipts_org_number_uidx').on(table.organizationId, table.grnNumber),
    index('goods_receipts_org_idx').on(table.organizationId),
    index('goods_receipts_po_idx').on(table.purchaseOrderId),
  ]
);

// 12f. Supplier Payments
export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id').references(() => purchaseOrders.id, {
      onDelete: 'set null',
    }),
    paymentNumber: text('payment_number').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    method: text('method').notNull().default('Bank Transfer'),
    referenceNumber: text('reference_number'),
    notes: text('notes'),
    paidAt: timestamp('paid_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('supplier_payments_org_number_uidx').on(
      table.organizationId,
      table.paymentNumber
    ),
    index('supplier_payments_org_idx').on(table.organizationId),
    index('supplier_payments_supplier_idx').on(table.supplierId),
  ]
);

// 12g. Purchase Returns
export const purchaseReturns = pgTable(
  'purchase_returns',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseOrderId: integer('purchase_order_id')
      .references(() => purchaseOrders.id, { onDelete: 'cascade' })
      .notNull(),
    supplierId: integer('supplier_id')
      .references(() => suppliers.id, { onDelete: 'cascade' })
      .notNull(),
    warehouseId: integer('warehouse_id').references(() => warehouses.id, { onDelete: 'set null' }),
    returnNumber: text('return_number').notNull(),
    reason: text('reason').notNull(),
    totalCreditAmount: numeric('total_credit_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    itemsJson: text('items_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('purchase_returns_org_number_uidx').on(
      table.organizationId,
      table.returnNumber
    ),
    index('purchase_returns_org_idx').on(table.organizationId),
    index('purchase_returns_po_idx').on(table.purchaseOrderId),
  ]
);

// 13. Expenses (Expanded for Phase 3 Module 3)
export const expenses = pgTable(
  'expenses',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull(),
    vendor: text('vendor').notNull(),
    description: text('description'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    status: text('status').notNull().default('approved'), // pending | approved | paid | overdue | rejected | reimbursed
    expenseDate: text('expense_date'),
    dueDate: text('due_date'),
    paymentMethod: text('payment_method').notNull().default('Bank Transfer'),
    referenceNumber: text('reference_number'),
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    receiptUrl: text('receipt_url'),
    receiptName: text('receipt_name'),
    isRecurring: boolean('is_recurring').notNull().default(false),
    recurringInterval: text('recurring_interval'), // monthly | quarterly | annual
    approvedByEmail: text('approved_by_email'),
    approvedAt: timestamp('approved_at'),
    incurredAt: timestamp('incurred_at').defaultNow().notNull(),
  },
  (table) => [
    index('expenses_org_idx').on(table.organizationId),
    index('expenses_org_status_idx').on(table.organizationId, table.status),
  ]
);

// 13b. Incomes (Phase 3 Module 3)
export const incomes = pgTable(
  'incomes',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incomeNumber: text('income_number').notNull(),
    category: text('category').notNull(),
    sourceName: text('source_name').notNull(),
    description: text('description'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    status: text('status').notNull().default('paid'), // pending | paid | overdue | reversed
    incomeDate: text('income_date').notNull(),
    dueDate: text('due_date'),
    paymentMethod: text('payment_method').notNull().default('Bank Transfer'),
    referenceNumber: text('reference_number'),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    attachmentUrl: text('attachment_url'),
    attachmentName: text('attachment_name'),
    isRecurring: boolean('is_recurring').notNull().default(false),
    recurringInterval: text('recurring_interval'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('incomes_org_number_uidx').on(table.organizationId, table.incomeNumber),
    index('incomes_org_idx').on(table.organizationId),
  ]
);

// 14. Attendance & Shifts
export const shifts = pgTable(
  'shifts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(), // Day Shift | Night Shift
    startTime: text('start_time').notNull(), // HH:mm
    endTime: text('end_time').notNull(), // HH:mm
    gracePeriodMinutes: integer('grace_period_minutes').notNull().default(15),
    workDaysJson: text('work_days_json').notNull().default('["Mon","Tue","Wed","Thu","Fri"]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('shifts_org_idx').on(table.organizationId)]
);

export const attendance = pgTable(
  'attendance',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    shiftId: integer('shift_id').references(() => shifts.id, { onDelete: 'set null' }),
    date: text('date').notNull(), // YYYY-MM-DD
    status: text('status').notNull().default('present'), // present | absent | half_day | remote | on_leave | holiday
    checkIn: timestamp('check_in'),
    checkOut: timestamp('check_out'),
    checkInLoc: text('check_in_loc'),
    checkOutLoc: text('check_out_loc'),
    totalWorkingMinutes: integer('total_working_minutes').notNull().default(0),
    lateMinutes: integer('late_minutes').notNull().default(0),
    earlyExitMinutes: integer('early_exit_minutes').notNull().default(0),
    isCorrection: boolean('is_correction').notNull().default(false),
    correctionReason: text('correction_reason'),
    correctionApprovedBy: text('correction_approved_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('attendance_org_emp_date_uidx').on(table.organizationId, table.employeeId, table.date),
    index('attendance_org_idx').on(table.organizationId),
    index('attendance_employee_idx').on(table.employeeId),
    index('attendance_date_idx').on(table.date),
  ]
);

export const attendanceBreaks = pgTable(
  'attendance_breaks',
  {
    id: serial('id').primaryKey(),
    attendanceId: integer('attendance_id')
      .references(() => attendance.id, { onDelete: 'cascade' })
      .notNull(),
    startTime: timestamp('start_time').notNull(),
    endTime: timestamp('end_time'),
    durationMinutes: integer('duration_minutes').notNull().default(0),
    type: text('type').notNull().default('lunch'), // lunch | break
  },
  (table) => [index('attendance_breaks_idx').on(table.attendanceId)]
);

// 14b. Leave Management
export const leaveTypes = pgTable(
  'leave_types',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(), // Sick Leave | Casual Leave
    description: text('description'),
    annualLimit: integer('annual_limit').notNull().default(12),
    isPaid: boolean('is_paid').notNull().default(true),
  },
  (table) => [index('leave_types_org_idx').on(table.organizationId)]
);

export const leaveApplications = pgTable(
  'leave_applications',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    leaveTypeId: integer('leave_type_id')
      .references(() => leaveTypes.id, { onDelete: 'restrict' })
      .notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    totalDays: integer('total_days').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'), // pending | approved | rejected | cancelled
    approvedByEmail: text('approved_by_email'),
    rejectionReason: text('rejection_reason'),
    appliedAt: timestamp('applied_at').defaultNow().notNull(),
  },
  (table) => [
    index('leave_apps_org_idx').on(table.organizationId),
    index('leave_apps_emp_idx').on(table.employeeId),
  ]
);

// 14c. Holidays
export const holidays = pgTable(
  'holidays',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    date: text('date').notNull(),
    isOptional: boolean('is_optional').notNull().default(false),
  },
  (table) => [index('holidays_org_idx').on(table.organizationId)]
);

// 15. Projects & Kanban
export const projects = pgTable(
  'projects',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    clientName: text('client_name'),
    ownerId: integer('owner_id').references(() => employees.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('planning'), // planning | active | completed | on_hold | archived
    priority: text('priority').notNull().default('medium'), // low | medium | high | urgent
    budget: numeric('budget', { precision: 12, scale: 2 }).notNull().default('0.00'),
    startDate: text('start_date'),
    dueDate: text('due_date'),
    progress: integer('progress').notNull().default(0),
    tagsJson: text('tags_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('projects_org_idx').on(table.organizationId)]
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: serial('id').primaryKey(),
    projectId: integer('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // manager | member | viewer
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('proj_members_uidx').on(table.projectId, table.employeeId),
    index('proj_members_proj_idx').on(table.projectId),
  ]
);

// 16. Tasks & Dependencies
export const tasks = pgTable(
  'tasks',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: integer('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    assigneeId: integer('assignee_id').references(() => employees.id, { onDelete: 'set null' }),
    assigneeName: text('assignee_name'),
    priority: text('priority').notNull().default('medium'), // low | medium | high | urgent
    status: text('status').notNull().default('todo'), // todo | in_progress | review | testing | done | blocked
    dueDate: text('due_date'),
    estimatedMinutes: integer('estimated_minutes').notNull().default(0),
    actualMinutes: integer('actual_minutes').notNull().default(0),
    sequence: integer('sequence').notNull().default(0), // For Kanban sorting
    parentTaskId: integer('parent_task_id'), // For subtasks
    tagsJson: text('tags_json').notNull().default('[]'),
    watchersJson: text('watchers_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('tasks_org_idx').on(table.organizationId),
    index('tasks_project_idx').on(table.projectId),
    index('tasks_assignee_idx').on(table.assigneeId),
  ]
);

export const taskComments = pgTable(
  'task_comments',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    comment: text('comment').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('task_comments_task_idx').on(table.taskId)]
);

export const taskAttachments = pgTable(
  'task_attachments',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    fileUrl: text('file_url').notNull(),
    fileType: text('file_type'),
    uploadedByEmail: text('uploaded_by_email'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('task_attachments_task_idx').on(table.taskId)]
);

export const taskDependencies = pgTable(
  'task_dependencies',
  {
    id: serial('id').primaryKey(),
    taskId: integer('task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    dependsOnTaskId: integer('depends_on_task_id')
      .references(() => tasks.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull().default('finish_to_start'), // finish_to_start | start_to_start
  },
  (table) => [uniqueIndex('task_dep_uidx').on(table.taskId, table.dependsOnTaskId)]
);

// 17. Campaigns (Updated for Phase 6)
export const campaigns = pgTable(
  'campaigns',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    channel: text('channel').notNull(), // email | whatsapp | sms
    objective: text('objective'), // awareness | conversion | retention
    status: text('status').notNull().default('draft'), // draft | scheduled | running | completed | paused | failed
    budget: numeric('budget', { precision: 12, scale: 2 }).notNull().default('0.00'),
    scheduledAt: timestamp('scheduled_at'),
    assignedToId: integer('assigned_to_id').references(() => users.id, { onDelete: 'set null' }),
    conversions: integer('conversions').notNull().default(0),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('campaigns_org_idx').on(table.organizationId)]
);

// 18. Automation Workflows
export const automationWorkflows = pgTable(
  'automation_workflows',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').default(''),
    triggerEvent: text('trigger_event').notNull(),
    actionSummary: text('action_summary').notNull(),
    status: text('status').notNull().default('draft'), // draft | active | paused | archived
    isActive: boolean('is_active').notNull().default(false),
    currentVersion: integer('current_version').notNull().default(1),
    nodesJson: text('nodes_json').notNull().default('[]'),
    edgesJson: text('edges_json').notNull().default('[]'),
    scheduleCron: text('schedule_cron'),
    maxExecutionsPerHour: integer('max_executions_per_hour').notNull().default(100),
    timeoutSeconds: integer('timeout_seconds').notNull().default(60),
    retryLimit: integer('retry_limit').notNull().default(3),
    isTemplate: boolean('is_template').notNull().default(false),
    templateCategory: text('template_category'),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('automation_workflows_org_idx').on(table.organizationId),
    index('automation_workflows_org_status_idx').on(table.organizationId, table.status),
    index('automation_workflows_org_trigger_idx').on(table.organizationId, table.triggerEvent),
  ]
);

// 19. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notifications_org_idx').on(table.organizationId),
    index('notifications_user_idx').on(table.userId),
  ]
);

// 19b. SaaS Subscription Plans (Phase 8)
export const saasPlans = pgTable(
  'saas_plans',
  {
    id: serial('id').primaryKey(),
    key: text('key').notNull().unique(), // 'free' | 'starter' | 'professional' | 'enterprise'
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    monthlyPrice: numeric('monthly_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    annualPrice: numeric('annual_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    currency: text('currency').notNull().default('INR'),
    trialDays: integer('trial_days').notNull().default(14),
    maxUsers: integer('max_users').notNull().default(2),
    aiRequestsQuota: integer('ai_requests_quota').notNull().default(50),
    aiTokensQuota: integer('ai_tokens_quota').notNull().default(25000),
    whatsappMessagesQuota: integer('whatsapp_messages_quota').notNull().default(0),
    automationExecutionsQuota: integer('automation_executions_quota').notNull().default(50),
    campaignsQuota: integer('campaigns_quota').notNull().default(2),
    storageMbQuota: integer('storage_mb_quota').notNull().default(500),
    featuresJson: text('features_json').notNull().default('[]'),
    isActive: boolean('is_active').notNull().default(true),
    isPublic: boolean('is_public').notNull().default(true),
    version: integer('version').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('saas_plans_key_idx').on(table.key),
    index('saas_plans_active_idx').on(table.isActive),
  ]
);

// 20. Subscriptions (Extended for Phase 8)
export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    planName: text('plan_name').notNull().default('Growth OS'),
    billingCycle: text('billing_cycle').notNull().default('annual'),
    status: text('status').notNull().default('active'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull().default('79.00'),
    renewsAt: text('renews_at').notNull(),
    // Phase 8 extensions
    planId: integer('plan_id').references(() => saasPlans.id, { onDelete: 'set null' }),
    currency: text('currency').notNull().default('INR'),
    currentPeriodStart: timestamp('current_period_start'),
    currentPeriodEnd: timestamp('current_period_end'),
    trialStart: timestamp('trial_start'),
    trialEnd: timestamp('trial_end'),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    canceledAt: timestamp('canceled_at'),
    endedAt: timestamp('ended_at'),
    pausedAt: timestamp('paused_at'),
    gracePeriodEnd: timestamp('grace_period_end'),
    paymentProvider: text('payment_provider'), // 'razorpay' | 'stripe' | 'manual'
    providerSubscriptionId: text('provider_subscription_id'),
    providerCustomerId: text('provider_customer_id'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('subscriptions_org_uidx').on(table.organizationId),
    index('subscriptions_plan_idx').on(table.planId),
    index('subscriptions_status_idx').on(table.status),
  ]
);

// 21. Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    actorName: text('actor_name'),
    action: text('action').notNull(),
    actionCategory: text('action_category').notNull().default('general'),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    description: text('description'),
    oldValues: jsonb('old_values'),
    newValues: jsonb('new_values'),
    requestId: text('request_id'),
    source: text('source').notNull().default('user'), // 'user' | 'system' | 'automation'
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    status: text('status').notNull().default('success'), // 'success' | 'failure'
    idempotencyKey: text('idempotency_key'),
    metadataJson: text('metadata_json'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_org_created_idx').on(table.organizationId, table.createdAt),
    index('audit_logs_actor_idx').on(table.actorUserId),
    index('audit_logs_org_action_idx').on(table.organizationId, table.action),
    index('audit_logs_org_entity_idx').on(table.organizationId, table.entityType, table.entityId),
    index('audit_logs_org_category_idx').on(table.organizationId, table.actionCategory),
    uniqueIndex('audit_logs_org_idempotency_uidx').on(table.organizationId, table.idempotencyKey),
  ]
);

// 22. Organization Invitations
export const organizationInvitations = pgTable(
  'organization_invitations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    role: text('role').notNull().default('employee'),
    token: text('token').notNull().unique(),
    status: text('status').notNull().default('pending'), // pending | accepted | expired | revoked
    invitedByEmail: text('invited_by_email').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('org_invites_org_idx').on(table.organizationId),
    index('org_invites_email_idx').on(table.email),
  ]
);

// Drizzle Relations
export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(organizationMemberships),
}));

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(organizationMemberships),
  customers: many(customers),
  leads: many(leads),
  products: many(products),
  warehouses: many(warehouses),
  orders: many(orders),
  quotations: many(quotations),
  invoices: many(invoices),
  suppliers: many(suppliers),
  purchaseOrders: many(purchaseOrders),
  expenses: many(expenses),
  incomes: many(incomes),
  employees: many(employees),
  departments: many(departments),
  shifts: many(shifts),
  attendance: many(attendance),
  leaveApplications: many(leaveApplications),
  projects: many(projects),
  tasks: many(tasks),
  auditLogs: many(auditLogs),
  invitations: many(organizationInvitations),
  conversations: many(aiConversations),
  insights: many(businessInsights),
  savedReports: many(savedReports),
  marketingCampaigns: many(campaigns),
  marketingSegments: many(marketingSegments),
  whatsappAccounts: many(whatsappAccounts),
  unifiedConversations: many(conversations),
  contactConsents: many(contactConsents),
  emailTemplates: many(emailTemplates),
  notificationPreferences: many(notificationPreferences),
  automationWorkflows: many(automationWorkflows),
  automationExecutions: many(automationExecutions),
  automationJobs: many(automationJobs),
  automationApprovals: many(automationApprovals),
  stockTransfers: many(stockTransfers),
  stockTransferItems: many(stockTransferItems),
}));

export const stockTransfersRelations = relations(stockTransfers, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [stockTransfers.organizationId],
    references: [organizations.id],
  }),
  fromWarehouse: one(warehouses, {
    fields: [stockTransfers.fromWarehouseId],
    references: [warehouses.id],
  }),
  toWarehouse: one(warehouses, {
    fields: [stockTransfers.toWarehouseId],
    references: [warehouses.id],
  }),
  items: many(stockTransferItems),
}));

export const stockTransferItemsRelations = relations(stockTransferItems, ({ one }) => ({
  organization: one(organizations, {
    fields: [stockTransferItems.organizationId],
    references: [organizations.id],
  }),
  stockTransfer: one(stockTransfers, {
    fields: [stockTransferItems.stockTransferId],
    references: [stockTransfers.id],
  }),
  product: one(products, {
    fields: [stockTransferItems.productId],
    references: [products.id],
  }),
}));

// 23. AI Assistant Conversations
export const aiConversations = pgTable(
  'ai_conversations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull().default('New Conversation'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('ai_conv_org_idx').on(table.organizationId),
    index('ai_conv_user_idx').on(table.userId),
  ]
);

export const aiMessages = pgTable(
  'ai_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => aiConversations.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(), // user | assistant
    content: text('content').notNull(),
    toolCallsJson: text('tool_calls_json'), // History of tool calls for follow-up turns
    toolResponsesJson: text('tool_responses_json'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('ai_msg_conv_idx').on(table.conversationId)]
);

// 24. AI Business Insights
export const businessInsights = pgTable(
  'business_insights',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(), // financial | inventory | sales | hr | task
    title: text('title').notNull(),
    description: text('description').notNull(),
    metricsJson: text('metrics_json').notNull().default('{}'),
    severity: text('severity').notNull().default('medium'), // low | medium | high | critical
    status: text('status').notNull().default('active'), // active | resolved | dismissed
    suggestedAction: text('suggested_action'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('insights_org_idx').on(table.organizationId),
    index('insights_org_status_idx').on(table.organizationId, table.status),
  ]
);

// 25. Saved Reports
export const savedReports = pgTable(
  'saved_reports',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(), // financial | sales | inventory | hr | crm | operations | executive
    reportType: text('report_type').default('sales').notNull(),
    description: text('description'),
    isFavorite: boolean('is_favorite').default(false).notNull(),
    configJson: text('config_json').notNull(), // stores columns, filters, date range settings, grouping, sorting
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('saved_reports_org_idx').on(table.organizationId),
    index('saved_reports_user_idx').on(table.userId),
    index('saved_reports_org_type_idx').on(table.organizationId, table.reportType),
  ]
);

export const organizationMembershipsRelations = relations(organizationMemberships, ({ one }) => ({
  organization: one(organizations, {
    fields: [organizationMemberships.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [organizationMemberships.userId],
    references: [users.id],
  }),
}));

export const employeesRelations = relations(employees, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [employees.organizationId],
    references: [organizations.id],
  }),
  department: one(departments, {
    fields: [employees.departmentId],
    references: [departments.id],
  }),
  manager: one(employees, {
    fields: [employees.reportingManagerId],
    references: [employees.id],
    relationName: 'reporting_manager',
  }),
  subordinates: many(employees, { relationName: 'reporting_manager' }),
  documents: many(employeeDocuments),
  attendance: many(attendance),
  leaveApplications: many(leaveApplications),
  projectMemberships: many(projectMembers),
  assignedTasks: many(tasks),
}));

export const departmentsRelations = relations(departments, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [departments.organizationId],
    references: [organizations.id],
  }),
  manager: one(employees, {
    fields: [departments.managerId],
    references: [employees.id],
  }),
  employees: many(employees),
}));

export const attendanceRelations = relations(attendance, ({ one, many }) => ({
  employee: one(employees, {
    fields: [attendance.employeeId],
    references: [employees.id],
  }),
  shift: one(shifts, {
    fields: [attendance.shiftId],
    references: [shifts.id],
  }),
  breaks: many(attendanceBreaks),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [projects.organizationId],
    references: [organizations.id],
  }),
  owner: one(employees, {
    fields: [projects.ownerId],
    references: [employees.id],
  }),
  members: many(projectMembers),
  tasks: many(tasks),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [tasks.organizationId],
    references: [organizations.id],
  }),
  project: one(projects, {
    fields: [tasks.projectId],
    references: [projects.id],
  }),
  assignee: one(employees, {
    fields: [tasks.assigneeId],
    references: [employees.id],
  }),
  parentTask: one(tasks, {
    fields: [tasks.parentTaskId],
    references: [tasks.id],
    relationName: 'subtasks',
  }),
  subtasks: many(tasks, { relationName: 'subtasks' }),
  comments: many(taskComments),
  attachments: many(taskAttachments),
  dependencies: many(taskDependencies, { relationName: 'task_dependencies' }),
}));

export const aiConversationsRelations = relations(aiConversations, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [aiConversations.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [aiConversations.userId],
    references: [users.id],
  }),
  messages: many(aiMessages),
}));

export const aiMessagesRelations = relations(aiMessages, ({ one }) => ({
  conversation: one(aiConversations, {
    fields: [aiMessages.conversationId],
    references: [aiConversations.id],
  }),
}));

export const businessInsightsRelations = relations(businessInsights, ({ one }) => ({
  organization: one(organizations, {
    fields: [businessInsights.organizationId],
    references: [organizations.id],
  }),
}));

export const savedReportsRelations = relations(savedReports, ({ one }) => ({
  organization: one(organizations, {
    fields: [savedReports.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [savedReports.userId],
    references: [users.id],
  }),
}));


// 26. Marketing Segments
export const marketingSegments = pgTable(
  'marketing_segments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    filtersJson: text('filters_json').notNull().default('{}'),
    estimatedSize: integer('estimated_size').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('marketing_segments_org_idx').on(table.organizationId)]
);

// 27. Campaign Recipients
export const campaignRecipients = pgTable(
  'campaign_recipients',
  {
    id: serial('id').primaryKey(),
    campaignId: integer('campaign_id')
      .references(() => campaigns.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'), // pending | sent | failed | delivered | read
    errorMessage: text('error_message'),
    sentAt: timestamp('sent_at'),
  },
  (table) => [
    index('campaign_recipients_campaign_idx').on(table.campaignId),
    index('campaign_recipients_status_idx').on(table.status),
  ]
);

// 28. Campaign Events
export const campaignEvents = pgTable(
  'campaign_events',
  {
    id: serial('id').primaryKey(),
    campaignId: integer('campaign_id')
      .references(() => campaigns.id, { onDelete: 'cascade' })
      .notNull(),
    recipientId: integer('recipient_id')
      .references(() => campaignRecipients.id, { onDelete: 'cascade' })
      .notNull(),
    eventType: text('event_type').notNull(), // sent | delivered | read | clicked | bounced | complained
    metadataJson: text('metadata_json').notNull().default('{}'),
    occurredAt: timestamp('occurred_at').defaultNow().notNull(),
  },
  (table) => [index('campaign_events_campaign_idx').on(table.campaignId)]
);

// 29. WhatsApp Accounts
export const whatsappAccounts = pgTable(
  'whatsapp_accounts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    phoneNumberId: text('phone_number_id'),
    wabaId: text('waba_id'),
    accessTokenEncrypted: text('access_token_encrypted'),
    webhookVerificationToken: text('webhook_verification_token'),
    status: text('status').notNull().default('pending'), // pending | connected | disconnected
    healthStatus: text('health_status').notNull().default('unknown'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('whatsapp_accounts_org_uidx').on(table.organizationId)]
);

// 30. WhatsApp Templates
export const whatsappTemplates = pgTable(
  'whatsapp_templates',
  {
    id: serial('id').primaryKey(),
    whatsappAccountId: integer('whatsapp_account_id')
      .references(() => whatsappAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    templateName: text('template_name').notNull(),
    category: text('category'),
    language: text('language').notNull().default('en_US'),
    status: text('status').notNull().default('pending'), // approved | rejected | pending
    componentsJson: text('components_json').notNull().default('[]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('whatsapp_templates_acc_idx').on(table.whatsappAccountId)]
);

// 31. Unified Conversations
export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    channel: text('channel').notNull(), // whatsapp | email
    status: text('status').notNull().default('open'), // open | pending | resolved
    assignedToId: integer('assigned_to_id').references(() => users.id, { onDelete: 'set null' }),
    lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_org_idx').on(table.organizationId),
    index('conversations_customer_idx').on(table.customerId),
    index('conversations_lead_idx').on(table.leadId),
  ]
);

// 32. Conversation Messages
export const conversationMessages = pgTable(
  'conversation_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderRole: text('sender_role').notNull(), // customer | employee | system
    senderId: integer('sender_id').references(() => users.id, { onDelete: 'set null' }),
    content: text('content').notNull(),
    messageType: text('message_type').notNull().default('text'), // text | image | template
    providerMessageId: text('provider_message_id'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('conversation_messages_conv_idx').on(table.conversationId)]
);

// 33. Message Delivery Events
export const messageDeliveryEvents = pgTable(
  'message_delivery_events',
  {
    id: serial('id').primaryKey(),
    conversationMessageId: integer('conversation_message_id')
      .references(() => conversationMessages.id, { onDelete: 'cascade' })
      .notNull(),
    status: text('status').notNull(), // sent | delivered | read | failed
    occurredAt: timestamp('occurred_at').defaultNow().notNull(),
  },
  (table) => [index('msg_delivery_events_msg_idx').on(table.conversationMessageId)]
);

// 34. Contact Consents
export const contactConsents = pgTable(
  'contact_consents',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    channel: text('channel').notNull(), // email | whatsapp
    status: text('status').notNull().default('opt_in'), // opt_in | opt_out
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('contact_consents_org_idx').on(table.organizationId)]
);

// 35. Email Templates
export const emailTemplates = pgTable(
  'email_templates',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    subject: text('subject').notNull(),
    bodyHtml: text('body_html').notNull(),
    category: text('category').notNull().default('transactional'), // transactional | campaign
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('email_templates_org_idx').on(table.organizationId)]
);

// 36. Notification Preferences
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    notificationType: text('notification_type').notNull(), // new_message | campaign_result | financial_alert | etc
    channel: text('channel').notNull(), // in_app | email
    isEnabled: boolean('is_enabled').notNull().default(true),
  },
  (table) => [
    uniqueIndex('notification_pref_uidx').on(table.organizationId, table.userId, table.notificationType, table.channel),
  ]
);

export const campaignsRelations = relations(campaigns, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [campaigns.organizationId],
    references: [organizations.id],
  }),
  assignedTo: one(users, {
    fields: [campaigns.assignedToId],
    references: [users.id],
  }),
  recipients: many(campaignRecipients),
  events: many(campaignEvents),
}));

export const marketingSegmentsRelations = relations(marketingSegments, ({ one }) => ({
  organization: one(organizations, {
    fields: [marketingSegments.organizationId],
    references: [organizations.id],
  }),
}));

export const campaignRecipientsRelations = relations(campaignRecipients, ({ one, many }) => ({
  campaign: one(campaigns, {
    fields: [campaignRecipients.campaignId],
    references: [campaigns.id],
  }),
  customer: one(customers, {
    fields: [campaignRecipients.customerId],
    references: [customers.id],
  }),
  lead: one(leads, {
    fields: [campaignRecipients.leadId],
    references: [leads.id],
  }),
  events: many(campaignEvents),
}));

export const campaignEventsRelations = relations(campaignEvents, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [campaignEvents.campaignId],
    references: [campaigns.id],
  }),
  recipient: one(campaignRecipients, {
    fields: [campaignEvents.recipientId],
    references: [campaignRecipients.id],
  }),
}));

export const whatsappAccountsRelations = relations(whatsappAccounts, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [whatsappAccounts.organizationId],
    references: [organizations.id],
  }),
  templates: many(whatsappTemplates),
}));

export const whatsappTemplatesRelations = relations(whatsappTemplates, ({ one }) => ({
  account: one(whatsappAccounts, {
    fields: [whatsappTemplates.whatsappAccountId],
    references: [whatsappAccounts.id],
  }),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [conversations.organizationId],
    references: [organizations.id],
  }),
  customer: one(customers, {
    fields: [conversations.customerId],
    references: [customers.id],
  }),
  lead: one(leads, {
    fields: [conversations.leadId],
    references: [leads.id],
  }),
  assignedTo: one(users, {
    fields: [conversations.assignedToId],
    references: [users.id],
  }),
  messages: many(conversationMessages),
}));

export const conversationMessagesRelations = relations(conversationMessages, ({ one, many }) => ({
  conversation: one(conversations, {
    fields: [conversationMessages.conversationId],
    references: [conversations.id],
  }),
  sender: one(users, {
    fields: [conversationMessages.senderId],
    references: [users.id],
  }),
  deliveryEvents: many(messageDeliveryEvents),
}));

export const messageDeliveryEventsRelations = relations(messageDeliveryEvents, ({ one }) => ({
  message: one(conversationMessages, {
    fields: [messageDeliveryEvents.conversationMessageId],
    references: [conversationMessages.id],
  }),
}));

export const contactConsentsRelations = relations(contactConsents, ({ one }) => ({
  organization: one(organizations, {
    fields: [contactConsents.organizationId],
    references: [organizations.id],
  }),
  customer: one(customers, {
    fields: [contactConsents.customerId],
    references: [customers.id],
  }),
  lead: one(leads, {
    fields: [contactConsents.leadId],
    references: [leads.id],
  }),
}));

export const emailTemplatesRelations = relations(emailTemplates, ({ one }) => ({
  organization: one(organizations, {
    fields: [emailTemplates.organizationId],
    references: [organizations.id],
  }),
}));

export const notificationPreferencesRelations = relations(notificationPreferences, ({ one }) => ({
  organization: one(organizations, {
    fields: [notificationPreferences.organizationId],
    references: [organizations.id],
  }),
  user: one(users, {
    fields: [notificationPreferences.userId],
    references: [users.id],
  }),
}));

// ============================================================================
// PHASE 7: VISUAL AI AUTOMATION & WORKFLOW EXECUTION ENGINE TABLES
// ============================================================================

// 37. Automation Workflow Versions
export const automationWorkflowVersions = pgTable(
  'automation_workflow_versions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    workflowId: integer('workflow_id')
      .references(() => automationWorkflows.id, { onDelete: 'cascade' })
      .notNull(),
    versionNumber: integer('version_number').notNull(),
    nodesJson: text('nodes_json').notNull().default('[]'),
    edgesJson: text('edges_json').notNull().default('[]'),
    triggerConfigJson: text('trigger_config_json').notNull().default('{}'),
    createdByEmail: text('created_by_email').notNull().default('system@nexora.ai'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_wf_versions_wf_idx').on(table.workflowId),
    index('auto_wf_versions_org_idx').on(table.organizationId),
  ]
);

// 38. Automation Triggers
export const automationTriggers = pgTable(
  'automation_triggers',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    workflowId: integer('workflow_id')
      .references(() => automationWorkflows.id, { onDelete: 'cascade' })
      .notNull(),
    triggerType: text('trigger_type').notNull().default('event'), // event | schedule
    eventType: text('event_type').notNull(),
    scheduleType: text('schedule_type'), // once | daily | weekly | monthly | relative_delay | deadline_offset
    cronExpression: text('cron_expression'),
    nextRunAt: timestamp('next_run_at'),
    lastTriggeredAt: timestamp('last_triggered_at'),
    configJson: text('config_json').notNull().default('{}'),
    isActive: boolean('is_active').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_triggers_org_event_idx').on(table.organizationId, table.eventType),
    index('auto_triggers_wf_idx').on(table.workflowId),
    index('auto_triggers_next_run_idx').on(table.isActive, table.nextRunAt),
  ]
);

// 39. Automation Executions
export const automationExecutions = pgTable(
  'automation_executions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    workflowId: integer('workflow_id')
      .references(() => automationWorkflows.id, { onDelete: 'cascade' })
      .notNull(),
    workflowVersion: integer('workflow_version').notNull().default(1),
    triggerEvent: text('trigger_event').notNull(),
    triggerSourceId: text('trigger_source_id'),
    status: text('status').notNull().default('pending'), // pending | running | waiting_approval | delayed | completed | failed | cancelled
    idempotencyKey: text('idempotency_key').notNull(),
    recursionDepth: integer('recursion_depth').notNull().default(0),
    currentStepId: text('current_step_id'),
    payloadJson: text('payload_json').notNull().default('{}'),
    resultSummaryJson: text('result_summary_json').notNull().default('{}'),
    errorMessage: text('error_message'),
    retryCount: integer('retry_count').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_executions_org_idx').on(table.organizationId),
    index('auto_executions_wf_idx').on(table.workflowId),
    index('auto_executions_status_idx').on(table.organizationId, table.status),
    uniqueIndex('auto_executions_org_idemp_uidx').on(table.organizationId, table.idempotencyKey),
  ]
);

// 40. Automation Execution Steps
export const automationExecutionSteps = pgTable(
  'automation_execution_steps',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    executionId: integer('execution_id')
      .references(() => automationExecutions.id, { onDelete: 'cascade' })
      .notNull(),
    nodeId: text('node_id').notNull(),
    nodeType: text('node_type').notNull(), // trigger | condition | action | delay | approval | completion
    nodeLabel: text('node_label').notNull(),
    status: text('status').notNull().default('completed'), // pending | running | waiting_approval | completed | failed | skipped
    inputJson: text('input_json').notNull().default('{}'),
    outputJson: text('output_json').notNull().default('{}'),
    branchTaken: text('branch_taken'), // true | false | default
    errorMessage: text('error_message'),
    durationMs: integer('duration_ms').notNull().default(0),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at'),
  },
  (table) => [
    index('auto_exec_steps_exec_idx').on(table.executionId),
    index('auto_exec_steps_org_idx').on(table.organizationId),
  ]
);

// 41. Automation Jobs (Durable PostgreSQL Background Queue)
export const automationJobs = pgTable(
  'automation_jobs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    executionId: integer('execution_id')
      .references(() => automationExecutions.id, { onDelete: 'cascade' })
      .notNull(),
    workflowId: integer('workflow_id')
      .references(() => automationWorkflows.id, { onDelete: 'cascade' })
      .notNull(),
    jobType: text('job_type').notNull().default('execute_workflow'), // execute_workflow | resume_delay | resume_approval | scheduled_trigger
    status: text('status').notNull().default('queued'), // queued | running | completed | failed | cancelled | dead_letter
    idempotencyKey: text('idempotency_key').notNull(),
    payloadJson: text('payload_json').notNull().default('{}'),
    resumeFromNodeId: text('resume_from_node_id'),
    runAt: timestamp('run_at').defaultNow().notNull(),
    lockedAt: timestamp('locked_at'),
    lockedByWorker: text('locked_by_worker'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    lastError: text('last_error'),
    timeoutSeconds: integer('timeout_seconds').notNull().default(60),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_jobs_status_run_at_idx').on(table.status, table.runAt),
    index('auto_jobs_org_idx').on(table.organizationId),
    index('auto_jobs_exec_idx').on(table.executionId),
  ]
);

// 42. Automation Dead Letter Jobs
export const automationDeadLetterJobs = pgTable(
  'automation_dead_letter_jobs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    originalJobId: integer('original_job_id').references(() => automationJobs.id, { onDelete: 'set null' }),
    executionId: integer('execution_id')
      .references(() => automationExecutions.id, { onDelete: 'cascade' })
      .notNull(),
    workflowId: integer('workflow_id')
      .references(() => automationWorkflows.id, { onDelete: 'cascade' })
      .notNull(),
    payloadJson: text('payload_json').notNull().default('{}'),
    failureReason: text('failure_reason').notNull(),
    attempts: integer('attempts').notNull().default(0),
    status: text('status').notNull().default('dead_letter'), // dead_letter | requeued | resolved
    failedAt: timestamp('failed_at').defaultNow().notNull(),
    requeuedAt: timestamp('requeued_at'),
  },
  (table) => [
    index('auto_dlq_org_idx').on(table.organizationId),
    index('auto_dlq_exec_idx').on(table.executionId),
  ]
);

// 43. Automation Approvals
export const automationApprovals = pgTable(
  'automation_approvals',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    executionId: integer('execution_id')
      .references(() => automationExecutions.id, { onDelete: 'cascade' })
      .notNull(),
    workflowId: integer('workflow_id')
      .references(() => automationWorkflows.id, { onDelete: 'cascade' })
      .notNull(),
    stepNodeId: text('step_node_id').notNull(),
    actionType: text('action_type').notNull(),
    actionSummary: text('action_summary').notNull(),
    payloadJson: text('payload_json').notNull().default('{}'),
    status: text('status').notNull().default('pending'), // pending | approved | rejected
    requestedByEmail: text('requested_by_email').notNull().default('automation@nexora.ai'),
    decidedByUserId: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decidedByEmail: text('decided_by_email'),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_approvals_org_status_idx').on(table.organizationId, table.status),
    index('auto_approvals_exec_idx').on(table.executionId),
  ]
);

// 44. Automation Execution Logs
export const automationExecutionLogs = pgTable(
  'automation_execution_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    executionId: integer('execution_id')
      .references(() => automationExecutions.id, { onDelete: 'cascade' })
      .notNull(),
    stepNodeId: text('step_node_id'),
    level: text('level').notNull().default('info'), // info | warn | error
    message: text('message').notNull(),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('auto_logs_exec_idx').on(table.executionId),
    index('auto_logs_org_idx').on(table.organizationId),
  ]
);

export const automationWorkflowsRelations = relations(automationWorkflows, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [automationWorkflows.organizationId],
    references: [organizations.id],
  }),
  versions: many(automationWorkflowVersions),
  triggers: many(automationTriggers),
  executions: many(automationExecutions),
  jobs: many(automationJobs),
  approvals: many(automationApprovals),
}));

export const automationWorkflowVersionsRelations = relations(automationWorkflowVersions, ({ one }) => ({
  organization: one(organizations, {
    fields: [automationWorkflowVersions.organizationId],
    references: [organizations.id],
  }),
  workflow: one(automationWorkflows, {
    fields: [automationWorkflowVersions.workflowId],
    references: [automationWorkflows.id],
  }),
}));

export const automationTriggersRelations = relations(automationTriggers, ({ one }) => ({
  organization: one(organizations, {
    fields: [automationTriggers.organizationId],
    references: [organizations.id],
  }),
  workflow: one(automationWorkflows, {
    fields: [automationTriggers.workflowId],
    references: [automationWorkflows.id],
  }),
}));

export const automationExecutionsRelations = relations(automationExecutions, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [automationExecutions.organizationId],
    references: [organizations.id],
  }),
  workflow: one(automationWorkflows, {
    fields: [automationExecutions.workflowId],
    references: [automationWorkflows.id],
  }),
  steps: many(automationExecutionSteps),
  jobs: many(automationJobs),
  approvals: many(automationApprovals),
  logs: many(automationExecutionLogs),
}));

export const automationExecutionStepsRelations = relations(automationExecutionSteps, ({ one }) => ({
  execution: one(automationExecutions, {
    fields: [automationExecutionSteps.executionId],
    references: [automationExecutions.id],
  }),
}));

export const automationJobsRelations = relations(automationJobs, ({ one }) => ({
  organization: one(organizations, {
    fields: [automationJobs.organizationId],
    references: [organizations.id],
  }),
  execution: one(automationExecutions, {
    fields: [automationJobs.executionId],
    references: [automationExecutions.id],
  }),
  workflow: one(automationWorkflows, {
    fields: [automationJobs.workflowId],
    references: [automationWorkflows.id],
  }),
}));

export const automationDeadLetterJobsRelations = relations(automationDeadLetterJobs, ({ one }) => ({
  organization: one(organizations, {
    fields: [automationDeadLetterJobs.organizationId],
    references: [organizations.id],
  }),
  execution: one(automationExecutions, {
    fields: [automationDeadLetterJobs.executionId],
    references: [automationExecutions.id],
  }),
  workflow: one(automationWorkflows, {
    fields: [automationDeadLetterJobs.workflowId],
    references: [automationWorkflows.id],
  }),
}));

export const automationApprovalsRelations = relations(automationApprovals, ({ one }) => ({
  organization: one(organizations, {
    fields: [automationApprovals.organizationId],
    references: [organizations.id],
  }),
  execution: one(automationExecutions, {
    fields: [automationApprovals.executionId],
    references: [automationExecutions.id],
  }),
  workflow: one(automationWorkflows, {
    fields: [automationApprovals.workflowId],
    references: [automationWorkflows.id],
  }),
}));

export const automationExecutionLogsRelations = relations(automationExecutionLogs, ({ one }) => ({
  execution: one(automationExecutions, {
    fields: [automationExecutionLogs.executionId],
    references: [automationExecutions.id],
  }),
}));

// ============================================================================
// PHASE 8: SAAS SUBSCRIPTION, BILLING, PAYMENTS & MONETIZATION
// ============================================================================

// 56. Organization Billing Profiles (Legal details for GST, invoices, billing contact)
export const organizationBillingProfiles = pgTable(
  'organization_billing_profiles',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    legalBusinessName: text('legal_business_name').notNull(),
    billingEmail: text('billing_email').notNull(),
    billingPhone: text('billing_phone'),
    gstin: text('gstin'),
    pan: text('pan'),
    addressLine1: text('address_line1').notNull().default(''),
    addressLine2: text('address_line2'),
    city: text('city').notNull().default(''),
    state: text('state').notNull().default(''),
    postalCode: text('postal_code').notNull().default(''),
    country: text('country').notNull().default('India'),
    isGstRegistered: boolean('is_gst_registered').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('billing_profiles_org_uidx').on(table.organizationId),
    index('billing_profiles_gstin_idx').on(table.gstin),
  ]
);

// 57. SaaS Platform Billing Invoices (Completely separate from customer CRM invoices)
export const saasBillingInvoices = pgTable(
  'saas_billing_invoices',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    subscriptionId: integer('subscription_id')
      .references(() => subscriptions.id, { onDelete: 'set null' }),
    invoiceNumber: text('invoice_number').notNull().unique(), // e.g. 'NEX-SUB-2026-0001'
    status: text('status').notNull().default('issued'), // 'draft' | 'issued' | 'paid' | 'void' | 'refunded' | 'uncollectible'
    billingCycle: text('billing_cycle').notNull().default('monthly'), // 'monthly' | 'annual'
    currency: text('currency').notNull().default('INR'),
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull(),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('18.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cgstAmount: numeric('cgst_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    sgstAmount: numeric('sgst_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    igstAmount: numeric('igst_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),
    periodStart: timestamp('period_start'),
    periodEnd: timestamp('period_end'),
    customerBillingName: text('customer_billing_name'),
    customerGstin: text('customer_gstin'),
    customerAddress: text('customer_address'),
    customerState: text('customer_state'),
    customerCountry: text('customer_country').notNull().default('India'),
    issuedAt: timestamp('issued_at').defaultNow().notNull(),
    paidAt: timestamp('paid_at'),
    receiptNumber: text('receipt_number'),
    notes: text('notes'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('saas_invoices_org_idx').on(table.organizationId),
    index('saas_invoices_status_idx').on(table.status),
    index('saas_invoices_number_idx').on(table.invoiceNumber),
  ]
);

// 58. SaaS Billing Invoice Line Items
export const saasBillingInvoiceItems = pgTable(
  'saas_billing_invoice_items',
  {
    id: serial('id').primaryKey(),
    invoiceId: integer('invoice_id')
      .references(() => saasBillingInvoices.id, { onDelete: 'cascade' })
      .notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  },
  (table) => [index('saas_inv_items_inv_idx').on(table.invoiceId)]
);

// 59. SaaS Payment Transactions (Razorpay, Stripe, or Manual Admin)
export const saasPaymentTransactions = pgTable(
  'saas_payment_transactions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    subscriptionId: integer('subscription_id')
      .references(() => subscriptions.id, { onDelete: 'set null' }),
    invoiceId: integer('invoice_id')
      .references(() => saasBillingInvoices.id, { onDelete: 'set null' }),
    provider: text('provider').notNull().default('razorpay'), // 'razorpay' | 'stripe' | 'manual'
    providerPaymentId: text('provider_payment_id'),
    providerOrderId: text('provider_order_id'),
    providerSignature: text('provider_signature'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('INR'),
    status: text('status').notNull().default('pending'), // 'pending' | 'captured' | 'failed' | 'refunded'
    errorCode: text('error_code'),
    errorDescription: text('error_description'),
    paymentMethod: text('payment_method').default('card'), // 'card' | 'upi' | 'netbanking' | 'wallet'
    idempotencyKey: text('idempotency_key').unique(),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('saas_trans_org_idx').on(table.organizationId),
    index('saas_trans_status_idx').on(table.status),
    index('saas_trans_prov_ord_idx').on(table.providerOrderId),
    index('saas_trans_prov_pay_idx').on(table.providerPaymentId),
  ]
);

// 60. SaaS Webhook Events (Guarantees Idempotent Processing)
export const saasWebhookEvents = pgTable(
  'saas_webhook_events',
  {
    id: serial('id').primaryKey(),
    provider: text('provider').notNull(), // 'razorpay' | 'stripe'
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payloadJson: text('payload_json').notNull(),
    signature: text('signature'),
    status: text('status').notNull().default('processed'), // 'processed' | 'ignored' | 'failed'
    errorMessage: text('error_message'),
    processedAt: timestamp('processed_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('saas_webhooks_prov_evt_uidx').on(table.provider, table.eventId),
    index('saas_webhooks_status_idx').on(table.status),
  ]
);

// 61. SaaS Refund Records
export const saasRefundRecords = pgTable(
  'saas_refund_records',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    transactionId: integer('transaction_id')
      .references(() => saasPaymentTransactions.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceId: integer('invoice_id')
      .references(() => saasBillingInvoices.id, { onDelete: 'set null' }),
    providerRefundId: text('provider_refund_id'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('INR'),
    reason: text('reason').notNull().default('Customer request'),
    status: text('status').notNull().default('processed'), // 'pending' | 'processed' | 'failed'
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('saas_refunds_org_idx').on(table.organizationId),
    index('saas_refunds_tx_idx').on(table.transactionId),
  ]
);

// 62. Organization Usage Records (Granular usage audit events)
export const organizationUsageRecords = pgTable(
  'organization_usage_records',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    metric: text('metric').notNull(), // 'ai_requests' | 'ai_tokens' | 'whatsapp_messages' | 'automation_executions' | 'marketing_campaigns' | 'storage_bytes'
    quantity: integer('quantity').notNull().default(1),
    period: text('period').notNull(), // e.g. '2026-11'
    recordedAt: timestamp('recorded_at').defaultNow().notNull(),
    metadataJson: text('metadata_json').notNull().default('{}'),
  },
  (table) => [
    index('usage_records_org_period_metric_idx').on(
      table.organizationId,
      table.period,
      table.metric
    ),
  ]
);

// 63. Organization Usage Aggregates (Real-time quota tracking per billing cycle)
export const organizationUsageAggregates = pgTable(
  'organization_usage_aggregates',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    period: text('period').notNull(), // e.g. '2026-11'
    aiRequests: integer('ai_requests').notNull().default(0),
    aiTokens: integer('ai_tokens').notNull().default(0),
    whatsappMessages: integer('whatsapp_messages').notNull().default(0),
    automationExecutions: integer('automation_executions').notNull().default(0),
    campaignsCount: integer('campaigns_count').notNull().default(0),
    storageMb: numeric('storage_mb', { precision: 10, scale: 2 }).notNull().default('0.00'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('usage_aggregates_org_period_uidx').on(table.organizationId, table.period),
    index('usage_aggregates_period_idx').on(table.period),
  ]
);

// 64. SaaS Subscription Audit Logs
export const saasSubscriptionAuditLogs = pgTable(
  'saas_subscription_audit_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(), // 'trial_started' | 'subscribed' | 'upgraded' | 'downgraded' | 'cancelled' | 'renewed' | 'refunded' | 'plan_modified' | 'limit_alert'
    detailsJson: text('details_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('saas_audit_org_idx').on(table.organizationId),
    index('saas_audit_created_idx').on(table.createdAt),
  ]
);

// ============================================================================
// PHASE 8 RELATIONS
// ============================================================================

export const saasPlansRelations = relations(saasPlans, ({ many }) => ({
  subscriptions: many(subscriptions),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [subscriptions.organizationId],
    references: [organizations.id],
  }),
  plan: one(saasPlans, {
    fields: [subscriptions.planId],
    references: [saasPlans.id],
  }),
  invoices: many(saasBillingInvoices),
  transactions: many(saasPaymentTransactions),
}));

export const organizationBillingProfilesRelations = relations(
  organizationBillingProfiles,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationBillingProfiles.organizationId],
      references: [organizations.id],
    }),
  })
);

export const saasBillingInvoicesRelations = relations(saasBillingInvoices, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [saasBillingInvoices.organizationId],
    references: [organizations.id],
  }),
  subscription: one(subscriptions, {
    fields: [saasBillingInvoices.subscriptionId],
    references: [subscriptions.id],
  }),
  items: many(saasBillingInvoiceItems),
  transactions: many(saasPaymentTransactions),
}));

export const saasBillingInvoiceItemsRelations = relations(
  saasBillingInvoiceItems,
  ({ one }) => ({
    invoice: one(saasBillingInvoices, {
      fields: [saasBillingInvoiceItems.invoiceId],
      references: [saasBillingInvoices.id],
    }),
  })
);

export const saasPaymentTransactionsRelations = relations(
  saasPaymentTransactions,
  ({ one, many }) => ({
    organization: one(organizations, {
      fields: [saasPaymentTransactions.organizationId],
      references: [organizations.id],
    }),
    subscription: one(subscriptions, {
      fields: [saasPaymentTransactions.subscriptionId],
      references: [subscriptions.id],
    }),
    invoice: one(saasBillingInvoices, {
      fields: [saasPaymentTransactions.invoiceId],
      references: [saasBillingInvoices.id],
    }),
    refunds: many(saasRefundRecords),
  })
);

export const saasRefundRecordsRelations = relations(saasRefundRecords, ({ one }) => ({
  organization: one(organizations, {
    fields: [saasRefundRecords.organizationId],
    references: [organizations.id],
  }),
  transaction: one(saasPaymentTransactions, {
    fields: [saasRefundRecords.transactionId],
    references: [saasPaymentTransactions.id],
  }),
  invoice: one(saasBillingInvoices, {
    fields: [saasRefundRecords.invoiceId],
    references: [saasBillingInvoices.id],
  }),
  actor: one(users, {
    fields: [saasRefundRecords.createdById],
    references: [users.id],
  }),
}));

export const organizationUsageRecordsRelations = relations(
  organizationUsageRecords,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationUsageRecords.organizationId],
      references: [organizations.id],
    }),
  })
);

export const organizationUsageAggregatesRelations = relations(
  organizationUsageAggregates,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [organizationUsageAggregates.organizationId],
      references: [organizations.id],
    }),
  })
);

export const saasSubscriptionAuditLogsRelations = relations(
  saasSubscriptionAuditLogs,
  ({ one }) => ({
    organization: one(organizations, {
      fields: [saasSubscriptionAuditLogs.organizationId],
      references: [organizations.id],
    }),
    actor: one(users, {
      fields: [saasSubscriptionAuditLogs.actorUserId],
      references: [users.id],
    }),
  })
);

// ============================================================================
// PHASE 9: PLATFORM SUPER ADMIN & SYSTEM MONITORING
// ============================================================================

// 65. Platform Settings (Global platform-level configuration)
export const platformSettings = pgTable(
  'platform_settings',
  {
    id: serial('id').primaryKey(),
    key: text('key').notNull().unique(), // e.g. 'general', 'subscriptions', 'security', 'notifications', 'feature_flags'
    valueJson: text('value_json').notNull().default('{}'),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('platform_settings_key_idx').on(table.key)]
);

// 66. Platform Security Audit Logs (Platform-wide immutable security and administrative events)
export const platformSecurityAuditLogs = pgTable(
  'platform_security_audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(), // 'user.login' | 'user.failed_login' | 'user.suspended' | 'user.reactivated' | 'org.suspended' | 'org.reactivated' | 'role.changed' | 'billing.webhook_failure' | 'export.initiated' | 'settings.updated' | 'security.violation'
    severity: text('severity').notNull().default('info'), // 'info' | 'warning' | 'security' | 'critical'
    organizationId: integer('organization_id').references(() => organizations.id, { onDelete: 'set null' }),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    detailsJson: text('details_json').notNull().default('{}'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('plat_audit_created_idx').on(table.createdAt),
    index('plat_audit_action_idx').on(table.action),
    index('plat_audit_org_idx').on(table.organizationId),
    index('plat_audit_severity_idx').on(table.severity),
  ]
);

export const platformSettingsRelations = relations(platformSettings, ({ one }) => ({
  updatedBy: one(users, {
    fields: [platformSettings.updatedByUserId],
    references: [users.id],
  }),
}));

export const platformSecurityAuditLogsRelations = relations(
  platformSecurityAuditLogs,
  ({ one }) => ({
    actor: one(users, {
      fields: [platformSecurityAuditLogs.actorUserId],
      references: [users.id],
    }),
    organization: one(organizations, {
      fields: [platformSecurityAuditLogs.organizationId],
      references: [organizations.id],
    }),
  })
);

// ============================================================================
// PHASE 3A: PRODUCTION-GRADE PERSISTENT OBJECT STORAGE (CLOUDFLARE R2)
// ============================================================================

export const storageFiles = pgTable(
  'storage_files',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    uploadedByUserId: integer('uploaded_by_user_id')
      .references(() => users.id, { onDelete: 'set null' }),
    storageProvider: text('storage_provider').notNull().default('cloudflare-r2'),
    bucket: text('bucket').notNull(),
    objectKey: text('object_key').notNull().unique(),
    originalFilename: text('original_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSize: integer('file_size').notNull(),
    checksum: text('checksum'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('storage_files_org_idx').on(table.organizationId),
    index('storage_files_key_idx').on(table.objectKey),
  ]
);

export const storageFilesRelations = relations(storageFiles, ({ one }) => ({
  organization: one(organizations, {
    fields: [storageFiles.organizationId],
    references: [organizations.id],
  }),
  uploadedBy: one(users, {
    fields: [storageFiles.uploadedByUserId],
    references: [users.id],
  }),
}));

// ============================================================================
// PHASE 4D-4: ADVANCED REPORTING & SCHEDULED BUSINESS REPORTS (F-015)
// ============================================================================

export const reportSchedules = pgTable(
  'report_schedules',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    savedReportId: integer('saved_report_id').references(() => savedReports.id, {
      onDelete: 'set null',
    }),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdByEmail: text('created_by_email'),
    name: text('name').notNull(),
    reportType: text('report_type').notNull(),
    category: text('category').notNull().default('financial'),
    configJson: text('config_json').notNull().default('{}'),
    frequency: text('frequency').notNull(), // 'daily' | 'weekly' | 'monthly' | 'custom_days'
    intervalDays: integer('interval_days').default(1).notNull(),
    dayOfWeek: integer('day_of_week'), // 0..6 (Sunday..Saturday)
    dayOfMonth: integer('day_of_month'), // 1..28
    scheduledTime: text('scheduled_time').notNull().default('09:00'), // HH:mm
    timezone: text('timezone').notNull().default('UTC'),
    exportFormat: text('export_format').notNull().default('csv'), // 'csv' | 'excel_csv' | 'pdf_html'
    recipientsJson: text('recipients_json').notNull().default('[]'),
    status: text('status').notNull().default('active'), // 'active' | 'paused'
    lastRunAt: timestamp('last_run_at'),
    nextRunAt: timestamp('next_run_at'),
    lastStatus: text('last_status').default('pending').notNull(), // 'pending' | 'success' | 'failure'
    lastErrorSummary: text('last_error_summary'),
    consecutiveFailures: integer('consecutive_failures').default(0).notNull(),
    lockedUntil: timestamp('locked_until'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('report_schedules_org_idx').on(table.organizationId),
    index('report_schedules_org_status_next_idx').on(
      table.organizationId,
      table.status,
      table.nextRunAt
    ),
    index('report_schedules_status_next_idx').on(table.status, table.nextRunAt),
  ]
);

export const reportExecutions = pgTable(
  'report_executions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    scheduleId: integer('schedule_id').references(() => reportSchedules.id, {
      onDelete: 'set null',
    }),
    savedReportId: integer('saved_report_id').references(() => savedReports.id, {
      onDelete: 'set null',
    }),
    triggeredByUserId: integer('triggered_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    triggerSource: text('trigger_source').notNull().default('scheduled'), // 'scheduled' | 'manual'
    reportName: text('report_name').notNull(),
    reportType: text('report_type').notNull(),
    exportFormat: text('export_format').notNull().default('csv'),
    status: text('status').notNull().default('running'), // 'running' | 'success' | 'failure'
    rowCount: integer('row_count').default(0).notNull(),
    fileSizeBytes: integer('file_size_bytes').default(0).notNull(),
    durationMs: integer('duration_ms').default(0).notNull(),
    recipientCount: integer('recipient_count').default(0).notNull(),
    deliveredCount: integer('delivered_count').default(0).notNull(),
    retryCount: integer('retry_count').default(0).notNull(),
    errorSummary: text('error_summary'),
    artifactContent: text('artifact_content'),
    artifactExpiresAt: timestamp('artifact_expires_at'),
    recipientsSnapshotJson: text('recipients_snapshot_json').default('[]').notNull(),
    summaryJson: text('summary_json'),
    idempotencyKey: text('idempotency_key'),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at'),
  },
  (table) => [
    index('report_executions_org_idx').on(table.organizationId),
    index('report_executions_schedule_idx').on(table.scheduleId),
    index('report_executions_org_started_idx').on(table.organizationId, table.startedAt),
    uniqueIndex('report_executions_org_idemp_uidx').on(table.organizationId, table.idempotencyKey),
  ]
);

export const reportSchedulesRelations = relations(reportSchedules, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [reportSchedules.organizationId],
    references: [organizations.id],
  }),
  savedReport: one(savedReports, {
    fields: [reportSchedules.savedReportId],
    references: [savedReports.id],
  }),
  createdBy: one(users, {
    fields: [reportSchedules.createdByUserId],
    references: [users.id],
  }),
  executions: many(reportExecutions),
}));

export const reportExecutionsRelations = relations(reportExecutions, ({ one }) => ({
  organization: one(organizations, {
    fields: [reportExecutions.organizationId],
    references: [organizations.id],
  }),
  schedule: one(reportSchedules, {
    fields: [reportExecutions.scheduleId],
    references: [reportSchedules.id],
  }),
  savedReport: one(savedReports, {
    fields: [reportExecutions.savedReportId],
    references: [savedReports.id],
  }),
  triggeredBy: one(users, {
    fields: [reportExecutions.triggeredByUserId],
    references: [users.id],
  }),
}));

// ============================================================================
// PHASE 5A.1 — PRODUCTION LAUNCH HARDENING TABLES
// ============================================================================

// Distributed PostgreSQL Rate Limit Buckets
export const rateLimitBuckets = pgTable(
  'rate_limit_buckets',
  {
    bucketKey: text('bucket_key').primaryKey().notNull(),
    scope: text('scope').notNull(),
    hitCount: integer('hit_count').default(1).notNull(),
    windowStart: timestamp('window_start').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('rate_limit_buckets_expires_at_idx').on(table.expiresAt),
    index('rate_limit_buckets_scope_idx').on(table.scope),
  ]
);

// Distributed PostgreSQL Idempotency Keys
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: serial('id').primaryKey(),
    namespace: text('namespace').notNull(),
    actorScope: text('actor_scope').notNull(),
    organizationId: integer('organization_id'),
    organizationScope: text('organization_scope').default('global').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash'),
    status: text('status').default('in_progress').notNull(), // 'in_progress' | 'completed' | 'failed'
    httpStatus: integer('http_status'),
    responseJson: text('response_json'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    lockedUntil: timestamp('locked_until').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'idempotency_keys_org_fk',
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
    }).onDelete('set null'),
    uniqueIndex('idempotency_keys_scope_key_uidx').on(
      table.namespace,
      table.actorScope,
      table.organizationScope,
      table.idempotencyKey
    ),
    index('idempotency_keys_expires_at_idx').on(table.expiresAt),
    index('idempotency_keys_status_lock_idx').on(table.status, table.lockedUntil),
  ]
);

// Operator-Reviewed Account & Organization Deletion Requests
export const accountDeletionRequests = pgTable(
  'account_deletion_requests',
  {
    id: serial('id').primaryKey(),
    requestId: text('request_id').notNull(),
    targetUserId: integer('target_user_id').notNull(),
    targetUid: text('target_uid').notNull(),
    targetEmail: text('target_email').notNull(),
    targetOrganizationId: integer('target_organization_id'),
    scope: text('scope').default('account_and_personal_data').notNull(),
    status: text('status').default('pending_review').notNull(), // 'pending_review' | 'approved' | 'rejected' | 'executed' | 'failed'
    reason: text('reason').notNull(),
    confirmationPhrase: text('confirmation_phrase').notNull(),
    ownershipTransferToUserId: integer('ownership_transfer_to_user_id'),
    closeOrganization: boolean('close_organization').default(false).notNull(),
    estimatedReviewDays: integer('estimated_review_days').default(30).notNull(),
    retentionNotice: text('retention_notice').notNull(),
    reviewedByUserId: integer('reviewed_by_user_id'),
    reviewedByEmail: text('reviewed_by_email'),
    reviewedAt: timestamp('reviewed_at'),
    reviewNotes: text('review_notes'),
    executedByUserId: integer('executed_by_user_id'),
    executedByEmail: text('executed_by_email'),
    executedAt: timestamp('executed_at'),
    firebaseDeletionStatus: text('firebase_deletion_status').default('not_attempted').notNull(),
    firebaseDeletionError: text('firebase_deletion_error'),
    storageDeletionSummaryJson: text('storage_deletion_summary_json'),
    executionResultJson: text('execution_result_json'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'acct_del_req_target_user_fk',
      columns: [table.targetUserId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'acct_del_req_target_org_fk',
      columns: [table.targetOrganizationId],
      foreignColumns: [organizations.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'acct_del_req_transfer_user_fk',
      columns: [table.ownershipTransferToUserId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'acct_del_req_reviewed_by_fk',
      columns: [table.reviewedByUserId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'acct_del_req_executed_by_fk',
      columns: [table.executedByUserId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    uniqueIndex('account_deletion_requests_req_id_uidx').on(table.requestId),
    index('account_deletion_requests_user_status_idx').on(table.targetUserId, table.status),
    index('account_deletion_requests_org_status_idx').on(table.targetOrganizationId, table.status),
    index('account_deletion_requests_status_created_idx').on(table.status, table.createdAt),
  ]
);




