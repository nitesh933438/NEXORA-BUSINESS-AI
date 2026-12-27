import type {
  inventoryTransactions,
  invoiceItems,
  invoices,
  orderItems,
  orders,
  products,
} from './schema.ts';
import type {
  BiCostBasisSummary,
  OverallCostBasis,
  ProductCostBasis,
} from '../lib/biAnalytics.ts';

export type InventoryTxRow = typeof inventoryTransactions.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type InvoiceItemRow = typeof invoiceItems.$inferSelect;
export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;
export type ProductRow = typeof products.$inferSelect;

export type LineCostBasis = 'historical_snapshot' | 'estimated_current_purchase_price' | 'unavailable';

export interface ResolvedLineCost {
  unitCostCents: number | null;
  basis: LineCostBasis;
}

export interface CanonicalSalesLine {
  productId: number | null;
  sku: string;
  productName: string;
  category: string;
  quantity: number;
  lineTotalCents: number;
  timestampMs: number | null;
  invoiceId?: number;
  orderId?: number | null;
  currentStock: number | null;
}

export interface ProductCogsRollup {
  key: string;
  productId: number | null;
  sku: string;
  productName: string;
  category: string;
  unitsSold: number;
  revenueCents: number;
  knownCogsCents: number;
  cogsCents: number | null;
  grossProfitCents: number | null;
  marginPercent: number | null;
  historicalUnits: number;
  estimatedUnits: number;
  unavailableUnits: number;
  costBasis: ProductCostBasis;
  currentStock: number | null;
}

export interface PeriodSalesCogsAggregation {
  resolvedLines: Array<
    CanonicalSalesLine & {
      unitCostCents: number | null;
      lineCogsCents: number | null;
      lineBasis: LineCostBasis;
    }
  >;
  productRollups: Map<string, ProductCogsRollup>;
  totalProductRevenueCents: number;
  totalKnownCogsCents: number;
  totalCogsCents: number | null;
  totalProductGrossProfitCents: number | null;
  productGrossMarginPercent: number | null;
  summary: BiCostBasisSummary;
}

export function cogsToCents(val: unknown): number {
  if (val === null || val === undefined || val === '') return 0;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function cogsCentsToNumber(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function parseTsMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isNaN(t) ? null : t;
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return Date.UTC(y, m - 1, d, 12, 0, 0, 0);
  }
  const t = Date.parse(str);
  return Number.isNaN(t) ? null : t;
}

export type SalesSnapshotIndex = Map<string, { totalCostCents: number; totalQty: number }>;

/**
 * Indexes immutable transaction-time unitCost snapshots recorded on outgoing
 * inventory_transactions rows linked to sales orders (`sales_order`) or invoices (`invoice`).
 * Rows with missing/non-positive unitCost or non-outgoing movements are ignored.
 */
export function buildSalesCostSnapshotIndex(
  inventoryTxRows: ReadonlyArray<InventoryTxRow>
): SalesSnapshotIndex {
  const index: SalesSnapshotIndex = new Map();
  for (const tx of inventoryTxRows) {
    if (tx.type !== 'out' || !tx.referenceType || !tx.referenceId || tx.quantity <= 0) {
      continue;
    }
    if (tx.referenceType !== 'sales_order' && tx.referenceType !== 'invoice') {
      continue;
    }
    const unitCostCents = cogsToCents(tx.unitCost);
    if (unitCostCents <= 0) {
      continue;
    }
    const key = `${tx.referenceType}:${String(tx.referenceId)}:${tx.productId}`;
    const existing = index.get(key) || { totalCostCents: 0, totalQty: 0 };
    existing.totalCostCents += tx.quantity * unitCostCents;
    existing.totalQty += tx.quantity;
    index.set(key, existing);
  }
  return index;
}

function lookupSnapshotUnitCost(
  index: SalesSnapshotIndex,
  referenceType: 'sales_order' | 'invoice',
  referenceId: number,
  productId: number
): number | null {
  const acc = index.get(`${referenceType}:${String(referenceId)}:${productId}`);
  if (!acc || acc.totalQty <= 0) return null;
  return Math.round(acc.totalCostCents / acc.totalQty);
}

