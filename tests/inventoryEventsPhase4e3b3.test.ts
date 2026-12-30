import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, asc, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsForTesting } from '../src/middleware/rateLimit.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  automationApprovals,
  automationDeadLetterJobs,
  automationExecutionLogs,
  automationExecutions,
  automationJobs,
  automationTriggers,
  automationWorkflows,
  customers,
  goodsReceipts,
  inventoryTransactions,
  notifications,
  orderItems,
  orders,
  organizations,
  platformSettings,
  products,
  stockTransferItems,
  stockTransfers,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReturns,
  suppliers,
  tasks,
  warehouses,
  warehouseStock,
} from '../src/db/schema.ts';
import {
  createOrUpdateWorkflow,
  maybeEmitInventoryLowStockEvent,
  publishBusinessEvent,
  resetWorkerShutdownForTesting,
  resolveValidLowStockThreshold,
  runBoundedWorkerTick,
  WORKER_HEARTBEAT_SETTINGS_KEY,
} from '../src/db/phase7AutomationEngine.ts';
import {
  adjustProductStockWorkflow,
  createPurchaseOrderWorkflow,
  createPurchaseReturnWorkflow,
  receivePurchaseOrderGoodsWorkflow,
  upsertProductWorkflow,
  upsertSupplierWorkflow,
} from '../src/db/phase3Workflows.ts';
import {
  createSalesOrderWorkflow,
  updateSalesOrderStatusWorkflow,
} from '../src/db/workflows.ts';

let server: Server;
let baseUrl = '';
let orgAId = 0;
let orgBId = 0;
let userAId = 0;
let userBId = 0;

const TEST_TOKENS: Record<string, { uid: string; email: string; name: string }> = {
  'token-4e3b3-org-a': {
    uid: 'phase4e3b3-owner-a-uid',
    email: 'owner.a@nexora-phase4e3b3.test',
    name: 'Phase 4E3B3 Owner A',
  },
  'token-4e3b3-org-b': {
    uid: 'phase4e3b3-owner-b-uid',
    email: 'owner.b@nexora-phase4e3b3.test',
    name: 'Phase 4E3B3 Owner B',
  },
};

async function cleanPhase4e3b3Tables() {
  resetRateLimitBucketsForTesting();
  await db.delete(automationDeadLetterJobs);
  await db.delete(automationApprovals);
  await db.delete(automationExecutionLogs);
  await db.delete(automationJobs);
  await db.delete(automationExecutions);
  await db.delete(automationTriggers);
  await db.delete(automationWorkflows);
  await db.delete(purchaseReturns);
  await db.delete(goodsReceipts);
  await db.delete(purchaseOrderItems);
  await db.delete(purchaseOrders);
  await db.delete(suppliers);
  await db.delete(inventoryTransactions);
  await db.delete(warehouseStock);
  await db.delete(stockTransferItems);
  await db.delete(stockTransfers);
  await db.delete(warehouses);
  await db.delete(orderItems);
  await db.delete(orders);
  await db.delete(products);
  await db.delete(customers);
  await db.delete(notifications);
  await db.delete(tasks);
  await db.delete(auditLogs);
  await db.delete(platformSettings).where(eq(platformSettings.key, WORKER_HEARTBEAT_SETTINGS_KEY));
  await db.update(organizations).set({ isSuspended: false, allowNegativeStock: false });
  resetWorkerShutdownForTesting();
}

