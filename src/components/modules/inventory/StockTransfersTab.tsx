import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Eye,
  PackageCheck,
  Plus,
  Search,
  Send,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import {
  InventoryPermissions,
  StockTransferRecord,
  WarehouseRecord,
} from '../../../lib/inventoryModule.ts';
import { Button } from '../../ui/Button.tsx';
import { StatusBadge } from '../../ui/Card.tsx';
import { EmptyState } from '../../ui/Feedback.tsx';
import { Input, Select } from '../../ui/FormControls.tsx';

interface StockTransfersTabProps {
  transfers: StockTransferRecord[];
  warehouses: WarehouseRecord[];
  permissions: InventoryPermissions;
  onOpenCreateTransfer: () => void;
  onViewTransfer: (transfer: StockTransferRecord) => void;
  onOpenDispatch: (transfer: StockTransferRecord) => void;
  onOpenReceive: (transfer: StockTransferRecord) => void;
  onCancelTransfer: (transfer: StockTransferRecord) => void;
}

export const StockTransfersTab: React.FC<StockTransfersTabProps> = ({
  transfers,
  warehouses,
  permissions,
  onOpenCreateTransfer,
  onViewTransfer,
  onOpenDispatch,
  onOpenReceive,
  onCancelTransfer,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('all');

  const activeWarehousesCount = useMemo(
    () => warehouses.filter((w) => w.status === 'active').length,
    [warehouses]
  );

  const stats = useMemo(() => {
    let draft = 0;
    let inTransit = 0;
    let partial = 0;
    let received = 0;
    for (const t of transfers) {
      const st = String(t.status || '').toLowerCase();
      if (st === 'draft') draft++;
      else if (st === 'in_transit' || st === 'dispatched') inTransit++;
      else if (st === 'partially_received') partial++;
      else if (st === 'received') received++;
    }
    return { total: transfers.length, draft, inTransit, partial, received };
  }, [transfers]);

  const filteredTransfers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transfers.filter((t) => {
      const st = String(t.status || '').toLowerCase();
      if (statusFilter !== 'all') {
        if (statusFilter === 'in_transit') {
          if (st !== 'in_transit' && st !== 'dispatched') return false;
        } else if (st !== statusFilter) {
          return false;
        }
      }
      if (warehouseFilter !== 'all') {
        const whId = Number(warehouseFilter);
        if (t.fromWarehouseId !== whId && t.toWarehouseId !== whId) return false;
      }
      if (!q) return true;
      const matchesHeader =
        t.transferNumber.toLowerCase().includes(q) ||
        (t.carrierName || '').toLowerCase().includes(q) ||
        (t.trackingNumber || '').toLowerCase().includes(q) ||
        (t.fromWarehouse?.name || '').toLowerCase().includes(q) ||
        (t.toWarehouse?.name || '').toLowerCase().includes(q);
      if (matchesHeader) return true;
      return (t.items || []).some(
        (it) =>
          it.productName.toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q)
      );
    });
  }, [transfers, search, statusFilter, warehouseFilter]);

  return (
    <div className="space-y-4">
      {/* Header & Primary Action */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Two-Stage Inter-Warehouse Transfers ({transfers.length})
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track stock manifests across Draft, Dispatched / In-Transit, Partial Receipt, and Completed states
          </p>
        </div>

        {permissions.canEdit && (
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={onOpenCreateTransfer}
            disabled={activeWarehousesCount < 2}
          >
            New Stock Transfer
          </Button>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs text-slate-500 block">Draft Manifests</span>
          <span className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900 dark:text-white">
            {stats.draft}
          </span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs text-slate-500 block">In Transit</span>
          <span className="mt-1 font-mono text-xl font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
            {stats.inTransit}
          </span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs text-slate-500 block">Partially Received</span>
          <span className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {stats.partial}
          </span>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs text-slate-500 block">Completed Receipts</span>
          <span className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
            {stats.received}
          </span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: 'All' },
            { id: 'draft', label: 'Draft' },
            { id: 'in_transit', label: 'In Transit' },
            { id: 'partially_received', label: 'Partial' },
            { id: 'received', label: 'Received' },
            { id: 'cancelled', label: 'Cancelled' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
            >
              <option value="all">All Warehouses</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </Select>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 z-10" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search transfer #, SKU, carrier..."
              className="pl-9"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Transfers Table */}
      {filteredTransfers.length === 0 ? (
        <EmptyState
          icon={<Truck className="h-6 w-6" />}
          title="No stock transfers found"
          description={
            transfers.length === 0
              ? 'Create a two-stage stock transfer to track inventory moving between origin and destination warehouses.'
              : 'No stock transfers match your active search or status filters.'
          }
          action={
            permissions.canEdit && activeWarehousesCount >= 2 ? (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={onOpenCreateTransfer}
              >
                Create First Transfer
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-950/50">
                <th className="py-3 px-4">Transfer #</th>
                <th className="py-3 px-4">Origin → Destination</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Line Items</th>
                <th className="py-3 px-4 text-right">Dispatched / Recv</th>
                <th className="py-3 px-4">Carrier & Tracking</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs dark:divide-slate-800">
              {filteredTransfers.map((t) => {
                const st = String(t.status || '').toLowerCase();
                const items = t.items || [];
                const reqTotal = items.reduce((s, i) => s + (Number(i.requestedQuantity) || 0), 0);
                const dispTotal = items.reduce((s, i) => s + (Number(i.dispatchedQuantity) || 0), 0);
                const recTotal = items.reduce((s, i) => s + (Number(i.receivedQuantity) || 0), 0);
                const dmgTotal = items.reduce((s, i) => s + (Number(i.damagedQuantity) || 0), 0);

                return (
                  <tr
                    key={t.id}
                    className="hover:bg-slate-50/80 transition-colors dark:hover:bg-slate-800/40"
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onViewTransfer(t)}
                        className="font-mono font-bold text-indigo-600 hover:underline dark:text-indigo-400 cursor-pointer"
                      >
                        {t.transferNumber}
                      </button>
                      <div className="text-[11px] text-slate-400">
                        {new Date(t.createdAt).toLocaleDateString()}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <span>{t.fromWarehouse?.name || `WH #${t.fromWarehouseId}`}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span>{t.toWarehouse?.name || `WH #${t.toWarehouseId}`}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {t.fromWarehouse?.code || ''} → {t.toWarehouse?.code || ''}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <StatusBadge
                        tone={
                          st === 'received'
                            ? 'success'
                            : st === 'in_transit' || st === 'dispatched'
                              ? 'info'
                              : st === 'partially_received'
                                ? 'warning'
                                : st === 'cancelled'
                                  ? 'error'
                                  : 'neutral'
                        }
                      >
                        {st.replace(/_/g, ' ').toUpperCase()}
                      </StatusBadge>
                    </td>

                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {items.length} {items.length === 1 ? 'SKU' : 'SKUs'}
                      </span>
                      <div className="text-[11px] text-slate-400">{reqTotal} units req.</div>
                    </td>

                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {dispTotal} / {recTotal}
                      </span>
                      {dmgTotal > 0 && (
                        <div className="text-[11px] text-amber-600 dark:text-amber-400">
                          {dmgTotal} damaged
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      {t.carrierName || t.trackingNumber ? (
                        <div>
                          <div className="font-medium text-slate-700 dark:text-slate-300">
                            {t.carrierName || 'Carrier'}
                          </div>
                          {t.trackingNumber && (
                            <div className="font-mono text-[11px] text-slate-400">
                              #{t.trackingNumber}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          leftIcon={<Eye className="h-3.5 w-3.5" />}
                          onClick={() => onViewTransfer(t)}
                        >
                          View
                        </Button>

                        {permissions.canEdit && st === 'draft' && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              leftIcon={<Send className="h-3.5 w-3.5" />}
                              onClick={() => onOpenDispatch(t)}
                            >
                              Dispatch
                            </Button>
                            <button
                              type="button"
                              onClick={() => onCancelTransfer(t)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50 dark:border-slate-800 dark:hover:bg-rose-950/40"
                              title="Cancel draft transfer"
                            >
                              <XCircle className="h-4 w-4" />
                            </button>
                          </>
                        )}

                        {permissions.canEdit &&
                          ['dispatched', 'in_transit', 'partially_received'].includes(st) && (
                            <Button
                              variant="primary"
                              size="sm"
                              leftIcon={<PackageCheck className="h-3.5 w-3.5" />}
                              onClick={() => onOpenReceive(t)}
                            >
                              Receive
                            </Button>
                          )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
