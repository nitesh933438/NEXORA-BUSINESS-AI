import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Edit3,
  MapPin,
  Search,
  SlidersHorizontal,
  UserCheck,
  Warehouse,
} from 'lucide-react';
import {
  buildWarehouseSummary,
  InventoryPermissions,
  ProductRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Drawer } from '../../ui/Drawer.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input } from '../../ui/FormControls.tsx';
import { StatusBadge } from '../../ui/Card.tsx';

interface WarehouseInventoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  warehouseId: number | null;
  warehouses: WarehouseRecord[];
  products: ProductRecord[];
  warehouseStock: WarehouseStockRecord[];
  permissions: InventoryPermissions;
  formatCurrency: (amount: number | string) => string;
  onEditWarehouse: (warehouse: WarehouseRecord) => void;
  onAdjustProductStock?: (product: ProductRecord) => void;
  onTransferStock?: (product: ProductRecord) => void;
  onViewProduct360?: (product: ProductRecord) => void;
}

export const WarehouseInventoryDrawer: React.FC<WarehouseInventoryDrawerProps> = ({
  isOpen,
  onClose,
  warehouseId,
  warehouses,
  products,
  warehouseStock,
  permissions,
  formatCurrency,
  onEditWarehouse,
  onAdjustProductStock,
  onTransferStock,
  onViewProduct360,
}) => {
  const [search, setSearch] = useState('');

  const summary = useMemo(() => {
    if (!warehouseId) return null;
    return buildWarehouseSummary(warehouseId, warehouses, products, warehouseStock);
  }, [warehouseId, warehouses, products, warehouseStock]);

  if (!isOpen || !summary) return null;

  const { warehouse, totalSkusStocked, totalUnitsOnHand, totalValuationCost, stockAllocations } =
    summary;

  const filteredAllocations = stockAllocations.filter((item) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.product.name.toLowerCase().includes(q) ||
      item.product.sku.toLowerCase().includes(q) ||
      item.product.category.toLowerCase().includes(q)
    );
  });

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={`Inventory for ${warehouse.name}`}
      title={warehouse.name}
      eyebrow={`Warehouse Code: ${warehouse.code} · ${warehouse.location}`}
      size="xl"
    >
      <div className="space-y-6 pb-8">
        {/* Facility Header Card */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-5 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-400">
                <Warehouse className="h-6 w-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold tracking-wider text-slate-900 dark:text-white">
                    {warehouse.code}
                  </span>
                  {warehouse.isDefault && (
                    <span className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                      · Default Facility
                    </span>
                  )}
                  <StatusBadge
                    tone={
                      warehouse.status === 'active'
                        ? 'success'
                        : warehouse.status === 'inactive'
                        ? 'warning'
                        : 'neutral'
                    }
                  >
                    {warehouse.status.toUpperCase()}
                  </StatusBadge>
                </div>
                <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                  {warehouse.name}
                </h3>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" />
                  {warehouse.location}
                </p>
                {warehouse.managerName && (
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                    Manager: {warehouse.managerName}
                  </p>
                )}
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {warehouse.status === 'active'
                    ? 'Active fulfillment warehouse — available in Sales Order fulfillment and stock transfers.'
                    : 'Inactive or archived facility — excluded from new Sales Order fulfillment and stock movements.'}
                </p>
              </div>
            </div>

            {permissions.canEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onEditWarehouse(warehouse)}
                leftIcon={<Edit3 className="h-4 w-4" />}
              >
                Edit Facility
              </Button>
            )}
          </div>
        </div>

        {/* Warehouse Metrics Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              SKUs Stocked
            </span>
            <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
              {totalSkusStocked}
            </p>
            <span className="text-xs text-slate-500 dark:text-slate-400">Distinct products</span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Units In Stock
            </span>
            <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
              {totalUnitsOnHand}
            </p>
            <span className="text-xs text-slate-500 dark:text-slate-400">Physical inventory</span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Inventory Cost Value
            </span>
            <p className="mt-1 font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
              {formatCurrency(totalValuationCost)}
            </p>
            <span className="text-xs text-slate-500 dark:text-slate-400">At purchase cost</span>
          </div>
        </div>

        {/* Product Stock Table */}
        <div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Stocked Inventory Catalog ({filteredAllocations.length} SKUs)
            </h4>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 z-10" />
              <Input
                placeholder="Search products in warehouse..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 text-xs"
              />
            </div>
          </div>

          {filteredAllocations.length === 0 ? (
            <div className="mt-3 rounded-lg border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
              {search
                ? 'No matching products found in this warehouse.'
                : 'No inventory currently stored in this warehouse facility.'}
            </div>
          ) : (
            <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="overflow-x-auto w-full">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Inventory products stored in {warehouse.name}</caption>
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                    <tr>
                      <th scope="col" className="px-4 py-3">
                        SKU & Product
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Category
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
                      <th scope="col" className="px-4 py-3 text-right">
                        Valuation
                      </th>
                      {permissions.canEdit && (
                        <th scope="col" className="px-4 py-3 text-right">
                          Actions
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredAllocations.map((item) => (
                      <tr
                        key={item.product.id}
                        className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30"
                      >
                        <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">
                          <div className="font-mono text-xs text-indigo-600 dark:text-indigo-400">
                            {item.product.sku}
                          </div>
                          {onViewProduct360 ? (
                            <button
                              type="button"
                              onClick={() => onViewProduct360(item.product)}
                              className="text-sm font-semibold hover:text-indigo-600 dark:hover:text-indigo-400 text-left cursor-pointer"
                            >
                              {item.product.name}
                            </button>
                          ) : (
                            <div className="text-sm">{item.product.name}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                          {item.product.category || 'General'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {item.quantity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                          {item.reservedQuantity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                          {item.availableQuantity}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                          {formatCurrency(item.costValuation)}
                        </td>
                        {permissions.canEdit && (
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {onAdjustProductStock && (
                                <button
                                  type="button"
                                  onClick={() => onAdjustProductStock(item.product)}
                                  title="Adjust Stock"
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                >
                                  <SlidersHorizontal className="h-4 w-4" />
                                </button>
                              )}
                              {onTransferStock && warehouses.filter((w) => w.status === 'active').length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => onTransferStock(item.product)}
                                  title="Transfer Stock to another facility"
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                >
                                  <ArrowLeftRight className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
};
