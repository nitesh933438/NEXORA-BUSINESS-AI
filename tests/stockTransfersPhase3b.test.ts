import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { resetRateLimitBucketsAsyncForTesting } from '../src/middleware/rateLimit.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  inventoryTransactions,
  organizationMemberships,
  organizations,
  products,
  rolesPermissions,
  stockTransferItems,
  stockTransfers,
  users,
  warehouses,
  warehouseStock,
} from '../src/db/schema.ts';
import {
  cancelStockTransferWorkflow,
  createStockTransferWorkflow,
  dispatchStockTransferWorkflow,
  getStockTransferDetailWorkflow,
  listStockTransfersWorkflow,
  receiveStockTransferWorkflow,
  upsertProductWorkflow,
  upsertWarehouseWorkflow,
} from '../src/db/phase3Workflows.ts';

describe('Phase 3B: Two-Stage Inter-Warehouse Stock Transfers', () => {
  let server: Server;
  let baseUrl: string;
  let orgAId: number;
  let orgBId: number;
  let ownerAId: number;
  let viewerAId: number;
  let ownerBId: number;

  const ownerAUid = `trf-own-a-${Date.now()}`;
  const ownerAEmail = `trf-own-a-${Date.now()}@nexora.test`;
  const viewerAUid = `trf-view-a-${Date.now()}`;
  const viewerAEmail = `trf-view-a-${Date.now()}@nexora.test`;
  const ownerBUid = `trf-own-b-${Date.now()}`;
  const ownerBEmail = `trf-own-b-${Date.now()}@nexora.test`;

  let whOriginId: number;
  let whDestId: number;
  let whInactiveId: number;
  let whOrgBId: number;
  let prod1Id: number;
  let prod2Id: number;

  before(async () => {
    process.env.NODE_ENV = 'test';
    await resetRateLimitBucketsAsyncForTesting();
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    setTokenVerifierForTesting(async (token: string) => {
      if (token === 'TRF_OWNER_A') {
        return { uid: ownerAUid, email: ownerAEmail, email_verified: true } as any;
      }
      if (token === 'TRF_VIEWER_A') {
        return { uid: viewerAUid, email: viewerAEmail, email_verified: true } as any;
      }
      if (token === 'TRF_OWNER_B') {
        return { uid: ownerBUid, email: ownerBEmail, email_verified: true } as any;
      }
      throw new Error('Invalid test token');
    });

    const [oA] = await db
      .insert(organizations)
      .values({
        name: 'Phase 3B Transfer Org A',
        slug: `trf-org-a-${Date.now()}`,
        allowNegativeStock: false,
      })
      .returning();
    const [oB] = await db
      .insert(organizations)
      .values({
        name: 'Phase 3B Transfer Org B',
        slug: `trf-org-b-${Date.now()}`,
        allowNegativeStock: false,
      })
      .returning();
    orgAId = oA.id;
    orgBId = oB.id;

    const [uOwnA] = await db
      .insert(users)
      .values({ uid: ownerAUid, email: ownerAEmail, fullName: 'Owner A' })
      .returning();
    const [uViewA] = await db
      .insert(users)
      .values({ uid: viewerAUid, email: viewerAEmail, fullName: 'Viewer A' })
      .returning();
    const [uOwnB] = await db
      .insert(users)
      .values({ uid: ownerBUid, email: ownerBEmail, fullName: 'Owner B' })
      .returning();
    ownerAId = uOwnA.id;
    viewerAId = uViewA.id;
    ownerBId = uOwnB.id;

    await db.insert(organizationMemberships).values([
      { userId: ownerAId, organizationId: orgAId, role: 'owner', status: 'active' },
      { userId: viewerAId, organizationId: orgAId, role: 'employee', status: 'active' },
      { userId: ownerBId, organizationId: orgBId, role: 'owner', status: 'active' },
    ]);

    await db.insert(rolesPermissions).values([
      {
        organizationId: orgAId,
        role: 'employee',
        moduleKey: 'products-inventory',
        canView: true,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
    ]);

    // Create warehouses
    const whOrigin = await upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
      code: 'WH-ORIG',
      name: 'Origin Central Hub',
      location: 'Mumbai',
      isDefault: true,
      status: 'active',
    });
    const whDest = await upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
      code: 'WH-DEST',
      name: 'Destination Fulfillment Center',
      location: 'Bengaluru',
      isDefault: false,
      status: 'active',
    });
    const whInactiveCreated = await upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
      code: 'WH-INACT',
      name: 'Decommissioned Depot',
      location: 'Pune',
      isDefault: false,
      status: 'active',
    });
    const whInactive = await upsertWarehouseWorkflow(
      orgAId,
      ownerAId,
      ownerAEmail,
      {
        code: 'WH-INACT',
        name: 'Decommissioned Depot',
        location: 'Pune',
        isDefault: false,
        status: 'inactive',
      },
      whInactiveCreated.id
    );
    const whOrgB = await upsertWarehouseWorkflow(orgBId, ownerBId, ownerBEmail, {
      code: 'WH-ORGB',
      name: 'Org B External Hub',
      location: 'Delhi',
      isDefault: true,
      status: 'active',
    });

    whOriginId = whOrigin.id;
    whDestId = whDest.id;
    whInactiveId = whInactive.id;
    whOrgBId = whOrgB.id;

    // Create products with initial stock in whOrigin
    const p1 = await upsertProductWorkflow(orgAId, ownerAId, ownerAEmail, {
      sku: 'TRF-SKU-001',
      name: 'Industrial Sensor Module',
      category: 'Hardware',
      purchasePrice: '120.00',
      unitPrice: '200.00',
      taxRate: '18',
      stockQuantity: 100,
      reorderLevel: 10,
      warehouseId: whOriginId,
    });
    const p2 = await upsertProductWorkflow(orgAId, ownerAId, ownerAEmail, {
      sku: 'TRF-SKU-002',
      name: 'Edge Gateway Controller',
      category: 'Hardware',
      purchasePrice: '450.00',
      unitPrice: '750.00',
      taxRate: '18',
      stockQuantity: 50,
      reorderLevel: 5,
      warehouseId: whOriginId,
    });

    prod1Id = p1.id;
    prod2Id = p2.id;
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    await resetRateLimitBucketsAsyncForTesting();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('1. Rejects transfer creation between identical source and destination warehouses', async () => {
    await assert.rejects(
      async () => {
        await createStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, {
          fromWarehouseId: whOriginId,
          toWarehouseId: whOriginId,
          items: [{ productId: prod1Id, requestedQuantity: 5 }],
        });
      },
      (err: any) => err.code === 'SAME_WAREHOUSE_TRANSFER'
    );
  });

  it('2. Rejects transfer creation referencing cross-tenant or inactive warehouses', async () => {
    await assert.rejects(
      async () => {
        await createStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, {
          fromWarehouseId: whOriginId,
          toWarehouseId: whOrgBId,
          items: [{ productId: prod1Id, requestedQuantity: 5 }],
        });
      },
      (err: any) => err.code === 'CROSS_TENANT_REFERENCE'
    );

    await assert.rejects(
      async () => {
        await createStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, {
          fromWarehouseId: whOriginId,
          toWarehouseId: whInactiveId,
          items: [{ productId: prod1Id, requestedQuantity: 5 }],
        });
      },
      (err: any) => err.code === 'WAREHOUSE_INACTIVE'
    );
  });

  it('3. Creates a DRAFT transfer with multiple line items without modifying stock', async () => {
    const transfer = await createStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, {
      fromWarehouseId: whOriginId,
      toWarehouseId: whDestId,
      carrierName: 'BlueDart Express',
      trackingNumber: 'BD-900123',
      notes: 'Initial replenishment batch',
      items: [
        { productId: prod1Id, requestedQuantity: 20 },
        { productId: prod2Id, requestedQuantity: 10 },
      ],
    });

    assert.equal(transfer.status, 'draft');
    assert.ok(transfer.transferNumber.startsWith('TRF-'));
    assert.equal(transfer.items.length, 2);

    // Verify source warehouse stock is untouched in DRAFT state
    const [origStock1] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, orgAId),
          eq(warehouseStock.warehouseId, whOriginId),
          eq(warehouseStock.productId, prod1Id)
        )
      );
    assert.equal(origStock1.quantity, 100);
  });

  it('4. Rejects dispatch when requested quantity exceeds available unreserved source stock', async () => {
    const hugeTransfer = await createStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, {
      fromWarehouseId: whOriginId,
      toWarehouseId: whDestId,
      items: [{ productId: prod1Id, requestedQuantity: 500 }],
    });

    await assert.rejects(
      async () => {
        await dispatchStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, hugeTransfer.id);
      },
      (err: any) => err.code === 'INSUFFICIENT_WAREHOUSE_STOCK'
    );

    // Cancel the draft transfer
    const cancelled = await cancelStockTransferWorkflow(
      orgAId,
      ownerAId,
      ownerAEmail,
      hugeTransfer.id,
      { reason: 'Excess quantity test cleanup' }
    );
    assert.equal(cancelled.status, 'cancelled');
  });

  it('5. Atomically dispatches DRAFT transfer, deducts source stock, and prevents duplicate dispatch or post-dispatch cancellation', async () => {
    const transfer = await createStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, {
      fromWarehouseId: whOriginId,
      toWarehouseId: whDestId,
      carrierName: 'Delhivery Freight',
      trackingNumber: 'DLV-778899',
      items: [
        { productId: prod1Id, requestedQuantity: 30 },
        { productId: prod2Id, requestedQuantity: 15 },
      ],
    });

    const dispatched = await dispatchStockTransferWorkflow(
      orgAId,
      ownerAId,
      ownerAEmail,
      transfer.id
    );

    assert.equal(dispatched.status, 'in_transit');
    assert.ok(dispatched.dispatchedAt);
    assert.equal(dispatched.dispatchedByEmail, ownerAEmail);

    // Source warehouse stock must decrease by 30 and 15
    const [origStock1] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, orgAId),
          eq(warehouseStock.warehouseId, whOriginId),
          eq(warehouseStock.productId, prod1Id)
        )
      );
    const [origStock2] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, orgAId),
          eq(warehouseStock.warehouseId, whOriginId),
          eq(warehouseStock.productId, prod2Id)
        )
      );
    assert.equal(origStock1.quantity, 70);
    assert.equal(origStock2.quantity, 35);

    // Destination warehouse must still have 0 stock until received
    const destRows = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, orgAId),
          eq(warehouseStock.warehouseId, whDestId),
          eq(warehouseStock.productId, prod1Id)
        )
      );
    assert.equal(destRows[0]?.quantity ?? 0, 0);

    // Duplicate dispatch must be rejected
    await assert.rejects(
      async () => {
        await dispatchStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, transfer.id);
      },
      (err: any) => err.code === 'INVALID_STATUS_TRANSITION'
    );

    // Post-dispatch cancellation must be blocked
    await assert.rejects(
      async () => {
        await cancelStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, transfer.id);
      },
      (err: any) => err.code === 'CANNOT_CANCEL_DISPATCHED_TRANSFER'
    );
  });

  it('6. Supports partial receipt, excess receipt rejection, and final receipt with damaged/missing discrepancy write-off', async () => {
    const allTransfers = await listStockTransfersWorkflow(orgAId, { status: 'in_transit' });
    assert.ok(allTransfers.length >= 1);
    const inTransit = allTransfers[0];

    const item1 = inTransit.items.find((i: any) => i.productId === prod1Id)!;
    const item2 = inTransit.items.find((i: any) => i.productId === prod2Id)!;

    // 6a. Reject receiving more than dispatched
    await assert.rejects(
      async () => {
        await receiveStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, inTransit.id, {
          items: [
            { itemId: item1.id, productId: prod1Id, receivedQuantity: 35, damagedQuantity: 0 },
          ],
        });
      },
      (err: any) => err.code === 'EXCESS_RECEIPT_QUANTITY'
    );

    // 6b. Partial receipt: Receive 20 of 30 for item1, and 10 of 15 for item2
    const partialResult = await receiveStockTransferWorkflow(
      orgAId,
      ownerAId,
      ownerAEmail,
      inTransit.id,
      {
        items: [
          { itemId: item1.id, productId: prod1Id, receivedQuantity: 20, damagedQuantity: 0 },
          { itemId: item2.id, productId: prod2Id, receivedQuantity: 10, damagedQuantity: 0 },
        ],
      }
    );

    assert.equal(partialResult.status, 'partially_received');

    // Verify destination warehouse stock increased by received amounts (20 and 10)
    const [destStock1AfterPartial] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, orgAId),
          eq(warehouseStock.warehouseId, whDestId),
          eq(warehouseStock.productId, prod1Id)
        )
      );
    assert.equal(destStock1AfterPartial.quantity, 20);

    // 6c. Final receipt of remaining units with 2 damaged units on item1
    // Remaining for item1 = 10 (receive 8 good + 2 damaged)
    // Remaining for item2 = 5 (receive 5 good + 0 damaged)
    const finalResult = await receiveStockTransferWorkflow(
      orgAId,
      ownerAId,
      ownerAEmail,
      inTransit.id,
      {
        discrepancyReason: '2 sensor modules crushed in transit carton',
        items: [
          { itemId: item1.id, productId: prod1Id, receivedQuantity: 8, damagedQuantity: 2 },
          { itemId: item2.id, productId: prod2Id, receivedQuantity: 5, damagedQuantity: 0 },
        ],
      }
    );

    assert.equal(finalResult.status, 'received');
    assert.equal(finalResult.discrepancyReason, '2 sensor modules crushed in transit carton');

    // Destination warehouse stock for prod1 must be 20 + 8 = 28 (damaged 2 not added to stock)
    const [destStock1Final] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, orgAId),
          eq(warehouseStock.warehouseId, whDestId),
          eq(warehouseStock.productId, prod1Id)
        )
      );
    assert.equal(destStock1Final.quantity, 28);

    // Organization-wide product stockQuantity for prod1 must reflect the 2 damaged shrinkage units (100 - 2 = 98)
    const [prod1Row] = await db
      .select()
      .from(products)
      .where(eq(products.id, prod1Id));
    assert.equal(prod1Row.stockQuantity, 98);

    // Duplicate receipt after RECEIVED state must be rejected
    await assert.rejects(
      async () => {
        await receiveStockTransferWorkflow(orgAId, ownerAId, ownerAEmail, inTransit.id, {
          items: [{ itemId: item1.id, productId: prod1Id, receivedQuantity: 1, damagedQuantity: 0 }],
        });
      },
      (err: any) => err.code === 'INVALID_STATUS_TRANSITION'
    );

    // Verify immutable inventory transaction ledger entries exist for dispatch, receive, and discrepancy
    const txRows = await db
      .select()
      .from(inventoryTransactions)
      .where(
        and(
          eq(inventoryTransactions.organizationId, orgAId),
          eq(inventoryTransactions.referenceId, String(inTransit.id))
        )
      );
    const refTypes = new Set(txRows.map((r) => r.referenceType));
    assert.ok(refTypes.has('transfer_dispatch'));
    assert.ok(refTypes.has('stock_transfer_receive'));
    assert.ok(refTypes.has('transfer_discrepancy'));
  });

  it('7. Enforces HTTP REST API RBAC and cross-tenant isolation on /api/organizations/:orgId/stock-transfers', async () => {
    // 7a. Viewer role can GET list of stock transfers
    const listRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/stock-transfers`, {
      headers: { Authorization: 'Bearer TRF_VIEWER_A' },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.ok(Array.isArray(listData.transfers));
    assert.ok(listData.transfers.length >= 2);

    // 7b. Viewer role (canEdit: false) is forbidden from creating a stock transfer
    const forbiddenCreateRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/stock-transfers`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer TRF_VIEWER_A',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fromWarehouseId: whOriginId,
          toWarehouseId: whDestId,
          items: [{ productId: prod1Id, requestedQuantity: 2 }],
        }),
      }
    );
    assert.equal(forbiddenCreateRes.status, 403);

    // 7c. Cross-tenant user (Owner B) cannot view or mutate Org A's transfers
    const crossTenantRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/stock-transfers`, {
      headers: { Authorization: 'Bearer TRF_OWNER_B' },
    });
    assert.equal(crossTenantRes.status, 403);

    // 7d. Owner A can create, dispatch, and receive via REST API
    const createRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/stock-transfers`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer TRF_OWNER_A',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fromWarehouseId: whOriginId,
        toWarehouseId: whDestId,
        carrierName: 'FedEx India',
        trackingNumber: 'FDX-5501',
        items: [{ productId: prod2Id, requestedQuantity: 5 }],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = await createRes.json();
    const apiTransferId = createdBody.transfer.id;

    const dispatchRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/stock-transfers/${apiTransferId}/dispatch`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer TRF_OWNER_A',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ trackingNumber: 'FDX-5501-CONFIRMED' }),
      }
    );
    assert.equal(dispatchRes.status, 200);
    const dispatchedBody = await dispatchRes.json();
    assert.equal(dispatchedBody.transfer.status, 'in_transit');

    const receiveRes = await fetch(
      `${baseUrl}/api/organizations/${orgAId}/stock-transfers/${apiTransferId}/receive`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer TRF_OWNER_A',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      }
    );
    assert.equal(receiveRes.status, 200);
    const receivedBody = await receiveRes.json();
    assert.equal(receivedBody.transfer.status, 'received');
  });
});
