/**
 * NEXORA BUSINESS AI — PURE INVENTORY & PRODUCTS MODULE
 * Phase UI-5B: Pure business logic, metrics calculations, RBAC resolution,
 * RFC-4180 CSV parsing, spreadsheet-safe CSV exports, and multi-warehouse state derivation.
 */

import {
  buildCsvDocument,
  getUtf8ByteLength,
  MAX_CSV_BYTES,
  scanRfc4180CsvMatrix,
} from './csv.ts';
import { resolveProductUnitCost, roundCurrency } from './dashboardAnalytics.ts';

export { MAX_CSV_BYTES };
export const MAX_CSV_ROWS = 500;

export interface ProductRecord {
  id: number;
  organizationId: number;
  sku: string;
  barcode?: string | null;
  name: string;
  category: string;
  description?: string | null;
  imageUrl?: string | null;
  purchasePrice: string;
  unitPrice: string;
  taxRate: string;
  stockQuantity: number;
  reservedQuantity: number;
  reorderLevel: number;
  isArchived: boolean;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface WarehouseRecord {
  id: number;
  organizationId: number;
  code: string;
  name: string;
  location: string;
  managerName?: string | null;
  isDefault: boolean;
  status: 'active' | 'inactive' | 'archived';
  createdAt: string | Date;
}

export interface WarehouseStockRecord {
  id: number;
  organizationId: number;
  warehouseId: number;
  productId: number;
  quantity: number;
  reservedQuantity: number;
  updatedAt: string | Date;
}

export interface InventoryTransactionRecord {
  id: number;
  organizationId: number;
  productId: number;
  warehouseId?: number | null;
  toWarehouseId?: number | null;
  type: 'in' | 'out' | 'adjustment' | 'transfer' | 'reserve' | 'release_reserve';
  quantity: number;
  unitCost: string;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  referenceNote?: string | null;
  actorEmail?: string | null;
  createdAt: string | Date;
}

export interface InventoryPermissions {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface InventoryKpiSummary {
  totalSkus: number;
  totalUnitsOnHand: number;
  totalUnitsReserved: number;
  totalUnitsAvailable: number;
  totalCostValuation: number;
  totalRetailValuation: number;
  lowStockCount: number;
  outOfStockCount: number;
  healthyCount: number;
  archivedCount: number;
}

export interface ProductFilterOptions {
  searchQuery?: string;
  category?: string;
  stockStatus?: 'all' | 'active' | 'low_stock' | 'out_of_stock' | 'healthy' | 'archived';
  warehouseId?: number | string | 'all';
  sortBy?: 'name' | 'sku' | 'stock' | 'price' | 'value' | 'newest';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface TransactionFilterOptions {
  searchQuery?: string;
  type?: 'all' | 'in' | 'out' | 'adjustment' | 'transfer' | 'reserve' | 'release_reserve';
  productId?: number | string | 'all';
  warehouseId?: number | string | 'all';
  startDate?: string;
  endDate?: string;
  page?: number;
  pageSize?: number;
}

export interface WarehouseAllocation {
  warehouseId: number;
  warehouseCode: string;
  warehouseName: string;
  location: string;
  isDefault: boolean;
  quantity: number;
  reservedQuantity: number;
  availableQuantity: number;
}

export interface Product360Profile {
  product: ProductRecord;
  unitCost: number;
  unitPrice: number;
  availableStock: number;
  costValuation: number;
  retailValuation: number;
  profitMarginPercent: number;
  stockStatus: 'archived' | 'out_of_stock' | 'low_stock' | 'healthy';
  warehouseAllocations: WarehouseAllocation[];
  unallocatedStock: number;
  recentTransactions: InventoryTransactionRecord[];
}

export interface WarehouseSummary {
  warehouse: WarehouseRecord;
  totalSkusStocked: number;
  totalUnitsOnHand: number;
  totalValuationCost: number;
  stockAllocations: Array<{
    product: ProductRecord;
    quantity: number;
    reservedQuantity: number;
    availableQuantity: number;
    costValuation: number;
  }>;
}

/**
 * Standard CSV Header Aliases for flexible spreadsheet mapping
 */
export const PRODUCT_CSV_HEADER_ALIASES: Record<string, string> = {
  sku: 'sku',
  skucode: 'sku',
  code: 'sku',
  itemcode: 'sku',
  productcode: 'sku',
  name: 'name',
  productname: 'name',
  title: 'name',
  category: 'category',
  categoryname: 'category',
  barcode: 'barcode',
  upc: 'barcode',
  ean: 'barcode',
  description: 'description',
  desc: 'description',
  purchaseprice: 'purchasePrice',
  costprice: 'purchasePrice',
  cost: 'purchasePrice',
  purchasecost: 'purchasePrice',
  buyprice: 'purchasePrice',
  unitprice: 'unitPrice',
  price: 'unitPrice',
  sellingprice: 'unitPrice',
  retailprice: 'unitPrice',
  mrp: 'unitPrice',
  taxrate: 'taxRate',
  tax: 'taxRate',
  gst: 'taxRate',
  vat: 'taxRate',
  stockquantity: 'stockQuantity',
  stock: 'stockQuantity',
  qty: 'stockQuantity',
  quantity: 'stockQuantity',
  initialstock: 'stockQuantity',
  reorderlevel: 'reorderLevel',
  reorderpoint: 'reorderLevel',
  minstock: 'reorderLevel',
  threshold: 'reorderLevel',
  imageurl: 'imageUrl',
  image: 'imageUrl',
  photo: 'imageUrl',
};

/**
 * Resolves effective server-side RBAC permissions for the products-inventory module.
 * Fails closed if permission row is missing or malformed for non-owner roles,
 * matching server `verifyTenantAccess`.
 */
export function resolveInventoryPermissions(
  bundle: any,
  effectiveRole: string,
  options?: { isSuperAdmin?: boolean }
): InventoryPermissions {
  const normalizedRole = (effectiveRole || '').toLowerCase().trim();

  // Workspace Owner has full access
  if (normalizedRole === 'owner') {
    return {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    };
  }

  // Super Admin overrides
  if (options?.isSuperAdmin === true || bundle?.userProfile?.isSuperAdmin === true) {
    return {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    };
  }

  // Check custom database permissions table; fail closed when empty or missing
  const permissionsList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
  const customPerm = permissionsList.find(
    (p: any) =>
      p &&
      typeof p === 'object' &&
      String(p.role || '').toLowerCase().trim() === normalizedRole &&
      (p.moduleKey === 'products-inventory' || p.module === 'products-inventory')
  );

  if (customPerm && typeof customPerm.canView === 'boolean') {
    return {
      canView: customPerm.canView === true,
      canCreate: customPerm.canCreate === true,
      canEdit: customPerm.canEdit === true,
      canDelete: customPerm.canDelete === true,
    };
  }

  // Fail closed for non-owner roles when configured permission rows are absent or malformed
  return {
    canView: false,
    canCreate: false,
    canEdit: false,
    canDelete: false,
  };
}

/**
 * Computes available stock units: stockQuantity minus reservedQuantity.
 */
export function getProductAvailableStock(product: Partial<ProductRecord> | null | undefined): number {
  if (!product) return 0;
  const onHand = Number(product.stockQuantity) || 0;
  const reserved = Number(product.reservedQuantity) || 0;
  return onHand - reserved;
}

/**
 * Returns configured reorder threshold for a product without fabricating a default
 * when the product has no configured threshold.
 */
export function getConfiguredReorderThreshold(
  product: Partial<ProductRecord> | null | undefined
): number | null {
  if (!product) return null;
  if (product.reorderLevel === null || product.reorderLevel === undefined) {
    return null;
  }
  const num = Number(product.reorderLevel);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, num);
}

/**
 * Resolves stock status badge enum for a product:
 * 'archived' | 'out_of_stock' | 'low_stock' | 'healthy'
 */
export function getProductStockStatus(
  product: Partial<ProductRecord> | null | undefined,
  _allowNegativeStock: boolean = false
): 'archived' | 'out_of_stock' | 'low_stock' | 'healthy' {
  if (!product) return 'out_of_stock';
  if (product.isArchived) return 'archived';

  const onHand = Number(product.stockQuantity) || 0;
  const reserved = Number(product.reservedQuantity) || 0;
  const available = onHand - reserved;
  const reorder = getConfiguredReorderThreshold(product);

  if (available <= 0) {
    return 'out_of_stock';
  }
  if (reorder !== null && available <= reorder) {
    return 'low_stock';
  }
  return 'healthy';
}

/**
 * Computes high-level KPI metrics across products using canonical accounting rules.
 */
export function computeInventoryKpiSummary(
  products: ProductRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = [],
  allowNegativeStock: boolean = false
): InventoryKpiSummary {
  const activeProducts = products.filter((p) => !p.isArchived);
  const archivedProducts = products.filter((p) => p.isArchived);

  let totalUnitsOnHand = 0;
  let totalUnitsReserved = 0;
  let totalUnitsAvailable = 0;
  let totalCostValuation = 0;
  let totalRetailValuation = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let healthyCount = 0;

  for (const prod of activeProducts) {
    const onHand = Number(prod.stockQuantity) || 0;
    const reserved = Number(prod.reservedQuantity) || 0;
    const available = onHand - reserved;
    const unitCost = resolveProductUnitCost(prod);
    const unitPrice = Math.max(0, Number(prod.unitPrice) || 0);

    totalUnitsOnHand += onHand;
    totalUnitsReserved += reserved;
    totalUnitsAvailable += available;

    if (onHand > 0) {
      totalCostValuation = roundCurrency(totalCostValuation + onHand * unitCost);
      totalRetailValuation = roundCurrency(totalRetailValuation + onHand * unitPrice);
    }

    const status = getProductStockStatus(prod, allowNegativeStock);
    if (status === 'out_of_stock') {
      outOfStockCount++;
    } else if (status === 'low_stock') {
      lowStockCount++;
    } else {
      healthyCount++;
    }
  }

  return {
    totalSkus: activeProducts.length,
    totalUnitsOnHand,
    totalUnitsReserved,
    totalUnitsAvailable,
    totalCostValuation,
    totalRetailValuation,
    lowStockCount,
    outOfStockCount,
    healthyCount,
    archivedCount: archivedProducts.length,
  };
}

/**
 * Filters, searches, sorts, and paginates products deterministically.
 */
export function filterAndSortProducts(
  products: ProductRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = [],
  options: ProductFilterOptions = {}
): {
  filtered: ProductRecord[];
  totalCount: number;
  totalPages: number;
  currentPage: number;
  pageSize: number;
} {
  const {
    searchQuery = '',
    category = 'all',
    stockStatus = 'all',
    warehouseId = 'all',
    sortBy = 'newest',
    sortOrder = 'desc',
    page = 1,
    pageSize = 10,
  } = options;

  const query = searchQuery.trim().toLowerCase();

  // If filtered by specific warehouse, find set of product IDs with stock in that warehouse
  let warehouseProductIds: Set<number> | null = null;
  if (warehouseId !== 'all' && warehouseId !== undefined && warehouseId !== '') {
    const whId = Number(warehouseId);
    if (!Number.isNaN(whId)) {
      warehouseProductIds = new Set(
        warehouseStock
          .filter((ws) => Number(ws.warehouseId) === whId && Number(ws.quantity) > 0)
          .map((ws) => Number(ws.productId))
      );
    }
  }

  const filtered = products.filter((p) => {
    // Search query matches name, sku, barcode, description, category
    if (query) {
      const matchName = p.name?.toLowerCase().includes(query);
      const matchSku = p.sku?.toLowerCase().includes(query);
      const matchBarcode = p.barcode?.toLowerCase().includes(query);
      const matchDesc = p.description?.toLowerCase().includes(query);
      const matchCat = p.category?.toLowerCase().includes(query);
      if (!matchName && !matchSku && !matchBarcode && !matchDesc && !matchCat) {
        return false;
      }
    }

    // Category filter
    if (category !== 'all' && category !== '') {
      if ((p.category || 'General').toLowerCase() !== category.toLowerCase()) {
        return false;
      }
    }

    // Warehouse filter
    if (warehouseProductIds && !warehouseProductIds.has(p.id)) {
      return false;
    }

    // Stock Status filter
    const status = getProductStockStatus(p);
    if (stockStatus === 'archived') {
      return p.isArchived === true;
    }
    if (p.isArchived) {
      return false;
    }
    if (stockStatus === 'low_stock' && status !== 'low_stock') {
      return false;
    }
    if (stockStatus === 'out_of_stock' && status !== 'out_of_stock') {
      return false;
    }
    if (stockStatus === 'healthy' && status !== 'healthy') {
      return false;
    }
    if (stockStatus === 'active') {
      return !p.isArchived;
    }

    return true;
  });

  // Sort
  const sorted = [...filtered].sort((a, b) => {
    let comparison = 0;
    switch (sortBy) {
      case 'name':
        comparison = (a.name || '').localeCompare(b.name || '');
        break;
      case 'sku':
        comparison = (a.sku || '').localeCompare(b.sku || '');
        break;
      case 'stock':
        comparison = (Number(a.stockQuantity) || 0) - (Number(b.stockQuantity) || 0);
        break;
      case 'price':
        comparison = (Number(a.unitPrice) || 0) - (Number(b.unitPrice) || 0);
        break;
      case 'value': {
        const valA = (Number(a.stockQuantity) || 0) * resolveProductUnitCost(a);
        const valB = (Number(b.stockQuantity) || 0) * resolveProductUnitCost(b);
        comparison = valA - valB;
        break;
      }
      case 'newest':
      default: {
        const timeA = new Date(a.createdAt || 0).getTime();
        const timeB = new Date(b.createdAt || 0).getTime();
        comparison = timeA - timeB;
        break;
      }
    }
    return sortOrder === 'desc' ? -comparison : comparison;
  });

  // Pagination
  const totalCount = sorted.length;
  const safePageSize = Math.max(1, Math.min(100, Number(pageSize) || 10));
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
  const currentPage = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const startIdx = (currentPage - 1) * safePageSize;
  const paginated = sorted.slice(startIdx, startIdx + safePageSize);

  return {
    filtered: paginated,
    totalCount,
    totalPages,
    currentPage,
    pageSize: safePageSize,
  };
}

/**
 * Filters, searches, and paginates immutable inventory transactions.
 */
export function filterAndSortTransactions(
  transactions: InventoryTransactionRecord[] = [],
  products: ProductRecord[] = [],
  warehouses: WarehouseRecord[] = [],
  options: TransactionFilterOptions = {}
): {
  filtered: InventoryTransactionRecord[];
  totalCount: number;
  totalPages: number;
  currentPage: number;
  pageSize: number;
} {
  const {
    searchQuery = '',
    type = 'all',
    productId = 'all',
    warehouseId = 'all',
    startDate,
    endDate,
    page = 1,
    pageSize = 10,
  } = options;

  const productMap = new Map(products.map((p) => [p.id, p]));
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w]));
  const query = searchQuery.trim().toLowerCase();

  const startMs = startDate ? new Date(startDate).getTime() : null;
  const endMs = endDate ? new Date(endDate).getTime() + 86400000 : null; // inclusive day

  const filtered = transactions.filter((tx) => {
    // Type filter
    if (type !== 'all' && tx.type !== type) {
      return false;
    }

    // Product filter
    if (productId !== 'all' && productId !== undefined && productId !== '') {
      if (Number(tx.productId) !== Number(productId)) {
        return false;
      }
    }

    // Warehouse filter (matches source or destination)
    if (warehouseId !== 'all' && warehouseId !== undefined && warehouseId !== '') {
      const whId = Number(warehouseId);
      if (Number(tx.warehouseId) !== whId && Number(tx.toWarehouseId) !== whId) {
        return false;
      }
    }

    // Date range
    if (startMs !== null || endMs !== null) {
      const txMs = new Date(tx.createdAt).getTime();
      if (startMs !== null && txMs < startMs) return false;
      if (endMs !== null && txMs >= endMs) return false;
    }

    // Search query matches product name, sku, reason, referenceNote, referenceId, actorEmail
    if (query) {
      const prod = productMap.get(tx.productId);
      const fromWh = tx.warehouseId ? warehouseMap.get(tx.warehouseId) : null;
      const toWh = tx.toWarehouseId ? warehouseMap.get(tx.toWarehouseId) : null;

      const matchProdName = prod?.name?.toLowerCase().includes(query);
      const matchSku = prod?.sku?.toLowerCase().includes(query);
      const matchReason = tx.reason?.toLowerCase().includes(query);
      const matchRefNote = tx.referenceNote?.toLowerCase().includes(query);
      const matchRefId = tx.referenceId?.toLowerCase().includes(query);
      const matchActor = tx.actorEmail?.toLowerCase().includes(query);
      const matchFromWh = fromWh?.name?.toLowerCase().includes(query) || fromWh?.code?.toLowerCase().includes(query);
      const matchToWh = toWh?.name?.toLowerCase().includes(query) || toWh?.code?.toLowerCase().includes(query);

      if (
        !matchProdName &&
        !matchSku &&
        !matchReason &&
        !matchRefNote &&
        !matchRefId &&
        !matchActor &&
        !matchFromWh &&
        !matchToWh
      ) {
        return false;
      }
    }

    return true;
  });

  // Sort newest first
  const sorted = [...filtered].sort((a, b) => {
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const totalCount = sorted.length;
  const safePageSize = Math.max(1, Math.min(100, Number(pageSize) || 10));
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
  const currentPage = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const startIdx = (currentPage - 1) * safePageSize;
  const paginated = sorted.slice(startIdx, startIdx + safePageSize);

  return {
    filtered: paginated,
    totalCount,
    totalPages,
    currentPage,
    pageSize: safePageSize,
  };
}

/**
 * Builds a complete 360-degree profile for a single product.
 */
export function buildProduct360Profile(
  productId: number,
  products: ProductRecord[] = [],
  warehouses: WarehouseRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = [],
  transactions: InventoryTransactionRecord[] = [],
  allowNegativeStock: boolean = false
): Product360Profile | null {
  const product = products.find((p) => p.id === productId);
  if (!product) return null;

  const unitCost = resolveProductUnitCost(product);
  const unitPrice = Math.max(0, Number(product.unitPrice) || 0);
  const onHand = Number(product.stockQuantity) || 0;
  const reserved = Number(product.reservedQuantity) || 0;
  const availableStock = onHand - reserved;
  const costValuation = roundCurrency(onHand > 0 ? onHand * unitCost : 0);
  const retailValuation = roundCurrency(onHand > 0 ? onHand * unitPrice : 0);

  const profitMarginPercent =
    unitPrice > 0 ? Math.round(((unitPrice - unitCost) / unitPrice) * 100) : 0;

  const warehouseMap = new Map(warehouses.map((w) => [w.id, w]));
  const allocations: WarehouseAllocation[] = [];
  let allocatedQtyTotal = 0;

  for (const ws of warehouseStock) {
    if (Number(ws.productId) === productId) {
      const wh = warehouseMap.get(ws.warehouseId);
      const qty = Number(ws.quantity) || 0;
      const res = Number(ws.reservedQuantity) || 0;
      allocatedQtyTotal += qty;

      allocations.push({
        warehouseId: ws.warehouseId,
        warehouseCode: wh?.code || `WH-${ws.warehouseId}`,
        warehouseName: wh?.name || `Warehouse #${ws.warehouseId}`,
        location: wh?.location || 'Central Location',
        isDefault: Boolean(wh?.isDefault),
        quantity: qty,
        reservedQuantity: res,
        availableQuantity: qty - res,
      });
    }
  }

  // Expose un-clamped allocation variance (positive = unallocated central stock, negative = ledger deficit)
  const unallocatedStock = onHand - allocatedQtyTotal;

  // Recent stock transactions for this product
  const recentTransactions = transactions
    .filter((tx) => tx.productId === productId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 20);

  return {
    product,
    unitCost,
    unitPrice,
    availableStock,
    costValuation,
    retailValuation,
    profitMarginPercent,
    stockStatus: getProductStockStatus(product, allowNegativeStock),
    warehouseAllocations: allocations,
    unallocatedStock,
    recentTransactions,
  };
}

/**
 * Builds warehouse breakdown summary including total units, stock items, and valuation.
 */
export function buildWarehouseSummary(
  warehouseId: number,
  warehouses: WarehouseRecord[] = [],
  products: ProductRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = []
): WarehouseSummary | null {
  const warehouse = warehouses.find((w) => w.id === warehouseId);
  if (!warehouse) return null;

  const productMap = new Map(products.map((p) => [p.id, p]));
  const stockAllocations: Array<{
    product: ProductRecord;
    quantity: number;
    reservedQuantity: number;
    availableQuantity: number;
    costValuation: number;
  }> = [];

  let totalUnitsOnHand = 0;
  let totalValuationCost = 0;

  for (const ws of warehouseStock) {
    if (Number(ws.warehouseId) === warehouseId) {
      const prod = productMap.get(ws.productId);
      if (prod) {
        const qty = Number(ws.quantity) || 0;
        const res = Number(ws.reservedQuantity) || 0;
        const unitCost = resolveProductUnitCost(prod);
        const costValuation = roundCurrency(qty > 0 ? qty * unitCost : 0);

        totalUnitsOnHand += qty;
        totalValuationCost = roundCurrency(totalValuationCost + costValuation);

        stockAllocations.push({
          product: prod,
          quantity: qty,
          reservedQuantity: res,
          availableQuantity: qty - res,
          costValuation,
        });
      }
    }
  }

  return {
    warehouse,
    totalSkusStocked: stockAllocations.length,
    totalUnitsOnHand,
    totalValuationCost,
    stockAllocations,
  };
}

/**
 * Validates product creation/update payload client-side before sending to server.
 */
export function validateProductClientPayload(
  payload: Record<string, any>,
  existingProducts: ProductRecord[] = [],
  currentProductId?: number
): { valid: boolean; error?: string; sanitized?: Record<string, any> } {
  const name = String(payload.name || '').trim();
  if (name.length < 2) {
    return { valid: false, error: 'Product name must be at least 2 characters.' };
  }
  if (name.length > 160) {
    return { valid: false, error: 'Product name cannot exceed 160 characters.' };
  }

  const rawSku = String(payload.sku || '').trim().toUpperCase();
  if (rawSku && rawSku.length > 64) {
    return { valid: false, error: 'SKU cannot exceed 64 characters.' };
  }

  // Duplicate SKU check
  if (rawSku) {
    const conflict = existingProducts.find(
      (p) => p.sku.toUpperCase() === rawSku && p.id !== currentProductId
    );
    if (conflict) {
      return {
        valid: false,
        error: `A product with SKU '${rawSku}' (${conflict.name}) already exists.`,
      };
    }
  }

  const purchasePriceNum = Number(payload.purchasePrice ?? 0);
  if (!Number.isFinite(purchasePriceNum) || purchasePriceNum < 0) {
    return { valid: false, error: 'Purchase price must be a non-negative number.' };
  }

  const unitPriceNum = Number(payload.unitPrice ?? 0);
  if (!Number.isFinite(unitPriceNum) || unitPriceNum < 0) {
    return { valid: false, error: 'Selling price must be a non-negative number.' };
  }

  const taxRateNum = Number(payload.taxRate ?? 0);
  if (!Number.isFinite(taxRateNum) || taxRateNum < 0 || taxRateNum > 100) {
    return { valid: false, error: 'Tax rate must be between 0 and 100%.' };
  }

  const rawReorder = payload.reorderLevel === '' || payload.reorderLevel === undefined ? 10 : payload.reorderLevel;
  const reorderLevel = Number(rawReorder);
  if (!Number.isFinite(reorderLevel) || !Number.isInteger(reorderLevel) || reorderLevel < 0) {
    return { valid: false, error: 'Reorder level must be a non-negative whole number.' };
  }

  let stockQuantity: number | undefined = undefined;
  if (payload.stockQuantity !== undefined && payload.stockQuantity !== '') {
    const parsedStock = Number(payload.stockQuantity);
    if (!Number.isFinite(parsedStock) || !Number.isInteger(parsedStock)) {
      return { valid: false, error: 'Initial stock quantity must be a whole integer.' };
    }
    stockQuantity = parsedStock;
  }

  return {
    valid: true,
    sanitized: {
      name,
      sku: rawSku || undefined,
      category: String(payload.category || 'General').trim() || 'General',
      barcode: String(payload.barcode || '').trim() || null,
      description: String(payload.description || '').trim() || null,
      imageUrl: String(payload.imageUrl || '').trim() || null,
      purchasePrice: purchasePriceNum.toFixed(2),
      unitPrice: unitPriceNum.toFixed(2),
      taxRate: taxRateNum.toFixed(2),
      reorderLevel,
      warehouseId: payload.warehouseId ? Number(payload.warehouseId) : null,
      stockQuantity,
    },
  };
}

/**
 * Validates stock adjustment input before submission.
 */
export function validateStockAdjustmentClientPayload(
  payload: Record<string, any>,
  currentStock: number,
  reservedStock: number,
  allowNegativeStock: boolean = false
): { valid: boolean; error?: string } {
  const reason = String(payload.reason || '').trim();
  if (reason.length < 3) {
    return {
      valid: false,
      error: 'A mandatory reason (at least 3 characters) is required for stock movements.',
    };
  }

  const type = payload.type || 'adjustment';
  const rawQty = payload.quantity ?? 0;
  const qty = typeof rawQty === 'boolean' ? NaN : Number(rawQty);

  if (type === 'in' || type === 'out') {
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      return { valid: false, error: 'Quantity must be a positive whole integer.' };
    }
    if (type === 'out' && !allowNegativeStock) {
      const available = currentStock - reservedStock;
      if (available < qty) {
        return {
          valid: false,
          error: `Cannot deduct ${qty} units; only ${available} units available.`,
        };
      }
    }
  } else if (type === 'reserve') {
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      return { valid: false, error: 'Quantity to reserve must be a positive whole integer.' };
    }
    const available = currentStock - reservedStock;
    if (!allowNegativeStock && available < qty) {
      return {
        valid: false,
        error: `Cannot reserve ${qty} units; only ${available} units available.`,
      };
    }
  } else if (type === 'release_reserve') {
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      return { valid: false, error: 'Quantity to release must be a positive whole integer.' };
    }
    if (reservedStock < qty) {
      return {
        valid: false,
        error: `Cannot release ${qty} units; only ${reservedStock} units currently reserved.`,
      };
    }
  } else if (type === 'adjustment') {
    if (payload.newStockQuantity !== undefined && payload.newStockQuantity !== null && payload.newStockQuantity !== '') {
      const target = Number(payload.newStockQuantity);
      if (!Number.isFinite(target) || !Number.isInteger(target) || (!allowNegativeStock && target < 0)) {
        return {
          valid: false,
          error: allowNegativeStock
            ? 'Target stock quantity must be a whole integer.'
            : 'Target stock quantity must be a non-negative whole integer.',
        };
      }
      if (target === currentStock) {
        return { valid: false, error: 'Target stock is identical to current stock (zero change).' };
      }
    } else {
      const delta = Number(payload.quantityDelta ?? payload.quantity ?? 0);
      if (!Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0) {
        return { valid: false, error: 'Quantity change must be a non-zero whole integer.' };
      }
      if (!allowNegativeStock && currentStock + delta < 0) {
        return {
          valid: false,
          error: `Resulting stock would be negative (${currentStock + delta}).`,
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Validates inter-warehouse stock transfer input before submission.
 */
export function validateStockTransferClientPayload(
  payload: Record<string, any>,
  availableSourceStock: number,
  allowNegativeStock: boolean = false
): { valid: boolean; error?: string } {
  const fromWhId = Number(payload.fromWarehouseId);
  const toWhId = Number(payload.toWarehouseId);
  const productId = Number(payload.productId);
  const qty = Number(payload.quantity ?? 0);
  const reason = String(payload.reason || '').trim();

  if (!productId || !Number.isInteger(productId) || productId <= 0) {
    return { valid: false, error: 'Select a product to transfer.' };
  }
  if (!fromWhId || !Number.isInteger(fromWhId) || fromWhId <= 0) {
    return { valid: false, error: 'Select a source warehouse.' };
  }
  if (!toWhId || !Number.isInteger(toWhId) || toWhId <= 0) {
    return { valid: false, error: 'Select a destination warehouse.' };
  }
  if (fromWhId === toWhId) {
    return { valid: false, error: 'Source and destination warehouses must be different.' };
  }
  if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
    return { valid: false, error: 'Transfer quantity must be a positive whole integer.' };
  }
  if (reason.length < 3) {
    return { valid: false, error: 'A transfer reason (at least 3 characters) is required.' };
  }
  if (!allowNegativeStock && availableSourceStock < qty) {
    return {
      valid: false,
      error: `Insufficient stock in source warehouse: available ${availableSourceStock}, requested ${qty}.`,
    };
  }

  return { valid: true };
}

/**
 * Parses and validates RFC-4180 CSV text for products batch import.
 * Enforces UTF-8 512KB and 500-row limits.
 */
export function parseProductsCsvText(
  csvText: string,
  maxBytes: number = MAX_CSV_BYTES
): {
  rows: Array<Record<string, any>>;
  errors: string[];
  skippedDuplicates: string[];
} {
  const errors: string[] = [];
  const skippedDuplicates: string[] = [];

  if (typeof csvText !== 'string' || !csvText.trim()) {
    errors.push('The CSV file is empty.');
    return { rows: [], errors, skippedDuplicates };
  }

  const byteLength = getUtf8ByteLength(csvText);
  if (byteLength > maxBytes) {
    errors.push(
      `CSV file size (${byteLength} bytes) exceeds the maximum allowed limit of ${maxBytes} bytes (512 KB).`
    );
    return { rows: [], errors, skippedDuplicates };
  }

  const scanResult = scanRfc4180CsvMatrix(csvText, { maxBytes });
  if (scanResult.error) {
    errors.push(scanResult.error);
    return { rows: [], errors, skippedDuplicates };
  }

  const matrix = scanResult.rows;
  if (matrix.length < 2) {
    errors.push('The CSV document must contain a header row and at least one data row.');
    return { rows: [], errors, skippedDuplicates };
  }

  // Row limit check (max 500 rows)
  const dataRowsCount = matrix.length - 1;
  if (dataRowsCount > 500) {
    errors.push(`Maximum 500 products per CSV import. Received ${dataRowsCount} rows.`);
    return { rows: [], errors, skippedDuplicates };
  }

  // Map header row
  const rawHeaders = matrix[0];
  const forbiddenReservedHeaders = rawHeaders.filter((h: string) => {
    const key = h.toLowerCase().replace(/[^a-z0-9]/g, '');
    return key === 'reservedquantity' || key === 'reservedqty' || key === 'reserved';
  });
  if (forbiddenReservedHeaders.length > 0) {
    errors.push(
      "Column 'reservedQuantity' cannot be imported via CSV. Use stock reservation workflows to manage reserved quantities."
    );
    return { rows: [], errors, skippedDuplicates };
  }

  const normalizedHeaders: Array<string | null> = rawHeaders.map((h: string) => {
    const key = h.toLowerCase().replace(/[^a-z0-9]/g, '');
    return PRODUCT_CSV_HEADER_ALIASES[key] || null;
  });

  const hasName = normalizedHeaders.includes('name');
  if (!hasName) {
    errors.push("Missing required 'name' or 'product_name' column header in CSV.");
    return { rows: [], errors, skippedDuplicates };
  }

  const parsedRows: Array<Record<string, any>> = [];
  const seenSkus = new Set<string>();

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    // Skip empty lines
    if (row.length === 0 || (row.length === 1 && !row[0].trim())) {
      continue;
    }

    const rowObj: Record<string, any> = {};
    for (let c = 0; c < row.length; c++) {
      const canonicalKey = normalizedHeaders[c];
      if (canonicalKey) {
        rowObj[canonicalKey] = row[c].trim();
      }
    }

    const name = String(rowObj.name || '').trim();
    if (!name || name.length < 2) {
      errors.push(`Row ${r}: Product name is required and must be at least 2 characters.`);
      continue;
    }

    let sku = String(rowObj.sku || '').trim().toUpperCase();
    if (!sku) {
      sku = `SKU-AUTO-${Math.floor(10000 + Math.random() * 90000)}`;
    }

    if (seenSkus.has(sku)) {
      skippedDuplicates.push(sku);
      continue;
    }
    seenSkus.add(sku);

    const parseCsvNumber = (raw: unknown, defaultVal: number): number | null => {
      const str = String(raw ?? '').trim();
      if (!str) return defaultVal;
      const num = Number(str);
      return Number.isFinite(num) ? num : null;
    };

    const parseCsvInteger = (raw: unknown, defaultVal: number): number | null => {
      const str = String(raw ?? '').trim();
      if (!str) return defaultVal;
      const num = Number(str);
      return Number.isFinite(num) && Number.isInteger(num) ? num : null;
    };

    const rawPurchasePrice = parseCsvNumber(rowObj.purchasePrice, 0);
    if (rawPurchasePrice === null || rawPurchasePrice < 0) {
      errors.push(`Row ${r}: Purchase price '${rowObj.purchasePrice}' must be a valid non-negative number.`);
      continue;
    }

    const rawUnitPrice = parseCsvNumber(rowObj.unitPrice, 0);
    if (rawUnitPrice === null || rawUnitPrice < 0) {
      errors.push(`Row ${r}: Selling price '${rowObj.unitPrice}' must be a valid non-negative number.`);
      continue;
    }

    const rawTaxRate = parseCsvNumber(rowObj.taxRate, 0);
    if (rawTaxRate === null || rawTaxRate < 0 || rawTaxRate > 100) {
      errors.push(`Row ${r}: Tax rate '${rowObj.taxRate}' must be a valid percentage between 0 and 100.`);
      continue;
    }

    const stockQuantity = parseCsvInteger(rowObj.stockQuantity, 0);
    if (stockQuantity === null || stockQuantity < 0) {
      errors.push(`Row ${r}: Stock quantity '${rowObj.stockQuantity}' must be a non-negative whole integer.`);
      continue;
    }

    const reorderLevel = parseCsvInteger(rowObj.reorderLevel, 10);
    if (reorderLevel === null || reorderLevel < 0) {
      errors.push(`Row ${r}: Reorder level '${rowObj.reorderLevel}' must be a non-negative whole integer.`);
      continue;
    }

    parsedRows.push({
      name,
      sku,
      barcode: rowObj.barcode || null,
      category: rowObj.category || 'General',
      description: rowObj.description || null,
      purchasePrice: rawPurchasePrice.toFixed(2),
      unitPrice: rawUnitPrice.toFixed(2),
      taxRate: rawTaxRate.toFixed(2),
      stockQuantity,
      reorderLevel,
    });
  }

  return {
    rows: parsedRows,
    errors,
    skippedDuplicates,
  };
}

/**
 * Builds headers and row matrices for products catalog CSV export.
 */
export function getProductsCsvData(
  products: ProductRecord[] = [],
  formatCurrency?: (val: number) => string
): { headers: string[]; rows: string[][] } {
  const headers = [
    'SKU',
    'Barcode',
    'Product Name',
    'Category',
    'Description',
    'Purchase Price',
    'Selling Price',
    'Tax Rate (%)',
    'Stock On Hand',
    'Reserved Qty',
    'Available Qty',
    'Reorder Level',
    'Status',
    'Created At',
  ];

  const rows = products.map((p) => {
    const onHand = Number(p.stockQuantity) || 0;
    const reserved = Number(p.reservedQuantity) || 0;
    const available = onHand - reserved;
    const status = getProductStockStatus(p);

    return [
      p.sku,
      p.barcode || '',
      p.name,
      p.category || 'General',
      p.description || '',
      formatCurrency ? formatCurrency(Number(p.purchasePrice) || 0) : p.purchasePrice,
      formatCurrency ? formatCurrency(Number(p.unitPrice) || 0) : p.unitPrice,
      p.taxRate,
      String(onHand),
      String(reserved),
      String(available),
      String(p.reorderLevel ?? 10),
      status.toUpperCase(),
      (() => {
        if (!p.createdAt) return '';
        const ms = p.createdAt instanceof Date ? p.createdAt.getTime() : Date.parse(String(p.createdAt));
        return Number.isNaN(ms) ? '' : new Date(ms).toISOString().split('T')[0];
      })(),
    ];
  });

  return { headers, rows };
}

/**
 * Builds formula-safe, spreadsheet-ready CSV document of products catalog.
 */
export function buildProductsCsvContent(
  products: ProductRecord[] = [],
  formatCurrency?: (val: number) => string
): string {
  const { headers, rows } = getProductsCsvData(products, formatCurrency);
  return buildCsvDocument(headers, rows);
}

/**
 * Builds headers and row matrices for immutable stock movement ledger CSV export.
 */
export function getInventoryTransactionsCsvData(
  transactions: InventoryTransactionRecord[] = [],
  products: ProductRecord[] = [],
  warehouses: WarehouseRecord[] = []
): { headers: string[]; rows: string[][] } {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w]));

  const headers = [
    'Tx ID',
    'Date / Time',
    'SKU',
    'Product Name',
    'Movement Type',
    'Quantity',
    'Unit Cost',
    'Source Warehouse',
    'Destination Warehouse',
    'Reason',
    'Reference Type',
    'Actor Email',
  ];

  const rows = transactions.map((tx) => {
    const prod = productMap.get(tx.productId);
    const fromWh = tx.warehouseId ? warehouseMap.get(tx.warehouseId) : null;
    const toWh = tx.toWarehouseId ? warehouseMap.get(tx.toWarehouseId) : null;

    return [
      `TX-${tx.id}`,
      (() => {
        if (!tx.createdAt) return '';
        const ms = tx.createdAt instanceof Date ? tx.createdAt.getTime() : Date.parse(String(tx.createdAt));
        return Number.isNaN(ms) ? '' : new Date(ms).toISOString();
      })(),
      prod?.sku || `PROD-${tx.productId}`,
      prod?.name || 'Unknown Product',
      tx.type.toUpperCase(),
      String(tx.quantity),
      tx.unitCost,
      fromWh ? `${fromWh.name} (${fromWh.code})` : 'Central / Unassigned',
      toWh ? `${toWh.name} (${toWh.code})` : '—',
      tx.reason || '',
      tx.referenceType || '',
      tx.actorEmail || 'system',
    ];
  });

  return { headers, rows };
}

