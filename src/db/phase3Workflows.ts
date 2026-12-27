import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  customers,
  expenses,
  goodsReceipts,
  incomes,
  inventoryTransactions,
  invoiceItems,
  invoices,
  orderItems,
  orders,
  organizations,
  payments,
  products,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReturns,
  quotations,
  stockTransferItems,
  stockTransfers,
  supplierPayments,
  suppliers,
  warehouses,
  warehouseStock,
} from './schema.ts';
import { AppSecurityError, sanitizeText, validatePositiveAmount } from '../lib/validation.ts';
import { logSecurityEvent } from '../lib/securityLogger.ts';
import { computeServerLineItems, fromCents, toCents } from './workflows.ts';
import { maybeEmitInventoryLowStockEvent } from './phase7AutomationEngine.ts';

function generatePhase3DocNumber(prefix: string): string {
  const now = new Date();
  const ymd =
    now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${ymd}-${rand}`;
}

function parseStrictInt(
  value: unknown,
  fieldName: string,
  options?: { min?: number; allowEmptyDefault?: number }
): number {
  if (value === undefined || value === null || value === '') {
    if (options?.allowEmptyDefault !== undefined) return options.allowEmptyDefault;
    throw new AppSecurityError(400, 'INVALID_INTEGER', `${fieldName} is required.`);
  }
  if (typeof value === 'boolean') {
    throw new AppSecurityError(400, 'INVALID_INTEGER', `${fieldName} must be a whole integer.`);
  }
  const normalized = typeof value === 'string' ? value.trim() : value;
  if (normalized === '') {
    if (options?.allowEmptyDefault !== undefined) return options.allowEmptyDefault;
    throw new AppSecurityError(400, 'INVALID_INTEGER', `${fieldName} is required.`);
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    throw new AppSecurityError(
      400,
      'INVALID_INTEGER',
      `${fieldName} must be a whole integer (decimals and non-numeric values are not allowed).`
    );
  }
  if (options?.min !== undefined && parsed < options.min) {
    throw new AppSecurityError(
      400,
      'INVALID_INTEGER',
      `${fieldName} must be at least ${options.min}.`
    );
  }
  return parsed;
}

function parseStrictTaxRate(value: unknown, fieldName = 'Tax rate'): number {
  if (
    value === undefined ||
    value === null ||
    typeof value === 'boolean' ||
    (typeof value !== 'number' && typeof value !== 'string')
  ) {
    throw new AppSecurityError(400, 'INVALID_TAX_RATE', `${fieldName} must be between 0 and 100.`);
  }
  if (typeof value === 'string' && value.trim() === '') {
    throw new AppSecurityError(400, 'INVALID_TAX_RATE', `${fieldName} must be between 0 and 100.`);
  }
  const num = typeof value === 'number' ? value : Number(value.trim());
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new AppSecurityError(400, 'INVALID_TAX_RATE', `${fieldName} must be between 0 and 100.`);
  }
  return num;
}

function sanitizeProductImageUrl(rawUrl: unknown, organizationId: number): string | null {
  const clean = sanitizeText(rawUrl, 500);
  if (!clean) return null;
  if (/^https?:\/\//i.test(clean)) {
    return clean;
  }
  const storageMatch = clean.match(/^\/api\/organizations\/(\d+)\/storage\/download\/(\d+)$/);
  if (storageMatch && Number(storageMatch[1]) === organizationId) {
    return clean;
  }
  throw new AppSecurityError(
    400,
    'INVALID_IMAGE_URL',
    'Product image URL must be an http(s) URL or a valid storage download reference for this organization.'
  );
}

// ============================================================================
// MODULE 1: ADVANCED INVENTORY & MULTI-WAREHOUSE MANAGEMENT
// ============================================================================

export async function upsertProductWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  productId?: number
) {
  if (payload.organizationId !== undefined || payload.organization_id !== undefined) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not specify organizationId.'
    );
  }

  const name = sanitizeText(payload.name, 160);
  if (name.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_PRODUCT_NAME',
      'Product name must be at least 2 characters.'
    );
  }

  const sku = sanitizeText(
    payload.sku || `SKU-${Math.floor(10000 + Math.random() * 90000)}`,
    64
  ).toUpperCase();
  if (!sku) {
    throw new AppSecurityError(400, 'INVALID_PRODUCT_SKU', 'A valid product SKU is required.');
  }

  const barcode = sanitizeText(payload.barcode, 80) || null;
  const category = sanitizeText(payload.category || 'General', 80);
  const description = sanitizeText(payload.description, 1000) || null;
  const imageUrl =
    payload.imageUrl !== undefined ? sanitizeProductImageUrl(payload.imageUrl, organizationId) : null;
  const purchasePrice = validatePositiveAmount(
    payload.purchasePrice ?? 0,
    'Purchase price',
    true
  );
  const unitPrice = validatePositiveAmount(payload.unitPrice ?? 0, 'Selling price', true);

  const taxRateNum = parseStrictTaxRate(payload.taxRate ?? 0, 'Tax rate');
  const taxRate = taxRateNum.toFixed(2);

  const reorderLevel = parseStrictInt(payload.reorderLevel, 'Reorder level', {
    min: 0,
    allowEmptyDefault: 10,
  });

  if (payload.reservedQuantity !== undefined || payload.reserved_quantity !== undefined) {
    const rawRes =
      payload.reservedQuantity !== undefined ? payload.reservedQuantity : payload.reserved_quantity;
    if (productId) {
      throw new AppSecurityError(
        400,
        'PROTECTED_FIELD_MODIFICATION',
        'reservedQuantity cannot be modified directly on product update. Use the stock reservation movement workflow.'
      );
    }
    const isExplicitZero =
      (typeof rawRes === 'number' && rawRes === 0) ||
      (typeof rawRes === 'string' && /^\s*0+\s*$/.test(rawRes));
    if (!isExplicitZero) {
      throw new AppSecurityError(
        400,
        'PROTECTED_FIELD_MODIFICATION',
        'reservedQuantity cannot be set arbitrarily on product creation. Use the stock reservation movement workflow.'
      );
    }
  }
  const isArchived = Boolean(payload.isArchived);

  return await db.transaction(async (tx) => {
    const existingWithSku = await tx
      .select()
      .from(products)
      .where(and(eq(products.organizationId, organizationId), eq(products.sku, sku)));

    const conflict = existingWithSku.find((p) => p.id !== productId);
    if (conflict) {
      throw new AppSecurityError(
        409,
        'DUPLICATE_PRODUCT_SKU',
        `A product with SKU '${sku}' (${conflict.name}) already exists in this workspace.`
      );
    }

    if (productId) {
      await tx.execute(
        sql`SELECT id FROM products WHERE id = ${productId} AND organization_id = ${organizationId} FOR UPDATE`
      );
      const existingRows = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)));

      if (existingRows.length === 0) {
        logSecurityEvent({
          event: 'CROSS_TENANT_ACCESS_DENIED',
          actorEmail,
          organizationId,
          details: `Attempted to update product #${productId} outside organization #${organizationId}.`,
        });
        throw new AppSecurityError(404, 'PRODUCT_NOT_FOUND', 'Product not found in this organization.');
      }

      const existing = existingRows[0];

      const [updated] = await tx
        .update(products)
        .set({
          sku,
          barcode: payload.barcode !== undefined ? barcode : existing.barcode,
          name,
          category,
          description: payload.description !== undefined ? description : existing.description,
          imageUrl: payload.imageUrl !== undefined ? imageUrl : existing.imageUrl,
          purchasePrice:
            payload.purchasePrice !== undefined ? purchasePrice : existing.purchasePrice,
          unitPrice,
          taxRate: payload.taxRate !== undefined ? taxRate : existing.taxRate,
          reorderLevel: payload.reorderLevel !== undefined ? reorderLevel : existing.reorderLevel,
          isArchived: payload.isArchived !== undefined ? isArchived : existing.isArchived,
          updatedAt: new Date(),
        })
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action:
          payload.isArchived === true
            ? 'PRODUCT_ARCHIVED'
            : payload.isArchived === false && existing.isArchived
            ? 'PRODUCT_RESTORED'
            : 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: String(productId),
        metadataJson: JSON.stringify({
          sku,
          name,
          purchasePrice: updated.purchasePrice,
          unitPrice: updated.unitPrice,
          isArchived: updated.isArchived,
        }),
      });

      return updated;
    } else {
      const [orgRow] = await tx
        .select({ allowNegativeStock: organizations.allowNegativeStock })
        .from(organizations)
        .where(eq(organizations.id, organizationId));

      const initialStock = parseStrictInt(payload.stockQuantity, 'Initial stock quantity', {
        allowEmptyDefault: 0,
      });
      if (!orgRow?.allowNegativeStock && initialStock < 0) {
        throw new AppSecurityError(
          400,
          'INVALID_STOCK_QUANTITY',
          'Initial stock quantity cannot be negative.'
        );
      }

      const warehouseId =
        payload.warehouseId !== undefined &&
        payload.warehouseId !== null &&
        payload.warehouseId !== ''
          ? parseStrictInt(payload.warehouseId, 'Warehouse ID', { min: 1 })
          : null;

      if (warehouseId !== null) {
        const whRows = await tx
          .select()
          .from(warehouses)
          .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)));
        if (whRows.length === 0) {
          throw new AppSecurityError(
            403,
            'CROSS_TENANT_REFERENCE',
            'Warehouse does not belong to this organization.'
          );
        }
        if (whRows[0].status !== 'active') {
          throw new AppSecurityError(
            400,
            'WAREHOUSE_INACTIVE',
            `Warehouse '${whRows[0].name}' (${whRows[0].code}) is not active and cannot receive opening stock.`
          );
        }
      }

      const [created] = await tx
        .insert(products)
        .values({
          organizationId,
          sku,
          barcode,
          name,
          category,
          description,
          imageUrl,
          purchasePrice,
          unitPrice,
          taxRate,
          stockQuantity: initialStock,
          reservedQuantity: 0,
          reorderLevel,
          isArchived: false,
        })
        .returning();

      if (initialStock !== 0) {
        await tx.insert(inventoryTransactions).values({
          organizationId,
          productId: created.id,
          warehouseId,
          type: initialStock > 0 ? 'in' : 'out',
          quantity: Math.abs(initialStock),
          unitCost: purchasePrice,
          reason: 'Initial SKU Stock Opening Balance',
          referenceType: 'initial_stock',
          referenceId: String(created.id),
          referenceNote: `Opening stock for ${sku}`,
          actorEmail,
        });

        if (warehouseId !== null) {
          await tx.insert(warehouseStock).values({
            organizationId,
            warehouseId,
            productId: created.id,
            quantity: initialStock,
            reservedQuantity: 0,
          });
        }
      }

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: String(created.id),
        metadataJson: JSON.stringify({
          sku,
          name,
          purchasePrice,
          unitPrice,
          stockQuantity: initialStock,
          warehouseId,
        }),
      });

      return created;
    }
  });
}

