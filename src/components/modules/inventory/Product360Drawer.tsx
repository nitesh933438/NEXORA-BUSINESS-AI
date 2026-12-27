import React, { useMemo } from 'react';
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Edit3,
  ExternalLink,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  Warehouse,
} from 'lucide-react';
import {
  buildProduct360Profile,
  getConfiguredReorderThreshold,
  InventoryPermissions,
  InventoryTransactionRecord,
  ProductRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Drawer } from '../../ui/Drawer.tsx';
import { Button } from '../../ui/Button.tsx';
import { StatusBadge } from '../../ui/Card.tsx';
import { ProductImage } from '../../ui/ProductImage.tsx';

interface Product360DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  productId: number | null;
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  warehouseStock: WarehouseStockRecord[];
  transactions: InventoryTransactionRecord[];
  permissions: InventoryPermissions;
  allowNegativeStock?: boolean;
  formatCurrency: (amount: number | string) => string;
  onEditProduct: (product: ProductRecord) => void;
  onAdjustStock: (product: ProductRecord) => void;
  onArchiveToggle: (product: ProductRecord) => void;
  onTransferStock?: (product: ProductRecord) => void;
  onNavigateToSalesOrders?: () => void;
}

export const Product360Drawer: React.FC<Product360DrawerProps> = ({
  isOpen,
  onClose,
  productId,
  products,
  warehouses,
  warehouseStock,
  transactions,
  permissions,
  allowNegativeStock = false,
  formatCurrency,
  onEditProduct,
  onAdjustStock,
  onArchiveToggle,
  onTransferStock,
  onNavigateToSalesOrders,
}) => {
  const profile = useMemo(() => {
    if (!productId) return null;
    return buildProduct360Profile(
      productId,
      products,
      warehouses,
      warehouseStock,
      transactions,
      allowNegativeStock
    );
  }, [productId, products, warehouses, warehouseStock, transactions, allowNegativeStock]);

  if (!isOpen || !profile) return null;

  const {
    product,
    unitCost,
    unitPrice,
    availableStock,
    costValuation,
    profitMarginPercent,
    stockStatus,
    warehouseAllocations,
    unallocatedStock,
    recentTransactions,
  } = profile;

  const threshold = getConfiguredReorderThreshold(product);

  const statusTone =
    stockStatus === 'archived'
      ? 'neutral'
      : stockStatus === 'out_of_stock'
      ? 'error'
      : stockStatus === 'low_stock'
      ? 'warning'
      : 'success';

  const statusLabel =
    stockStatus === 'archived'
      ? 'Archived'
      : stockStatus === 'out_of_stock'
      ? 'Out of Stock'
      : stockStatus === 'low_stock'
      ? 'Low Stock Warning'
      : 'In Stock & Healthy';

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={`Product details for ${product.name}`}
      title={product.name}
      eyebrow={`SKU: ${product.sku} · Category: ${product.category || 'General'}`}
      size="xl"
    >
      <div className="space-y-6 pb-8">
        {/* Header Summary Card */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              <ProductImage
                src={product.imageUrl}
                alt={product.name}
                className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                fallbackClassName="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500"
                iconClassName="h-8 w-8"
              />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold tracking-wider text-slate-900 dark:text-white">
                    {product.sku}
                  </span>
                  <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
                  {product.barcode && (
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                      <Tag className="h-3.5 w-3.5" /> Barcode: {product.barcode}
                    </span>
                  )}
                </div>
                <h3 className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
                  {product.name}
                </h3>
                {product.description && (
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {product.description}
                  </p>
                )}
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex flex-wrap items-center gap-2">
              {permissions.canEdit && !product.isArchived && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onAdjustStock(product)}
                    leftIcon={<SlidersHorizontal className="h-4 w-4" />}
                  >
                    Adjust Stock
                  </Button>
                  {onTransferStock && warehouses.filter((w) => w.status === 'active').length > 1 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onTransferStock(product)}
                      leftIcon={<ArrowLeftRight className="h-4 w-4" />}
                    >
                      Transfer
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onEditProduct(product)}
                    leftIcon={<Edit3 className="h-4 w-4" />}
                  >
                    Edit
                  </Button>
                </>
              )}
              {permissions.canDelete && (
                <Button
                  size="sm"
                  variant={product.isArchived ? 'outline' : 'danger'}
                  onClick={() => onArchiveToggle(product)}
                  leftIcon={product.isArchived ? <RotateCcw className="h-4 w-4" /> : undefined}
                >
                  {product.isArchived ? 'Restore' : 'Archive'}
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Commercial & Stock Metrics Grid */}
        <div>
          <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Stock & Commercial Metrics
          </h4>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Units On Hand
              </span>
              <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
                {product.stockQuantity}
              </p>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Reserved: {product.reservedQuantity || 0}
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Available to Sell
              </span>
              <p
                className={`mt-1 font-mono tabular-nums text-xl font-bold ${
                  availableStock <= 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : threshold !== null && availableStock <= threshold
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {availableStock}
              </p>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {threshold !== null ? `Reorder Level: ${threshold}` : 'No reorder threshold'}
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Purchase Cost (Unit)
              </span>
              <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
                {formatCurrency(unitCost)}
              </p>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Total Cost: {formatCurrency(costValuation)}
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Selling Price (Unit)
              </span>
              <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
                {formatCurrency(unitPrice)}
              </p>
              <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                Margin: {profitMarginPercent}% · Tax: {product.taxRate}%
              </span>
            </div>
          </div>
        </div>

        {/* Warehouse Stock Breakdown */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Multi-Warehouse Distribution ({warehouseAllocations.length} Locations)
            </h4>
            {unallocatedStock > 0 && (
              <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                {unallocatedStock} units unallocated to a warehouse
              </span>
            )}
            {unallocatedStock < 0 && (
              <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                Central ledger deficit: {unallocatedStock} units (central fulfillment exceeded unallocated stock)
              </span>
            )}
          </div>

          {warehouseAllocations.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
              No specific warehouse allocations recorded. All units are currently in central inventory.
            </div>
          ) : (
            <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="overflow-x-auto w-full">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Product stock distribution across warehouses</caption>
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                    <tr>
                      <th scope="col" className="px-4 py-3">
                        Warehouse
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Location
                      </th>
                      <th scope="col" className="px-4 py-3 text-right">
                        On Hand
                      </th>
                      <th scope="col" className="px-4 py-3 text-right">
                        Reserved
                      </th>
                      <th scope="col" className="px-4 py-3 text-right">
                        Available
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {warehouseAllocations.map((alloc) => (
                      <tr key={alloc.warehouseId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                          <div className="flex items-center gap-1.5">
                            <Warehouse className="h-4 w-4 text-slate-400" />
                            <span>{alloc.warehouseName}</span>
                            {alloc.isDefault && (
                              <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                                · Default
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                            {alloc.warehouseCode}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                          {alloc.location}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {alloc.quantity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {alloc.reservedQuantity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                          {alloc.availableQuantity}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Immutable Inventory Movement Ledger for this Product */}
        <div>
          <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Recent Stock Movement Ledger ({recentTransactions.length} Transactions)
          </h4>

          {recentTransactions.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
              No stock movements recorded for this product yet.
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {recentTransactions.map((tx) => {
                const isPositive = tx.type === 'in' || tx.type === 'release_reserve';
                const isNegative = tx.type === 'out' || tx.type === 'reserve';

                return (
                  <div
                    key={tx.id}
                    className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          isPositive
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                            : isNegative
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-400'
                            : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-400'
                        }`}
                      >
                        {isPositive ? (
                          <ArrowDownRight className="h-4 w-4" />
                        ) : isNegative ? (
                          <ArrowUpRight className="h-4 w-4" />
                        ) : (
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                        )}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {tx.type.toUpperCase()}
                          </span>
                          <span className="font-mono tabular-nums text-xs text-slate-400">
                            · {new Date(tx.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                          {tx.reason || tx.referenceNote || 'Stock adjustment'}
                        </p>
                        {tx.referenceId && (
                          tx.referenceType === 'sales_order' && onNavigateToSalesOrders ? (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onNavigateToSalesOrders();
                              }}
                              className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400 cursor-pointer"
                            >
                              Sales Order #{tx.referenceId}
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              Ref: {tx.referenceType} #{tx.referenceId}
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums">
                      <span
                        className={`text-sm font-bold ${
                          isPositive
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isNegative
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {isPositive ? `+${tx.quantity}` : isNegative ? `-${tx.quantity}` : tx.quantity} units
                      </span>
                      {tx.actorEmail && (
                        <p className="font-sans text-[11px] text-slate-400 dark:text-slate-500">
                          By: {tx.actorEmail}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
};