/**
 * Builds formula-safe CSV export of immutable stock movement ledger.
 */
export function buildInventoryTransactionsCsvContent(
  transactions: InventoryTransactionRecord[] = [],
  products: ProductRecord[] = [],
  warehouses: WarehouseRecord[] = []
): string {
  const { headers, rows } = getInventoryTransactionsCsvData(transactions, products, warehouses);
  return buildCsvDocument(headers, rows);
}

export interface SalesOrderFulfillmentLineCheck {
  productId: number;
  sku: string;
  productName: string;
  requestedQuantity: number;
  warehouseAvailable: number;
  isArchived: boolean;
  sufficient: boolean;
}

export interface SalesOrderFulfillmentCheckResult {
  hasCatalogProducts: boolean;
  requiresWarehouseSelection: boolean;
  warehouseSelected: WarehouseRecord | null;
  eligible: boolean;
  canAnySingleWarehouseFulfill: boolean;
  error?: string;
  lines: SalesOrderFulfillmentLineCheck[];
}

/**
 * Evaluates single-warehouse fulfillment eligibility for a Sales Order's catalog items.
 * Never defaults a missing warehouse silently and rejects split fulfillment across facilities.
 */
export function evaluateWarehouseOrderFulfillment(
  items: Array<{ productId?: number | string | null; productName?: string; sku?: string; quantity: number }>,
  selectedWarehouseId: number | string | null | undefined,
  warehouses: WarehouseRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = [],
  products: ProductRecord[] = [],
  allowNegativeStock = false
): SalesOrderFulfillmentCheckResult {
  const requestedByProduct = new Map<number, { qty: number; name: string; sku: string }>();
  const productMap = new Map<number, ProductRecord>(products.map((p) => [p.id, p]));

  for (const item of items) {
    const pid = item.productId !== undefined && item.productId !== null && item.productId !== '' ? Number(item.productId) : null;
    if (pid && Number.isInteger(pid) && pid > 0) {
      const prod = productMap.get(pid);
      const existing = requestedByProduct.get(pid);
      requestedByProduct.set(pid, {
        qty: (existing?.qty || 0) + Math.max(0, Number(item.quantity) || 0),
        name: prod?.name || item.productName || `Product #${pid}`,
        sku: prod?.sku || item.sku || '',
      });
    }
  }

  if (requestedByProduct.size === 0) {
    return {
      hasCatalogProducts: false,
      requiresWarehouseSelection: false,
      warehouseSelected: null,
      eligible: true,
      canAnySingleWarehouseFulfill: true,
      lines: [],
    };
  }

  const activeWarehouses = warehouses.filter((w) => w.status === 'active');
  const requiresWarehouseSelection = warehouses.length > 0;
  const parsedWhId =
    selectedWarehouseId !== undefined && selectedWarehouseId !== null && selectedWarehouseId !== ''
      ? Number(selectedWarehouseId)
      : null;

  const stockLookup = new Map<string, number>();
  for (const ws of warehouseStock) {
    const available = (Number(ws.quantity) || 0) - (Number(ws.reservedQuantity) || 0);
    stockLookup.set(`${ws.warehouseId}:${ws.productId}`, available);
  }

  const canAnySingleWarehouseFulfill = activeWarehouses.some((wh) => {
    for (const [pid, req] of requestedByProduct.entries()) {
      const prod = productMap.get(pid);
      if (prod?.isArchived) return false;
      const avail = stockLookup.get(`${wh.id}:${pid}`) ?? 0;
      if (!allowNegativeStock && avail < req.qty) return false;
    }
    return true;
  });

  if (!requiresWarehouseSelection) {
    return {
      hasCatalogProducts: true,
      requiresWarehouseSelection: false,
      warehouseSelected: null,
      eligible: true,
      canAnySingleWarehouseFulfill: true,
      lines: Array.from(requestedByProduct.entries()).map(([pid, req]) => {
        const prod = productMap.get(pid);
        const globalAvail = prod ? (Number(prod.stockQuantity) || 0) - (Number(prod.reservedQuantity) || 0) : 0;
        return {
          productId: pid,
          sku: req.sku,
          productName: req.name,
          requestedQuantity: req.qty,
          warehouseAvailable: globalAvail,
          isArchived: Boolean(prod?.isArchived),
          sufficient: allowNegativeStock || (!prod?.isArchived && globalAvail >= req.qty),
        };
      }),
    };
  }

  if (activeWarehouses.length === 0) {
    return {
      hasCatalogProducts: true,
      requiresWarehouseSelection: true,
      warehouseSelected: null,
      eligible: false,
      canAnySingleWarehouseFulfill: false,
      error: 'No active warehouses are available. Activate a warehouse in Products & Inventory before confirming catalog orders.',
      lines: [],
    };
  }

  if (!parsedWhId || !Number.isInteger(parsedWhId) || parsedWhId <= 0) {
    return {
      hasCatalogProducts: true,
      requiresWarehouseSelection: true,
      warehouseSelected: null,
      eligible: false,
      canAnySingleWarehouseFulfill,
      error: 'Select an active fulfillment warehouse before confirming this order.',
      lines: [],
    };
  }

  const warehouseSelected = activeWarehouses.find((w) => w.id === parsedWhId) || null;
  if (!warehouseSelected) {
    return {
      hasCatalogProducts: true,
      requiresWarehouseSelection: true,
      warehouseSelected: null,
      eligible: false,
      canAnySingleWarehouseFulfill,
      error: 'Selected warehouse is inactive, archived, or unavailable for fulfillment.',
      lines: [],
    };
  }

  const lineChecks: SalesOrderFulfillmentLineCheck[] = [];
  const insufficientItems: string[] = [];
  const archivedItems: string[] = [];

  for (const [pid, req] of requestedByProduct.entries()) {
    const prod = productMap.get(pid);
    const isArchived = Boolean(prod?.isArchived);
    const warehouseAvailable = stockLookup.get(`${warehouseSelected.id}:${pid}`) ?? 0;
    const sufficient = !isArchived && (allowNegativeStock || warehouseAvailable >= req.qty);

    lineChecks.push({
      productId: pid,
      sku: req.sku,
      productName: req.name,
      requestedQuantity: req.qty,
      warehouseAvailable,
      isArchived,
      sufficient,
    });

    if (isArchived) {
      archivedItems.push(req.name);
    } else if (!sufficient) {
      insufficientItems.push(
        `${req.name} (available ${warehouseAvailable}, requested ${req.qty})`
      );
    }
  }

  let error: string | undefined;
  if (archivedItems.length > 0) {
    error = `Archived products cannot be fulfilled: ${archivedItems.join(', ')}.`;
  } else if (insufficientItems.length > 0) {
    error = `Insufficient available stock in ${warehouseSelected.name}: ${insufficientItems.join('; ')}.${
      !canAnySingleWarehouseFulfill
        ? ' Note: Single fulfillment warehouse is required per order; split multi-warehouse fulfillment is not supported.'
        : ''
    }`;
  }

  return {
    hasCatalogProducts: true,
    requiresWarehouseSelection: true,
    warehouseSelected,
    eligible: archivedItems.length === 0 && insufficientItems.length === 0,
    canAnySingleWarehouseFulfill,
    error,
    lines: lineChecks,
  };
}