export async function adjustProductStockWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  productId: number,
  payload: Record<string, any>
) {
  const reason = sanitizeText(payload.reason, 300);
  if (reason.length < 3) {
    throw new AppSecurityError(
      400,
      'MANDATORY_REASON_REQUIRED',
      'A mandatory reason (at least 3 characters) is required for every stock adjustment or movement.'
    );
  }

  const rawType = sanitizeText(payload.type || 'adjustment', 32).toLowerCase();
  if (!['in', 'out', 'adjustment', 'reserve', 'release_reserve'].includes(rawType)) {
    throw new AppSecurityError(
      400,
      'INVALID_MOVEMENT_TYPE',
      "Stock movement type must be 'in', 'out', 'adjustment', 'reserve', or 'release_reserve'."
    );
  }

  const warehouseId =
    payload.warehouseId !== undefined &&
    payload.warehouseId !== null &&
    payload.warehouseId !== ''
      ? parseStrictInt(payload.warehouseId, 'Warehouse ID', { min: 1 })
      : null;

  return await db.transaction(async (tx) => {
    // Lock product row to prevent concurrent stock race conditions
    await tx.execute(
      sql`SELECT id FROM products WHERE id = ${productId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const prodRows = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)));

    if (prodRows.length === 0) {
      logSecurityEvent({
        event: 'CROSS_TENANT_ACCESS_DENIED',
        actorEmail,
        organizationId,
        details: `Blocked stock adjustment on product #${productId} outside organization #${organizationId}.`,
      });
      throw new AppSecurityError(404, 'PRODUCT_NOT_FOUND', 'Product not found in this organization.');
    }

    const prod = prodRows[0];
    if (prod.isArchived) {
      throw new AppSecurityError(
        400,
        'PRODUCT_ARCHIVED',
        `Product '${prod.name}' (${prod.sku}) is archived and cannot be adjusted.`
      );
    }

    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    let targetWarehouse: typeof warehouses.$inferSelect | null = null;
    if (warehouseId !== null) {
      const whRows = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)));
      if (whRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Warehouse does not belong to this organization.'
        );
      }
      targetWarehouse = whRows[0];
      if (targetWarehouse.status !== 'active') {
        throw new AppSecurityError(
          400,
          'WAREHOUSE_INACTIVE',
          `Warehouse '${targetWarehouse.name}' (${targetWarehouse.code}) is ${targetWarehouse.status} and cannot process stock movements.`
        );
      }

      await tx.execute(
        sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${warehouseId} AND product_id = ${prod.id} FOR UPDATE`
      );
    }

    // Handle reservation changes if requested (both warehouse-level & product-level)
    if (rawType === 'reserve' || rawType === 'release_reserve') {
      const qty = parseStrictInt(payload.quantity, 'Quantity', { min: 1 });

      if (warehouseId !== null) {
        const existingWhRows = await tx
          .select()
          .from(warehouseStock)
          .where(
            and(
              eq(warehouseStock.organizationId, organizationId),
              eq(warehouseStock.warehouseId, warehouseId),
              eq(warehouseStock.productId, prod.id)
            )
          );
        const existingWh = existingWhRows[0] || null;
        const currentWhQty = existingWh?.quantity ?? 0;
        const currentWhReserved = existingWh?.reservedQuantity ?? 0;
        const currentWhAvailable = currentWhQty - currentWhReserved;

        if (rawType === 'reserve') {
          if (!allowNegativeStock && currentWhAvailable < qty) {
            throw new AppSecurityError(
              400,
              'INSUFFICIENT_AVAILABLE_STOCK',
              `Cannot reserve ${qty} units in '${targetWarehouse?.name}'; only ${currentWhAvailable} available in this warehouse.`
            );
          }
          if (!allowNegativeStock && prod.stockQuantity - (prod.reservedQuantity + qty) < 0) {
            throw new AppSecurityError(
              400,
              'INSUFFICIENT_AVAILABLE_STOCK',
              `Cannot reserve ${qty} units of '${prod.name}'; only ${prod.stockQuantity - prod.reservedQuantity} total available.`
            );
          }

          if (existingWh) {
            await tx
              .update(warehouseStock)
              .set({ reservedQuantity: currentWhReserved + qty, updatedAt: new Date() })
              .where(eq(warehouseStock.id, existingWh.id));
          } else {
            await tx.insert(warehouseStock).values({
              organizationId,
              warehouseId,
              productId: prod.id,
              quantity: 0,
              reservedQuantity: qty,
            });
          }
        } else {
          if (currentWhReserved < qty) {
            throw new AppSecurityError(
              400,
              'INVALID_RESERVATION_RELEASE',
              `Cannot release ${qty} reserved units in '${targetWarehouse?.name}'; only ${currentWhReserved} reserved in this warehouse.`
            );
          }
          if (prod.reservedQuantity < qty) {
            throw new AppSecurityError(
              400,
              'INVALID_RESERVATION_RELEASE',
              `Cannot release ${qty} reserved units of '${prod.name}'; only ${prod.reservedQuantity} reserved.`
            );
          }
          await tx
            .update(warehouseStock)
            .set({ reservedQuantity: currentWhReserved - qty, updatedAt: new Date() })
            .where(eq(warehouseStock.id, existingWh!.id));
        }
      } else {
        // Central / unallocated reservation: verify unallocated balance so warehouse-bound stock isn't double-reserved
        const allWhRows = await tx
          .select()
          .from(warehouseStock)
          .where(
            and(
              eq(warehouseStock.organizationId, organizationId),
              eq(warehouseStock.productId, prod.id)
            )
          );
        const allocatedQty = allWhRows.reduce((s, r) => s + (r.quantity || 0), 0);
        const allocatedReserved = allWhRows.reduce((s, r) => s + (r.reservedQuantity || 0), 0);
        const unallocatedQty = prod.stockQuantity - allocatedQty;
        const unallocatedReserved = Math.max(0, prod.reservedQuantity - allocatedReserved);
        const unallocatedAvailable = unallocatedQty - unallocatedReserved;

        if (rawType === 'reserve') {
          if (!allowNegativeStock && unallocatedAvailable < qty) {
            throw new AppSecurityError(
              400,
              'INSUFFICIENT_AVAILABLE_STOCK',
              `Cannot reserve ${qty} units in Central/Unallocated inventory; only ${unallocatedAvailable} unallocated units available.`
            );
          }
          if (!allowNegativeStock && prod.stockQuantity - (prod.reservedQuantity + qty) < 0) {
            throw new AppSecurityError(
              400,
              'INSUFFICIENT_AVAILABLE_STOCK',
              `Cannot reserve ${qty} units of '${prod.name}'; only ${prod.stockQuantity - prod.reservedQuantity} available.`
            );
          }
        } else {
          if (unallocatedReserved < qty || prod.reservedQuantity < qty) {
            throw new AppSecurityError(
              400,
              'INVALID_RESERVATION_RELEASE',
              `Cannot release ${qty} unallocated reserved units; only ${Math.min(unallocatedReserved, prod.reservedQuantity)} unallocated units reserved.`
            );
          }
        }
      }

      const nextReserved =
        rawType === 'reserve' ? prod.reservedQuantity + qty : prod.reservedQuantity - qty;

      const [updatedProd] = await tx
        .update(products)
        .set({
          reservedQuantity: nextReserved,
          updatedAt: new Date(),
        })
        .where(eq(products.id, prod.id))
        .returning();

      const [txRecord] = await tx
        .insert(inventoryTransactions)
        .values({
          organizationId,
          productId: prod.id,
          warehouseId,
          type: rawType,
          quantity: qty,
          unitCost: prod.purchasePrice || '0.00',
          reason,
          referenceType: 'stock_reservation',
          referenceId: String(prod.id),
          referenceNote: sanitizeText(payload.referenceNote || reason, 300),
          actorEmail,
        })
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action:
          rawType === 'reserve'
            ? 'INVENTORY_STOCK_RESERVED'
            : 'INVENTORY_RESERVATION_RELEASED',
        entityType: 'product',
        entityId: String(prod.id),
        metadataJson: JSON.stringify({
          sku: prod.sku,
          quantity: qty,
          previousReserved: prod.reservedQuantity,
          newReserved: nextReserved,
          warehouseId,
          reason,
        }),
      });

      if (rawType === 'reserve') {
        await maybeEmitInventoryLowStockEvent({
          organizationId,
          beforeProduct: prod,
          afterProduct: updatedProd,
          idempotencySalt: `inv-tx:${txRecord.id}`,
          movementType: 'reserve',
          tx,
        });
      }

      return { product: updatedProd, transaction: txRecord };
    }

    // Standard stock-in, stock-out, or delta/target adjustment
    let delta = 0;
    if (rawType === 'in') {
      delta = parseStrictInt(payload.quantity, 'Stock-in quantity', { min: 1 });
    } else if (rawType === 'out') {
      delta = -parseStrictInt(payload.quantity, 'Stock-out quantity', { min: 1 });
    } else {
      // 'adjustment': supports either newStockQuantity (integer) or quantityDelta (non-zero integer)
      if (payload.newStockQuantity !== undefined && payload.newStockQuantity !== null && payload.newStockQuantity !== '') {
        const target = parseStrictInt(payload.newStockQuantity, 'Target stock quantity');
        delta = target - prod.stockQuantity;
      } else {
        const rawDelta = parseStrictInt(
          payload.quantityDelta ?? payload.quantity,
          'Stock adjustment delta'
        );
        if (rawDelta === 0) {
          throw new AppSecurityError(
            400,
            'INVALID_QUANTITY',
            'Stock adjustment quantity delta must be a non-zero whole number.'
          );
        }
        delta = rawDelta;
      }
    }

    if (delta === 0) {
      throw new AppSecurityError(
        400,
        'ZERO_STOCK_MOVEMENT',
        'Stock adjustment results in zero net change.'
      );
    }

    const nextStock = prod.stockQuantity + delta;
    const nextAvailable = nextStock - (prod.reservedQuantity || 0);

    if (!allowNegativeStock && (nextStock < 0 || nextAvailable < 0)) {
      throw new AppSecurityError(
        400,
        'NEGATIVE_STOCK_FORBIDDEN',
        `Stock movement would result in negative available stock (${nextAvailable}) for '${prod.name}' (${prod.sku}). Current stock: ${prod.stockQuantity}, reserved: ${prod.reservedQuantity}.`
      );
    }

    const unitCost =
      payload.unitCost !== undefined && payload.unitCost !== null && payload.unitCost !== ''
        ? validatePositiveAmount(payload.unitCost, 'Unit cost', true)
        : prod.purchasePrice || '0.00';

    // Update weighted average cost if stock-in with a positive unit cost
    let nextPurchasePrice = prod.purchasePrice || '0.00';
    if (delta > 0 && toCents(unitCost) > 0) {
      const existingQty = Math.max(0, prod.stockQuantity);
      const existingCostCents = toCents(prod.purchasePrice);
      const incomingCostCents = toCents(unitCost);
      const totalNewQty = existingQty + delta;
      if (totalNewQty > 0) {
        const weightedCents = Math.round(
          (existingQty * existingCostCents + delta * incomingCostCents) / totalNewQty
        );
        nextPurchasePrice = fromCents(weightedCents);
      }
    }

    // If warehouseId is provided, update warehouse_stock
    if (warehouseId !== null) {
      const existingWhStock = await tx
        .select()
        .from(warehouseStock)
        .where(
          and(
            eq(warehouseStock.organizationId, organizationId),
            eq(warehouseStock.warehouseId, warehouseId),
            eq(warehouseStock.productId, prod.id)
          )
        );

      const currentWhQty = existingWhStock[0]?.quantity ?? 0;
      const currentWhReserved = existingWhStock[0]?.reservedQuantity ?? 0;
      const nextWhQty = currentWhQty + delta;
      const nextWhAvailable = nextWhQty - currentWhReserved;
      if (!allowNegativeStock && (nextWhQty < 0 || nextWhAvailable < 0)) {
        throw new AppSecurityError(
          400,
          'NEGATIVE_WAREHOUSE_STOCK',
          `Insufficient available stock in selected warehouse (on hand: ${currentWhQty}, reserved: ${currentWhReserved}, change: ${delta}).`
        );
      }

      if (existingWhStock.length > 0) {
        await tx
          .update(warehouseStock)
          .set({ quantity: nextWhQty, updatedAt: new Date() })
          .where(eq(warehouseStock.id, existingWhStock[0].id));
      } else {
        await tx.insert(warehouseStock).values({
          organizationId,
          warehouseId,
          productId: prod.id,
          quantity: nextWhQty,
          reservedQuantity: 0,
        });
      }
    }

    const [updatedProduct] = await tx
      .update(products)
      .set({
        stockQuantity: nextStock,
        purchasePrice: nextPurchasePrice,
        updatedAt: new Date(),
      })
      .where(eq(products.id, prod.id))
      .returning();

    const movementType =
      rawType === 'adjustment' ? 'adjustment' : delta > 0 ? 'in' : 'out';

    const [txRecord] = await tx
      .insert(inventoryTransactions)
      .values({
        organizationId,
        productId: prod.id,
        warehouseId,
        type: movementType,
        quantity: Math.abs(delta),
        unitCost,
        reason,
        referenceType: 'manual_adjustment',
        referenceId: String(prod.id),
        referenceNote: sanitizeText(
          payload.referenceNote || `${movementType.toUpperCase()} (${delta > 0 ? `+${delta}` : delta}): ${reason}`,
          300
        ),
        actorEmail,
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'INVENTORY_STOCK_ADJUSTED',
      entityType: 'product',
      entityId: String(prod.id),
      metadataJson: JSON.stringify({
        sku: prod.sku,
        previousStock: prod.stockQuantity,
        delta,
        newStock: nextStock,
        reason,
        warehouseId,
      }),
    });

    await maybeEmitInventoryLowStockEvent({
      organizationId,
      beforeProduct: prod,
      afterProduct: updatedProduct,
      idempotencySalt: `inv-tx:${txRecord.id}`,
      movementType,
      tx,
    });

    return {
      product: updatedProduct,
      transaction: txRecord,
    };
  });
}

export async function importProductsCsvWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  rows: Array<Record<string, any>>
) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AppSecurityError(400, 'EMPTY_IMPORT', 'No product rows provided for CSV import.');
  }
  if (rows.length > 500) {
    throw new AppSecurityError(400, 'IMPORT_LIMIT_EXCEEDED', 'Maximum 500 products per CSV import.');
  }

  return await db.transaction(async (tx) => {
    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    const existing = await tx
      .select({ sku: products.sku })
      .from(products)
      .where(eq(products.organizationId, organizationId));

    const seenSkus = new Set(existing.map((p) => p.sku.toUpperCase()));
    const skippedDuplicates: string[] = [];
    const validationErrors: string[] = [];

    interface ValidatedImportRow {
      sku: string;
      barcode: string | null;
      name: string;
      category: string;
      description: string | null;
      purchasePrice: string;
      unitPrice: string;
      taxRate: string;
      stockQuantity: number;
      reorderLevel: number;
    }

    const validatedRows: ValidatedImportRow[] = [];

    // Pass 1: Pre-validate EVERY row atomically before writing any DB inserts
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || typeof r !== 'object' || Array.isArray(r)) {
        validationErrors.push(`Row ${i + 1}: Invalid product object.`);
        continue;
      }
      if (r.organizationId !== undefined || r.organization_id !== undefined) {
        validationErrors.push(`Row ${i + 1}: Client payload must not specify organizationId.`);
        continue;
      }
      if (r.reservedQuantity !== undefined || r.reserved_quantity !== undefined) {
        validationErrors.push(
          `Row ${i + 1}: reservedQuantity cannot be set via CSV import; use stock reservation workflows.`
        );
        continue;
      }

      const name = sanitizeText(r.name, 160);
      const sku = sanitizeText(
        r.sku || `SKU-${Math.floor(10000 + Math.random() * 90000)}`,
        64
      ).toUpperCase();

      if (name.length < 2 || !sku) {
        validationErrors.push(`Row ${i + 1}: Invalid product name (min 2 chars) or SKU.`);
        continue;
      }

      if (seenSkus.has(sku)) {
        skippedDuplicates.push(sku);
        continue;
      }

      try {
        const stockQuantity = parseStrictInt(r.stockQuantity, 'Stock quantity', {
          allowEmptyDefault: 0,
        });
        if (!allowNegativeStock && stockQuantity < 0) {
          throw new AppSecurityError(
            400,
            'INVALID_STOCK_QUANTITY',
            'Stock quantity cannot be negative.'
          );
        }

        const reorderLevel = parseStrictInt(r.reorderLevel, 'Reorder level', {
          min: 0,
          allowEmptyDefault: 10,
        });
        const purchasePrice = validatePositiveAmount(r.purchasePrice ?? 0, 'Purchase price', true);
        const unitPrice = validatePositiveAmount(r.unitPrice ?? 0, 'Selling price', true);

        const taxRateNum = parseStrictTaxRate(r.taxRate ?? 0, 'Tax rate');

        seenSkus.add(sku);
        validatedRows.push({
          sku,
          barcode: sanitizeText(r.barcode, 80) || null,
          name,
          category: sanitizeText(r.category || 'General', 80),
          description: sanitizeText(r.description, 500) || null,
          purchasePrice,
          unitPrice,
          taxRate: taxRateNum.toFixed(2),
          stockQuantity,
          reorderLevel,
        });
      } catch (err: any) {
        validationErrors.push(`Row ${i + 1} (${sku}): ${err?.message || 'Invalid product row.'}`);
      }
    }

    if (validationErrors.length > 0) {
      throw new AppSecurityError(
        400,
        'CSV_VALIDATION_FAILED',
        `CSV import rejected (${validationErrors.length} error(s)): ${validationErrors[0]}`
      );
    }

    // Pass 2: All rows validated cleanly — insert atomically
    const imported: any[] = [];
    for (const row of validatedRows) {
      const [created] = await tx
        .insert(products)
        .values({
          organizationId,
          sku: row.sku,
          barcode: row.barcode,
          name: row.name,
          category: row.category,
          description: row.description,
          purchasePrice: row.purchasePrice,
          unitPrice: row.unitPrice,
          taxRate: row.taxRate,
          stockQuantity: row.stockQuantity,
          reservedQuantity: 0,
          reorderLevel: row.reorderLevel,
          isArchived: false,
        })
        .returning();

      if (row.stockQuantity !== 0) {
        await tx.insert(inventoryTransactions).values({
          organizationId,
          productId: created.id,
          type: row.stockQuantity > 0 ? 'in' : 'out',
          quantity: Math.abs(row.stockQuantity),
          unitCost: row.purchasePrice,
          reason: 'CSV Batch Import Opening Stock',
          referenceType: 'csv_import',
          referenceId: String(created.id),
          referenceNote: `CSV Import (${row.sku})`,
          actorEmail,
        });
      }

      imported.push(created);
    }

    if (imported.length > 0) {
      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'PRODUCTS_CSV_IMPORTED',
        entityType: 'product',
        entityId: `batch-${imported.length}`,
        metadataJson: JSON.stringify({
          importedCount: imported.length,
          skippedDuplicatesCount: skippedDuplicates.length,
        }),
      });
    }

    return {
      importedCount: imported.length,
      skippedDuplicates,
      validationErrors: [],
      products: imported,
    };
  });
}

export async function upsertWarehouseWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  warehouseId?: number
) {
  if (payload.organizationId !== undefined || payload.organization_id !== undefined) {
    throw new AppSecurityError(
      400,
      'TENANT_OVERRIDE_FORBIDDEN',
      'Client payload must not specify organizationId.'
    );
  }

  const name = sanitizeText(payload.name, 140);
  const location = sanitizeText(payload.location, 250);
  if (name.length < 2 || location.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_WAREHOUSE',
      'Warehouse name and location are required.'
    );
  }

  const code = sanitizeText(
    payload.code || `WH-${Math.floor(100 + Math.random() * 900)}`,
    40
  ).toUpperCase();
  if (!code) {
    throw new AppSecurityError(400, 'INVALID_WAREHOUSE_CODE', 'Warehouse code is required.');
  }

  const managerName = sanitizeText(payload.managerName, 120) || null;

  let isDefault = false;
  if (payload.isDefault !== undefined) {
    if (typeof payload.isDefault !== 'boolean') {
      throw new AppSecurityError(
        400,
        'INVALID_BOOLEAN',
        'Parameter isDefault must be a boolean value.'
      );
    }
    isDefault = payload.isDefault;
  }

  let status = 'active';
  if (payload.status !== undefined && payload.status !== null && payload.status !== '') {
    const normalizedStatus = sanitizeText(payload.status, 32).toLowerCase();
    if (!['active', 'archived', 'inactive'].includes(normalizedStatus)) {
      throw new AppSecurityError(
        400,
        'INVALID_WAREHOUSE_STATUS',
        "Warehouse status must be 'active', 'archived', or 'inactive'."
      );
    }
    status = normalizedStatus;
  }

  if (status !== 'active' && isDefault) {
    throw new AppSecurityError(
      400,
      'DEFAULT_WAREHOUSE_ARCHIVE_FORBIDDEN',
      'An archived or inactive warehouse cannot be set as the default warehouse.'
    );
  }

  return await db.transaction(async (tx) => {
    const existingWithCode = await tx
      .select()
      .from(warehouses)
      .where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.code, code)));

    const duplicate = existingWithCode.find((w) => w.id !== warehouseId);
    if (duplicate) {
      throw new AppSecurityError(
        409,
        'DUPLICATE_WAREHOUSE_CODE',
        `A warehouse with code '${code}' (${duplicate.name}) already exists in this workspace.`
      );
    }

    if (warehouseId) {
      await tx.execute(
        sql`SELECT id FROM warehouses WHERE id = ${warehouseId} AND organization_id = ${organizationId} FOR UPDATE`
      );
      const existing = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)));
      if (existing.length === 0) {
        throw new AppSecurityError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found.');
      }

      const currentWh = existing[0];
      const effectiveIsDefault =
        payload.isDefault !== undefined ? isDefault : currentWh.isDefault;

      if (status !== 'active') {
        if (currentWh.isDefault || effectiveIsDefault) {
          throw new AppSecurityError(
            400,
            'DEFAULT_WAREHOUSE_ARCHIVE_FORBIDDEN',
            'Cannot archive or deactivate the default warehouse. Assign another active warehouse as the default first.'
          );
        }

        const whStockRows = await tx
          .select()
          .from(warehouseStock)
          .where(
            and(
              eq(warehouseStock.organizationId, organizationId),
              eq(warehouseStock.warehouseId, warehouseId)
            )
          );

        const nonZeroStock = whStockRows.find(
          (ws) => (ws.quantity || 0) !== 0 || (ws.reservedQuantity || 0) !== 0
        );
        if (nonZeroStock) {
          throw new AppSecurityError(
            409,
            'WAREHOUSE_NOT_EMPTY',
            'Cannot archive or deactivate a warehouse while physical or reserved stock remains. Transfer or adjust stock to 0 first.'
          );
        }
      }

      if (effectiveIsDefault && status === 'active') {
        await tx
          .update(warehouses)
          .set({ isDefault: false })
          .where(eq(warehouses.organizationId, organizationId));
      }

      const [updated] = await tx
        .update(warehouses)
        .set({
          code,
          name,
          location,
          managerName: payload.managerName !== undefined ? managerName : currentWh.managerName,
          isDefault: effectiveIsDefault,
          status,
        })
        .where(eq(warehouses.id, warehouseId))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: status !== 'active' && currentWh.status === 'active' ? 'WAREHOUSE_ARCHIVED' : 'WAREHOUSE_UPDATED',
        entityType: 'warehouse',
        entityId: String(warehouseId),
        metadataJson: JSON.stringify({
          code: updated.code,
          name: updated.name,
          location: updated.location,
          status: updated.status,
          isDefault: updated.isDefault,
        }),
      });

      return updated;
    } else {
      if (status !== 'active') {
        throw new AppSecurityError(
          400,
          'INVALID_WAREHOUSE_STATUS',
          'New warehouses must be created in active status.'
        );
      }

      if (isDefault) {
        await tx
          .update(warehouses)
          .set({ isDefault: false })
          .where(eq(warehouses.organizationId, organizationId));
      }

      const [created] = await tx
        .insert(warehouses)
        .values({
          organizationId,
          code,
          name,
          location,
          managerName,
          isDefault,
          status,
        })
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'WAREHOUSE_CREATED',
        entityType: 'warehouse',
        entityId: String(created.id),
        metadataJson: JSON.stringify({ code, name, location, isDefault, status }),
      });

      return created;
    }
  });
}

export async function transferWarehouseStockWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const productId = parseStrictInt(payload.productId, 'Product ID', { min: 1 });
  const fromWarehouseId = parseStrictInt(payload.fromWarehouseId, 'Source warehouse ID', { min: 1 });
  const toWarehouseId = parseStrictInt(payload.toWarehouseId, 'Destination warehouse ID', { min: 1 });
  const quantity = parseStrictInt(payload.quantity, 'Transfer quantity', { min: 1 });

  const reasonProvided = payload.reason !== undefined && payload.reason !== null;
  const reason = sanitizeText(
    reasonProvided ? payload.reason : 'Inter-warehouse stock transfer',
    300
  );
  if (reason.length < 3) {
    throw new AppSecurityError(
      400,
      'MANDATORY_REASON_REQUIRED',
      'Transfer reason must be at least 3 characters.'
    );
  }

  if (fromWarehouseId === toWarehouseId) {
    throw new AppSecurityError(
      400,
      'SAME_WAREHOUSE_TRANSFER',
      'Source and destination warehouses must be different.'
    );
  }

  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM products WHERE id = ${productId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const [prod] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)));
    if (!prod) {
      throw new AppSecurityError(404, 'PRODUCT_NOT_FOUND', 'Product not found in this organization.');
    }
    if (prod.isArchived) {
      throw new AppSecurityError(
        400,
        'PRODUCT_ARCHIVED',
        `Product '${prod.name}' (${prod.sku}) is archived and cannot be transferred.`
      );
    }

    const whRows = await tx
      .select()
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));

    const fromWh = whRows.find((w) => w.id === fromWarehouseId);
    const toWh = whRows.find((w) => w.id === toWarehouseId);

    if (!fromWh || !toWh) {
      logSecurityEvent({
        event: 'CROSS_TENANT_REFERENCE_BLOCKED',
        actorEmail,
        organizationId,
        details: `Blocked warehouse transfer between #${fromWarehouseId} and #${toWarehouseId} outside organization #${organizationId}.`,
      });
      throw new AppSecurityError(
        403,
        'CROSS_TENANT_REFERENCE',
        'Both source and destination warehouses must belong to this organization.'
      );
    }

    if (fromWh.status !== 'active' || toWh.status !== 'active') {
      throw new AppSecurityError(
        400,
        'WAREHOUSE_INACTIVE',
        'Stock transfers require both source and destination warehouses to be active.'
      );
    }

    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    // Deterministic warehouse lock ordering to avoid deadlocks
    const orderedWhIds =
      fromWarehouseId < toWarehouseId
        ? [fromWarehouseId, toWarehouseId]
        : [toWarehouseId, fromWarehouseId];
    for (const whId of orderedWhIds) {
      await tx.execute(
        sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${whId} AND product_id = ${productId} FOR UPDATE`
      );
    }

    const sourceStockRows = await tx
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, organizationId),
          eq(warehouseStock.warehouseId, fromWarehouseId),
          eq(warehouseStock.productId, productId)
        )
      );

    const sourceQty = sourceStockRows[0]?.quantity ?? 0;
    const sourceReserved = sourceStockRows[0]?.reservedQuantity ?? 0;
    const sourceAvailable = sourceQty - sourceReserved;
    const canExceedStock = allowNegativeStock && sourceReserved === 0;
    if (!canExceedStock && sourceAvailable < quantity) {
      throw new AppSecurityError(
        400,
        'INSUFFICIENT_WAREHOUSE_STOCK',
        `Insufficient available unreserved stock in '${fromWh.name}' (${fromWh.code}): available ${sourceAvailable} (on hand: ${sourceQty}, reserved: ${sourceReserved}), requested transfer ${quantity}.`
      );
    }

    if (sourceStockRows.length > 0) {
      await tx
        .update(warehouseStock)
        .set({ quantity: sourceQty - quantity, updatedAt: new Date() })
        .where(eq(warehouseStock.id, sourceStockRows[0].id));
    } else {
      await tx.insert(warehouseStock).values({
        organizationId,
        warehouseId: fromWarehouseId,
        productId,
        quantity: -quantity,
        reservedQuantity: 0,
      });
    }

    const destStockRows = await tx
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, organizationId),
          eq(warehouseStock.warehouseId, toWarehouseId),
          eq(warehouseStock.productId, productId)
        )
      );

    if (destStockRows.length > 0) {
      await tx
        .update(warehouseStock)
        .set({ quantity: destStockRows[0].quantity + quantity, updatedAt: new Date() })
        .where(eq(warehouseStock.id, destStockRows[0].id));
    } else {
      await tx.insert(warehouseStock).values({
        organizationId,
        warehouseId: toWarehouseId,
        productId,
        quantity,
        reservedQuantity: 0,
      });
    }

    const [txRecord] = await tx
      .insert(inventoryTransactions)
      .values({
        organizationId,
        productId,
        warehouseId: fromWarehouseId,
        toWarehouseId,
        type: 'transfer',
        quantity,
        unitCost: prod.purchasePrice || '0.00',
        reason,
        referenceType: 'warehouse_transfer',
        referenceId: `${fromWarehouseId}->${toWarehouseId}`,
        referenceNote: `Transfer ${quantity} units of ${prod.sku} from ${fromWh.code} to ${toWh.code}: ${reason}`,
        actorEmail,
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'WAREHOUSE_STOCK_TRANSFERRED',
      entityType: 'warehouse_transfer',
      entityId: String(txRecord.id),
      metadataJson: JSON.stringify({
        productId,
        sku: prod.sku,
        fromWarehouse: fromWh.code,
        toWarehouse: toWh.code,
        quantity,
        reason,
      }),
    });

    return {
      transaction: txRecord,
      product: prod,
      fromWarehouse: fromWh,
      toWarehouse: toWh,
    };
  });
}

// ============================================================================
// TWO-STAGE INTER-WAREHOUSE STOCK TRANSFERS (DRAFT -> DISPATCHED -> IN_TRANSIT -> RECEIVED)
// ============================================================================

export async function createStockTransferWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const fromWarehouseId = parseStrictInt(payload.fromWarehouseId, 'Source warehouse ID', { min: 1 });
  const toWarehouseId = parseStrictInt(payload.toWarehouseId, 'Destination warehouse ID', { min: 1 });

  if (fromWarehouseId === toWarehouseId) {
    throw new AppSecurityError(
      400,
      'SAME_WAREHOUSE_TRANSFER',
      'Source and destination warehouses must be different.'
    );
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  if (rawItems.length === 0) {
    throw new AppSecurityError(
      400,
      'EMPTY_TRANSFER_ITEMS',
      'At least one product line item is required for a stock transfer.'
    );
  }

  const notes = payload.notes ? sanitizeText(payload.notes, 500) : null;
  const carrierName = payload.carrierName ? sanitizeText(payload.carrierName, 100) : null;
  const trackingNumber = payload.trackingNumber ? sanitizeText(payload.trackingNumber, 100) : null;
  const estimatedArrival = payload.estimatedArrival ? sanitizeText(payload.estimatedArrival, 50) : null;

  return await db.transaction(async (tx) => {
    // Validate both warehouses exist, belong to org, and are active
    const whRows = await tx
      .select()
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));

    const fromWh = whRows.find((w) => w.id === fromWarehouseId);
    const toWh = whRows.find((w) => w.id === toWarehouseId);

    if (!fromWh || !toWh) {
      logSecurityEvent({
        event: 'CROSS_TENANT_REFERENCE_BLOCKED',
        actorEmail,
        organizationId,
        details: `Blocked stock transfer creation between #${fromWarehouseId} and #${toWarehouseId} outside organization #${organizationId}.`,
      });
      throw new AppSecurityError(
        403,
        'CROSS_TENANT_REFERENCE',
        'Both source and destination warehouses must belong to this organization.'
      );
    }

    if (fromWh.status !== 'active' || toWh.status !== 'active') {
      throw new AppSecurityError(
        400,
        'WAREHOUSE_INACTIVE',
        'Stock transfers require both source and destination warehouses to be active.'
      );
    }

    // Process and validate line items
    const parsedItems: Array<{
      productId: number;
      sku: string;
      productName: string;
      requestedQuantity: number;
      unitCost: string;
    }> = [];

    const seenProductIds = new Set<number>();

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      const productId = parseStrictInt(item.productId, `Item #${i + 1} Product ID`, { min: 1 });
      const requestedQuantity = parseStrictInt(
        item.requestedQuantity !== undefined ? item.requestedQuantity : item.quantity,
        `Item #${i + 1} quantity`,
        { min: 1 }
      );

      if (seenProductIds.has(productId)) {
        throw new AppSecurityError(
          400,
          'DUPLICATE_TRANSFER_PRODUCT',
          `Product ID #${productId} appears more than once in this transfer. Please consolidate quantities.`
        );
      }
      seenProductIds.add(productId);

      const [prod] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.organizationId, organizationId)));

      if (!prod) {
        throw new AppSecurityError(
          404,
          'PRODUCT_NOT_FOUND',
          `Product #${productId} not found in this organization.`
        );
      }
      if (prod.isArchived) {
        throw new AppSecurityError(
          400,
          'PRODUCT_ARCHIVED',
          `Product '${prod.name}' (${prod.sku}) is archived and cannot be transferred.`
        );
      }

      parsedItems.push({
        productId,
        sku: prod.sku,
        productName: prod.name,
        requestedQuantity,
        unitCost: prod.purchasePrice || '0.00',
      });
    }

    const transferNumber = generatePhase3DocNumber('TRF');

    const [transfer] = await tx
      .insert(stockTransfers)
      .values({
        organizationId,
        transferNumber,
        fromWarehouseId,
        toWarehouseId,
        status: 'draft',
        carrierName,
        trackingNumber,
        estimatedArrival,
        notes,
      })
      .returning();

    const insertedItems = [];
    for (const item of parsedItems) {
      const [insertedItem] = await tx
        .insert(stockTransferItems)
        .values({
          organizationId,
          stockTransferId: transfer.id,
          productId: item.productId,
          sku: item.sku,
          productName: item.productName,
          requestedQuantity: item.requestedQuantity,
          dispatchedQuantity: 0,
          receivedQuantity: 0,
          damagedQuantity: 0,
          unitCost: item.unitCost,
        })
        .returning();
      insertedItems.push(insertedItem);
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'STOCK_TRANSFER_CREATED',
      entityType: 'stock_transfer',
      entityId: String(transfer.id),
      metadataJson: JSON.stringify({
        transferNumber,
        fromWarehouse: fromWh.code,
        toWarehouse: toWh.code,
        itemsCount: insertedItems.length,
        notes,
      }),
    });

    return {
      ...transfer,
      fromWarehouse: fromWh,
      toWarehouse: toWh,
      items: insertedItems,
    };
  });
}

