import React, { useMemo, useState } from 'react';
import {
  Archive,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  filterAndSortProducts,
  getConfiguredReorderThreshold,
  getProductAvailableStock,
  getProductStockStatus,
  InventoryPermissions,
  ProductRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Button } from '../../ui/Button.tsx';
import { Input } from '../../ui/FormControls.tsx';
import { TablePagination } from '../../ui/Table.tsx';
import { EmptyState } from '../../ui/Feedback.tsx';
import { StatusBadge } from '../../ui/Card.tsx';
import { ProductImage } from '../../ui/ProductImage.tsx';

export type CatalogStockFilter =
  | 'all'
  | 'active'
  | 'healthy'
  | 'low_stock'
  | 'out_of_stock'
  | 'archived';

interface ProductsCatalogTabProps {
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  warehouseStock: WarehouseStockRecord[];
  permissions: InventoryPermissions;
  allowNegativeStock?: boolean;
  externalStockStatus?: CatalogStockFilter;
  onExternalStockStatusChange?: (status: CatalogStockFilter) => void;
  formatCurrency: (amount: number | string) => string;
  onOpenCreateModal: () => void;
  onOpenCsvModal: () => void;
  onExportCsv: () => void;
  onViewProduct360: (product: ProductRecord) => void;
  onEditProduct: (product: ProductRecord) => void;
  onAdjustStock: (product: ProductRecord) => void;
  onArchiveToggle: (product: ProductRecord) => void;
}