export interface InventoryOverviewStats extends InventoryKpiSummary {
  totalProducts: number;
  activeProducts: number;
  totalWarehouses: number;
  activeWarehouses: number;
  recentMovements7d: number;
  totalMovements: number;
}

/**
 * Computes extended real-data overview metrics across products, warehouses, and movements.
 */
export function computeInventoryOverviewStats(
  products: ProductRecord[] = [],
  warehouses: WarehouseRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = [],
  transactions: InventoryTransactionRecord[] = [],
  nowMs: number = Date.now(),
  allowNegativeStock: boolean = false
): InventoryOverviewStats {
  const kpi = computeInventoryKpiSummary(products, warehouseStock, allowNegativeStock);
  const sevenDaysAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;

  let recentMovements7d = 0;
  for (const tx of transactions) {
    const ms = tx.createdAt instanceof Date ? tx.createdAt.getTime() : Date.parse(String(tx.createdAt || ''));
    if (!Number.isNaN(ms) && ms >= sevenDaysAgoMs && ms <= nowMs + 60_000) {
      recentMovements7d++;
    }
  }

  return {
    ...kpi,
    totalProducts: products.length,
    activeProducts: kpi.totalSkus,
    totalWarehouses: warehouses.length,
    activeWarehouses: warehouses.filter((w) => w.status === 'active').length,
    recentMovements7d,
    totalMovements: transactions.length,
  };
}

