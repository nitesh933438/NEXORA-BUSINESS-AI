import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  PackageCheck,
  Send,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import {
  InventoryPermissions,
  InventoryTransactionRecord,
  StockTransferRecord,
} from '../../../lib/inventoryModule.ts';
import { Button } from '../../ui/Button.tsx';
import { StatusBadge } from '../../ui/Card.tsx';

interface StockTransferDetailDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  transfer: StockTransferRecord | null;
  transactions: InventoryTransactionRecord[];
  permissions: InventoryPermissions;
  formatCurrency: (amount: number | string) => string;
  onOpenDispatch: (transfer: StockTransferRecord) => void;
  onOpenReceive: (transfer: StockTransferRecord) => void;
  onCancelTransfer: (transfer: StockTransferRecord) => void;
}

export const StockTransferDetailDrawer: React.FC<StockTransferDetailDrawerProps> = ({
  isOpen,
  onClose,
  transfer,
  transactions,
  permissions,
  formatCurrency,
  onOpenDispatch,
  onOpenReceive,
  onCancelTransfer,
}) => {
  if (!isOpen || !transfer) return null;

  const statusLower = String(transfer.status || 'draft').toLowerCase();
  const canDispatch = permissions.canEdit && statusLower === 'draft';
  const canCancel = permissions.canEdit && statusLower === 'draft';
  const canReceive =
    permissions.canEdit &&
    ['dispatched', 'in_transit', 'partially_received'].includes(statusLower);

  const linkedTransactions = transactions.filter(
    (tx) =>
      String(tx.referenceId) === String(transfer.id) &&
      ['transfer_dispatch', 'stock_transfer_receive', 'transfer_discrepancy'].includes(
        String(tx.referenceType || '')
      )
  );

  const items = transfer.items || [];
  const totalRequested = items.reduce((s, i) => s + (Number(i.requestedQuantity) || 0), 0);
  const totalDispatched = items.reduce((s, i) => s + (Number(i.dispatchedQuantity) || 0), 0);
  const totalReceived = items.reduce((s, i) => s + (Number(i.receivedQuantity) || 0), 0);
  const totalDamaged = items.reduce((s, i) => s + (Number(i.damagedQuantity) || 0), 0);

  const resolveStatusTone = (st: string) => {
    const s = st.toLowerCase();
    if (s === 'received') return 'success' as const;
    if (s === 'in_transit' || s === 'dispatched') return 'info' as const;
    if (s === 'partially_received') return 'warning' as const;
    if (s === 'cancelled') return 'error' as const;
    return 'neutral' as const;
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs">
      <div className="relative flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {transfer.transferNumber}
              </h3>
              <StatusBadge tone={resolveStatusTone(transfer.status)}>
                {String(transfer.status || 'draft').replace(/_/g, ' ').toUpperCase()}
              </StatusBadge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Created {new Date(transfer.createdAt).toLocaleString()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {/* Route Card */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-3 sm:items-center dark:border-slate-800 dark:bg-slate-950/50">
            <div>
              <span className="text-[11px] font-semibold text-slate-400 block">Source Origin</span>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {transfer.fromWarehouse?.name || `Warehouse #${transfer.fromWarehouseId}`}
              </div>
              <div className="text-xs font-mono text-slate-500">
                {transfer.fromWarehouse?.code || ''} · {transfer.fromWarehouse?.location || ''}
              </div>
            </div>

            <div className="flex flex-col items-center justify-center text-slate-400">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <Truck className="h-4 w-4" />
                <ArrowRight className="h-4 w-4" />
              </div>
              {transfer.carrierName && (
                <span className="mt-1 text-[11px] text-slate-500">{transfer.carrierName}</span>
              )}
              {transfer.trackingNumber && (
                <span className="font-mono text-[11px] text-slate-500">
                  #{transfer.trackingNumber}
                </span>
              )}
            </div>

            <div className="sm:text-right">
              <span className="text-[11px] font-semibold text-slate-400 block">
                Destination Facility
              </span>
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {transfer.toWarehouse?.name || `Warehouse #${transfer.toWarehouseId}`}
              </div>
              <div className="text-xs font-mono text-slate-500">
                {transfer.toWarehouse?.code || ''} · {transfer.toWarehouse?.location || ''}
              </div>
            </div>
          </div>

          {/* Summary Counters */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="text-[11px] text-slate-500 block">Requested</span>
              <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {totalRequested}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="text-[11px] text-slate-500 block">Dispatched</span>
              <span className="font-mono text-lg font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                {totalDispatched}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="text-[11px] text-slate-500 block">Good Received</span>
              <span className="font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {totalReceived}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="text-[11px] text-slate-500 block">Damaged / Lost</span>
              <span className="font-mono text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
                {totalDamaged}
              </span>
            </div>
          </div>

          {/* Discrepancy Notice */}
          {(transfer.discrepancyReason || totalDamaged > 0) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                <span>Transit Discrepancy / Shrinkage Logged</span>
              </div>
              {transfer.discrepancyReason && (
                <p className="mt-1 text-amber-800 dark:text-amber-300">
                  Reason: {transfer.discrepancyReason}
                </p>
              )}
            </div>
          )}

          {/* Manifest Table */}
          <div>
            <h4 className="mb-2.5 text-xs font-bold text-slate-800 dark:text-slate-200">
              Transfer Line Items ({items.length})
            </h4>
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-950/60">
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3 text-right">Unit Cost</th>
                    <th className="py-2.5 px-3 text-right">Requested</th>
                    <th className="py-2.5 px-3 text-right">Dispatched</th>
                    <th className="py-2.5 px-3 text-right">Received</th>
                    <th className="py-2.5 px-3 text-right">Damaged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs dark:divide-slate-800">
                  {items.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {it.productName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {it.sku || `ID #${it.productId}`}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatCurrency(it.unitCost)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                        {it.requestedQuantity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-600 dark:text-indigo-400 font-semibold">
                        {it.dispatchedQuantity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                        {it.receivedQuantity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400 font-semibold">
                        {it.damagedQuantity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Timeline & Metadata */}
          <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-xs dark:border-slate-800">
            <h4 className="font-bold text-slate-800 dark:text-slate-200">
              Lifecycle & Audit Trail
            </h4>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  Dispatched:{' '}
                  {transfer.dispatchedAt
                    ? `${new Date(transfer.dispatchedAt).toLocaleString()} (${transfer.dispatchedByEmail || 'system'})`
                    : 'Not yet dispatched'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  Received:{' '}
                  {transfer.receivedAt
                    ? `${new Date(transfer.receivedAt).toLocaleString()} (${transfer.receivedByEmail || 'system'})`
                    : 'Pending receipt'}
                </span>
              </div>
            </div>
            {transfer.notes && (
              <div className="pt-2 text-slate-600 dark:text-slate-300">
                <span className="font-semibold">Manifest Notes:</span> {transfer.notes}
              </div>
            )}
          </div>

          {/* Linked Inventory Ledger Movements */}
          {linkedTransactions.length > 0 && (
            <div>
              <h4 className="mb-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                Immutable Stock Ledger Entries ({linkedTransactions.length})
              </h4>
              <div className="space-y-1.5">
                {linkedTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/50"
                  >
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {tx.referenceNote || tx.reason}
                      </span>
                      <div className="text-[11px] text-slate-500">
                        {new Date(tx.createdAt).toLocaleString()} · {tx.actorEmail || 'system'}
                      </div>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-slate-700 dark:text-slate-300">
                      {tx.type === 'in' ? `+${tx.quantity}` : `-${tx.quantity}`} units
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            {canCancel && (
              <Button
                variant="outline"
                size="sm"
                leftIcon={<XCircle className="h-3.5 w-3.5 text-rose-600" />}
                onClick={() => {
                  onClose();
                  onCancelTransfer(transfer);
                }}
              >
                Cancel Draft
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
            {canDispatch && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Send className="h-3.5 w-3.5" />}
                onClick={() => {
                  onClose();
                  onOpenDispatch(transfer);
                }}
              >
                Dispatch Transfer
              </Button>
            )}
            {canReceive && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<PackageCheck className="h-3.5 w-3.5" />}
                onClick={() => {
                  onClose();
                  onOpenReceive(transfer);
                }}
              >
                Receive Stock
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