export async function dispatchStockTransferWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  transferId: number,
  payload?: Record<string, any>
) {
  return await db.transaction(async (tx) => {
    // 1. Lock the transfer row
    const [transfer] = (
      await tx.execute(
        sql`SELECT * FROM stock_transfers WHERE id = ${transferId} AND organization_id = ${organizationId} FOR UPDATE`
      )
    ).rows as any[];

    if (!transfer) {
      throw new AppSecurityError(404, 'TRANSFER_NOT_FOUND', 'Stock transfer not found in this organization.');
    }

    const currentStatus = String(transfer.status || '').toLowerCase();
    if (currentStatus !== 'draft') {
      throw new AppSecurityError(
        400,
        'INVALID_STATUS_TRANSITION',
        `Transfer ${transfer.transfer_number || transfer.transferNumber} cannot be dispatched because its current status is '${transfer.status}'. Only DRAFT transfers can be dispatched.`
      );
    }

    const fromWarehouseId = transfer.from_warehouse_id || transfer.fromWarehouseId;
    const toWarehouseId = transfer.to_warehouse_id || transfer.toWarehouseId;

    const whRows = await tx
      .select()
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));

    const fromWh = whRows.find((w) => w.id === fromWarehouseId);
    const toWh = whRows.find((w) => w.id === toWarehouseId);
    if (!fromWh || !toWh || fromWh.status !== 'active' || toWh.status !== 'active') {
      throw new AppSecurityError(
        400,
        'WAREHOUSE_INACTIVE',
        'Both source and destination warehouses must be active to dispatch a transfer.'
      );
    }

    const items = await tx
      .select()
      .from(stockTransferItems)
      .where(
        and(
          eq(stockTransferItems.stockTransferId, transferId),
          eq(stockTransferItems.organizationId, organizationId)
        )
      );

    if (items.length === 0) {
      throw new AppSecurityError(400, 'EMPTY_TRANSFER_ITEMS', 'Cannot dispatch transfer with no line items.');
    }

    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    // Sort items deterministically by productId to prevent deadlocks when locking rows
    const sortedItems = [...items].sort((a, b) => a.productId - b.productId);

    const carrierName =
      payload?.carrierName !== undefined
        ? sanitizeText(payload.carrierName, 100)
        : transfer.carrier_name || transfer.carrierName || null;
    const trackingNumber =
      payload?.trackingNumber !== undefined
        ? sanitizeText(payload.trackingNumber, 100)
        : transfer.tracking_number || transfer.trackingNumber || null;
    const estimatedArrival =
      payload?.estimatedArrival !== undefined
        ? sanitizeText(payload.estimatedArrival, 50)
        : transfer.estimated_arrival || transfer.estimatedArrival || null;
    const notes =
      payload?.notes !== undefined ? sanitizeText(payload.notes, 500) : transfer.notes || null;

    const updatedItems = [];

    for (const item of sortedItems) {
      let dispatchQty = item.requestedQuantity;
      if (payload?.items && Array.isArray(payload.items)) {
        const matchingPayloadItem = payload.items.find(
          (p: any) => Number(p.itemId || p.id) === item.id || Number(p.productId) === item.productId
        );
        if (matchingPayloadItem?.dispatchedQuantity !== undefined) {
          dispatchQty = parseStrictInt(
            matchingPayloadItem.dispatchedQuantity,
            `Dispatched quantity for ${item.sku || 'product'}`,
            { min: 1 }
          );
        }
      }

      // Lock product row and source warehouse stock row
      await tx.execute(
        sql`SELECT id FROM products WHERE id = ${item.productId} AND organization_id = ${organizationId} FOR UPDATE`
      );
      await tx.execute(
        sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${fromWarehouseId} AND product_id = ${item.productId} FOR UPDATE`
      );

      const sourceStockRows = await tx
        .select()
        .from(warehouseStock)
        .where(
          and(
            eq(warehouseStock.organizationId, organizationId),
            eq(warehouseStock.warehouseId, fromWarehouseId),
            eq(warehouseStock.productId, item.productId)
          )
        );

      const sourceQty = sourceStockRows[0]?.quantity ?? 0;
      const sourceReserved = sourceStockRows[0]?.reservedQuantity ?? 0;
      const sourceAvailable = sourceQty - sourceReserved;

      if (!allowNegativeStock && sourceAvailable < dispatchQty) {
        throw new AppSecurityError(
          400,
          'INSUFFICIENT_WAREHOUSE_STOCK',
          `Insufficient available unreserved stock in '${fromWh.name}' (${fromWh.code}) for product '${item.productName}': available ${sourceAvailable} (on hand: ${sourceQty}, reserved: ${sourceReserved}), requested dispatch ${dispatchQty}.`
        );
      }

      // Deduct from source warehouse
      if (sourceStockRows.length > 0) {
        await tx
          .update(warehouseStock)
          .set({ quantity: sourceQty - dispatchQty, updatedAt: new Date() })
          .where(eq(warehouseStock.id, sourceStockRows[0].id));
      } else {
        await tx.insert(warehouseStock).values({
          organizationId,
          warehouseId: fromWarehouseId,
          productId: item.productId,
          quantity: -dispatchQty,
          reservedQuantity: 0,
        });
      }

      // Update line item
      const [updatedItem] = await tx
        .update(stockTransferItems)
        .set({ dispatchedQuantity: dispatchQty })
        .where(eq(stockTransferItems.id, item.id))
        .returning();
      updatedItems.push(updatedItem);

      // Record immutable ledger entry for dispatch
      await tx.insert(inventoryTransactions).values({
        organizationId,
        productId: item.productId,
        warehouseId: fromWarehouseId,
        toWarehouseId: toWarehouseId,
        type: 'transfer',
        quantity: dispatchQty,
        unitCost: item.unitCost,
        reason: notes || `Dispatched transfer #${transfer.transfer_number || transfer.transferNumber}`,
        referenceType: 'transfer_dispatch',
        referenceId: String(transferId),
        referenceNote: `Dispatched ${dispatchQty} units of ${item.sku} from ${fromWh.code} to ${toWh.code}`,
        actorEmail,
      });
    }

    const now = new Date();
    const [updatedTransfer] = await tx
      .update(stockTransfers)
      .set({
        status: 'in_transit',
        dispatchedAt: now,
        dispatchedByEmail: actorEmail,
        carrierName,
        trackingNumber,
        estimatedArrival,
        notes,
        updatedAt: now,
      })
      .where(eq(stockTransfers.id, transferId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'STOCK_TRANSFER_DISPATCHED',
      entityType: 'stock_transfer',
      entityId: String(transferId),
      metadataJson: JSON.stringify({
        transferNumber: updatedTransfer.transferNumber,
        fromWarehouse: fromWh.code,
        toWarehouse: toWh.code,
        itemsCount: updatedItems.length,
        carrierName,
        trackingNumber,
      }),
    });

    return {
      ...updatedTransfer,
      fromWarehouse: fromWh,
      toWarehouse: toWh,
      items: updatedItems,
    };
  });
}