async function createLowStockTaskWorkflow(params: {
  orgId: number;
  userId: number;
  userEmail: string;
  name: string;
  taskTitleTemplate: string;
  status?: 'draft' | 'active' | 'paused';
  condition?: { field: string; operator: 'equals' | 'less_than' | 'greater_than'; value: any };
}) {
  const nodes: any[] = [
    {
      id: 't1',
      type: 'trigger',
      label: 'Trigger inventory.low_stock',
      position: { x: 50, y: 100 },
      config: { triggerEvent: 'inventory.low_stock', triggerType: 'event' },
    },
  ];
  const edges: any[] = [];

  if (params.condition) {
    nodes.push({
      id: 'c1',
      type: 'condition',
      label: 'Check Stock Condition',
      position: { x: 250, y: 100 },
      config: { logic: 'AND', conditions: [params.condition] },
    });
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Create Restock Task',
      position: { x: 450, y: 100 },
      config: {
        actionType: 'create_task',
        taskTitle: params.taskTitleTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'c1', branch: 'default' });
    edges.push({ id: 'e2', source: 'c1', target: 'a1', branch: 'true' });
  } else {
    nodes.push({
      id: 'a1',
      type: 'action',
      label: 'Create Restock Task',
      position: { x: 300, y: 100 },
      config: {
        actionType: 'create_task',
        taskTitle: params.taskTitleTemplate,
      },
    });
    edges.push({ id: 'e1', source: 't1', target: 'a1', branch: 'default' });
  }

  return createOrUpdateWorkflow(params.orgId, params.userId, params.userEmail, {
    name: params.name,
    triggerEvent: 'inventory.low_stock',
    actionSummary: 'Create restock task',
    status: params.status ?? 'active',
    isActive: (params.status ?? 'active') === 'active',
    nodes,
    edges,
  });
}