export interface LowStockAlertItem {
  product: ProductRecord;
  status: 'out_of_stock' | 'low_stock';
  availableStock: number;
  reorderLevel: number | null;
  shortfall: number;
  warehouseBreakdowns: WarehouseAllocation[];
}

/**
 * Builds deterministic list of out-of-stock and low-stock products using configured thresholds
 * and per-warehouse availability context.
 */
export function getLowStockAlertItems(
  products: ProductRecord[] = [],
  warehouses: WarehouseRecord[] = [],
  warehouseStock: WarehouseStockRecord[] = [],
  allowNegativeStock: boolean = false
): LowStockAlertItem[] {
  const warehouseMap = new Map(warehouses.map((w) => [w.id, w]));
  const items: LowStockAlertItem[] = [];

  for (const product of products) {
    if (product.isArchived) continue;
    const status = getProductStockStatus(product, allowNegativeStock);
    if (status !== 'out_of_stock' && status !== 'low_stock') continue;

    const availableStock = getProductAvailableStock(product);
    const reorderLevel = getConfiguredReorderThreshold(product);
    const shortfall =
      reorderLevel !== null ? Math.max(0, reorderLevel - availableStock) : Math.max(0, -availableStock);

    const warehouseBreakdowns: WarehouseAllocation[] = warehouseStock
      .filter((ws) => Number(ws.productId) === product.id && (Number(ws.quantity) !== 0 || Number(ws.reservedQuantity) !== 0))
      .map((ws) => {
        const wh = warehouseMap.get(ws.warehouseId);
        const qty = Number(ws.quantity) || 0;
        const res = Number(ws.reservedQuantity) || 0;
        return {
          warehouseId: ws.warehouseId,
          warehouseCode: wh?.code || `WH-${ws.warehouseId}`,
          warehouseName: wh?.name || `Warehouse #${ws.warehouseId}`,
          location: wh?.location || 'Central Location',
          isDefault: Boolean(wh?.isDefault),
          quantity: qty,
          reservedQuantity: res,
          availableQuantity: qty - res,
        };
      });

    items.push({
      product,
      status,
      availableStock,
      reorderLevel,
      shortfall,
      warehouseBreakdowns,
    });
  }

  return items.sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === 'out_of_stock' ? -1 : 1;
    }
    if (a.availableStock !== b.availableStock) {
      return a.availableStock - b.availableStock;
    }
    return b.shortfall - a.shortfall;
  });
}