/**
 * Shared cost-source resolution hierarchy for a single sold line item:
 * 1. `historical_snapshot`: Outgoing `inventory_transactions` snapshot linked directly to the invoice or its backing sales_order.
 * 2. `estimated_current_purchase_price`: Fallback to `products.purchasePrice` (> 0) when no transaction snapshot exists.
 * 3. `unavailable`: Neither exists — never fabricates zero cost.
 */
export function resolveSaleLineUnitCostCents(
  snapshotIndex: SalesSnapshotIndex,
  productMap: ReadonlyMap<number, ProductRow>,
  params: {
    productId: number | null;
    invoiceId?: number | null;
    orderId?: number | null;
  }
): ResolvedLineCost {
  const { productId, invoiceId, orderId } = params;
  if (productId !== null) {
    if (invoiceId !== undefined && invoiceId !== null) {
      const invSnapshot = lookupSnapshotUnitCost(snapshotIndex, 'invoice', invoiceId, productId);
      if (invSnapshot !== null && invSnapshot > 0) {
        return { unitCostCents: invSnapshot, basis: 'historical_snapshot' };
      }
    }
    if (orderId !== undefined && orderId !== null) {
      const ordSnapshot = lookupSnapshotUnitCost(snapshotIndex, 'sales_order', orderId, productId);
      if (ordSnapshot !== null && ordSnapshot > 0) {
        return { unitCostCents: ordSnapshot, basis: 'historical_snapshot' };
      }
    }
    const prod = productMap.get(productId);
    const currentPurchaseCents = prod ? cogsToCents(prod.purchasePrice) : 0;
    if (currentPurchaseCents > 0) {
      return {
        unitCostCents: currentPurchaseCents,
        basis: 'estimated_current_purchase_price',
      };
    }
  }
  return { unitCostCents: null, basis: 'unavailable' };
}

export function resolveOverallCostBasisFromCounts(counts: {
  totalSoldUnits: number;
  historicalUnits: number;
  estimatedUnits: number;
  unavailableUnits: number;
}): OverallCostBasis {
  if (counts.totalSoldUnits <= 0) {
    return 'not_applicable';
  }
  if (counts.unavailableUnits > 0) {
    return 'unavailable';
  }
  if (counts.historicalUnits > 0 && counts.estimatedUnits === 0) {
    return 'historical_snapshot';
  }
  if (counts.estimatedUnits > 0 && counts.historicalUnits === 0) {
    return 'estimated_current_purchase_price';
  }
  if (counts.historicalUnits > 0 && counts.estimatedUnits > 0) {
    return 'mixed';
  }
  return 'unavailable';
}

export function buildCostBasisDisclosure(params: {
  costBasis: OverallCostBasis;
  hasEstimatedCosts: boolean;
  hasUnavailableCosts: boolean;
}): string {
  if (params.costBasis === 'not_applicable') {
    return 'No product units were sold in the selected date range.';
  }
  const parts: string[] = [
    'COGS uses immutable inventory_transactions (sales_order/invoice out) snapshots when recorded for the transaction.',
  ];
  if (params.hasEstimatedCosts) {
    parts.push(
      'Transactions without an outgoing inventory snapshot fall back to current products.purchasePrice and are labeled estimated_current_purchase_price or mixed.'
    );
  }
  if (params.hasUnavailableCosts) {
    parts.push(
      'Sold items lacking both a transaction snapshot and current purchasePrice report unavailable COGS/gross profit/margin rather than fabricating zero cost.'
    );
  }
  return parts.join(' ');
}

/**
 * Canonical period sales line extractor shared across Phase 4A and Phase 4B BI workflows.
 * - Excludes cancelled and draft invoices as well as cancelled and draft orders.
 * - Prevents double-counting order-backed invoices.
 * - Supports both normal invoices (with `invoice_items`) and order-backed invoices created
 *   without copied `invoice_items` (falling back to the linked order's `order_items` at invoice date).
 * - Optionally includes active uninvoiced sales orders in range.
 */
