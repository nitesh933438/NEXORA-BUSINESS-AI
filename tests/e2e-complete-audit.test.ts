import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import {
  attendance,
  conversationMessages,
  employees,
  inventoryTransactions,
  messageDeliveryEvents,
  notifications,
  organizationMemberships,
  organizations,
  products,
  subscriptions,
  users,
  warehouseStock,
} from '../src/db/schema.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import {
  checkFeatureEntitlementAndQuota,
  recordUsageMetricWorkflow,
} from '../src/db/phase8BillingWorkflows.ts';
import { razorpayProvider } from '../src/services/paymentProvider.ts';

let server: Server;
let baseUrl = '';
let ownerUserId = 0;
let managerUserId = 0;
let e2eOrgId = 0;
let employeeId = 0;
let customerId = 0;
let leadId = 0;
let productId = 0;
let warehouseAId = 0;
let warehouseBId = 0;
let supplierId = 0;
let poId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-e2e-owner': {
    uid: `e2e-owner-uid-${Date.now()}`,
    email: `e2e.owner.${Date.now()}@nexora-audit.io`,
    name: 'E2E Audit Owner',
  },
  'token-e2e-manager': {
    uid: `e2e-manager-uid-${Date.now()}`,
    email: `e2e.manager.${Date.now()}@nexora-audit.io`,
    name: 'E2E Audit Manager',
  },
};