/**
 * Determines whether a stock adjustment requires explicit user confirmation before execution.
 */
export function evaluateStockAdjustmentConfirmation(params: {
  type: 'in' | 'out' | 'adjustment' | 'reserve' | 'release_reserve';
  currentStock: number;
  projectedStock: number;
  projectedAvailable: number;
  quantityDelta: number;
}): { requiresConfirmation: boolean; summary: string[] } {
  const summary: string[] = [];
  if (params.type === 'adjustment') {
    summary.push(
      `Reconcile total on-hand stock directly from ${params.currentStock} to ${params.projectedStock} units.`
    );
  } else if (params.type === 'out') {
    summary.push(
      `Deduct ${Math.abs(params.quantityDelta)} units from inventory (on-hand ${params.currentStock} -> ${params.projectedStock}).`
    );
  }
  if (Math.abs(params.quantityDelta) >= 50 && params.type !== 'out' && params.type !== 'adjustment') {
    summary.push(`High-volume movement of ${Math.abs(params.quantityDelta)} units.`);
  }
  if (params.projectedAvailable <= 0) {
    summary.push(`Resulting available stock will drop to ${params.projectedAvailable} units.`);
  }
  return {
    requiresConfirmation: summary.length > 0,
    summary,
  };
}

export type StockTransferStatus =
  | 'draft'
  | 'dispatched'
  | 'in_transit'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export interface StockTransferItemRecord {
  id: number;
  organizationId: number;
  stockTransferId: number;
  productId: number;
  sku?: string | null;
  productName: string;
  requestedQuantity: number;
  dispatchedQuantity: number;
  receivedQuantity: number;
  damagedQuantity: number;
  unitCost: string;
}