export async function receiveStockTransferWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  transferId: number,
  payload?: Record<string, any>
) {
  return await db.transaction(async (tx) => {
    // 1. Lock the transfer row
    const [transfer] = (
      await tx.execute(
        sql`SELECT * FROM stock_transfers WHERE id = ${transferId} AND organization_id = ${organizationId} FOR UPDATE`
      )
    ).rows as any[];

    if (!transfer) {
      throw new AppSecurityError(404, 'TRANSFER_NOT_FOUND', 'Stock transfer not found in this organization.');
    }

    const currentStatus = String(transfer.status || '').toLowerCase();
    if (!['dispatched', 'in_transit', 'partially_received'].includes(currentStatus)) {
      throw new AppSecurityError(
        400,
        'INVALID_STATUS_TRANSITION',
        `Transfer ${transfer.transfer_number || transfer.transferNumber} cannot be received because its current status is '${transfer.status}'. Only IN_TRANSIT, DISPATCHED, or PARTIALLY_RECEIVED transfers can be received.`
      );
    }

    const fromWarehouseId = transfer.from_warehouse_id || transfer.fromWarehouseId;
    const toWarehouseId = transfer.to_warehouse_id || transfer.toWarehouseId;

    const whRows = await tx
      .select()
      .from(warehouses)
      .where(eq(warehouses.organizationId, organizationId));

    const fromWh = whRows.find((w) => w.id === fromWarehouseId);
    const toWh = whRows.find((w) => w.id === toWarehouseId);
    if (!toWh || toWh.status !== 'active') {
      throw new AppSecurityError(
        400,
        'WAREHOUSE_INACTIVE',
        'Destination warehouse must be active to receive stock.'
      );
    }

    const items = await tx
      .select()
      .from(stockTransferItems)
      .where(
        and(
          eq(stockTransferItems.stockTransferId, transferId),
          eq(stockTransferItems.organizationId, organizationId)
        )
      );

    const sortedItems = [...items].sort((a, b) => a.productId - b.productId);
    const updatedItems = [];
    const payloadItems = Array.isArray(payload?.items) ? payload.items : [];
    const discrepancyReason = payload?.discrepancyReason
      ? sanitizeText(payload.discrepancyReason, 500)
      : null;

    let hasAnyDiscrepancy = Boolean(discrepancyReason);
    let allItemsFullyAccounted = true;

    for (const item of sortedItems) {
      const remainingDispatched =
        item.dispatchedQuantity - (item.receivedQuantity + item.damagedQuantity);

      let receiveQty = remainingDispatched;
      let damagedQty = 0;

      if (payloadItems.length > 0) {
        const matchingPayloadItem = payloadItems.find(
          (p: any) => Number(p.itemId || p.id) === item.id || Number(p.productId) === item.productId
        );
        if (matchingPayloadItem) {
          receiveQty = parseStrictInt(
            matchingPayloadItem.receivedQuantity !== undefined
              ? matchingPayloadItem.receivedQuantity
              : remainingDispatched,
            `Received quantity for ${item.sku || 'product'}`,
            { min: 0 }
          );
          damagedQty = parseStrictInt(
            matchingPayloadItem.damagedQuantity !== undefined ? matchingPayloadItem.damagedQuantity : 0,
            `Damaged quantity for ${item.sku || 'product'}`,
            { min: 0 }
          );
        } else {
          receiveQty = 0;
          damagedQty = 0;
        }
      }

      if (receiveQty + damagedQty > remainingDispatched) {
        throw new AppSecurityError(
          400,
          'EXCESS_RECEIPT_QUANTITY',
          `Cannot receive ${receiveQty} + damaged ${damagedQty} units for '${item.productName}'. Total exceeds remaining dispatched quantity of ${remainingDispatched} units.`
        );
      }

      if (receiveQty + damagedQty < remainingDispatched) {
        allItemsFullyAccounted = false;
      }

      if (damagedQty > 0) {
        hasAnyDiscrepancy = true;
      }

      // Lock destination warehouse stock row
      await tx.execute(
        sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${toWarehouseId} AND product_id = ${item.productId} FOR UPDATE`
      );

      const destStockRows = await tx
        .select()
        .from(warehouseStock)
        .where(
          and(
            eq(warehouseStock.organizationId, organizationId),
            eq(warehouseStock.warehouseId, toWarehouseId),
            eq(warehouseStock.productId, item.productId)
          )
        );

      if (receiveQty > 0) {
        if (destStockRows.length > 0) {
          await tx
            .update(warehouseStock)
            .set({ quantity: destStockRows[0].quantity + receiveQty, updatedAt: new Date() })
            .where(eq(warehouseStock.id, destStockRows[0].id));
        } else {
          await tx.insert(warehouseStock).values({
            organizationId,
            warehouseId: toWarehouseId,
            productId: item.productId,
            quantity: receiveQty,
            reservedQuantity: 0,
          });
        }

        // Ledger entry for good stock received
        await tx.insert(inventoryTransactions).values({
          organizationId,
          productId: item.productId,
          warehouseId: toWarehouseId,
          toWarehouseId: null,
          type: 'in',
          quantity: receiveQty,
          unitCost: item.unitCost,
          reason: `Stock transfer receipt #${transfer.transfer_number || transfer.transferNumber}`,
          referenceType: 'stock_transfer_receive',
          referenceId: String(transferId),
          referenceNote: `Received ${receiveQty} units of ${item.sku} from ${fromWh?.code || 'Source'} at ${toWh.code}`,
          actorEmail,
        });
      }

      // Ledger entry for damaged or missing units (shrinkage)
      if (damagedQty > 0) {
        await tx.execute(
          sql`SELECT id FROM products WHERE id = ${item.productId} AND organization_id = ${organizationId} FOR UPDATE`
        );
        const [prodRow] = await tx
          .select()
          .from(products)
          .where(and(eq(products.id, item.productId), eq(products.organizationId, organizationId)));

        if (prodRow) {
          const nextProdStock = Math.max(0, prodRow.stockQuantity - damagedQty);
          const [updatedProd] = await tx
            .update(products)
            .set({
              stockQuantity: nextProdStock,
              updatedAt: new Date(),
            })
            .where(eq(products.id, item.productId))
            .returning();

          await maybeEmitInventoryLowStockEvent({
            organizationId,
            beforeProduct: prodRow,
            afterProduct: updatedProd,
            idempotencySalt: `transfer-disc:${transferId}:${item.id}:${item.damagedQuantity + damagedQty}`,
            movementType: 'transfer_discrepancy',
            tx,
          });
        }

        await tx.insert(inventoryTransactions).values({
          organizationId,
          productId: item.productId,
          warehouseId: toWarehouseId,
          toWarehouseId: null,
          type: 'out',
          quantity: damagedQty,
          unitCost: item.unitCost,
          reason:
            discrepancyReason ||
            `Damaged/missing during transit #${transfer.transfer_number || transfer.transferNumber}`,
          referenceType: 'transfer_discrepancy',
          referenceId: String(transferId),
          referenceNote: `Transit discrepancy: ${damagedQty} units of ${item.sku} damaged or lost`,
          actorEmail,
        });
      }

      const newReceivedTotal = item.receivedQuantity + receiveQty;
      const newDamagedTotal = item.damagedQuantity + damagedQty;

      const [updatedItem] = await tx
        .update(stockTransferItems)
        .set({
          receivedQuantity: newReceivedTotal,
          damagedQuantity: newDamagedTotal,
        })
        .where(eq(stockTransferItems.id, item.id))
        .returning();
      updatedItems.push(updatedItem);
    }

    let nextStatus = 'received';
    if (!allItemsFullyAccounted && !payload?.markRemainingAsLost) {
      nextStatus = 'partially_received';
    } else {
      nextStatus = 'received';
    }

    const now = new Date();
    const [updatedTransfer] = await tx
      .update(stockTransfers)
      .set({
        status: nextStatus,
        receivedAt: now,
        receivedByEmail: actorEmail,
        discrepancyReason:
          discrepancyReason || transfer.discrepancy_reason || transfer.discrepancyReason || null,
        updatedAt: now,
      })
      .where(eq(stockTransfers.id, transferId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action:
        nextStatus === 'partially_received'
          ? 'STOCK_TRANSFER_PARTIALLY_RECEIVED'
          : 'STOCK_TRANSFER_RECEIVED',
      entityType: 'stock_transfer',
      entityId: String(transferId),
      metadataJson: JSON.stringify({
        transferNumber: updatedTransfer.transferNumber,
        toWarehouse: toWh.code,
        status: nextStatus,
        hasDiscrepancy: hasAnyDiscrepancy,
        discrepancyReason,
      }),
    });

    return {
      ...updatedTransfer,
      fromWarehouse: fromWh,
      toWarehouse: toWh,
      items: updatedItems,
    };
  });
}

export async function cancelStockTransferWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  transferId: number,
  payload?: Record<string, any>
) {
  return await db.transaction(async (tx) => {
    const [transfer] = (
      await tx.execute(
        sql`SELECT * FROM stock_transfers WHERE id = ${transferId} AND organization_id = ${organizationId} FOR UPDATE`
      )
    ).rows as any[];

    if (!transfer) {
      throw new AppSecurityError(404, 'TRANSFER_NOT_FOUND', 'Stock transfer not found in this organization.');
    }

    const currentStatus = String(transfer.status || '').toLowerCase();
    if (currentStatus !== 'draft') {
      throw new AppSecurityError(
        400,
        'CANNOT_CANCEL_DISPATCHED_TRANSFER',
        `Transfer ${transfer.transfer_number || transfer.transferNumber} cannot be cancelled because its current status is '${transfer.status}'. Only DRAFT transfers can be cancelled.`
      );
    }

    const cancellationReason = payload?.reason
      ? sanitizeText(payload.reason, 300)
      : 'Transfer cancelled by user';

    const now = new Date();
    const [updatedTransfer] = await tx
      .update(stockTransfers)
      .set({
        status: 'cancelled',
        notes: transfer.notes
          ? `${transfer.notes} (Cancelled: ${cancellationReason})`
          : `Cancelled: ${cancellationReason}`,
        updatedAt: now,
      })
      .where(eq(stockTransfers.id, transferId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'STOCK_TRANSFER_CANCELLED',
      entityType: 'stock_transfer',
      entityId: String(transferId),
      metadataJson: JSON.stringify({
        transferNumber: updatedTransfer.transferNumber,
        cancellationReason,
      }),
    });

    return updatedTransfer;
  });
}

export async function listStockTransfersWorkflow(
  organizationId: number,
  filters?: {
    status?: string;
    warehouseId?: number;
    search?: string;
  }
) {
  const transfers = await db
    .select()
    .from(stockTransfers)
    .where(eq(stockTransfers.organizationId, organizationId))
    .orderBy(desc(stockTransfers.createdAt));

  const items = await db
    .select()
    .from(stockTransferItems)
    .where(eq(stockTransferItems.organizationId, organizationId));

  const whRows = await db
    .select()
    .from(warehouses)
    .where(eq(warehouses.organizationId, organizationId));

  const whMap = new Map(whRows.map((w) => [w.id, w]));

  const itemsByTransfer = new Map<number, typeof items>();
  for (const it of items) {
    const list = itemsByTransfer.get(it.stockTransferId) || [];
    list.push(it);
    itemsByTransfer.set(it.stockTransferId, list);
  }

  let enriched = transfers.map((t) => ({
    ...t,
    fromWarehouse: whMap.get(t.fromWarehouseId) || null,
    toWarehouse: whMap.get(t.toWarehouseId) || null,
    items: itemsByTransfer.get(t.id) || [],
  }));

  if (filters?.status && filters.status !== 'all') {
    const normalized = filters.status.toLowerCase();
    enriched = enriched.filter((t) => t.status.toLowerCase() === normalized);
  }

  if (filters?.warehouseId) {
    enriched = enriched.filter(
      (t) => t.fromWarehouseId === filters.warehouseId || t.toWarehouseId === filters.warehouseId
    );
  }

  if (filters?.search) {
    const q = filters.search.toLowerCase().trim();
    enriched = enriched.filter(
      (t) =>
        t.transferNumber.toLowerCase().includes(q) ||
        (t.carrierName || '').toLowerCase().includes(q) ||
        (t.trackingNumber || '').toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q) ||
        t.items.some(
          (it) =>
            (it.sku || '').toLowerCase().includes(q) ||
            it.productName.toLowerCase().includes(q)
        )
    );
  }

  return enriched;
}