export function collectCanonicalPeriodSalesLines(params: {
  allInvoices: ReadonlyArray<InvoiceRow>;
  allInvoiceItems: ReadonlyArray<InvoiceItemRow>;
  allOrders: ReadonlyArray<OrderRow>;
  allOrderItems: ReadonlyArray<OrderItemRow>;
  productMap: ReadonlyMap<number, ProductRow>;
  range: { startMs: number; endMs: number };
  includeUninvoicedOrders?: boolean;
}): CanonicalSalesLine[] {
  const {
    allInvoices,
    allInvoiceItems,
    allOrders,
    allOrderItems,
    productMap,
    range,
    includeUninvoicedOrders = true,
  } = params;

  const invoicedOrderIds = new Set<number>();
  const validInvoicesInRange: InvoiceRow[] = [];

  for (const inv of allInvoices) {
    if (inv.status === 'cancelled' || inv.status === 'draft') continue;
    if (inv.orderId !== null) {
      invoicedOrderIds.add(inv.orderId);
    }
    const ts = parseTsMs(inv.createdAt);
    if (ts !== null && ts >= range.startMs && ts <= range.endMs) {
      validInvoicesInRange.push(inv);
    }
  }

  const invoiceItemsByInvoiceId = new Map<number, InvoiceItemRow[]>();
  for (const ii of allInvoiceItems) {
    const arr = invoiceItemsByInvoiceId.get(ii.invoiceId) || [];
    arr.push(ii);
    invoiceItemsByInvoiceId.set(ii.invoiceId, arr);
  }

  const orderItemsByOrderId = new Map<number, OrderItemRow[]>();
  for (const oi of allOrderItems) {
    const arr = orderItemsByOrderId.get(oi.orderId) || [];
    arr.push(oi);
    orderItemsByOrderId.set(oi.orderId, arr);
  }

  const lines: CanonicalSalesLine[] = [];

  // 1. Invoiced sales in range
  for (const inv of validInvoicesInRange) {
    const invTs = parseTsMs(inv.createdAt);
    const iiList = invoiceItemsByInvoiceId.get(inv.id) || [];

    if (iiList.length > 0) {
      for (const ii of iiList) {
        const prod = ii.productId !== null ? productMap.get(ii.productId) : undefined;
        lines.push({
          productId: ii.productId,
          sku: ii.sku || prod?.sku || 'CUSTOM',
          productName: prod?.name || ii.description,
          category: prod?.category || 'General',
          quantity: Math.max(0, ii.quantity),
          lineTotalCents: cogsToCents(ii.lineTotal),
          timestampMs: invTs,
          invoiceId: inv.id,
          orderId: inv.orderId,
          currentStock: prod ? prod.stockQuantity - (prod.reservedQuantity || 0) : null,
        });
      }
    } else if (inv.orderId !== null) {
      // Order-backed invoice without copied invoice_items (preserves order attribution at invoice timestamp)
      const ordItems = orderItemsByOrderId.get(inv.orderId) || [];
      for (const oi of ordItems) {
        const prod = oi.productId !== null ? productMap.get(oi.productId) : undefined;
        lines.push({
          productId: oi.productId,
          sku: oi.sku || prod?.sku || 'CUSTOM',
          productName: prod?.name || oi.productName,
          category: prod?.category || 'General',
          quantity: Math.max(0, oi.quantity),
          lineTotalCents: cogsToCents(oi.lineTotal),
          timestampMs: invTs,
          invoiceId: inv.id,
          orderId: inv.orderId,
          currentStock: prod ? prod.stockQuantity - (prod.reservedQuantity || 0) : null,
        });
      }
    }
  }

  // 2. Uninvoiced active sales orders in range
  if (includeUninvoicedOrders) {
    for (const ord of allOrders) {
      if (!['confirmed', 'processing', 'completed', 'fulfilled'].includes(ord.status)) continue;
      if (invoicedOrderIds.has(ord.id)) continue;
      const ordTs = parseTsMs(ord.createdAt);
      if (ordTs === null || ordTs < range.startMs || ordTs > range.endMs) continue;

      const ordItems = orderItemsByOrderId.get(ord.id) || [];
      for (const oi of ordItems) {
        const prod = oi.productId !== null ? productMap.get(oi.productId) : undefined;
        lines.push({
          productId: oi.productId,
          sku: oi.sku || prod?.sku || 'CUSTOM',
          productName: prod?.name || oi.productName,
          category: prod?.category || 'General',
          quantity: Math.max(0, oi.quantity),
          lineTotalCents: cogsToCents(oi.lineTotal),
          timestampMs: ordTs,
          orderId: ord.id,
          currentStock: prod ? prod.stockQuantity - (prod.reservedQuantity || 0) : null,
        });
      }
    }
  }

  return lines;
}