export interface StockTransferRecord {
  id: number;
  organizationId: number;
  transferNumber: string;
  fromWarehouseId: number;
  toWarehouseId: number;
  status: StockTransferStatus | string;
  carrierName?: string | null;
  trackingNumber?: string | null;
  estimatedArrival?: string | null;
  dispatchedAt?: string | Date | null;
  dispatchedByEmail?: string | null;
  receivedAt?: string | Date | null;
  receivedByEmail?: string | null;
  notes?: string | null;
  discrepancyReason?: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  fromWarehouse?: WarehouseRecord | null;
  toWarehouse?: WarehouseRecord | null;
  items?: StockTransferItemRecord[];
}

export function enrichStockTransfers(
  transfers: StockTransferRecord[] = [],
  items: StockTransferItemRecord[] = [],
  warehouses: WarehouseRecord[] = []
): StockTransferRecord[] {
  const whMap = new Map(warehouses.map((w) => [w.id, w]));
  const itemsByTransfer = new Map<number, StockTransferItemRecord[]>();
  for (const item of items) {
    const list = itemsByTransfer.get(item.stockTransferId) || [];
    list.push(item);
    itemsByTransfer.set(item.stockTransferId, list);
  }
  return transfers.map((t) => ({
    ...t,
    fromWarehouse: t.fromWarehouse || whMap.get(t.fromWarehouseId) || null,
    toWarehouse: t.toWarehouse || whMap.get(t.toWarehouseId) || null,
    items: Array.isArray(t.items) && t.items.length > 0 ? t.items : itemsByTransfer.get(t.id) || [],
  }));
}

