import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Edit3,
  Eye,
  MapPin,
  Plus,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import {
  buildWarehouseSummary,
  InventoryPermissions,
  ProductRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Button } from '../../ui/Button.tsx';
import { StatusBadge } from '../../ui/Card.tsx';
import { EmptyState } from '../../ui/Feedback.tsx';
import { Input } from '../../ui/FormControls.tsx';

interface WarehousesTabProps {
  warehouses: WarehouseRecord[];
  products: ProductRecord[];
  warehouseStock: WarehouseStockRecord[];
  permissions: InventoryPermissions;
  formatCurrency: (amount: number | string) => string;
  onOpenCreateWarehouse: () => void;
  onOpenTransferModal: () => void;
  onViewWarehouseDetails: (warehouse: WarehouseRecord) => void;
  onEditWarehouse: (warehouse: WarehouseRecord) => void;
}

export const WarehousesTab: React.FC<WarehousesTabProps> = ({
  warehouses,
  products,
  warehouseStock,
  permissions,
  formatCurrency,
  onOpenCreateWarehouse,
  onOpenTransferModal,
  onViewWarehouseDetails,
  onEditWarehouse,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'archived'>('all');

  const activeWarehousesCount = useMemo(
    () => warehouses.filter((w) => w.status === 'active').length,
    [warehouses]
  );

  const filteredWarehouses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return warehouses.filter((wh) => {
      if (statusFilter !== 'all' && wh.status !== statusFilter) return false;
      if (!q) return true;
      return (
        wh.name.toLowerCase().includes(q) ||
        wh.code.toLowerCase().includes(q) ||
        wh.location.toLowerCase().includes(q) ||
        (wh.managerName || '').toLowerCase().includes(q)
      );
    });
  }, [warehouses, search, statusFilter]);

  const summaries = useMemo(() => {
    return filteredWarehouses.map((wh) => {
      return (
        buildWarehouseSummary(wh.id, warehouses, products, warehouseStock) || {
          warehouse: wh,
          totalSkusStocked: 0,
          totalUnitsOnHand: 0,
          totalValuationCost: 0,
          stockAllocations: [],
        }
      );
    });
  }, [filteredWarehouses, warehouses, products, warehouseStock]);

  return (
    <div className="space-y-4">
      {/* Top Header & Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Warehouses & Fulfillment Facilities ({warehouses.length})
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeWarehousesCount} active {activeWarehousesCount === 1 ? 'facility' : 'facilities'} eligible for Sales Order fulfillment and stock transfers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canEdit && activeWarehousesCount > 1 && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenTransferModal}
              leftIcon={<ArrowLeftRight className="h-4 w-4" />}
            >
              Transfer Stock
            </Button>
          )}

          {permissions.canCreate && (
            <Button
              variant="primary"
              size="sm"
              onClick={onOpenCreateWarehouse}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Add Warehouse
            </Button>
          )}
        </div>
      </div>

      {/* Filter & Search Bar */}
      {warehouses.length > 0 && (
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 z-10" />
            <Input
              placeholder="Search warehouses by name, code, city, manager..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 w-full"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Clear warehouse search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(['all', 'active', 'inactive', 'archived'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`min-h-[34px] rounded-lg px-2.5 py-1 font-semibold capitalize transition cursor-pointer ${
                  statusFilter === status
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {status === 'all' ? 'All Facilities' : status}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Warehouse Cards Grid */}
      {warehouses.length === 0 ? (
        <EmptyState
          title="No warehouses configured"
          description="Register your first physical storage location or fulfillment center to track stock by facility."
          action={
            permissions.canCreate ? (
              <Button variant="primary" size="sm" onClick={onOpenCreateWarehouse}>
                Add Central Warehouse
              </Button>
            ) : undefined
          }
        />
      ) : summaries.length === 0 ? (
        <EmptyState
          title="No warehouses match your filter"
          description="Try clearing your search term or selecting a different operational status."
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
              }}
            >
              Reset Filters
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {summaries.map(({ warehouse, totalSkusStocked, totalUnitsOnHand, totalValuationCost }) => (
            <div
              key={warehouse.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
            >
              <div>
                {/* Header: Code & Status */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-sm font-bold tracking-wider text-slate-900 dark:text-white">
                      {warehouse.code}
                    </span>
                    {warehouse.isDefault && (
                      <>
                        <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                        <span className="font-semibold text-sky-600 dark:text-sky-400">
                          Default
                        </span>
                      </>
                    )}
                  </div>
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

                {/* Facility Name & Location */}
                <h4 className="mt-2 text-base font-bold text-slate-900 dark:text-white">
                  {warehouse.name}
                </h4>
                <p className="mt-1 flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span>{warehouse.location}</span>
                </p>

                {warehouse.managerName && (
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                    Manager: {warehouse.managerName}
                  </p>
                )}

                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {warehouse.status === 'active'
                    ? 'Eligible for Sales Order fulfillment'
                    : 'Paused / Closed — excluded from order fulfillment'}
                </p>

                {/* Metrics */}
                <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-center text-xs font-mono tabular-nums dark:bg-slate-800/50">
                  <div>
                    <span className="block font-sans text-slate-400">SKUs</span>
                    <strong className="text-sm font-bold text-slate-900 dark:text-white">
                      {totalSkusStocked}
                    </strong>
                  </div>
                  <div>
                    <span className="block font-sans text-slate-400">Units</span>
                    <strong className="text-sm font-bold text-indigo-600 dark:text-indigo-400">
                      {totalUnitsOnHand}
                    </strong>
                  </div>
                  <div>
                    <span className="block font-sans text-slate-400">Valuation</span>
                    <strong className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {formatCurrency(totalValuationCost)}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="mt-5 flex items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1"
                  onClick={() => onViewWarehouseDetails(warehouse)}
                  leftIcon={<Eye className="h-3.5 w-3.5" />}
                >
                  View Stock
                </Button>

                {permissions.canEdit && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onEditWarehouse(warehouse)}
                    leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                  >
                    Edit
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