before(async () => {
  process.env.NODE_ENV = 'test';
  resetWorkerShutdownForTesting();

  setTokenVerifierForTesting(async (token: string) => {
    const mapped = TEST_TOKENS[token];
    if (!mapped) throw new Error('Invalid test token');
    return mapped as any;
  });

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });

  const resA = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3b3-org-a' },
  });
  assert.equal(resA.status, 200);
  const dataA = await resA.json();
  orgAId = dataA.workspaces[0].organization.id;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/me`, {
    headers: { Authorization: 'Bearer token-4e3b3-org-b' },
  });
  assert.equal(resB.status, 200);
  const dataB = await resB.json();
  orgBId = dataB.workspaces[0].organization.id;
  userBId = dataB.user.id;

  await cleanPhase4e3b3Tables();
});

after(async () => {
  resetWorkerShutdownForTesting();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// ============================================================================
// 1 & 2. Crossing from above-threshold to below-threshold and exactly threshold
// ============================================================================
test('Phase 4E-3B3 #1-2: inventory.low_stock emits on downward crossing below or exactly at threshold across stock adjustments, orders, reservations, and purchase returns', async () => {
  await cleanPhase4e3b3Tables();

  await createLowStockTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b3.test',
    name: 'Low Stock Task Trigger',
    taskTitleTemplate: 'Restock {{productName}} ({{currentStock}}/{{threshold}})',
    condition: { field: 'stockQuantity', operator: 'less_than', value: 11 },
  });

  // Product A1: stock 15 -> 8 (below threshold 10) via stock adjustment API
  const prod1 = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-01',
    name: 'Industrial Valve',
    unitPrice: 120,
    purchasePrice: 50,
    stockQuantity: 15,
    reorderLevel: 10,
  });

  const adjRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/products/${prod1.id}/stock-adjustments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b3-org-a',
    },
    body: JSON.stringify({
      type: 'out',
      quantity: 7,
      reason: 'Field dispatch deduction',
    }),
  });
  assert.equal(adjRes.status, 201);

  // Product A2: stock 15 -> exactly threshold 10 via confirmed sales order API
  const prod2 = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-02',
    name: 'Hydraulic Pump',
    unitPrice: 400,
    purchasePrice: 200,
    stockQuantity: 15,
    reorderLevel: 10,
  });

  const ordRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b3-org-a',
    },
    body: JSON.stringify({
      customerName: 'Apex Industries',
      status: 'confirmed',
      items: [{ productId: prod2.id, productName: prod2.name, quantity: 5, unitPrice: 400 }],
    }),
  });
  assert.equal(ordRes.status, 201);

  // Product A3: stock 12 -> 9 (below threshold 10) via stock reservation
  const prod3 = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-03',
    name: 'Copper Coil',
    unitPrice: 80,
    purchasePrice: 40,
    stockQuantity: 12,
    reorderLevel: 10,
  });
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod3.id, {
    type: 'reserve',
    quantity: 3,
    reason: 'Reserve for scheduled maintenance',
  });

  // Product A4: GRN increases stock 6 -> 14, then purchase return brings 14 -> 9 (crosses 10)
  const prod4 = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-04',
    name: 'Precision Sensor',
    unitPrice: 150,
    purchasePrice: 70,
    stockQuantity: 6,
    reorderLevel: 10,
  });
  const supplier = await upsertSupplierWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    name: 'Global Parts Supplier',
    email: 'supply@globalparts.test',
  });
  const poResult = await createPurchaseOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    supplierId: supplier.id,
    status: 'ordered',
    items: [{ productId: prod4.id, productName: prod4.name, orderedQuantity: 8, unitCost: 70 }],
  });
  await receivePurchaseOrderGoodsWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', poResult.purchaseOrder.id, {
    items: [{ productId: prod4.id, quantity: 8 }],
  });
  // Before purchase return, stock is 14 (> 10). Zero events emitted for prod4 yet.
  await createPurchaseReturnWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', poResult.purchaseOrder.id, {
    reason: 'Damaged batch returned to supplier',
    items: [{ productId: prod4.id, quantity: 5 }],
  });

  const execs = await db
    .select()
    .from(automationExecutions)
    .where(
      and(
        eq(automationExecutions.organizationId, orgAId),
        eq(automationExecutions.triggerEvent, 'inventory.low_stock')
      )
    )
    .orderBy(asc(automationExecutions.id));

  assert.equal(execs.length, 4);
  const payloads = execs.map((e) => JSON.parse(e.payloadJson));

  assert.equal(payloads[0].productId, prod1.id);
  assert.equal(payloads[0].productName, 'Industrial Valve');
  assert.equal(payloads[0].previousStock, 15);
  assert.equal(payloads[0].currentStock, 8);
  assert.equal(payloads[0].threshold, 10);
  assert.equal(payloads[0].purchasePrice, undefined);

  assert.equal(payloads[1].productId, prod2.id);
  assert.equal(payloads[1].previousStock, 15);
  assert.equal(payloads[1].currentStock, 10);
  assert.equal(payloads[1].threshold, 10);

  assert.equal(payloads[2].productId, prod3.id);
  assert.equal(payloads[2].previousStock, 12);
  assert.equal(payloads[2].currentStock, 9);
  assert.equal(payloads[2].threshold, 10);

  assert.equal(payloads[3].productId, prod4.id);
  assert.equal(payloads[3].previousStock, 14);
  assert.equal(payloads[3].currentStock, 9);
  assert.equal(payloads[3].threshold, 10);

  // Worker tick drains all 4 jobs and creates 4 restock tasks
  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000, maxScheduleTriggers: 0 });
  assert.equal(tick.queue.completedCount, 4);
  const orgTasks = await db.select().from(tasks).where(eq(tasks.organizationId, orgAId));
  assert.equal(orgTasks.length, 4);
});

// ============================================================================
// 3 & 4. No repeated emission below threshold & stock restoration never emits
// ============================================================================
test('Phase 4E-3B3 #3-4: Subsequent mutations below threshold do not repeat and stock restorations never emit', async () => {
  await cleanPhase4e3b3Tables();

  await createLowStockTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b3.test',
    name: 'No Repeat / No Restore Trigger',
    taskTitleTemplate: 'Restock {{productName}}',
  });

  // Start already below threshold (stock 6, threshold 10)
  const prod = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-BELOW',
    name: 'Steel Bolt Pack',
    unitPrice: 20,
    stockQuantity: 6,
    reorderLevel: 10,
  });

  // Further deduction 6 -> 3 must NOT emit (already below threshold)
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'out',
    quantity: 3,
    reason: 'Consumption while already low',
  });

  // Confirmed order while already below threshold (3 -> 1) must NOT emit
  const ordAlreadyLow = await createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    customerName: 'Repeat Buyer',
    status: 'confirmed',
    items: [{ productId: prod.id, productName: prod.name, quantity: 2, unitPrice: 20 }],
  });

  // Cancelling that order restores stock (1 -> 3) -> must NOT emit
  await updateSalesOrderStatusWorkflow(
    orgAId,
    userAId,
    'owner.a@nexora-phase4e3b3.test',
    ordAlreadyLow.id,
    'cancelled',
    'Order cancelled'
  );

  // Restock via 'in' (3 -> 20) -> must NOT emit
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'in',
    quantity: 17,
    reason: 'Restocked warehouse inventory',
  });

  // Upward 'adjustment' (20 -> 25) -> must NOT emit
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'adjustment',
    newStockQuantity: 25,
    reason: 'Cycle count surplus',
  });

  // Reserve & release_reserve staying above threshold (25 -> 18 -> 25) -> must NOT emit
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'reserve',
    quantity: 7,
    reason: 'Hold for quote',
  });
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'release_reserve',
    quantity: 7,
    reason: 'Release expired quote',
  });

  let execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 0);

  // Now product is healthy at 25 (> 10). Drop 25 -> 12 (still above threshold 10) -> 0 events.
  const draftOrd = await createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    customerName: 'Healthy Buyer',
    status: 'draft',
    items: [{ productId: prod.id, productName: prod.name, quantity: 13, unitPrice: 20 }],
  });
  // Draft order does NOT deduct stock -> 0 events
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Confirm draft order: 25 -> 12 (still > 10) -> 0 events
  await updateSalesOrderStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', draftOrd.id, 'confirmed');
  assert.equal((await db.select().from(automationExecutions)).length, 0);

  // Now drop 12 -> 10 (crosses into threshold 10) -> 1 event!
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'out',
    quantity: 2,
    reason: 'Cross threshold',
  });
  // And drop 10 -> 4 (already at-or-below threshold) -> STILL 1 event total!
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
    type: 'out',
    quantity: 6,
    reason: 'Further deduction',
  });

  execs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(execs.length, 1);
});

// ============================================================================
// 5 & 6. Missing/invalid/zero threshold ignored & failed mutations emit none
// ============================================================================
test('Phase 4E-3B3 #5-6: Zero/missing/invalid thresholds and failed stock mutations emit zero events', async () => {
  await cleanPhase4e3b3Tables();

  await createLowStockTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b3.test',
    name: 'Guardrail Trigger',
    taskTitleTemplate: 'Restock {{productName}}',
  });

  assert.equal(resolveValidLowStockThreshold(0), null);
  assert.equal(resolveValidLowStockThreshold(-5), null);
  assert.equal(resolveValidLowStockThreshold(null), null);
  assert.equal(resolveValidLowStockThreshold(undefined), null);
  assert.equal(resolveValidLowStockThreshold('abc'), null);
  assert.equal(resolveValidLowStockThreshold(NaN), null);
  assert.equal(resolveValidLowStockThreshold(1.5), null);
  assert.equal(resolveValidLowStockThreshold(10), 10);

  // Product with explicit zero threshold (reorderLevel: 0): stock drops 5 -> 0 -> 0 events
  const zeroThreshProd = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-ZERO',
    name: 'No-Alert Consumable',
    unitPrice: 10,
    stockQuantity: 5,
    reorderLevel: 0,
  });
  await adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', zeroThreshProd.id, {
    type: 'out',
    quantity: 5,
    reason: 'Depleted consumable with zero threshold',
  });

  // Helper called with invalid/null threshold emits nothing
  const helperRes = await maybeEmitInventoryLowStockEvent({
    organizationId: orgAId,
    beforeProduct: {
      id: zeroThreshProd.id,
      sku: zeroThreshProd.sku,
      name: zeroThreshProd.name,
      stockQuantity: 10,
      reservedQuantity: 0,
      reorderLevel: null,
    },
    afterProduct: {
      id: zeroThreshProd.id,
      sku: zeroThreshProd.sku,
      name: zeroThreshProd.name,
      stockQuantity: 2,
      reservedQuantity: 0,
      reorderLevel: null,
    },
    idempotencySalt: 'null-threshold',
    movementType: 'out',
    tx: db,
  });
  assert.equal(helperRes, null);

  // Failed stock mutation (cannot go negative) emits zero events
  const prod = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-FAIL',
    name: 'Protected Stock Item',
    unitPrice: 50,
    stockQuantity: 12,
    reorderLevel: 10,
  });

  await assert.rejects(
    () =>
      adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
        type: 'out',
        quantity: 20,
        reason: 'Over-deduction attempt',
      }),
    /NEGATIVE_STOCK_FORBIDDEN|negative available stock/i
  );

  // Failed confirmed order (insufficient stock) emits zero events
  await assert.rejects(
    () =>
      createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
        customerName: 'Too Big Order',
        status: 'confirmed',
        items: [{ productId: prod.id, productName: prod.name, quantity: 99, unitPrice: 50 }],
      }),
    /Insufficient available stock/i
  );

  // Archived product deduction rejected -> zero events
  await upsertProductWorkflow(
    orgAId,
    userAId,
    'owner.a@nexora-phase4e3b3.test',
    {
      sku: prod.sku,
      name: prod.name,
      unitPrice: 50,
      isArchived: true,
    },
    prod.id
  );
  await assert.rejects(
    () =>
      adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', prod.id, {
        type: 'out',
        quantity: 4,
        reason: 'Archived attempt',
      }),
    /archived/i
  );

  const execs = await db.select().from(automationExecutions);
  const jobs = await db.select().from(automationJobs);
  assert.equal(execs.length, 0);
  assert.equal(jobs.length, 0);
});

// ============================================================================
// 7 & 8. Idempotent retries, multi-line orders, and concurrent mutations
// ============================================================================
test('Phase 4E-3B3 #7-8: Retries, multi-line orders, and concurrent deductions never duplicate low_stock executions', async () => {
  await cleanPhase4e3b3Tables();

  await createLowStockTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b3.test',
    name: 'Concurrency & Idempotency Trigger',
    taskTitleTemplate: 'Restock {{productName}}',
  });

  // 1. Multi-line order referencing same product across 2 lines (15 -> 11 -> 8 across threshold 10)
  const multiProd = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-MULTI',
    name: 'Multi-Line Switch',
    unitPrice: 100,
    stockQuantity: 15,
    reorderLevel: 10,
  });
  const multiOrd = await createSalesOrderWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    customerName: 'Multi Line Corp',
    status: 'draft',
    items: [
      { productId: multiProd.id, productName: multiProd.name, quantity: 4, unitPrice: 100 },
      { productId: multiProd.id, productName: multiProd.name, quantity: 3, unitPrice: 100 },
    ],
  });

  // Concurrent confirm attempts -> only 1 succeeds, 1 low_stock execution
  const confirmResults = await Promise.allSettled([
    updateSalesOrderStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', multiOrd.id, 'confirmed'),
    updateSalesOrderStatusWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', multiOrd.id, 'confirmed'),
  ]);
  assert.equal(confirmResults.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(confirmResults.filter((r) => r.status === 'rejected').length, 1);

  // Direct retry replay for the same order idempotency key does NOT add an execution/job
  const replayRes = await publishBusinessEvent({
    organizationId: orgAId,
    eventType: 'inventory.low_stock',
    sourceId: `prod:${multiProd.id}`,
    idempotencySalt: `order:${multiOrd.id}`,
    executeImmediately: false,
    payload: {
      productId: multiProd.id,
      productName: multiProd.name,
      previousStock: 15,
      currentStock: 8,
      threshold: 10,
    },
  });
  assert.equal(replayRes.executionIds.length, 1);

  const multiExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  assert.equal(multiExecs.length, 1);
  const multiPayload = JSON.parse(multiExecs[0].payloadJson);
  assert.equal(multiPayload.previousStock, 15);
  assert.equal(multiPayload.currentStock, 8);

  // 2. Concurrent stock deductions on a separate product: stock = 15, threshold = 10
  // Two concurrent deductions of 6 units -> first drops 15 -> 9 (crosses 10, emits once), second drops 9 -> 3 (already below, emits 0)
  const concProd = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-CONC',
    name: 'Concurrent Relay',
    unitPrice: 60,
    stockQuantity: 15,
    reorderLevel: 10,
  });

  const adjResults = await Promise.allSettled([
    adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', concProd.id, {
      type: 'out',
      quantity: 6,
      reason: 'Concurrent deduction A',
    }),
    adjustProductStockWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', concProd.id, {
      type: 'out',
      quantity: 6,
      reason: 'Concurrent deduction B',
    }),
  ]);
  assert.equal(adjResults.filter((r) => r.status === 'fulfilled').length, 2);

  const concExecs = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  // 1 from multiProd + strictly 1 from concProd = 2 total
  assert.equal(concExecs.length, 2);
});

// ============================================================================
// 9 & 10. Tenant isolation, transaction rollback, and payload sanitization
// ============================================================================
test('Phase 4E-3B3 #9-10: Enforces tenant isolation, rolls back events on tx failure, and sanitizes payloads', async () => {
  await cleanPhase4e3b3Tables();

  await createLowStockTaskWorkflow({
    orgId: orgAId,
    userId: userAId,
    userEmail: 'owner.a@nexora-phase4e3b3.test',
    name: 'Org A Low Stock WF',
    taskTitleTemplate: 'OrgA {{productName}}',
  });
  await createLowStockTaskWorkflow({
    orgId: orgBId,
    userId: userBId,
    userEmail: 'owner.b@nexora-phase4e3b3.test',
    name: 'Org B Low Stock WF',
    taskTitleTemplate: 'OrgB {{productName}}',
  });

  const prodA = await upsertProductWorkflow(orgAId, userAId, 'owner.a@nexora-phase4e3b3.test', {
    sku: 'SKU-4E3B3-ORGA',
    name: 'Tenant A Router',
    unitPrice: 200,
    stockQuantity: 14,
    reorderLevel: 10,
  });

  // Cross-tenant stock adjustment rejected (Org B owner tries to mutate Org A product)
  const crossRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/products/${prodA.id}/stock-adjustments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b3-org-b',
    },
    body: JSON.stringify({
      type: 'out',
      quantity: 6,
      reason: 'Unauthorized cross-tenant deduction',
    }),
  });
  assert.equal(crossRes.status, 403);

  // Org B tries to adjust Org A product under Org B URL -> 404 PRODUCT_NOT_FOUND
  const crossRefRes = await fetch(`${baseUrl}/api/organizations/${orgBId}/products/${prodA.id}/stock-adjustments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b3-org-b',
    },
    body: JSON.stringify({
      type: 'out',
      quantity: 6,
      reason: 'Cross-tenant product ID probe',
    }),
  });
  assert.equal(crossRefRes.status, 404);

  // Rollback test: if transaction fails after maybeEmitInventoryLowStockEvent, no execution/job survives
  await assert.rejects(
    () =>
      db.transaction(async (tx) => {
        await maybeEmitInventoryLowStockEvent({
          organizationId: orgAId,
          beforeProduct: prodA,
          afterProduct: { ...prodA, stockQuantity: 5 },
          idempotencySalt: 'rollback-test',
          movementType: 'out',
          tx,
        });
        throw new Error('Simulated inventory rollback');
      }),
    /Simulated inventory rollback/
  );
  assert.equal((await db.select().from(automationExecutions)).length, 0);
  assert.equal((await db.select().from(automationJobs)).length, 0);

  // Valid Org A adjustment with spoofed organizationId in body (must remain scoped to Org A)
  const validRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/products/${prodA.id}/stock-adjustments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-4e3b3-org-a',
    },
    body: JSON.stringify({
      organizationId: orgBId,
      type: 'out',
      quantity: 6,
      reason: 'Valid Org A dispatch',
    }),
  });
  assert.equal(validRes.status, 201);

  const execsA = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgAId));
  const execsB = await db
    .select()
    .from(automationExecutions)
    .where(eq(automationExecutions.organizationId, orgBId));
  assert.equal(execsA.length, 1);
  assert.equal(execsB.length, 0);

  // Payload sanitization check
  const storedPayload = JSON.parse(execsA[0].payloadJson);
  assert.equal(storedPayload._organizationId, orgAId);
  assert.equal(storedPayload.organizationId, undefined);
  assert.equal(storedPayload.purchasePrice, undefined);
  assert.equal(storedPayload.unitPrice, undefined);
  assert.equal(storedPayload.productId, prodA.id);
  assert.equal(storedPayload.productName, 'Tenant A Router');
  assert.equal(storedPayload.previousStock, 14);
  assert.equal(storedPayload.currentStock, 8);
  assert.equal(storedPayload.threshold, 10);

  // Worker tick completes Org A task and zero tasks in Org B
  const tick = await runBoundedWorkerTick({ maxJobs: 10, maxDurationMs: 5000, maxScheduleTriggers: 0 });
  assert.equal(tick.queue.completedCount, 1);
  assert.equal((await db.select().from(tasks).where(eq(tasks.organizationId, orgAId))).length, 1);
  assert.equal((await db.select().from(tasks).where(eq(tasks.organizationId, orgBId))).length, 0);
});
