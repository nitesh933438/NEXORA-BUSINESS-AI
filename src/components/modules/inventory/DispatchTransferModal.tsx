import React, { useEffect, useState } from 'react';
import { Send, Truck } from 'lucide-react';
import {
  StockTransferRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Textarea } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface DispatchTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  transfer: StockTransferRecord | null;
  warehouseStock: WarehouseStockRecord[];
  allowNegativeStock?: boolean;
  onConfirmDispatch: (
    transferId: number,
    payload: {
      carrierName?: string;
      trackingNumber?: string;
      estimatedArrival?: string;
      notes?: string;
      items: Array<{ itemId: number; productId: number; dispatchedQuantity: number }>;
    }
  ) => Promise<void>;
}

export const DispatchTransferModal: React.FC<DispatchTransferModalProps> = ({
  isOpen,
  onClose,
  transfer,
  warehouseStock,
  allowNegativeStock = false,
  onConfirmDispatch,
}) => {
  const [carrierName, setCarrierName] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [estimatedArrival, setEstimatedArrival] = useState('');
  const [notes, setNotes] = useState('');
  const [dispatchQuantities, setDispatchQuantities] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !transfer) {
      setError(null);
      return;
    }
    setCarrierName(transfer.carrierName || '');
    setTrackingNumber(transfer.trackingNumber || '');
    setEstimatedArrival(transfer.estimatedArrival || '');
    setNotes(transfer.notes || '');

    const initialQtys: Record<number, string> = {};
    for (const item of transfer.items || []) {
      initialQtys[item.id] = String(item.requestedQuantity);
    }
    setDispatchQuantities(initialQtys);
    setError(null);
  }, [isOpen, transfer]);

  if (!isOpen || !transfer) return null;

  const getSourceAvailable = (productId: number): number => {
    const rec = warehouseStock.find(
      (ws) =>
        Number(ws.productId) === Number(productId) &&
        Number(ws.warehouseId) === Number(transfer.fromWarehouseId)
    );
    if (!rec) return 0;
    return Math.max(0, (Number(rec.quantity) || 0) - (Number(rec.reservedQuantity) || 0));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const itemsPayload: Array<{ itemId: number; productId: number; dispatchedQuantity: number }> = [];

    for (const item of transfer.items || []) {
      const qty = Number(dispatchQuantities[item.id] ?? item.requestedQuantity);
      if (!Number.isInteger(qty) || qty < 1) {
        setError(`Dispatched quantity for '${item.productName}' must be at least 1.`);
        return;
      }
      const avail = getSourceAvailable(item.productId);
      if (!allowNegativeStock && qty > avail) {
        setError(
          `Insufficient available stock in '${transfer.fromWarehouse?.name || 'Source'}' for '${item.productName}': available ${avail}, requested dispatch ${qty}.`
        );
        return;
      }
      itemsPayload.push({
        itemId: item.id,
        productId: item.productId,
        dispatchedQuantity: qty,
      });
    }

    setSubmitting(true);
    try {
      await onConfirmDispatch(transfer.id, {
        carrierName: carrierName.trim() || undefined,
        trackingNumber: trackingNumber.trim() || undefined,
        estimatedArrival: estimatedArrival.trim() || undefined,
        notes: notes.trim() || undefined,
        items: itemsPayload,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to dispatch stock transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Dispatch Transfer ${transfer.transferNumber}`}
      subtitle={`Deduct inventory from ${transfer.fromWarehouse?.name || `Warehouse #${transfer.fromWarehouseId}`} and place in transit to ${transfer.toWarehouse?.name || `Warehouse #${transfer.toWarehouseId}`}.`}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <AlertBanner tone="error" onDismiss={() => setError(null)}>
            {error}
          </AlertBanner>
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
          <h4 className="mb-2.5 text-xs font-bold text-slate-800 dark:text-slate-200">
            Confirm Dispatch Quantities
          </h4>
          <div className="space-y-2">
            {(transfer.items || []).map((item) => {
              const avail = getSourceAvailable(item.productId);
              const currentQty = Number(dispatchQuantities[item.id] ?? item.requestedQuantity);
              const insufficient = !allowNegativeStock && currentQty > avail;

              return (
                <div
                  key={item.id}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12 sm:items-center dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="sm:col-span-5">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {item.productName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">{item.sku || 'No SKU'}</div>
                  </div>
                  <div className="sm:col-span-2 text-xs">
                    <span className="block text-[11px] text-slate-400">Requested</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                      {item.requestedQuantity}
                    </span>
                  </div>
                  <div className="sm:col-span-2 text-xs">
                    <span className="block text-[11px] text-slate-400">Source Avail.</span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        insufficient
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {avail}
                    </span>
                  </div>
                  <div className="sm:col-span-3">
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      value={dispatchQuantities[item.id] ?? String(item.requestedQuantity)}
                      onChange={(e) =>
                        setDispatchQuantities((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      required
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Carrier Name
            </label>
            <Input
              value={carrierName}
              onChange={(e) => setCarrierName(e.target.value)}
              placeholder="e.g. Delhivery / Internal"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tracking / Waybill #
            </label>
            <Input
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              placeholder="e.g. AWB-449102"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Estimated Arrival
            </label>
            <Input
              type="date"
              value={estimatedArrival}
              onChange={(e) => setEstimatedArrival(e.target.value)}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Dispatch Notes
          </label>
          <Textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional dispatch notes..."
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            leftIcon={<Send className="h-4 w-4" />}
          >
            Confirm Dispatch & Deduct Stock
          </Button>
        </div>
      </form>
    </Modal>
  );
};