export const ProductsCatalogTab: React.FC<ProductsCatalogTabProps> = ({
  products,
  warehouses,
  warehouseStock,
  permissions,
  allowNegativeStock = false,
  externalStockStatus,
  onExternalStockStatusChange,
  formatCurrency,
  onOpenCreateModal,
  onOpenCsvModal,
  onExportCsv,
  onViewProduct360,
  onEditProduct,
  onAdjustStock,
  onArchiveToggle,
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [internalStockStatus, setInternalStockStatus] = useState<CatalogStockFilter>('active');
  const [warehouseId, setWarehouseId] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'name' | 'sku' | 'stock' | 'price' | 'value'>('newest');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const stockStatus = externalStockStatus ?? internalStockStatus;
  const setStockStatus = (next: CatalogStockFilter) => {
    setInternalStockStatus(next);
    onExternalStockStatusChange?.(next);
  };

  // Extract unique categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [products]);

  const warehouseMap = useMemo(
    () => new Map(warehouses.map((w) => [w.id, w])),
    [warehouses]
  );

  // Build warehouse stock lookup per product for quick catalog column rendering
  const warehouseAllocByProduct = useMemo(() => {
    const map = new Map<
      number,
      Array<{ warehouseId: number; code: string; name: string; quantity: number; available: number }>
    >();
    for (const ws of warehouseStock) {
      const pid = Number(ws.productId);
      const qty = Number(ws.quantity) || 0;
      const res = Number(ws.reservedQuantity) || 0;
      if (qty === 0 && res === 0) continue;
      const wh = warehouseMap.get(ws.warehouseId);
      const list = map.get(pid) || [];
      list.push({
        warehouseId: ws.warehouseId,
        code: wh?.code || `WH-${ws.warehouseId}`,
        name: wh?.name || `Warehouse #${ws.warehouseId}`,
        quantity: qty,
        available: qty - res,
      });
      map.set(pid, list);
    }
    return map;
  }, [warehouseStock, warehouseMap]);

  // Execute pure filter & sort
  const { filtered, totalCount, currentPage } = useMemo(() => {
    return filterAndSortProducts(products, warehouseStock, {
      searchQuery: search,
      category,
      stockStatus,
      warehouseId,
      sortBy,
      sortOrder,
      page,
      pageSize,
    });
  }, [products, warehouseStock, search, category, stockStatus, warehouseId, sortBy, sortOrder, page]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    category !== 'all' ||
    stockStatus !== 'active' ||
    warehouseId !== 'all';

  const resetFilters = () => {
    setSearch('');
    setCategory('all');
    setStockStatus('active');
    setWarehouseId('all');
    setPage(1);
  };

  return (
    <div className="space-y-4">
      {/* Search & Action Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 z-10" />
          <Input
            placeholder="Search products by name, SKU, barcode, category..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="pl-9 w-full"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPage(1);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canCreate && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={onOpenCsvModal}
                leftIcon={<FileSpreadsheet className="h-4 w-4" />}
              >
                Import CSV
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={onOpenCreateModal}
                leftIcon={<Plus className="h-4 w-4" />}
              >
                Register Product
              </Button>
            </>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={onExportCsv}
            disabled={products.length === 0}
            leftIcon={<Download className="h-4 w-4" />}
          >
            Export
          </Button>
        </div>
      </div>

      {/* Filter Strip */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60">
        {/* Status Filter Buttons */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Stock status filter">
          {(
            [
              { id: 'active', label: 'Active Catalog', activeClass: 'bg-indigo-600 text-white shadow-sm' },
              { id: 'healthy', label: 'In Stock', activeClass: 'bg-emerald-600 text-white shadow-sm' },
              { id: 'low_stock', label: 'Low Stock Alerts', activeClass: 'bg-amber-600 text-white shadow-sm' },
              { id: 'out_of_stock', label: 'Out of Stock', activeClass: 'bg-rose-600 text-white shadow-sm' },
              { id: 'all', label: 'All Products', activeClass: 'bg-slate-800 text-white shadow-sm dark:bg-slate-200 dark:text-slate-900' },
              { id: 'archived', label: 'Archived', activeClass: 'bg-slate-600 text-white shadow-sm' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setStockStatus(opt.id);
                setPage(1);
              }}
              className={`min-h-[34px] rounded-lg px-2.5 py-1 font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                stockStatus === opt.id
                  ? opt.activeClass
                  : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="hidden h-4 w-px bg-slate-300 sm:block dark:bg-slate-700" />

        {/* Category Dropdown */}
        <div className="flex items-center gap-1.5">
          <label htmlFor="catalog-cat-filter" className="font-medium text-slate-500 dark:text-slate-400">
            Category:
          </label>
          <select
            id="catalog-cat-filter"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        {/* Warehouse Dropdown */}
        {warehouses.length > 0 && (
          <div className="flex items-center gap-1.5">
            <label htmlFor="catalog-wh-filter" className="font-medium text-slate-500 dark:text-slate-400">
              Warehouse:
            </label>
            <select
              id="catalog-wh-filter"
              value={warehouseId}
              onChange={(e) => {
                setWarehouseId(e.target.value);
                setPage(1);
              }}
              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="all">All Locations</option>
              {warehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name} ({wh.code})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Sort By Dropdown */}
        <div className="flex items-center gap-1.5">
          <label htmlFor="catalog-sort-filter" className="font-medium text-slate-500 dark:text-slate-400">
            Sort:
          </label>
          <select
            id="catalog-sort-filter"
            value={`${sortBy}-${sortOrder}`}
            onChange={(e) => {
              const [sb, so] = e.target.value.split('-');
              setSortBy(sb as any);
              setSortOrder(so as any);
              setPage(1);
            }}
            className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="newest-desc">Newest First</option>
            <option value="sku-asc">SKU (A to Z)</option>
            <option value="name-asc">Product Name (A to Z)</option>
            <option value="stock-asc">Stock (Low to High)</option>
            <option value="stock-desc">Stock (High to Low)</option>
            <option value="price-desc">Selling Price (High to Low)</option>
            <option value="value-desc">Inventory Value (High to Low)</option>
          </select>
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="ml-auto text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400 cursor-pointer"
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* Main Product Catalog Display */}
      {filtered.length === 0 ? (
        <EmptyState
          title="No products match your filters"
          description={
            hasActiveFilters
              ? 'Try adjusting your search criteria or resetting filters.'
              : 'Start building your inventory catalog by registering your first product SKU.'
          }
          action={
            hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Reset Filters
              </Button>
            ) : permissions.canCreate ? (
              <Button variant="primary" size="sm" onClick={onOpenCreateModal}>
                Register First Product SKU
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Desktop Table View (>= 768px) */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Product SKU Catalog Table</caption>
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-4 py-3.5">
                      Product & SKU
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Category
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Cost / Selling
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Tax
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Available / On Hand
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Warehouse Stock
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-center">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filtered.map((prod) => {
                    const available = getProductAvailableStock(prod);
                    const threshold = getConfiguredReorderThreshold(prod);
                    const status = getProductStockStatus(prod, allowNegativeStock);
                    const statusTone =
                      status === 'archived'
                        ? 'neutral'
                        : status === 'out_of_stock'
                        ? 'error'
                        : status === 'low_stock'
                        ? 'warning'
                        : 'success';

                    const statusText =
                      status === 'archived'
                        ? 'Archived'
                        : status === 'out_of_stock'
                        ? 'Out of Stock'
                        : status === 'low_stock'
                        ? 'Low Stock'
                        : 'In Stock';

                    const allocs = warehouseAllocByProduct.get(prod.id) || [];
                    const selectedWhAlloc =
                      warehouseId !== 'all'
                        ? allocs.find((a) => String(a.warehouseId) === String(warehouseId))
                        : null;

                    return (
                      <tr
                        key={prod.id}
                        className="group hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                      >
                        {/* Product & SKU */}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <ProductImage
                              src={prod.imageUrl}
                              alt={prod.name}
                              className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                              fallbackClassName="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-800 dark:bg-slate-800"
                              iconClassName="h-5 w-5"
                            />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => onViewProduct360(prod)}
                                className="font-semibold text-slate-900 hover:text-indigo-600 dark:text-white dark:hover:text-indigo-400 text-left cursor-pointer"
                              >
                                {prod.name}
                              </button>
                              <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                                <span>{prod.sku}</span>
                                {prod.barcode && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{prod.barcode}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Category (clean unboxed text) */}
                        <td className="px-4 py-3.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                          {prod.category || 'General'}
                        </td>

                        {/* Cost & Selling Price */}
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(Number(prod.unitPrice) || 0)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Cost: {formatCurrency(Number(prod.purchasePrice) || 0)}
                          </div>
                        </td>

                        {/* Tax Rate */}
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                          {Number(prod.taxRate || 0).toFixed(2).replace(/\.00$/, '')}%
                        </td>

                        {/* Available / On Hand / Threshold */}
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                          <span
                            className={`font-bold ${
                              available <= 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : threshold !== null && available <= threshold
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {available}
                          </span>
                          <span className="text-xs text-slate-400"> / {prod.stockQuantity}</span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {threshold !== null ? `Min: ${threshold}` : 'No threshold'}
                          </span>
                        </td>

                        {/* Warehouse Stock */}
                        <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                          {selectedWhAlloc ? (
                            <div className="font-mono tabular-nums">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {selectedWhAlloc.available} avail
                              </span>
                              <span className="block text-[11px] text-slate-400">
                                {selectedWhAlloc.code} ({selectedWhAlloc.quantity} on hand)
                              </span>
                            </div>
                          ) : allocs.length > 0 ? (
                            <div className="space-y-0.5">
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {allocs.length} {allocs.length === 1 ? 'location' : 'locations'}
                              </span>
                              <span className="block text-[11px] text-slate-400 truncate max-w-[160px]">
                                {allocs.map((a) => `${a.code}: ${a.available}`).join(' · ')}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400">Central stock</span>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-4 py-3.5 text-center">
                          <StatusBadge tone={statusTone}>{statusText}</StatusBadge>
                        </td>

                        {/* Action Buttons */}
                        <td className="px-4 py-3.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => onViewProduct360(prod)}
                              title="View Product Details"
                              aria-label={`View details for ${prod.name}`}
                              className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            >
                              <Eye className="h-4 w-4" />
                            </button>

                            {permissions.canEdit && !prod.isArchived && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onAdjustStock(prod)}
                                  title="Adjust Stock Quantity"
                                  aria-label={`Adjust stock for ${prod.name}`}
                                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                >
                                  <SlidersHorizontal className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onEditProduct(prod)}
                                  title="Edit Product"
                                  aria-label={`Edit ${prod.name}`}
                                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                              </>
                            )}

                            {permissions.canDelete && (
                              <button
                                type="button"
                                onClick={() => onArchiveToggle(prod)}
                                title={prod.isArchived ? 'Restore Product' : 'Archive Product'}
                                aria-label={
                                  prod.isArchived
                                    ? `Restore ${prod.name}`
                                    : `Archive ${prod.name}`
                                }
                                className={`rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer ${
                                  prod.isArchived
                                    ? 'hover:text-emerald-600'
                                    : 'hover:text-rose-600'
                                }`}
                              >
                                {prod.isArchived ? (
                                  <RotateCcw className="h-4 w-4" />
                                ) : (
                                  <Archive className="h-4 w-4" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card View (< 768px) */}
          <div className="space-y-3 md:hidden">
            {filtered.map((prod) => {
              const available = getProductAvailableStock(prod);
              const threshold = getConfiguredReorderThreshold(prod);
              const status = getProductStockStatus(prod, allowNegativeStock);
              const statusTone =
                status === 'archived'
                  ? 'neutral'
                  : status === 'out_of_stock'
                  ? 'error'
                  : status === 'low_stock'
                  ? 'warning'
                  : 'success';

              const statusText =
                status === 'archived'
                  ? 'Archived'
                  : status === 'out_of_stock'
                  ? 'Out of Stock'
                  : status === 'low_stock'
                  ? 'Low Stock'
                  : 'In Stock';

              const allocs = warehouseAllocByProduct.get(prod.id) || [];

              return (
                <div
                  key={prod.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <ProductImage
                        src={prod.imageUrl}
                        alt={prod.name}
                        className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                        fallbackClassName="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 dark:border-slate-800 dark:bg-slate-800"
                        iconClassName="h-6 w-6"
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onViewProduct360(prod)}
                          className="text-left font-bold text-slate-900 hover:text-indigo-600 dark:text-white truncate block max-w-full"
                        >
                          {prod.name}
                        </button>
                        <p className="font-mono text-xs text-slate-500">
                          {prod.sku} · {prod.category || 'General'}
                        </p>
                      </div>
                    </div>
                    <StatusBadge tone={statusTone}>{statusText}</StatusBadge>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs font-mono tabular-nums dark:bg-slate-800/50">
                    <div>
                      <span className="font-sans text-slate-500">Selling:</span>{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {formatCurrency(Number(prod.unitPrice) || 0)}
                      </strong>
                    </div>
                    <div>
                      <span className="font-sans text-slate-500">Cost:</span>{' '}
                      <strong className="text-slate-700 dark:text-slate-300">
                        {formatCurrency(Number(prod.purchasePrice) || 0)}
                      </strong>
                    </div>
                    <div>
                      <span className="font-sans text-slate-500">Available:</span>{' '}
                      <strong
                        className={
                          available <= 0
                            ? 'text-rose-600'
                            : threshold !== null && available <= threshold
                            ? 'text-amber-600'
                            : 'text-emerald-600'
                        }
                      >
                        {available} / {prod.stockQuantity}
                      </strong>
                    </div>
                    <div>
                      <span className="font-sans text-slate-500">Tax / Min:</span>{' '}
                      <strong className="text-slate-700 dark:text-slate-300">
                        {Number(prod.taxRate || 0).toFixed(0)}% · {threshold !== null ? threshold : '—'}
                      </strong>
                    </div>
                  </div>

                  {allocs.length > 0 && (
                    <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      Warehouses: {allocs.map((a) => `${a.code} (${a.available})`).join(' · ')}
                    </p>
                  )}

                  {/* Mobile Actions with >=44px touch targets */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => onViewProduct360(prod)}
                      className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Eye className="h-4 w-4" /> Details
                    </button>
                    {permissions.canEdit && !prod.isArchived && (
                      <>
                        <button
                          type="button"
                          onClick={() => onAdjustStock(prod)}
                          className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <SlidersHorizontal className="h-4 w-4" /> Adjust
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditProduct(prod)}
                          className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          <Edit3 className="h-4 w-4" /> Edit
                        </button>
                      </>
                    )}
                    {permissions.canDelete && (
                      <button
                        type="button"
                        onClick={() => onArchiveToggle(prod)}
                        aria-label={prod.isArchived ? `Restore ${prod.name}` : `Archive ${prod.name}`}
                        className={`flex min-h-[44px] items-center justify-center rounded-lg border px-3 text-xs font-semibold ${
                          prod.isArchived
                            ? 'border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400'
                            : 'border-rose-200 text-rose-700 dark:border-rose-800 dark:text-rose-400'
                        }`}
                      >
                        {prod.isArchived ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Accessible Table Pagination */}
          <TablePagination
            currentPage={currentPage}
            totalItems={totalCount}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
};
