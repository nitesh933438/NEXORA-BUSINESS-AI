import React, { useMemo } from 'react';
import {
  ArrowLeftRight,
  Boxes,
  Building,
  CheckCircle2,
  DollarSign,
  Edit3,
  Eye,
  MapPin,
  Plus,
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
import { Button } from '../../ui/Button.tsx';
import { StatusBadge } from '../../ui/Card.tsx';
import { EmptyState } from '../../ui/Feedback.tsx';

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
  // Pre-calculate metrics for each warehouse
  const summaries = useMemo(() => {
    return warehouses.map((wh) => {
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
  }, [warehouses, products, warehouseStock]);

  return (
    <div className="space-y-4">
      {/* Top Header & Actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-900 dark:text-white">
            Multi-Location Warehouses & Facilities ({warehouses.length})
          </h3>
          <p className="text-xs text-slate-500">
            Manage physical hubs, regional distribution centers, and inter-facility stock transfers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {permissions.canEdit && warehouses.length > 1 && (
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
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {summaries.map(({ warehouse, totalSkusStocked, totalUnitsOnHand, totalValuationCost }) => (
            <div
              key={warehouse.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
            >
              <div>
                {/* Header: Code & Status */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold tracking-wider text-slate-900 dark:text-white">
                      {warehouse.code}
                    </span>
                    {warehouse.isDefault && (
                      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
                        DEFAULT
                      </span>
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

                {/* Metrics */}
                <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-center text-xs dark:bg-slate-800/50">
                  <div>
                    <span className="block text-slate-400">SKUs</span>
                    <strong className="text-sm font-bold text-slate-900 dark:text-white">
                      {totalSkusStocked}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-slate-400">Units</span>
                    <strong className="text-sm font-bold text-indigo-600 dark:text-indigo-400">
                      {totalUnitsOnHand}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-slate-400">Valuation</span>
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