export async function getStockTransferDetailWorkflow(
  organizationId: number,
  transferId: number
) {
  const [transfer] = await db
    .select()
    .from(stockTransfers)
    .where(
      and(eq(stockTransfers.id, transferId), eq(stockTransfers.organizationId, organizationId))
    );

  if (!transfer) {
    throw new AppSecurityError(404, 'TRANSFER_NOT_FOUND', 'Stock transfer not found in this organization.');
  }

  const items = await db
    .select()
    .from(stockTransferItems)
    .where(
      and(
        eq(stockTransferItems.stockTransferId, transferId),
        eq(stockTransferItems.organizationId, organizationId)
      )
    );

  const whRows = await db
    .select()
    .from(warehouses)
    .where(eq(warehouses.organizationId, organizationId));

  const fromWh = whRows.find((w) => w.id === transfer.fromWarehouseId) || null;
  const toWh = whRows.find((w) => w.id === transfer.toWarehouseId) || null;

  return {
    ...transfer,
    fromWarehouse: fromWh,
    toWarehouse: toWh,
    items,
  };
}

// ============================================================================
// MODULE 2: SUPPLIERS & PURCHASE MANAGEMENT (PO, GRN, RETURNS, PAYMENTS)
// ============================================================================

export async function upsertSupplierWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>,
  supplierId?: number
) {
  const name = sanitizeText(payload.name, 140);
  if (name.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_SUPPLIER_NAME',
      'Supplier name must be at least 2 characters.'
    );
  }

  const supplierCode = sanitizeText(
    payload.supplierCode || `SUP-${Math.floor(1000 + Math.random() * 9000)}`,
    40
  ).toUpperCase();
  const contactPerson = sanitizeText(payload.contactPerson, 120) || null;
  const email = sanitizeText(payload.email, 160).toLowerCase() || null;
  const phone = sanitizeText(payload.phone, 40) || null;
  const company = sanitizeText(payload.company || name, 140) || null;
  const taxId = sanitizeText(payload.taxId, 64) || null;
  const address = sanitizeText(payload.address, 400) || null;
  const notes = sanitizeText(payload.notes, 1000) || null;
  const status = ['active', 'inactive', 'archived'].includes(payload.status)
    ? payload.status
    : 'active';

  return await db.transaction(async (tx) => {
    if (supplierId) {
      const existing = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));
      if (existing.length === 0) {
        throw new AppSecurityError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found in this organization.');
      }

      const [updated] = await tx
        .update(suppliers)
        .set({
          name,
          contactPerson,
          email,
          phone,
          company,
          taxId,
          address,
          notes,
          status,
          updatedAt: new Date(),
        })
        .where(eq(suppliers.id, supplierId))
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'SUPPLIER_UPDATED',
        entityType: 'supplier',
        entityId: String(supplierId),
        metadataJson: JSON.stringify({ supplierCode: updated.supplierCode, name, status }),
      });

      return updated;
    } else {
      const [created] = await tx
        .insert(suppliers)
        .values({
          organizationId,
          supplierCode,
          name,
          contactPerson,
          email,
          phone,
          company,
          taxId,
          address,
          notes,
          status,
          outstandingBalance: validatePositiveAmount(
            payload.outstandingBalance ?? 0,
            'Opening balance',
            true
          ),
          totalPurchased: '0.00',
        })
        .returning();

      await tx.insert(auditLogs).values({
        organizationId,
        actorUserId,
        actorEmail,
        action: 'SUPPLIER_CREATED',
        entityType: 'supplier',
        entityId: String(created.id),
        metadataJson: JSON.stringify({ supplierCode, name, company, taxId }),
      });

      return created;
    }
  });
}

export async function getSupplierProfileWorkflow(organizationId: number, supplierId: number) {
  const supRows = await db
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));

  if (supRows.length === 0) {
    throw new AppSecurityError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found in this organization.');
  }

  const [pos, grns, returns, paymentsList, linkedExpenses] = await Promise.all([
    db
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.organizationId, organizationId),
          eq(purchaseOrders.supplierId, supplierId)
        )
      )
      .orderBy(desc(purchaseOrders.createdAt)),
    db
      .select()
      .from(goodsReceipts)
      .where(
        and(
          eq(goodsReceipts.organizationId, organizationId),
          eq(goodsReceipts.supplierId, supplierId)
        )
      )
      .orderBy(desc(goodsReceipts.receivedAt)),
    db
      .select()
      .from(purchaseReturns)
      .where(
        and(
          eq(purchaseReturns.organizationId, organizationId),
          eq(purchaseReturns.supplierId, supplierId)
        )
      )
      .orderBy(desc(purchaseReturns.createdAt)),
    db
      .select()
      .from(supplierPayments)
      .where(
        and(
          eq(supplierPayments.organizationId, organizationId),
          eq(supplierPayments.supplierId, supplierId)
        )
      )
      .orderBy(desc(supplierPayments.paidAt)),
    db
      .select()
      .from(expenses)
      .where(and(eq(expenses.organizationId, organizationId), eq(expenses.supplierId, supplierId)))
      .orderBy(desc(expenses.incurredAt)),
  ]);

  return {
    supplier: supRows[0],
    purchaseOrders: pos,
    goodsReceipts: grns,
    purchaseReturns: returns,
    supplierPayments: paymentsList,
    expenses: linkedExpenses,
  };
}

export async function createPurchaseOrderWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const supplierId = Number(payload.supplierId);
  if (!supplierId || Number.isNaN(supplierId) || supplierId <= 0) {
    throw new AppSecurityError(400, 'INVALID_SUPPLIER', 'A valid supplier is required for Purchase Orders.');
  }

  const warehouseId =
    payload.warehouseId !== undefined &&
    payload.warehouseId !== null &&
    payload.warehouseId !== ''
      ? Number(payload.warehouseId)
      : null;

  const status = ['draft', 'submitted'].includes(payload.status) ? payload.status : 'submitted';

  const rawItems = Array.isArray(payload.items)
    ? payload.items.map((item: any) => ({
        productId: item.productId,
        sku: item.sku,
        productName: item.productName || item.description,
        description: item.productName || item.description,
        quantity: Number(item.orderedQuantity ?? item.quantity ?? 1),
        unitPrice: item.unitCost ?? item.unitPrice ?? 0,
        discountAmount: item.discountAmount ?? 0,
        taxRate: item.taxRate ?? payload.taxRate ?? 0,
      }))
    : [];

  const computed = computeServerLineItems(rawItems, Number(payload.taxRate ?? 0));

  return await db.transaction(async (tx) => {
    const supRows = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));

    if (supRows.length === 0) {
      logSecurityEvent({
        event: 'CROSS_TENANT_REFERENCE_BLOCKED',
        actorEmail,
        organizationId,
        details: `Blocked PO creation referencing supplier #${supplierId} outside organization #${organizationId}.`,
      });
      throw new AppSecurityError(
        403,
        'CROSS_TENANT_REFERENCE',
        'Supplier does not belong to this organization.'
      );
    }
    const supplier = supRows[0];

    if (warehouseId !== null) {
      const whRows = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)));
      if (whRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Warehouse does not belong to this organization.'
        );
      }
    }

    for (const item of computed.items) {
      if (item.productId !== null) {
        const prodRows = await tx
          .select()
          .from(products)
          .where(
            and(eq(products.id, item.productId), eq(products.organizationId, organizationId))
          );
        if (prodRows.length === 0) {
          throw new AppSecurityError(
            403,
            'CROSS_TENANT_REFERENCE',
            `Product #${item.productId} does not belong to this organization.`
          );
        }
        if (!item.sku) item.sku = prodRows[0].sku;
      }
    }

    const poNumber = sanitizeText(payload.poNumber || generatePhase3DocNumber('PO'), 64);
    const auditHistory = [
      {
        timestamp: new Date().toISOString(),
        actorEmail,
        status,
        note: `Purchase Order created (${status.toUpperCase()}) — stock will update upon Goods Receipt (GRN).`,
      },
    ];

    const [createdPo] = await tx
      .insert(purchaseOrders)
      .values({
        organizationId,
        supplierId: supplier.id,
        warehouseId,
        poNumber,
        supplierName: supplier.name,
        supplierInvoiceNumber: sanitizeText(payload.supplierInvoiceNumber, 80) || null,
        status,
        expectedDate: sanitizeText(payload.expectedDate, 32) || null,
        subtotalAmount: computed.subtotalAmount,
        discountAmount: computed.discountAmount,
        taxRate: computed.taxRate,
        taxAmount: computed.taxAmount,
        totalAmount: computed.totalAmount,
        amountPaid: '0.00',
        balanceDue: computed.totalAmount,
        notes: sanitizeText(payload.notes, 1000) || null,
        auditHistoryJson: JSON.stringify(auditHistory),
      })
      .returning();

    const createdItems = [];
    for (const item of computed.items) {
      const [poItem] = await tx
        .insert(purchaseOrderItems)
        .values({
          organizationId,
          purchaseOrderId: createdPo.id,
          productId: item.productId,
          sku: item.sku,
          productName: item.nameOrDescription,
          orderedQuantity: item.quantity,
          receivedQuantity: 0,
          returnedQuantity: 0,
          unitCost: item.unitPrice,
          discountAmount: item.discountAmount,
          taxRate: item.taxRate,
          taxAmount: item.taxAmount,
          lineTotal: item.lineTotal,
        })
        .returning();
      createdItems.push(poItem);
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'PURCHASE_ORDER_CREATED',
      entityType: 'purchase_order',
      entityId: String(createdPo.id),
      metadataJson: JSON.stringify({
        poNumber,
        supplierName: supplier.name,
        totalAmount: computed.totalAmount,
        status,
      }),
    });

    return {
      purchaseOrder: createdPo,
      items: createdItems,
    };
  });
}

export async function updatePurchaseOrderStatusWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  poId: number,
  status: string,
  note?: string
) {
  if (!['draft', 'submitted', 'cancelled'].includes(status)) {
    throw new AppSecurityError(
      400,
      'INVALID_PO_STATUS',
      "Use Goods Receipt (GRN) to transition Purchase Orders to 'partially_received' or 'received'."
    );
  }

  return await db.transaction(async (tx) => {
    const poRows = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.organizationId, organizationId)));

    if (poRows.length === 0) {
      throw new AppSecurityError(404, 'PO_NOT_FOUND', 'Purchase Order not found in this organization.');
    }

    const po = poRows[0];
    if (
      status === 'cancelled' &&
      (po.status === 'partially_received' || po.status === 'received')
    ) {
      throw new AppSecurityError(
        400,
        'CANNOT_CANCEL_RECEIVED_PO',
        'Cannot cancel a Purchase Order that already has received goods. Record a Purchase Return instead.'
      );
    }

    let history: any[] = [];
    try {
      history = JSON.parse(po.auditHistoryJson || '[]');
    } catch {
      history = [];
    }
    history.unshift({
      timestamp: new Date().toISOString(),
      actorEmail,
      status,
      note: sanitizeText(note || `PO status updated from ${po.status} to ${status}`, 300),
    });

    const [updated] = await tx
      .update(purchaseOrders)
      .set({
        status,
        ...(status === 'cancelled' ? { balanceDue: '0.00' } : {}),
        auditHistoryJson: JSON.stringify(history),
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, poId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'PURCHASE_ORDER_STATUS_UPDATED',
      entityType: 'purchase_order',
      entityId: String(poId),
      metadataJson: JSON.stringify({ poNumber: po.poNumber, status }),
    });

    return updated;
  });
}

export async function receivePurchaseOrderGoodsWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  poId: number,
  payload: Record<string, any>
) {
  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM purchase_orders WHERE id = ${poId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const poRows = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.organizationId, organizationId)));

    if (poRows.length === 0) {
      throw new AppSecurityError(404, 'PO_NOT_FOUND', 'Purchase Order not found in this organization.');
    }

    const po = poRows[0];
    if (po.status === 'cancelled') {
      throw new AppSecurityError(
        400,
        'PO_CANCELLED',
        'Cannot receive goods against a cancelled Purchase Order.'
      );
    }
    if (po.status === 'received') {
      throw new AppSecurityError(
        409,
        'PO_ALREADY_FULLY_RECEIVED',
        `Purchase Order ${po.poNumber} has already been received in full.`
      );
    }

    const poItems = await tx
      .select()
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.purchaseOrderId, poId),
          eq(purchaseOrderItems.organizationId, organizationId)
        )
      );

    if (poItems.length === 0) {
      throw new AppSecurityError(400, 'EMPTY_PO_ITEMS', 'Purchase order has no line items.');
    }

    const warehouseId =
      payload.warehouseId !== undefined &&
      payload.warehouseId !== null &&
      payload.warehouseId !== ''
        ? parseStrictInt(payload.warehouseId, 'Warehouse ID', { min: 1 })
        : po.warehouseId;

    if (warehouseId !== null) {
      const whRows = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), eq(warehouses.organizationId, organizationId)));
      if (whRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Warehouse does not belong to this organization.'
        );
      }
      if (whRows[0].status !== 'active') {
        throw new AppSecurityError(
          400,
          'WAREHOUSE_INACTIVE',
          `Warehouse '${whRows[0].name}' is ${whRows[0].status} and cannot receive goods.`
        );
      }
    }

    // If payload.items is omitted or empty, receive all remaining quantities on the PO
    const requestedReceipts: Array<{ poItemId?: number; productId?: number; quantity: number }> =
      Array.isArray(payload.items) && payload.items.length > 0
        ? payload.items.map((r: any, idx: number) => ({
            poItemId: r.poItemId ? parseStrictInt(r.poItemId, `Item #${idx + 1} poItemId`, { min: 1 }) : undefined,
            productId: r.productId ? parseStrictInt(r.productId, `Item #${idx + 1} productId`, { min: 1 }) : undefined,
            quantity: parseStrictInt(r.receivedQuantity ?? r.quantity, `Item #${idx + 1} received quantity`, {
              min: 0,
              allowEmptyDefault: 0,
            }),
          }))
        : poItems
            .map((item) => ({
              poItemId: item.id,
              productId: item.productId ?? undefined,
              quantity: Math.max(0, item.orderedQuantity - item.receivedQuantity),
            }))
            .filter((r) => r.quantity > 0);

    const activeReceipts = requestedReceipts.filter((r) => r.quantity > 0);
    if (activeReceipts.length === 0) {
      throw new AppSecurityError(
        400,
        'NO_GOODS_TO_RECEIVE',
        'Specify at least one line item with a positive received quantity.'
      );
    }

    const grnNumber = sanitizeText(payload.grnNumber || generatePhase3DocNumber('GRN'), 64);
    const grnLinesSummary: any[] = [];
    let grnTotalValueCents = 0;

    for (const reqLine of activeReceipts) {
      const poItem = poItems.find(
        (pi) =>
          (reqLine.poItemId && pi.id === reqLine.poItemId) ||
          (!reqLine.poItemId && reqLine.productId && pi.productId === reqLine.productId)
      );

      if (!poItem) {
        throw new AppSecurityError(
          400,
          'PO_ITEM_NOT_FOUND',
          'Referenced item does not belong to this Purchase Order.'
        );
      }

      const remainingToReceive = poItem.orderedQuantity - poItem.receivedQuantity;
      if (reqLine.quantity > remainingToReceive) {
        throw new AppSecurityError(
          400,
          'OVER_RECEIPT_FORBIDDEN',
          `Cannot receive ${reqLine.quantity} units of '${poItem.productName}'; only ${remainingToReceive} remaining on PO.`
        );
      }

      const newReceivedQty = poItem.receivedQuantity + reqLine.quantity;
      await tx
        .update(purchaseOrderItems)
        .set({ receivedQuantity: newReceivedQty })
        .where(eq(purchaseOrderItems.id, poItem.id));

      poItem.receivedQuantity = newReceivedQty;

      // Proportional monetary value of received goods (including item tax/discount)
      const lineTotalCents = toCents(poItem.lineTotal);
      const receivedValueCents = Math.round(
        (lineTotalCents * reqLine.quantity) / Math.max(1, poItem.orderedQuantity)
      );
      grnTotalValueCents += receivedValueCents;

      // Update inventory stock ONLY now on GRN!
      if (poItem.productId !== null) {
        await tx.execute(
          sql`SELECT id FROM products WHERE id = ${poItem.productId} AND organization_id = ${organizationId} FOR UPDATE`
        );
        const [prod] = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.id, poItem.productId),
              eq(products.organizationId, organizationId)
            )
          );

        if (prod) {
          const existingQty = Math.max(0, prod.stockQuantity);
          const existingCostCents = toCents(prod.purchasePrice);
          const incomingCostCents = toCents(poItem.unitCost);
          const newStockQty = prod.stockQuantity + reqLine.quantity;
          const weightedDenominator = existingQty + reqLine.quantity;
          const nextCostCents =
            weightedDenominator > 0
              ? Math.round(
                  (existingQty * existingCostCents + reqLine.quantity * incomingCostCents) /
                    weightedDenominator
                )
              : incomingCostCents;

          await tx
            .update(products)
            .set({
              stockQuantity: newStockQty,
              purchasePrice: fromCents(nextCostCents),
              updatedAt: new Date(),
            })
            .where(eq(products.id, prod.id));

          if (warehouseId !== null) {
            await tx.execute(
              sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${warehouseId} AND product_id = ${prod.id} FOR UPDATE`
            );
            const whStockRows = await tx
              .select()
              .from(warehouseStock)
              .where(
                and(
                  eq(warehouseStock.organizationId, organizationId),
                  eq(warehouseStock.warehouseId, warehouseId),
                  eq(warehouseStock.productId, prod.id)
                )
              );

            if (whStockRows.length > 0) {
              await tx
                .update(warehouseStock)
                .set({
                  quantity: whStockRows[0].quantity + reqLine.quantity,
                  updatedAt: new Date(),
                })
                .where(eq(warehouseStock.id, whStockRows[0].id));
            } else {
              await tx.insert(warehouseStock).values({
                organizationId,
                warehouseId,
                productId: prod.id,
                quantity: reqLine.quantity,
                reservedQuantity: 0,
              });
            }
          }

          await tx.insert(inventoryTransactions).values({
            organizationId,
            productId: prod.id,
            warehouseId,
            type: 'in',
            quantity: reqLine.quantity,
            unitCost: poItem.unitCost,
            reason: `Goods Receipt ${grnNumber} (${po.poNumber})`,
            referenceType: 'goods_receipt',
            referenceId: grnNumber,
            referenceNote: `GRN ${grnNumber} against PO ${po.poNumber}`,
            actorEmail,
          });
        }
      }

      grnLinesSummary.push({
        poItemId: poItem.id,
        productId: poItem.productId,
        sku: poItem.sku,
        productName: poItem.productName,
        receivedQuantity: reqLine.quantity,
        backorderQuantity: Math.max(0, poItem.orderedQuantity - newReceivedQty),
        unitCost: poItem.unitCost,
      });
    }

    const allFullyReceived = poItems.every((pi) => pi.receivedQuantity >= pi.orderedQuantity);
    const nextPoStatus = allFullyReceived ? 'received' : 'partially_received';

    let history: any[] = [];
    try {
      history = JSON.parse(po.auditHistoryJson || '[]');
    } catch {
      history = [];
    }
    history.unshift({
      timestamp: new Date().toISOString(),
      actorEmail,
      status: nextPoStatus,
      note: `GRN ${grnNumber} recorded (${grnLinesSummary.length} item lines received).`,
    });

    const [createdGrn] = await tx
      .insert(goodsReceipts)
      .values({
        organizationId,
        purchaseOrderId: po.id,
        supplierId: po.supplierId,
        warehouseId,
        grnNumber,
        supplierDeliveryNote: sanitizeText(payload.supplierDeliveryNote, 100) || null,
        receivedByEmail: actorEmail,
        itemsJson: JSON.stringify(grnLinesSummary),
        notes: sanitizeText(payload.notes, 500) || null,
      })
      .returning();

    const [updatedPo] = await tx
      .update(purchaseOrders)
      .set({
        status: nextPoStatus,
        warehouseId,
        auditHistoryJson: JSON.stringify(history),
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, po.id))
      .returning();

    // Update supplier totalPurchased and outstandingBalance for the goods actually received
    const [supplier] = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, po.supplierId), eq(suppliers.organizationId, organizationId)));

    if (supplier) {
      const nextPurchasedCents = toCents(supplier.totalPurchased) + grnTotalValueCents;
      const nextOutstandingCents = toCents(supplier.outstandingBalance) + grnTotalValueCents;

      await tx
        .update(suppliers)
        .set({
          totalPurchased: fromCents(nextPurchasedCents),
          outstandingBalance: fromCents(nextOutstandingCents),
          updatedAt: new Date(),
        })
        .where(eq(suppliers.id, supplier.id));
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'GOODS_RECEIPT_RECORDED',
      entityType: 'goods_receipt',
      entityId: String(createdGrn.id),
      metadataJson: JSON.stringify({
        grnNumber,
        poNumber: po.poNumber,
        nextPoStatus,
        receivedValue: fromCents(grnTotalValueCents),
      }),
    });

    return {
      goodsReceipt: createdGrn,
      purchaseOrder: updatedPo,
      items: poItems,
    };
  });
}

export async function createPurchaseReturnWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  poId: number,
  payload: Record<string, any>
) {
  const reason = sanitizeText(payload.reason, 300);
  if (reason.length < 3) {
    throw new AppSecurityError(
      400,
      'RETURN_REASON_REQUIRED',
      'A reason (at least 3 characters) is required for a Purchase Return.'
    );
  }

  return await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM purchase_orders WHERE id = ${poId} AND organization_id = ${organizationId} FOR UPDATE`
    );

    const poRows = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.organizationId, organizationId)));

    if (poRows.length === 0) {
      throw new AppSecurityError(404, 'PO_NOT_FOUND', 'Purchase Order not found in this organization.');
    }
    const po = poRows[0];

    const poItems = await tx
      .select()
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.purchaseOrderId, poId),
          eq(purchaseOrderItems.organizationId, organizationId)
        )
      );

    const requestedReturns: Array<{ poItemId?: number; productId?: number; quantity: number }> =
      Array.isArray(payload.items) && payload.items.length > 0
        ? payload.items.map((r: any) => ({
            poItemId: r.poItemId ? parseStrictInt(r.poItemId, 'PO item ID', { min: 1 }) : undefined,
            productId: r.productId ? parseStrictInt(r.productId, 'Product ID', { min: 1 }) : undefined,
            quantity: parseStrictInt(r.returnQuantity ?? r.quantity, 'Return quantity', { min: 0 }),
          }))
        : [];

    const activeReturns = requestedReturns.filter((r) => r.quantity > 0);
    if (activeReturns.length === 0) {
      throw new AppSecurityError(
        400,
        'INVALID_RETURN_ITEMS',
        'Specify at least one item and positive quantity to return.'
      );
    }

    // Resolve target warehouse cleanly from explicit payload or GRN history
    let targetWarehouseId: number | null = null;
    if (
      payload.warehouseId !== undefined &&
      payload.warehouseId !== null &&
      payload.warehouseId !== ''
    ) {
      const explicitWhId = parseStrictInt(payload.warehouseId, 'Warehouse ID', { min: 1 });
      const whRows = await tx
        .select()
        .from(warehouses)
        .where(and(eq(warehouses.id, explicitWhId), eq(warehouses.organizationId, organizationId)));
      if (whRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Warehouse does not belong to this organization.'
        );
      }
      targetWarehouseId = explicitWhId;
    } else {
      const grns = await tx
        .select({ warehouseId: goodsReceipts.warehouseId })
        .from(goodsReceipts)
        .where(
          and(
            eq(goodsReceipts.purchaseOrderId, poId),
            eq(goodsReceipts.organizationId, organizationId)
          )
        );
      const distinctGrnWarehouses = Array.from(new Set(grns.map((g) => g.warehouseId ?? null)));
      if (distinctGrnWarehouses.length > 1) {
        throw new AppSecurityError(
          400,
          'WAREHOUSE_REQUIRED_FOR_RETURN',
          'Goods for this Purchase Order were received across multiple warehouses. Select the warehouse from which stock is being returned.'
        );
      }
      targetWarehouseId =
        distinctGrnWarehouses.length === 1 ? distinctGrnWarehouses[0] : (po.warehouseId ?? null);
    }

    const [orgRow] = await tx
      .select({ allowNegativeStock: organizations.allowNegativeStock })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const allowNegativeStock = Boolean(orgRow?.allowNegativeStock);

    const returnNumber = sanitizeText(
      payload.returnNumber || generatePhase3DocNumber('PRN'),
      64
    );
    let totalCreditCents = 0;
    const returnSummary: any[] = [];
    const beforeReturnProducts = new Map<number, typeof products.$inferSelect>();
    const afterReturnProducts = new Map<number, typeof products.$inferSelect>();

    for (const retLine of activeReturns) {
      const poItem = poItems.find(
        (pi) =>
          (retLine.poItemId && pi.id === retLine.poItemId) ||
          (!retLine.poItemId && retLine.productId && pi.productId === retLine.productId)
      );
      if (!poItem) {
        throw new AppSecurityError(
          400,
          'PO_ITEM_NOT_FOUND',
          'Returned item does not belong to this Purchase Order.'
        );
      }

      const maxReturnable = poItem.receivedQuantity - poItem.returnedQuantity;
      if (retLine.quantity > maxReturnable) {
        throw new AppSecurityError(
          400,
          'INVALID_RETURN_QUANTITY',
          `Cannot return ${retLine.quantity} units of '${poItem.productName}'; only ${maxReturnable} received units available to return.`
        );
      }

      await tx
        .update(purchaseOrderItems)
        .set({ returnedQuantity: poItem.returnedQuantity + retLine.quantity })
        .where(eq(purchaseOrderItems.id, poItem.id));

      const lineTotalCents = toCents(poItem.lineTotal);
      const lineCreditCents = Math.round(
        (lineTotalCents * retLine.quantity) / Math.max(1, poItem.orderedQuantity)
      );
      totalCreditCents += lineCreditCents;

      if (poItem.productId !== null) {
        await tx.execute(
          sql`SELECT id FROM products WHERE id = ${poItem.productId} AND organization_id = ${organizationId} FOR UPDATE`
        );
        const [prod] = await tx
          .select()
          .from(products)
          .where(
            and(
              eq(products.id, poItem.productId),
              eq(products.organizationId, organizationId)
            )
          );

        if (prod) {
          const nextStock = prod.stockQuantity - retLine.quantity;
          const nextAvailable = nextStock - (prod.reservedQuantity || 0);
          if (!allowNegativeStock && (nextStock < 0 || nextAvailable < 0)) {
            throw new AppSecurityError(
              400,
              'INSUFFICIENT_STOCK_FOR_RETURN',
              `Insufficient available stock for '${prod.name}' to complete purchase return.`
            );
          }

          if (targetWarehouseId !== null) {
            await tx.execute(
              sql`SELECT id FROM warehouse_stock WHERE organization_id = ${organizationId} AND warehouse_id = ${targetWarehouseId} AND product_id = ${prod.id} FOR UPDATE`
            );
            const whStockRows = await tx
              .select()
              .from(warehouseStock)
              .where(
                and(
                  eq(warehouseStock.organizationId, organizationId),
                  eq(warehouseStock.warehouseId, targetWarehouseId),
                  eq(warehouseStock.productId, prod.id)
                )
              );
            const currentWhQty = whStockRows[0]?.quantity ?? 0;
            const currentWhReserved = whStockRows[0]?.reservedQuantity ?? 0;
            const nextWhQty = currentWhQty - retLine.quantity;
            const nextWhAvailable = nextWhQty - currentWhReserved;
            if (!allowNegativeStock && (nextWhQty < 0 || nextWhAvailable < 0)) {
              throw new AppSecurityError(
                400,
                'INSUFFICIENT_WAREHOUSE_STOCK_FOR_RETURN',
                `Insufficient available stock in target warehouse for '${prod.name}' (on hand: ${currentWhQty}, reserved: ${currentWhReserved}, returning: ${retLine.quantity}).`
              );
            }
            if (whStockRows.length > 0) {
              await tx
                .update(warehouseStock)
                .set({ quantity: nextWhQty, updatedAt: new Date() })
                .where(eq(warehouseStock.id, whStockRows[0].id));
            } else {
              await tx.insert(warehouseStock).values({
                organizationId,
                warehouseId: targetWarehouseId,
                productId: prod.id,
                quantity: nextWhQty,
                reservedQuantity: 0,
              });
            }
          }

          if (!beforeReturnProducts.has(prod.id)) {
            beforeReturnProducts.set(prod.id, prod);
          }

          const [updatedProd] = await tx
            .update(products)
            .set({
              stockQuantity: nextStock,
              updatedAt: new Date(),
            })
            .where(eq(products.id, prod.id))
            .returning();

          if (updatedProd) {
            afterReturnProducts.set(prod.id, updatedProd);
          }

          await tx.insert(inventoryTransactions).values({
            organizationId,
            productId: prod.id,
            warehouseId: targetWarehouseId,
            type: 'out',
            quantity: retLine.quantity,
            unitCost: poItem.unitCost,
            reason: `Purchase Return ${returnNumber}: ${reason}`,
            referenceType: 'purchase_return',
            referenceId: returnNumber,
            referenceNote: `Purchase Return ${returnNumber} on PO ${po.poNumber}`,
            actorEmail,
          });
        }
      }

      returnSummary.push({
        poItemId: poItem.id,
        productId: poItem.productId,
        sku: poItem.sku,
        productName: poItem.productName,
        returnedQuantity: retLine.quantity,
        creditAmount: fromCents(lineCreditCents),
      });
    }

    const [createdReturn] = await tx
      .insert(purchaseReturns)
      .values({
        organizationId,
        purchaseOrderId: po.id,
        supplierId: po.supplierId,
        warehouseId: targetWarehouseId,
        returnNumber,
        reason,
        totalCreditAmount: fromCents(totalCreditCents),
        itemsJson: JSON.stringify(returnSummary),
      })
      .returning();

    const nextPoBalanceCents = Math.max(0, toCents(po.balanceDue) - totalCreditCents);
    const [updatedPo] = await tx
      .update(purchaseOrders)
      .set({
        balanceDue: fromCents(nextPoBalanceCents),
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, po.id))
      .returning();

    const [supplier] = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, po.supplierId), eq(suppliers.organizationId, organizationId)));

    if (supplier) {
      const nextOutCents = Math.max(0, toCents(supplier.outstandingBalance) - totalCreditCents);
      const nextPurchCents = Math.max(0, toCents(supplier.totalPurchased) - totalCreditCents);
      await tx
        .update(suppliers)
        .set({
          outstandingBalance: fromCents(nextOutCents),
          totalPurchased: fromCents(nextPurchCents),
          updatedAt: new Date(),
        })
        .where(eq(suppliers.id, supplier.id));
    }

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'PURCHASE_RETURN_CREATED',
      entityType: 'purchase_return',
      entityId: String(createdReturn.id),
      metadataJson: JSON.stringify({
        returnNumber,
        poNumber: po.poNumber,
        totalCreditAmount: fromCents(totalCreditCents),
        reason,
      }),
    });

    const sortedReturnPids = Array.from(afterReturnProducts.keys()).sort((a, b) => a - b);
    for (const pid of sortedReturnPids) {
      const beforeProd = beforeReturnProducts.get(pid);
      const afterProd = afterReturnProducts.get(pid);
      if (beforeProd && afterProd) {
        await maybeEmitInventoryLowStockEvent({
          organizationId,
          beforeProduct: beforeProd,
          afterProduct: afterProd,
          idempotencySalt: `prn:${createdReturn.id}`,
          movementType: 'purchase_return',
          tx,
        });
      }
    }

    return {
      purchaseReturn: createdReturn,
      purchaseOrder: updatedPo,
    };
  });
}