export function validateCreateStockTransferDraft(payload: {
  fromWarehouseId: number;
  toWarehouseId: number;
  items: Array<{ productId: number; requestedQuantity: number }>;
}): { valid: boolean; error?: string } {
  if (!payload.fromWarehouseId || payload.fromWarehouseId <= 0) {
    return { valid: false, error: 'Source warehouse is required.' };
  }
  if (!payload.toWarehouseId || payload.toWarehouseId <= 0) {
    return { valid: false, error: 'Destination warehouse is required.' };
  }
  if (payload.fromWarehouseId === payload.toWarehouseId) {
    return { valid: false, error: 'Source and destination warehouses must be different.' };
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { valid: false, error: 'At least one product line item is required.' };
  }
  const seen = new Set<number>();
  for (let i = 0; i < payload.items.length; i++) {
    const it = payload.items[i];
    if (!it.productId || it.productId <= 0) {
      return { valid: false, error: `Line item #${i + 1} requires a valid product.` };
    }
    if (!Number.isInteger(it.requestedQuantity) || it.requestedQuantity < 1) {
      return { valid: false, error: `Line item #${i + 1} quantity must be an integer of at least 1.` };
    }
    if (seen.has(it.productId)) {
      return { valid: false, error: 'Each product can only appear once per transfer manifest.' };
    }
    seen.add(it.productId);
  }
  return { valid: true };
}