export function aggregateCanonicalProductCogs(params: {
  lines: ReadonlyArray<CanonicalSalesLine>;
  activeProducts?: ReadonlyArray<ProductRow>;
  snapshotIndex: SalesSnapshotIndex;
  productMap: ReadonlyMap<number, ProductRow>;
  includeZeroSaleActiveProducts?: boolean;
}): PeriodSalesCogsAggregation {
  const {
    lines,
    activeProducts = [],
    snapshotIndex,
    productMap,
    includeZeroSaleActiveProducts = false,
  } = params;

  const rollups = new Map<
    string,
    {
      key: string;
      productId: number | null;
      sku: string;
      productName: string;
      category: string;
      unitsSold: number;
      revenueCents: number;
      knownCogsCents: number;
      historicalUnits: number;
      estimatedUnits: number;
      unavailableUnits: number;
      hasCurrentPurchasePrice: boolean;
      currentStock: number | null;
    }
  >();

  if (includeZeroSaleActiveProducts) {
    for (const p of activeProducts) {
      const key = `prod-${p.id}`;
      rollups.set(key, {
        key,
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        category: p.category,
        unitsSold: 0,
        revenueCents: 0,
        knownCogsCents: 0,
        historicalUnits: 0,
        estimatedUnits: 0,
        unavailableUnits: 0,
        hasCurrentPurchasePrice: cogsToCents(p.purchasePrice) > 0,
        currentStock: p.stockQuantity - (p.reservedQuantity || 0),
      });
    }
  }

  const resolvedLines: PeriodSalesCogsAggregation['resolvedLines'] = [];
  let totalProductRevenueCents = 0;
  let totalKnownCogsCents = 0;
  let totalHistoricalUnits = 0;
  let totalEstimatedUnits = 0;
  let totalUnavailableUnits = 0;
  let totalSoldUnits = 0;

  for (const line of lines) {
    const qty = Math.max(0, line.quantity);
    const { unitCostCents, basis } = resolveSaleLineUnitCostCents(snapshotIndex, productMap, {
      productId: line.productId,
      invoiceId: line.invoiceId,
      orderId: line.orderId,
    });
    const lineCogsCents = unitCostCents !== null ? qty * unitCostCents : null;

    resolvedLines.push({
      ...line,
      quantity: qty,
      unitCostCents,
      lineCogsCents,
      lineBasis: basis,
    });

    totalProductRevenueCents += line.lineTotalCents;
    totalSoldUnits += qty;
    if (basis === 'historical_snapshot' && lineCogsCents !== null) {
      totalHistoricalUnits += qty;
      totalKnownCogsCents += lineCogsCents;
    } else if (basis === 'estimated_current_purchase_price' && lineCogsCents !== null) {
      totalEstimatedUnits += qty;
      totalKnownCogsCents += lineCogsCents;
    } else {
      totalUnavailableUnits += qty;
    }

    const key =
      line.productId !== null
        ? `prod-${line.productId}`
        : `name-${line.productName.toLowerCase()}`;
    const prod = line.productId !== null ? productMap.get(line.productId) : undefined;
    const existing = rollups.get(key) || {
      key,
      productId: line.productId,
      sku: line.sku,
      productName: line.productName,
      category: line.category,
      unitsSold: 0,
      revenueCents: 0,
      knownCogsCents: 0,
      historicalUnits: 0,
      estimatedUnits: 0,
      unavailableUnits: 0,
      hasCurrentPurchasePrice: prod ? cogsToCents(prod.purchasePrice) > 0 : false,
      currentStock: line.currentStock,
    };

    existing.unitsSold += qty;
    existing.revenueCents += line.lineTotalCents;
    if (basis === 'historical_snapshot' && lineCogsCents !== null) {
      existing.historicalUnits += qty;
      existing.knownCogsCents += lineCogsCents;
    } else if (basis === 'estimated_current_purchase_price' && lineCogsCents !== null) {
      existing.estimatedUnits += qty;
      existing.knownCogsCents += lineCogsCents;
    } else {
      existing.unavailableUnits += qty;
    }

    rollups.set(key, existing);
  }

  const productRollups = new Map<string, ProductCogsRollup>();
  for (const [key, item] of rollups.entries()) {
    let costBasis: ProductCostBasis;
    let cogsCents: number | null;
    let grossProfitCents: number | null;
    let marginPercent: number | null;

    if (item.unitsSold === 0) {
      costBasis = item.hasCurrentPurchasePrice
        ? 'estimated_current_purchase_price'
        : 'unavailable';
      cogsCents = 0;
      grossProfitCents = 0;
      marginPercent = 0;
    } else if (item.unavailableUnits > 0) {
      costBasis = 'unavailable';
      cogsCents = null;
      grossProfitCents = null;
      marginPercent = null;
    } else {
      if (item.historicalUnits > 0 && item.estimatedUnits === 0) {
        costBasis = 'historical_snapshot';
      } else if (item.estimatedUnits > 0 && item.historicalUnits === 0) {
        costBasis = 'estimated_current_purchase_price';
      } else {
        costBasis = 'mixed';
      }
      cogsCents = item.knownCogsCents;
      grossProfitCents = item.revenueCents - item.knownCogsCents;
      marginPercent =
        item.revenueCents > 0
          ? Number(((grossProfitCents / item.revenueCents) * 100).toFixed(1))
          : 0;
    }

    productRollups.set(key, {
      key: item.key,
      productId: item.productId,
      sku: item.sku,
      productName: item.productName,
      category: item.category,
      unitsSold: item.unitsSold,
      revenueCents: item.revenueCents,
      knownCogsCents: item.knownCogsCents,
      cogsCents,
      grossProfitCents,
      marginPercent,
      historicalUnits: item.historicalUnits,
      estimatedUnits: item.estimatedUnits,
      unavailableUnits: item.unavailableUnits,
      costBasis,
      currentStock: item.currentStock,
    });
  }

  const overallCostBasis = resolveOverallCostBasisFromCounts({
    totalSoldUnits,
    historicalUnits: totalHistoricalUnits,
    estimatedUnits: totalEstimatedUnits,
    unavailableUnits: totalUnavailableUnits,
  });

  const hasUnavailableCosts = totalUnavailableUnits > 0;
  const hasEstimatedCosts = totalEstimatedUnits > 0;

  const totalCogsCents =
    totalSoldUnits === 0 ? 0 : hasUnavailableCosts ? null : totalKnownCogsCents;
  const totalProductGrossProfitCents =
    totalCogsCents !== null ? totalProductRevenueCents - totalCogsCents : null;
  const productGrossMarginPercent =
    totalProductGrossProfitCents !== null && totalProductRevenueCents > 0
      ? Number(((totalProductGrossProfitCents / totalProductRevenueCents) * 100).toFixed(1))
      : totalProductGrossProfitCents !== null && totalProductRevenueCents === 0
      ? 0
      : null;

  const summary: BiCostBasisSummary = {
    costBasis: overallCostBasis,
    isEstimated: hasEstimatedCosts,
    hasEstimatedCosts,
    hasUnavailableCosts,
    historicalUnits: totalHistoricalUnits,
    estimatedUnits: totalEstimatedUnits,
    unavailableUnits: totalUnavailableUnits,
    totalSoldUnits,
    disclosure: buildCostBasisDisclosure({
      costBasis: overallCostBasis,
      hasEstimatedCosts,
      hasUnavailableCosts,
    }),
  };

  return {
    resolvedLines,
    productRollups,
    totalProductRevenueCents,
    totalKnownCogsCents,
    totalCogsCents,
    totalProductGrossProfitCents,
    productGrossMarginPercent,
    summary,
  };
}