export async function recordSupplierPaymentWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const supplierId = Number(payload.supplierId);
  if (!supplierId || Number.isNaN(supplierId) || supplierId <= 0) {
    throw new AppSecurityError(400, 'INVALID_SUPPLIER', 'Supplier ID is required.');
  }

  const amountStr = validatePositiveAmount(payload.amount, 'Supplier payment amount', false);
  const amountCents = toCents(amountStr);
  const purchaseOrderId =
    payload.purchaseOrderId !== undefined &&
    payload.purchaseOrderId !== null &&
    payload.purchaseOrderId !== ''
      ? Number(payload.purchaseOrderId)
      : null;

  const method = sanitizeText(payload.method || 'Bank Transfer', 64);
  const referenceNumber = sanitizeText(payload.referenceNumber, 80) || null;
  const notes = sanitizeText(payload.notes, 500) || null;

  return await db.transaction(async (tx) => {
    const supRows = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));

    if (supRows.length === 0) {
      throw new AppSecurityError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found in this organization.');
    }
    const supplier = supRows[0];

    // Prevent duplicate supplier payment reference numbers
    if (referenceNumber) {
      const dupRows = await tx
        .select()
        .from(supplierPayments)
        .where(
          and(
            eq(supplierPayments.organizationId, organizationId),
            eq(supplierPayments.supplierId, supplierId),
            eq(supplierPayments.referenceNumber, referenceNumber)
          )
        );
      if (dupRows.length > 0) {
        throw new AppSecurityError(
          409,
          'DUPLICATE_SUPPLIER_PAYMENT',
          `A supplier payment with reference '${referenceNumber}' has already been recorded.`
        );
      }
    }

    let updatedPo: any = null;
    if (purchaseOrderId !== null) {
      const poRows = await tx
        .select()
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.id, purchaseOrderId),
            eq(purchaseOrders.organizationId, organizationId)
          )
        );
      if (poRows.length === 0 || poRows[0].supplierId !== supplierId) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Purchase order does not belong to this supplier/organization.'
        );
      }
      const po = poRows[0];
      const poBalanceCents = toCents(po.balanceDue);
      if (amountCents > poBalanceCents) {
        throw new AppSecurityError(
          400,
          'PAYMENT_EXCEEDS_PO_BALANCE',
          `Payment (${fromCents(amountCents)}) exceeds PO ${po.poNumber} balance due (${po.balanceDue}).`
        );
      }

      const nextPaidCents = toCents(po.amountPaid) + amountCents;
      const nextBalanceCents = Math.max(0, poBalanceCents - amountCents);
      const [poAfter] = await tx
        .update(purchaseOrders)
        .set({
          amountPaid: fromCents(nextPaidCents),
          balanceDue: fromCents(nextBalanceCents),
          updatedAt: new Date(),
        })
        .where(eq(purchaseOrders.id, po.id))
        .returning();
      updatedPo = poAfter;
    } else {
      const supBalanceCents = toCents(supplier.outstandingBalance);
      if (supBalanceCents > 0 && amountCents > supBalanceCents) {
        throw new AppSecurityError(
          400,
          'PAYMENT_EXCEEDS_SUPPLIER_BALANCE',
          `Payment (${fromCents(amountCents)}) exceeds supplier outstanding balance (${supplier.outstandingBalance}).`
        );
      }
    }

    const paymentNumber = sanitizeText(
      payload.paymentNumber || generatePhase3DocNumber('SPAY'),
      64
    );

    const [createdPayment] = await tx
      .insert(supplierPayments)
      .values({
        organizationId,
        supplierId,
        purchaseOrderId,
        paymentNumber,
        amount: fromCents(amountCents),
        method,
        referenceNumber,
        notes,
      })
      .returning();

    const nextSupplierBalanceCents = Math.max(
      0,
      toCents(supplier.outstandingBalance) - amountCents
    );

    const [updatedSupplier] = await tx
      .update(suppliers)
      .set({
        outstandingBalance: fromCents(nextSupplierBalanceCents),
        updatedAt: new Date(),
      })
      .where(eq(suppliers.id, supplierId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'SUPPLIER_PAYMENT_RECORDED',
      entityType: 'supplier_payment',
      entityId: String(createdPayment.id),
      metadataJson: JSON.stringify({
        paymentNumber,
        supplierName: supplier.name,
        amount: fromCents(amountCents),
        newOutstandingBalance: fromCents(nextSupplierBalanceCents),
      }),
    });

    return {
      payment: createdPayment,
      supplier: updatedSupplier,
      purchaseOrder: updatedPo,
    };
  });
}

// ============================================================================
// MODULE 3: INCOME & EXPENSE MANAGEMENT
// ============================================================================

export async function createIncomeWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const category = sanitizeText(payload.category || 'Operating Revenue', 80);
  const sourceName = sanitizeText(payload.sourceName || payload.vendor || payload.clientName, 140);
  if (sourceName.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_INCOME_SOURCE',
      'Income source or payer name is required (at least 2 characters).'
    );
  }

  const amountStr = validatePositiveAmount(payload.amount, 'Income amount', false);
  const taxAmountStr = validatePositiveAmount(payload.taxAmount ?? 0, 'Income tax amount', true);
  const status = ['paid', 'pending', 'overdue'].includes(payload.status) ? payload.status : 'paid';
  const incomeDate =
    sanitizeText(payload.incomeDate, 32) || new Date().toISOString().slice(0, 10);
  const dueDate = sanitizeText(payload.dueDate, 32) || null;
  const paymentMethod = sanitizeText(payload.paymentMethod || 'Bank Transfer', 64);
  const referenceNumber = sanitizeText(payload.referenceNumber, 80) || null;
  const description = sanitizeText(payload.description, 1000) || null;
  const attachmentUrl = sanitizeText(payload.attachmentUrl, 500) || null;
  const attachmentName = sanitizeText(payload.attachmentName, 160) || null;
  const isRecurring = Boolean(payload.isRecurring);
  const recurringInterval =
    isRecurring && ['monthly', 'quarterly', 'annual'].includes(payload.recurringInterval)
      ? payload.recurringInterval
      : null;

  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;
  const supplierId =
    payload.supplierId !== undefined && payload.supplierId !== null && payload.supplierId !== ''
      ? Number(payload.supplierId)
      : null;

  return await db.transaction(async (tx) => {
    if (customerId !== null) {
      const custRows = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
      if (custRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Customer does not belong to this organization.'
        );
      }
    }

    if (supplierId !== null) {
      const supRows = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));
      if (supRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Supplier does not belong to this organization.'
        );
      }
    }

    if (referenceNumber) {
      const dupRows = await tx
        .select()
        .from(incomes)
        .where(
          and(
            eq(incomes.organizationId, organizationId),
            eq(incomes.referenceNumber, referenceNumber)
          )
        );
      if (dupRows.length > 0) {
        throw new AppSecurityError(
          409,
          'DUPLICATE_INCOME_REFERENCE',
          `An income entry with reference '${referenceNumber}' already exists.`
        );
      }
    }

    const incomeNumber = sanitizeText(
      payload.incomeNumber || generatePhase3DocNumber('INC'),
      64
    );

    const [created] = await tx
      .insert(incomes)
      .values({
        organizationId,
        incomeNumber,
        category,
        sourceName,
        description,
        amount: amountStr,
        taxAmount: taxAmountStr,
        status,
        incomeDate,
        dueDate,
        paymentMethod,
        referenceNumber,
        customerId,
        supplierId,
        attachmentUrl,
        attachmentName,
        isRecurring,
        recurringInterval,
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'INCOME_RECORDED',
      entityType: 'income',
      entityId: String(created.id),
      metadataJson: JSON.stringify({
        incomeNumber,
        category,
        sourceName,
        amount: amountStr,
        status,
      }),
    });

    return created;
  });
}

export async function updateIncomeStatusWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  incomeId: number,
  payload: Record<string, any>
) {
  const status = sanitizeText(payload.status, 32);
  if (!['paid', 'pending', 'overdue'].includes(status)) {
    throw new AppSecurityError(400, 'INVALID_INCOME_STATUS', 'Invalid income status.');
  }

  return await db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(incomes)
      .where(and(eq(incomes.id, incomeId), eq(incomes.organizationId, organizationId)));
    if (existing.length === 0) {
      throw new AppSecurityError(404, 'INCOME_NOT_FOUND', 'Income record not found.');
    }

    const [updated] = await tx
      .update(incomes)
      .set({ status, updatedAt: new Date() })
      .where(eq(incomes.id, incomeId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'INCOME_STATUS_UPDATED',
      entityType: 'income',
      entityId: String(incomeId),
      metadataJson: JSON.stringify({ incomeNumber: updated.incomeNumber, status }),
    });

    return updated;
  });
}

export async function createExpenseWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  payload: Record<string, any>
) {
  const category = sanitizeText(payload.category || 'Operations & Cloud', 80);
  const vendor = sanitizeText(payload.vendor, 140);
  if (vendor.length < 2) {
    throw new AppSecurityError(
      400,
      'INVALID_EXPENSE_VENDOR',
      'Expense vendor or payee name is required (at least 2 characters).'
    );
  }

  const amountStr = validatePositiveAmount(payload.amount, 'Expense amount', false);
  const taxAmountStr = validatePositiveAmount(payload.taxAmount ?? 0, 'Expense tax amount', true);
  const status = ['pending', 'approved', 'paid', 'overdue', 'rejected', 'reimbursed'].includes(
    payload.status
  )
    ? payload.status
    : 'pending';

  const expenseDate =
    sanitizeText(payload.expenseDate, 32) || new Date().toISOString().slice(0, 10);
  const dueDate = sanitizeText(payload.dueDate, 32) || null;
  const paymentMethod = sanitizeText(payload.paymentMethod || 'Bank Transfer', 64);
  const referenceNumber = sanitizeText(payload.referenceNumber, 80) || null;
  const description = sanitizeText(payload.description, 1000) || null;
  const receiptUrl = sanitizeText(payload.receiptUrl, 500) || null;
  const receiptName = sanitizeText(payload.receiptName, 160) || null;
  const isRecurring = Boolean(payload.isRecurring);
  const recurringInterval =
    isRecurring && ['monthly', 'quarterly', 'annual'].includes(payload.recurringInterval)
      ? payload.recurringInterval
      : null;

  const supplierId =
    payload.supplierId !== undefined && payload.supplierId !== null && payload.supplierId !== ''
      ? Number(payload.supplierId)
      : null;
  const customerId =
    payload.customerId !== undefined && payload.customerId !== null && payload.customerId !== ''
      ? Number(payload.customerId)
      : null;

  return await db.transaction(async (tx) => {
    if (supplierId !== null) {
      const supRows = await tx
        .select()
        .from(suppliers)
        .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)));
      if (supRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Supplier does not belong to this organization.'
        );
      }
    }

    if (customerId !== null) {
      const custRows = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)));
      if (custRows.length === 0) {
        throw new AppSecurityError(
          403,
          'CROSS_TENANT_REFERENCE',
          'Customer does not belong to this organization.'
        );
      }
    }

    if (referenceNumber) {
      const dupRows = await tx
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.organizationId, organizationId),
            eq(expenses.referenceNumber, referenceNumber)
          )
        );
      if (dupRows.length > 0) {
        throw new AppSecurityError(
          409,
          'DUPLICATE_EXPENSE_REFERENCE',
          `An expense with reference '${referenceNumber}' has already been recorded.`
        );
      }
    }

    const isPreApproved = ['approved', 'paid', 'reimbursed'].includes(status);

    const [created] = await tx
      .insert(expenses)
      .values({
        organizationId,
        category,
        vendor,
        description,
        amount: amountStr,
        taxAmount: taxAmountStr,
        status,
        expenseDate,
        dueDate,
        paymentMethod,
        referenceNumber,
        supplierId,
        customerId,
        receiptUrl,
        receiptName,
        isRecurring,
        recurringInterval,
        approvedByEmail: isPreApproved ? actorEmail : null,
        approvedAt: isPreApproved ? new Date() : null,
      })
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: 'EXPENSE_CREATED',
      entityType: 'expense',
      entityId: String(created.id),
      metadataJson: JSON.stringify({
        category,
        vendor,
        amount: amountStr,
        taxAmount: taxAmountStr,
        status,
      }),
    });

    return created;
  });
}

export async function updateExpenseApprovalWorkflow(
  organizationId: number,
  actorUserId: number,
  actorEmail: string,
  actorRole: string,
  expenseId: number,
  payload: Record<string, any>
) {
  const status = sanitizeText(payload.status, 32);
  if (!['pending', 'approved', 'paid', 'overdue', 'rejected', 'reimbursed'].includes(status)) {
    throw new AppSecurityError(400, 'INVALID_EXPENSE_STATUS', 'Invalid expense status.');
  }

  // Only owner, admin, or manager can approve, pay, reimburse, or reject expenses
  if (
    ['approved', 'paid', 'reimbursed', 'rejected'].includes(status) &&
    !['owner', 'admin', 'manager'].includes(actorRole)
  ) {
    throw new AppSecurityError(
      403,
      'EXPENSE_APPROVAL_FORBIDDEN',
      'Only Workspace Owners, Admins, or Managers can approve, reject, or settle expenses.'
    );
  }

  return await db.transaction(async (tx) => {
    const existingRows = await tx
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, expenseId), eq(expenses.organizationId, organizationId)));

    if (existingRows.length === 0) {
      throw new AppSecurityError(404, 'EXPENSE_NOT_FOUND', 'Expense not found in this organization.');
    }

    const isApprovalAction = ['approved', 'paid', 'reimbursed'].includes(status);

    const [updated] = await tx
      .update(expenses)
      .set({
        status,
        ...(isApprovalAction
          ? { approvedByEmail: actorEmail, approvedAt: new Date() }
          : {}),
      })
      .where(eq(expenses.id, expenseId))
      .returning();

    await tx.insert(auditLogs).values({
      organizationId,
      actorUserId,
      actorEmail,
      action: `EXPENSE_${status.toUpperCase()}`,
      entityType: 'expense',
      entityId: String(expenseId),
      metadataJson: JSON.stringify({
        vendor: updated.vendor,
        amount: updated.amount,
        status,
        approvedByEmail: updated.approvedByEmail,
      }),
    });

    return updated;
  });
}

// ============================================================================
// MODULE 4: REAL DATABASE-BACKED FINANCIAL REPORTING ENGINE
// ============================================================================

function isWithinDateRange(
  dateVal: Date | string | null | undefined,
  startDate?: string,
  endDate?: string
): boolean {
  if (!startDate && !endDate) return true;
  if (!dateVal) return true;

  const iso =
    dateVal instanceof Date
      ? dateVal.toISOString().slice(0, 10)
      : String(dateVal).slice(0, 10);

  if (startDate && iso < startDate) return false;
  if (endDate && iso > endDate) return false;
  return true;
}