async function apiRequest(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: any;
  } = {}
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const requestBody = options.body !== undefined ? JSON.stringify(options.body) : undefined;
  if (path.startsWith('/api/webhooks/whatsapp/') && requestBody) {
    headers['x-hub-signature-256'] = `sha256=${crypto.createHmac('sha256', process.env.META_APP_SECRET || '').update(requestBody).digest('hex')}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: requestBody,
  });

  let data: any = null;
  const text = await response.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  return { status: response.status, data };
}

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.META_APP_SECRET = 'e2e-meta-app-secret';
  process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid Firebase ID token');
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const [createdOwner] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-e2e-owner'].uid,
      email: TEST_TOKENS['token-e2e-owner'].email,
      fullName: TEST_TOKENS['token-e2e-owner'].name,
      isSuperAdmin: false,
    })
    .returning();
  ownerUserId = createdOwner.id;

  const [createdManager] = await db
    .insert(users)
    .values({
      uid: TEST_TOKENS['token-e2e-manager'].uid,
      email: TEST_TOKENS['token-e2e-manager'].email,
      fullName: TEST_TOKENS['token-e2e-manager'].name,
      isSuperAdmin: false,
    })
    .returning();
  managerUserId = createdManager.id;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('E2E Audit 0: Database schema verification across all 80 PostgreSQL tables and foreign keys', async () => {
  const tablesRes = await db.execute(sql`
    SELECT COUNT(*)::int AS table_count
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `);
  const tableCount = Number((tablesRes.rows[0] as any)?.table_count || 0);
  assert.ok(tableCount >= 80, `Expected at least 80 base tables, found ${tableCount}`);

  const fkRes = await db.execute(sql`
    SELECT COUNT(*)::int AS fk_count
    FROM information_schema.table_constraints
    WHERE constraint_schema = 'public' AND constraint_type = 'FOREIGN KEY'
  `);
  const fkCount = Number((fkRes.rows[0] as any)?.fk_count || 0);
  assert.ok(fkCount >= 100, `Expected at least 100 foreign key constraints, found ${fkCount}`);
});

test('E2E Scenario 1: Create organization -> Add employee -> Create customer -> Create lead -> Convert lead -> Create order -> Generate invoice -> Record payment', async () => {
  // 1. Create Organization
  const orgRes = await apiRequest('/api/organizations', {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: `Nexora E2E Enterprise ${Date.now()}`,
      industry: 'Enterprise Software',
      country: 'India',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    },
  });
  assert.equal(orgRes.status, 201);
  assert.ok(orgRes.data.organization?.id > 0);
  e2eOrgId = orgRes.data.organization.id;

  // Grant manager membership for HR approval test
  await db.insert(organizationMemberships).values({
    userId: managerUserId,
    organizationId: e2eOrgId,
    role: 'manager',
    status: 'active',
  });

  // 2. Add Employee
  const [createdEmp] = await db
    .insert(employees)
    .values({
      organizationId: e2eOrgId,
      userId: ownerUserId,
      employeeCode: `EMP-E2E-${Date.now().toString().slice(-4)}`,
      fullName: 'Aarav Mehta',
      email: TEST_TOKENS['token-e2e-owner'].email,
      designation: 'Senior Account Executive',
      employmentType: 'full_time',
      joiningDate: '2026-01-15',
      status: 'active',
      salary: '95000.00',
    })
    .returning();
  assert.ok(createdEmp.id > 0);
  employeeId = createdEmp.id;

  // 3. Create Customer
  const custRes = await apiRequest(`/api/organizations/${e2eOrgId}/customers`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Vikramaditya Rao',
      email: `vikram.${Date.now()}@zenith-global.in`,
      phone: '+919876543210',
      company: 'Zenith Global Industries',
      status: 'active',
    },
  });
  assert.equal(custRes.status, 201);
  customerId = custRes.data.customer.id;

  // 4. Create Lead
  const leadRes = await apiRequest(`/api/organizations/${e2eOrgId}/leads`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      title: 'Zenith ERP Expansion Deal',
      contactName: 'Priya Nair',
      email: `priya.${Date.now()}@zenith-expansion.in`,
      phone: '+919811122233',
      company: 'Zenith Expansion Unit',
      source: 'Website',
      stage: 'qualified',
      estimatedValue: 25000,
    },
  });
  assert.equal(leadRes.status, 201);
  leadId = leadRes.data.lead.id;

  // 5. Convert Lead to Customer
  const convertRes = await apiRequest(`/api/organizations/${e2eOrgId}/leads/${leadId}/convert`, {
    method: 'POST',
    token: 'token-e2e-owner',
  });
  assert.equal(convertRes.status, 200);
  assert.equal(convertRes.data.lead.stage, 'won');
  assert.ok(convertRes.data.customer.id > 0);

  // Create stocked product for Sales Order
  const prodRes = await apiRequest(`/api/organizations/${e2eOrgId}/products`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Nexora Cloud License Pack',
      sku: `NXR-LIC-${Date.now().toString().slice(-4)}`,
      category: 'Software',
      purchasePrice: 500,
      unitPrice: 1000,
      taxRate: 18,
      stockQuantity: 50,
      reorderLevel: 10,
    },
  });
  assert.equal(prodRes.status, 201);
  productId = prodRes.data.product.id;

  // 6. Create Sales Order
  const orderRes = await apiRequest(`/api/organizations/${e2eOrgId}/orders`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      customerId,
      customerName: 'Vikramaditya Rao',
      status: 'confirmed',
      taxRate: 18,
      items: [
        {
          productId,
          productName: 'Nexora Cloud License Pack',
          quantity: 5,
          unitPrice: 1000,
          discountAmount: 0,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.data.order.subtotalAmount, '5000.00');
  assert.equal(orderRes.data.order.taxAmount, '900.00');
  assert.equal(orderRes.data.order.totalAmount, '5900.00');

  // 7. Generate Invoice
  const invRes = await apiRequest(`/api/organizations/${e2eOrgId}/invoices`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      customerId,
      customerName: 'Vikramaditya Rao',
      orderId: orderRes.data.order.id,
      status: 'sent',
      taxRate: 18,
      items: [
        {
          productId,
          productName: 'Nexora Cloud License Pack',
          description: 'Nexora Cloud License Pack (5 Seats)',
          quantity: 5,
          unitPrice: 1000,
          discountAmount: 0,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(invRes.status, 201);
  const invoiceId = invRes.data.invoice.id;
  assert.equal(invRes.data.invoice.totalAmount, '5900.00');
  assert.equal(invRes.data.invoice.balanceDue, '5900.00');

  // 8. Record Partial Payment then Full Payment
  const payPartRes = await apiRequest(
    `/api/organizations/${e2eOrgId}/invoices/${invoiceId}/payments`,
    {
      method: 'POST',
      token: 'token-e2e-owner',
      body: {
        amount: 2900,
        method: 'bank_transfer',
        reference: 'UTR-PART-001',
      },
    }
  );
  assert.equal(payPartRes.status, 201);
  assert.equal(payPartRes.data.invoice.status, 'partially_paid');
  assert.equal(payPartRes.data.invoice.balanceDue, '3000.00');

  const payFullRes = await apiRequest(
    `/api/organizations/${e2eOrgId}/invoices/${invoiceId}/payments`,
    {
      method: 'POST',
      token: 'token-e2e-owner',
      body: {
        amount: 3000,
        method: 'bank_transfer',
        reference: 'UTR-FINAL-002',
      },
    }
  );
  assert.equal(payFullRes.status, 201);
  assert.equal(payFullRes.data.invoice.status, 'paid');
  assert.equal(payFullRes.data.invoice.balanceDue, '0.00');
});

test('E2E Scenario 2: Create product -> Configure inventory -> Create purchase order -> Receive stock -> Sell product -> Verify inventory ledger', async () => {
  // 1. Create Warehouses
  const whARes = await apiRequest(`/api/organizations/${e2eOrgId}/warehouses`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Mumbai Central Hub',
      code: `WH-MUM-${Date.now().toString().slice(-3)}`,
      location: 'Mumbai, MH',
      isPrimary: true,
    },
  });
  assert.equal(whARes.status, 201);
  warehouseAId = whARes.data.warehouse.id;

  const whBRes = await apiRequest(`/api/organizations/${e2eOrgId}/warehouses`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Bengaluru Fulfillment Center',
      code: `WH-BLR-${Date.now().toString().slice(-3)}`,
      location: 'Bengaluru, KA',
    },
  });
  assert.equal(whBRes.status, 201);
  warehouseBId = whBRes.data.warehouse.id;

  // 2. Create Hardware Product with Initial Stock = 10 in Warehouse A
  const hwProdRes = await apiRequest(`/api/organizations/${e2eOrgId}/products`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Biometric Terminal X200',
      sku: `BIO-X200-${Date.now().toString().slice(-4)}`,
      category: 'Hardware',
      purchasePrice: 4000,
      unitPrice: 6500,
      taxRate: 18,
      stockQuantity: 10,
      warehouseId: warehouseAId,
      reorderLevel: 5,
    },
  });
  assert.equal(hwProdRes.status, 201);
  const hwProductId = hwProdRes.data.product.id;
  assert.equal(hwProdRes.data.product.stockQuantity, 10);

  // 3. Create Supplier & Purchase Order for 20 units
  const supRes = await apiRequest(`/api/organizations/${e2eOrgId}/suppliers`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Bharat Precision Electronics Ltd',
      contactPerson: 'Suresh Iyer',
      email: 'supply@bharatelectronics.in',
      phone: '+919900112233',
      taxId: '27AAACB1234F1Z5',
    },
  });
  assert.equal(supRes.status, 201);
  supplierId = supRes.data.supplier.id;

  const poRes = await apiRequest(`/api/organizations/${e2eOrgId}/purchase-orders`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      supplierId,
      warehouseId: warehouseAId,
      status: 'submitted',
      taxRate: 18,
      items: [
        {
          productId: hwProductId,
          productName: 'Biometric Terminal X200',
          orderedQuantity: 20,
          unitCost: 4000,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(poRes.status, 201);
  poId = poRes.data.purchaseOrder.id;

  // 4. Receive Stock (GRN) -> Stock increases from 10 to 30
  const grnRes = await apiRequest(
    `/api/organizations/${e2eOrgId}/purchase-orders/${poId}/receive`,
    {
      method: 'POST',
      token: 'token-e2e-owner',
      body: {
        warehouseId: warehouseAId,
      },
    }
  );
  assert.equal(grnRes.status, 201);
  assert.equal(grnRes.data.purchaseOrder.status, 'received');

  // Transfer 5 units from Warehouse A to Warehouse B
  const transferRes = await apiRequest(`/api/organizations/${e2eOrgId}/warehouses/transfers`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      productId: hwProductId,
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      quantity: 5,
      reason: 'Regional allocation',
    },
  });
  assert.equal(transferRes.status, 201);

  // 5. Sell 8 units via Sales Order from Warehouse A -> Total stock becomes 30 - 8 = 22, Warehouse A becomes 25 - 8 = 17
  const sellOrderRes = await apiRequest(`/api/organizations/${e2eOrgId}/orders`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      customerId,
      customerName: 'Vikramaditya Rao',
      warehouseId: warehouseAId,
      status: 'confirmed',
      taxRate: 18,
      items: [
        {
          productId: hwProductId,
          productName: 'Biometric Terminal X200',
          quantity: 8,
          unitPrice: 6500,
          taxRate: 18,
        },
      ],
    },
  });
  assert.equal(sellOrderRes.status, 201);

  // 6. Verify Product Stock, Warehouse Stock & Inventory Ledger
  const [updatedProd] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, hwProductId), eq(products.organizationId, e2eOrgId)));
  assert.equal(updatedProd.stockQuantity, 22);

  const [updatedWhAStock] = await db
    .select()
    .from(warehouseStock)
    .where(
      and(
        eq(warehouseStock.organizationId, e2eOrgId),
        eq(warehouseStock.warehouseId, warehouseAId),
        eq(warehouseStock.productId, hwProductId)
      )
    );
  assert.equal(updatedWhAStock.quantity, 17);

  const ledgerRows = await db
    .select()
    .from(inventoryTransactions)
    .where(
      and(
        eq(inventoryTransactions.organizationId, e2eOrgId),
        eq(inventoryTransactions.productId, hwProductId)
      )
    );
  assert.ok(ledgerRows.length >= 4, 'Expected opening, GRN, transfer, and sale ledger entries');
});

test('E2E Scenario 3: Create automation -> Configure trigger -> Configure condition -> Execute action -> Verify execution history', async () => {
  // 1. Create Workflow with Trigger + Condition + Action
  const wfRes = await apiRequest(`/api/organizations/${e2eOrgId}/automation/workflows`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'E2E High-Value Order Alert Workflow',
      description: 'Triggers on order.created, checks amount > 1000, sends notification',
      triggerType: 'event',
      triggerEvent: 'order.created',
      status: 'active',
      nodes: [
        {
          id: 'trigger_1',
          type: 'trigger',
          label: 'When Order Created',
          position: { x: 100, y: 200 },
          config: { triggerEvent: 'order.created' },
        },
        {
          id: 'cond_1',
          type: 'condition',
          label: 'Total Amount > 1000',
          position: { x: 400, y: 200 },
          config: {
            logic: 'AND',
            conditions: [{ field: 'totalAmount', operator: 'greater_than', value: 1000 }],
          },
        },
        {
          id: 'action_1',
          type: 'action',
          label: 'Notify Operations Team',
          position: { x: 700, y: 200 },
          config: {
            actionType: 'create_notification',
            title: 'VIP Order Alert: {{orderNumber}}',
            message: 'Order worth {{totalAmount}} created for customer.',
          },
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'trigger_1',
          target: 'cond_1',
        },
        {
          id: 'e2',
          source: 'cond_1',
          target: 'action_1',
          conditionBranch: 'true',
        },
      ],
    },
  });
  assert.equal(wfRes.status, 201);
  const workflowId = wfRes.data.workflow.id;

  // 2. Dispatch Event Trigger & Execute
  const eventRes = await apiRequest(`/api/organizations/${e2eOrgId}/automation/events`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      eventType: 'order.created',
      sourceModule: 'sales',
      sourceId: 'ORD-E2E-999',
      executeImmediately: true,
      payload: {
        orderNumber: 'ORD-E2E-999',
        totalAmount: 15000,
      },
    },
  });
  assert.ok([200, 201].includes(eventRes.status));

  // 3. Verify Execution History
  const bundleRes = await apiRequest(`/api/organizations/${e2eOrgId}/automation`, {
    method: 'GET',
    token: 'token-e2e-owner',
  });
  assert.equal(bundleRes.status, 200);
  const matchingExec = bundleRes.data.executions.find((ex: any) => ex.workflowId === workflowId);
  assert.ok(matchingExec, 'Expected execution record in history');
  assert.equal(matchingExec.status, 'completed');
});

test('E2E Scenario 4: Create SaaS account -> Start trial -> Upgrade plan -> Verify payment -> Verify subscription -> Enforce usage quota', async () => {
  // 1. Start 14-day Trial on Starter Plan
  const trialRes = await apiRequest(`/api/organizations/${e2eOrgId}/billing/trial`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      planKey: 'starter',
    },
  });
  assert.equal(trialRes.status, 200);
  assert.equal(trialRes.data.subscription.status, 'trialing');
  assert.equal(trialRes.data.subscription.planName, 'Starter');

  // 2. Initiate Checkout Order to Upgrade to Professional Plan
  const checkoutRes = await apiRequest(`/api/organizations/${e2eOrgId}/billing/checkout`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      planKey: 'professional',
      billingCycle: 'monthly',
      provider: 'razorpay',
    },
  });
  assert.equal(checkoutRes.status, 200);
  const { orderId, transactionId } = checkoutRes.data;

  // 3. Verify Payment via HMAC-SHA256 Signature
  const paymentId = `pay_e2e_${Date.now()}`;
  const validSignature = razorpayProvider.generateSandboxSignature(orderId, paymentId);

  const verifyRes = await apiRequest(`/api/organizations/${e2eOrgId}/billing/verify-payment`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      transactionId,
      providerOrderId: orderId,
      providerPaymentId: paymentId,
      providerSignature: validSignature,
    },
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.data.success, true);

  // Verify Subscription in DB
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, e2eOrgId));
  assert.equal(sub.status, 'active');
  assert.equal(sub.planName, 'Professional');

  // 4. Meter Usage & Enforce Quota when limit exceeded
  await recordUsageMetricWorkflow(e2eOrgId, {
    metric: 'ai_requests',
    quantity: 5000,
  });

  const quotaCheck = await checkFeatureEntitlementAndQuota(
    e2eOrgId,
    'ai_assistant_full',
    'ai_requests'
  );
  assert.equal(quotaCheck.allowed, false);
  assert.equal(quotaCheck.code, 'QUOTA_EXCEEDED');
});

test('E2E Scenario 5: Create leave request -> Manager approval -> Verify notification -> Verify attendance records', async () => {
  const leaveDate = new Date().toISOString().split('T')[0];

  // 1. Create Leave Request
  const submitRes = await apiRequest(`/api/organizations/${e2eOrgId}/leave-applications`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      employeeId,
      startDate: leaveDate,
      endDate: leaveDate,
      totalDays: 1,
      reason: 'Scheduled medical checkup',
    },
  });
  assert.equal(submitRes.status, 201);
  const leaveId = submitRes.data.leaveApplication.id;
  assert.equal(submitRes.data.leaveApplication.status, 'pending');

  // 2. Manager Approval
  const approveRes = await apiRequest(
    `/api/organizations/${e2eOrgId}/leave-applications/${leaveId}/decision`,
    {
      method: 'POST',
      token: 'token-e2e-manager',
      body: {
        decision: 'approved',
      },
    }
  );
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.leaveApplication.status, 'approved');

  // 3. Verify Notification Emitted
  const notifRows = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.organizationId, e2eOrgId), eq(notifications.userId, ownerUserId)));
  assert.ok(
    notifRows.some((n) => n.title.includes('Leave Request Approved')),
    'Expected leave approval notification for employee'
  );

  // 4. Verify Attendance Record Marked as on_leave
  const attRows = await db
    .select()
    .from(attendance)
    .where(
      and(
        eq(attendance.organizationId, e2eOrgId),
        eq(attendance.employeeId, employeeId),
        eq(attendance.date, leaveDate)
      )
    );
  assert.equal(attRows.length, 1);
  assert.equal(attRows[0].status, 'on_leave');
});

test('E2E Scenario 6: Create WhatsApp campaign -> Configure WhatsApp -> Receive webhook -> Update message delivery status', async () => {
  const phoneNumberId = `waba_phone_${Date.now()}`;

  // 1. Configure WhatsApp Business Account
  const cfgRes = await apiRequest(`/api/organizations/${e2eOrgId}/whatsapp/config`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      phoneNumberId,
      wabaId: `waba_${Date.now()}`,
      accessToken: 'sandbox_meta_token_xyz',
      webhookVerificationToken: 'e2e-webhook-verification-token',
      status: 'connected',
    },
  });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.data.config.phoneNumberId, phoneNumberId);

  // 2. Create Audience Segment & Marketing Campaign
  const segRes = await apiRequest(`/api/organizations/${e2eOrgId}/segments`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Active Enterprise Customers',
      description: 'High-LTV customers in India',
      criteriaJson: JSON.stringify({ status: 'active' }),
    },
  });
  assert.equal(segRes.status, 201);

  const campRes = await apiRequest(`/api/organizations/${e2eOrgId}/campaigns`, {
    method: 'POST',
    token: 'token-e2e-owner',
    body: {
      name: 'Diwali Enterprise Upgrade Broadcast',
      channel: 'whatsapp',
      status: 'scheduled',
      budget: '15000.00',
    },
  });
  assert.equal(campRes.status, 201);
  assert.equal(campRes.data.campaign.channel, 'whatsapp');

  // 3. Receive Incoming WhatsApp Message via Meta Webhook
  const incomingMsgId = `wamid.incoming.${Date.now()}`;
  const webhookMsgRes = await apiRequest(`/api/webhooks/whatsapp/${e2eOrgId}`, {
    method: 'POST',
    body: {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: {
                  phone_number_id: phoneNumberId,
                  display_phone_number: '919876543210',
                },
                messages: [
                  {
                    id: incomingMsgId,
                    from: '+919876543210',
                    text: { body: 'Yes, please share the Enterprise plan quotation.' },
                  },
                ],
              },
            },
          ],
        },
      ],
    },
  });
  assert.equal(webhookMsgRes.status, 200);

  // 4. Receive Delivery Status Update via Meta Webhook
  const webhookStatusRes = await apiRequest(`/api/webhooks/whatsapp/${e2eOrgId}`, {
    method: 'POST',
    body: {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: {
                  phone_number_id: phoneNumberId,
                },
                statuses: [
                  {
                    id: incomingMsgId,
                    status: 'delivered',
                  },
                ],
              },
            },
          ],
        },
      ],
    },
  });
  assert.equal(webhookStatusRes.status, 200);

  // 5. Verify Conversation, Message, and Delivery Status Event in DB
  const [msgRow] = await db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.providerMessageId, incomingMsgId));
  assert.ok(msgRow, 'Expected incoming WhatsApp message stored in conversation_messages');

  const [deliveryEvent] = await db
    .select()
    .from(messageDeliveryEvents)
    .where(eq(messageDeliveryEvents.conversationMessageId, msgRow.id));
  assert.ok(deliveryEvent, 'Expected delivery status event in message_delivery_events');
  assert.equal(deliveryEvent.status, 'delivered');
});