export async function getFinancialReportsWorkflow(
  organizationId: number,
  filters: { startDate?: string; endDate?: string } = {}
) {
  const startDate = filters.startDate ? sanitizeText(filters.startDate, 10) : undefined;
  const endDate = filters.endDate ? sanitizeText(filters.endDate, 10) : undefined;

  const [
    orgRows,
    allProducts,
    allInventoryTx,
    allOrders,
    allOrderItems,
    allQuotations,
    allInvoices,
    allPayments,
    allSuppliers,
    allPurchaseOrders,
    allGrns,
    allPurchaseReturns,
    allSupplierPayments,
    allIncomes,
    allExpenses,
  ] = await Promise.all([
    db.select().from(organizations).where(eq(organizations.id, organizationId)),
    db.select().from(products).where(eq(products.organizationId, organizationId)),
    db
      .select()
      .from(inventoryTransactions)
      .where(eq(inventoryTransactions.organizationId, organizationId)),
    db.select().from(orders).where(eq(orders.organizationId, organizationId)),
    db.select().from(orderItems).where(eq(orderItems.organizationId, organizationId)),
    db.select().from(quotations).where(eq(quotations.organizationId, organizationId)),
    db.select().from(invoices).where(eq(invoices.organizationId, organizationId)),
    db.select().from(payments).where(eq(payments.organizationId, organizationId)),
    db.select().from(suppliers).where(eq(suppliers.organizationId, organizationId)),
    db.select().from(purchaseOrders).where(eq(purchaseOrders.organizationId, organizationId)),
    db.select().from(goodsReceipts).where(eq(goodsReceipts.organizationId, organizationId)),
    db.select().from(purchaseReturns).where(eq(purchaseReturns.organizationId, organizationId)),
    db
      .select()
      .from(supplierPayments)
      .where(eq(supplierPayments.organizationId, organizationId)),
    db.select().from(incomes).where(eq(incomes.organizationId, organizationId)),
    db.select().from(expenses).where(eq(expenses.organizationId, organizationId)),
  ]);

  const org = orgRows[0] || null;
  const productMap = new Map(allProducts.map((p) => [p.id, p]));

  // Filter records by date range
  const invoicesInRange = allInvoices.filter((i) =>
    isWithinDateRange(i.createdAt, startDate, endDate)
  );
  const paymentsInRange = allPayments.filter((p) =>
    isWithinDateRange(p.paidAt, startDate, endDate)
  );
  const ordersInRange = allOrders.filter((o) =>
    isWithinDateRange(o.createdAt, startDate, endDate)
  );
  const quotationsInRange = allQuotations.filter((q) =>
    isWithinDateRange(q.createdAt, startDate, endDate)
  );
  const posInRange = allPurchaseOrders.filter((po) =>
    isWithinDateRange(po.createdAt, startDate, endDate)
  );
  const grnsInRange = allGrns.filter((g) =>
    isWithinDateRange(g.receivedAt, startDate, endDate)
  );
  const returnsInRange = allPurchaseReturns.filter((r) =>
    isWithinDateRange(r.createdAt, startDate, endDate)
  );
  const supPaymentsInRange = allSupplierPayments.filter((sp) =>
    isWithinDateRange(sp.paidAt, startDate, endDate)
  );
  const incomesInRange = allIncomes.filter((inc) =>
    isWithinDateRange(inc.incomeDate || inc.createdAt, startDate, endDate)
  );
  const expensesInRange = allExpenses.filter((exp) =>
    isWithinDateRange(exp.expenseDate || exp.incurredAt, startDate, endDate)
  );

  // 1. PROFIT & LOSS (P&L) STATEMENT (Integer-cents accurate)
  const activeInvoices = invoicesInRange.filter((i) => i.status !== 'cancelled');
  const invoicedSubtotalCents = activeInvoices.reduce(
    (sum, i) => sum + toCents(i.subtotalAmount) - toCents(i.discountAmount),
    0
  );
  const invoicedTaxCents = activeInvoices.reduce((sum, i) => sum + toCents(i.taxAmount), 0);
  const invoicedGrossTotalCents = activeInvoices.reduce(
    (sum, i) => sum + toCents(i.totalAmount),
    0
  );

  const directIncomeGrossCents = incomesInRange.reduce((sum, inc) => sum + toCents(inc.amount), 0);
  const directIncomeTaxCents = incomesInRange.reduce(
    (sum, inc) => sum + toCents(inc.taxAmount),
    0
  );
  const directIncomeNetCents = Math.max(0, directIncomeGrossCents - directIncomeTaxCents);

  const totalOperatingRevenueCents = invoicedSubtotalCents + directIncomeNetCents;

  // COGS from fulfilled/confirmed orders in range (using product purchasePrice)
  const activeOrderIdsInRange = new Set(
    ordersInRange
      .filter((o) => ['confirmed', 'processing', 'completed'].includes(o.status))
      .map((o) => o.id)
  );
  let cogsCents = 0;
  for (const oi of allOrderItems) {
    if (activeOrderIdsInRange.has(oi.orderId) && oi.productId !== null) {
      const prod = productMap.get(oi.productId);
      const unitCostCents = toCents(prod?.purchasePrice || 0);
      cogsCents += oi.quantity * unitCostCents;
    }
  }

  const grossProfitCents = totalOperatingRevenueCents - cogsCents;
  const grossMarginPercent =
    totalOperatingRevenueCents > 0
      ? Number(((grossProfitCents / totalOperatingRevenueCents) * 100).toFixed(2))
      : 0;

  // Recognized Operating Expenses (approved, paid, reimbursed — excluding rejected)
  const recognizedExpenses = expensesInRange.filter((e) =>
    ['approved', 'paid', 'reimbursed'].includes(e.status)
  );
  const pendingExpenses = expensesInRange.filter((e) =>
    ['pending', 'overdue'].includes(e.status)
  );

  const operatingExpensesNetCents = recognizedExpenses.reduce(
    (sum, e) => sum + Math.max(0, toCents(e.amount) - toCents(e.taxAmount)),
    0
  );
  const operatingExpensesGrossCents = recognizedExpenses.reduce(
    (sum, e) => sum + toCents(e.amount),
    0
  );

  const netProfitCents = grossProfitCents - operatingExpensesNetCents;
  const netMarginPercent =
    totalOperatingRevenueCents > 0
      ? Number(((netProfitCents / totalOperatingRevenueCents) * 100).toFixed(2))
      : 0;

  // 2. CASH FLOW STATEMENT (Strictly real cash collected vs real cash paid out)
  // NEVER treats unpaid invoices as received cash!
  const customerPaymentsCollectedCents = paymentsInRange.reduce(
    (sum, p) => sum + toCents(p.amount),
    0
  );
  const paidDirectIncomesCents = incomesInRange
    .filter((inc) => inc.status === 'paid')
    .reduce((sum, inc) => sum + toCents(inc.amount), 0);

  const totalCashInflowCents = customerPaymentsCollectedCents + paidDirectIncomesCents;

  const supplierPaymentsDisbursedCents = supPaymentsInRange.reduce(
    (sum, sp) => sum + toCents(sp.amount),
    0
  );
  const paidExpensesOutflowCents = expensesInRange
    .filter((e) => ['paid', 'reimbursed', 'approved'].includes(e.status))
    .reduce((sum, e) => sum + toCents(e.amount), 0);

  const totalCashOutflowCents = supplierPaymentsDisbursedCents + paidExpensesOutflowCents;
  const netCashFlowCents = totalCashInflowCents - totalCashOutflowCents;

  // 3. ACCOUNTS RECEIVABLE (Outstanding Customer Invoices)
  const outstandingInvoices = allInvoices
    .filter((i) => i.status !== 'cancelled' && toCents(i.balanceDue) > 0)
    .map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      clientName: i.clientName,
      status: i.status,
      dueDate: i.dueDate,
      totalAmount: i.totalAmount,
      amountPaid: i.amountPaid,
      balanceDue: i.balanceDue,
    }));
  const totalAccountsReceivableCents = outstandingInvoices.reduce(
    (sum, i) => sum + toCents(i.balanceDue),
    0
  );

  // 4. ACCOUNTS PAYABLE (Outstanding Supplier Balances & Unpaid POs)
  const suppliersWithBalance = allSuppliers
    .filter((s) => toCents(s.outstandingBalance) > 0)
    .map((s) => ({
      id: s.id,
      supplierCode: s.supplierCode,
      name: s.name,
      company: s.company,
      outstandingBalance: s.outstandingBalance,
      totalPurchased: s.totalPurchased,
    }));
  const totalAccountsPayableCents = suppliersWithBalance.reduce(
    (sum, s) => sum + toCents(s.outstandingBalance),
    0
  );

  const unpaidPurchaseOrders = allPurchaseOrders
    .filter((po) => po.status !== 'cancelled' && toCents(po.balanceDue) > 0)
    .map((po) => ({
      id: po.id,
      poNumber: po.poNumber,
      supplierName: po.supplierName,
      status: po.status,
      totalAmount: po.totalAmount,
      amountPaid: po.amountPaid,
      balanceDue: po.balanceDue,
    }));

  // 5. TAX / GST SUMMARY
  const outputInvoiceTaxCents = activeInvoices.reduce(
    (sum, i) => sum + toCents(i.taxAmount),
    0
  );
  const outputIncomeTaxCents = directIncomeTaxCents;
  const totalOutputTaxCents = outputInvoiceTaxCents + outputIncomeTaxCents;

  const activePosInRange = posInRange.filter((po) => po.status !== 'cancelled');
  const inputPurchaseTaxCents = activePosInRange.reduce(
    (sum, po) => sum + toCents(po.taxAmount),
    0
  );
  const inputExpenseTaxCents = recognizedExpenses.reduce(
    (sum, e) => sum + toCents(e.taxAmount),
    0
  );
  const totalInputTaxCents = inputPurchaseTaxCents + inputExpenseTaxCents;
  const netTaxPayableCents = totalOutputTaxCents - totalInputTaxCents;

  // 6. INVENTORY VALUATION REPORT (Weighted Average Cost)
  const activeCatalog = allProducts.filter((p) => !p.isArchived);
  let totalInventoryCostCents = 0;
  let totalInventoryRetailCents = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  const inventoryValuationItems = activeCatalog.map((p) => {
    const onHand = p.stockQuantity;
    const reserved = p.reservedQuantity || 0;
    const available = onHand - reserved;
    const unitCostCents = toCents(p.purchasePrice);
    const retailPriceCents = toCents(p.unitPrice);
    const totalCostCents = Math.max(0, onHand) * unitCostCents;
    const totalRetailCents = Math.max(0, onHand) * retailPriceCents;

    totalInventoryCostCents += totalCostCents;
    totalInventoryRetailCents += totalRetailCents;
    if (available <= 0) outOfStockCount++;
    else if (available <= p.reorderLevel) lowStockCount++;

    return {
      id: p.id,
      sku: p.sku,
      barcode: p.barcode,
      name: p.name,
      category: p.category,
      stockQuantity: onHand,
      reservedQuantity: reserved,
      availableQuantity: available,
      reorderLevel: p.reorderLevel,
      unitCost: fromCents(unitCostCents),
      sellingPrice: fromCents(retailPriceCents),
      valuationCost: fromCents(totalCostCents),
      retailValue: fromCents(totalRetailCents),
      estimatedMargin: fromCents(totalRetailCents - totalCostCents),
    };
  });

  // 7. TOP-SELLING PRODUCTS
  const productSalesAgg = new Map<
    string,
    {
      productId: number | null;
      sku: string;
      productName: string;
      unitsSold: number;
      revenueCents: number;
      cogsCents: number;
    }
  >();

  for (const oi of allOrderItems) {
    if (!activeOrderIdsInRange.has(oi.orderId)) continue;
    const key = oi.productId ? `prod-${oi.productId}` : `name-${oi.productName}`;
    const prod = oi.productId ? productMap.get(oi.productId) : undefined;
    const existing = productSalesAgg.get(key) || {
      productId: oi.productId,
      sku: oi.sku || prod?.sku || 'CUSTOM',
      productName: prod?.name || oi.productName,
      unitsSold: 0,
      revenueCents: 0,
      cogsCents: 0,
    };

    existing.unitsSold += oi.quantity;
    existing.revenueCents += toCents(oi.lineTotal);
    existing.cogsCents += oi.quantity * toCents(prod?.purchasePrice || 0);
    productSalesAgg.set(key, existing);
  }

  const topSellingProducts = Array.from(productSalesAgg.values())
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 10)
    .map((item) => ({
      productId: item.productId,
      sku: item.sku,
      productName: item.productName,
      unitsSold: item.unitsSold,
      revenue: fromCents(item.revenueCents),
      cogs: fromCents(item.cogsCents),
      grossProfit: fromCents(item.revenueCents - item.cogsCents),
    }));

  // 8. EXPENSE CATEGORY BREAKDOWN
  const expenseByCategoryMap = new Map<
    string,
    { category: string; count: number; amountCents: number; taxCents: number }
  >();
  let allExpensesTotalCents = 0;

  for (const exp of expensesInRange.filter((e) => e.status !== 'rejected')) {
    const cat = exp.category || 'Uncategorized';
    const amtCents = toCents(exp.amount);
    const taxCents = toCents(exp.taxAmount);
    allExpensesTotalCents += amtCents;

    const current = expenseByCategoryMap.get(cat) || {
      category: cat,
      count: 0,
      amountCents: 0,
      taxCents: 0,
    };
    current.count += 1;
    current.amountCents += amtCents;
    current.taxCents += taxCents;
    expenseByCategoryMap.set(cat, current);
  }

  const expenseCategoryBreakdown = Array.from(expenseByCategoryMap.values())
    .sort((a, b) => b.amountCents - a.amountCents)
    .map((c) => ({
      category: c.category,
      count: c.count,
      amount: fromCents(c.amountCents),
      taxAmount: fromCents(c.taxCents),
      sharePercent:
        allExpensesTotalCents > 0
          ? Number(((c.amountCents / allExpensesTotalCents) * 100).toFixed(1))
          : 0,
    }));

  // 9. SALES & PURCHASE SUMMARY
  const salesPurchaseSummary = {
    salesOrdersCount: ordersInRange.filter((o) => o.status !== 'cancelled').length,
    salesOrdersTotal: fromCents(
      ordersInRange
        .filter((o) => o.status !== 'cancelled')
        .reduce((s, o) => s + toCents(o.totalAmount), 0)
    ),
    quotationsCount: quotationsInRange.length,
    quotationsTotal: fromCents(
      quotationsInRange.reduce((s, q) => s + toCents(q.totalAmount), 0)
    ),
    invoicesCount: activeInvoices.length,
    invoicesTotal: fromCents(invoicedGrossTotalCents),
    purchaseOrdersCount: activePosInRange.length,
    purchaseOrdersTotal: fromCents(
      activePosInRange.reduce((s, po) => s + toCents(po.totalAmount), 0)
    ),
    goodsReceiptsCount: grnsInRange.length,
    purchaseReturnsCount: returnsInRange.length,
    purchaseReturnsTotalCredit: fromCents(
      returnsInRange.reduce((s, r) => s + toCents(r.totalCreditAmount), 0)
    ),
  };

  return {
    filters: { startDate: startDate || null, endDate: endDate || null },
    costingMethod: org?.costingMethod || 'WEIGHTED_AVERAGE',
    currency: org?.currency || 'USD',
    profitAndLoss: {
      invoicedRevenueNet: fromCents(invoicedSubtotalCents),
      directIncomeNet: fromCents(directIncomeNetCents),
      totalOperatingRevenue: fromCents(totalOperatingRevenueCents),
      costOfGoodsSold: fromCents(cogsCents),
      grossProfit: fromCents(grossProfitCents),
      grossMarginPercent,
      operatingExpensesNet: fromCents(operatingExpensesNetCents),
      operatingExpensesGross: fromCents(operatingExpensesGrossCents),
      pendingExpensesAmount: fromCents(
        pendingExpenses.reduce((s, e) => s + toCents(e.amount), 0)
      ),
      netProfit: fromCents(netProfitCents),
      netMarginPercent,
    },
    cashFlow: {
      customerPaymentsCollected: fromCents(customerPaymentsCollectedCents),
      paidDirectIncomes: fromCents(paidDirectIncomesCents),
      totalCashInflow: fromCents(totalCashInflowCents),
      supplierPaymentsDisbursed: fromCents(supplierPaymentsDisbursedCents),
      paidOperatingExpenses: fromCents(paidExpensesOutflowCents),
      totalCashOutflow: fromCents(totalCashOutflowCents),
      netCashFlow: fromCents(netCashFlowCents),
      uncollectedInvoiceReceivables: fromCents(totalAccountsReceivableCents),
    },
    incomeVsExpense: {
      totalIncomeRecognized: fromCents(invoicedGrossTotalCents + directIncomeGrossCents),
      totalCashIncomeCollected: fromCents(totalCashInflowCents),
      totalExpensesRecognized: fromCents(operatingExpensesGrossCents),
      totalPurchasesBilled: fromCents(
        activePosInRange.reduce((s, po) => s + toCents(po.totalAmount), 0)
      ),
      netOperatingSurplus: fromCents(
        invoicedGrossTotalCents + directIncomeGrossCents - operatingExpensesGrossCents
      ),
    },
    salesPurchaseSummary,
    accountsReceivable: {
      totalReceivable: fromCents(totalAccountsReceivableCents),
      invoiceCount: outstandingInvoices.length,
      invoices: outstandingInvoices,
    },
    accountsPayable: {
      totalPayable: fromCents(totalAccountsPayableCents),
      supplierCount: suppliersWithBalance.length,
      suppliers: suppliersWithBalance,
      unpaidPurchaseOrders,
    },
    taxSummary: {
      outputInvoiceTax: fromCents(outputInvoiceTaxCents),
      outputIncomeTax: fromCents(outputIncomeTaxCents),
      totalOutputTax: fromCents(totalOutputTaxCents),
      inputPurchaseTax: fromCents(inputPurchaseTaxCents),
      inputExpenseTax: fromCents(inputExpenseTaxCents),
      totalInputTax: fromCents(totalInputTaxCents),
      netTaxPayable: fromCents(netTaxPayableCents),
    },
    inventoryValuation: {
      costingMethod: org?.costingMethod || 'WEIGHTED_AVERAGE',
      totalSkus: activeCatalog.length,
      lowStockCount,
      outOfStockCount,
      totalValuationCost: fromCents(totalInventoryCostCents),
      totalRetailValue: fromCents(totalInventoryRetailCents),
      estimatedGrossMargin: fromCents(totalInventoryRetailCents - totalInventoryCostCents),
      items: inventoryValuationItems,
    },
    topSellingProducts,
    expenseCategoryBreakdown,
    recentInventoryMovementsCount: allInventoryTx.length,
  };
}
