import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  ProductRecord,
  validateCreateStockTransferDraft,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Select, Textarea } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface CreateStockTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  warehouseStock: WarehouseStockRecord[];
  allowNegativeStock?: boolean;
  onCreateTransfer: (payload: {
    fromWarehouseId: number;
    toWarehouseId: number;
    carrierName?: string;
    trackingNumber?: string;
    estimatedArrival?: string;
    notes?: string;
    items: Array<{ productId: number; requestedQuantity: number }>;
    dispatchImmediately?: boolean;
  }) => Promise<void>;
}

interface LineItemDraft {
  productId: string;
  requestedQuantity: string;
}

export const CreateStockTransferModal: React.FC<CreateStockTransferModalProps> = ({
  isOpen,
  onClose,
  products,
  warehouses,
  warehouseStock,
  allowNegativeStock = false,
  onCreateTransfer,
}) => {
  const activeWarehouses = warehouses.filter((w) => w.status === 'active');
  const activeProducts = products.filter((p) => !p.isArchived);

  const [fromWarehouseId, setFromWarehouseId] = useState<string>('');
  const [toWarehouseId, setToWarehouseId] = useState<string>('');
  const [carrierName, setCarrierName] = useState<string>('');
  const [trackingNumber, setTrackingNumber] = useState<string>('');
  const [estimatedArrival, setEstimatedArrival] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [dispatchImmediately, setDispatchImmediately] = useState<boolean>(false);
  const [items, setItems] = useState<LineItemDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      return;
    }

    if (activeWarehouses.length >= 2) {
      setFromWarehouseId(String(activeWarehouses[0].id));
      setToWarehouseId(String(activeWarehouses[1].id));
    } else if (activeWarehouses.length === 1) {
      setFromWarehouseId(String(activeWarehouses[0].id));
      setToWarehouseId('');
    } else {
      setFromWarehouseId('');
      setToWarehouseId('');
    }

    const firstProd = activeProducts[0];
    setItems([
      {
        productId: firstProd ? String(firstProd.id) : '',
        requestedQuantity: '5',
      },
    ]);
    setCarrierName('');
    setTrackingNumber('');
    setEstimatedArrival('');
    setNotes('Two-stage inter-warehouse stock transfer');
    setDispatchImmediately(false);
    setError(null);
  }, [isOpen, warehouses.length, products.length]);

  if (!isOpen) return null;

  const getAvailableInSource = (prodIdStr: string): number => {
    const pId = Number(prodIdStr);
    const wId = Number(fromWarehouseId);
    if (!pId || !wId) return 0;
    const rec = warehouseStock.find(
      (ws) => Number(ws.productId) === pId && Number(ws.warehouseId) === wId
    );
    if (!rec) return 0;
    return Math.max(0, (Number(rec.quantity) || 0) - (Number(rec.reservedQuantity) || 0));
  };

  const handleAddLine = () => {
    const usedIds = new Set(items.map((it) => Number(it.productId)));
    const nextProd = activeProducts.find((p) => !usedIds.has(p.id)) || activeProducts[0];
    setItems((prev) => [
      ...prev,
      {
        productId: nextProd ? String(nextProd.id) : '',
        requestedQuantity: '1',
      },
    ]);
  };

  const handleRemoveLine = (index: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleLineChange = (index: number, field: keyof LineItemDraft, value: string) => {
    setItems((prev) =>
      prev.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    );
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedItems = items.map((it) => ({
      productId: Number(it.productId),
      requestedQuantity: Number(it.requestedQuantity),
    }));

    const check = validateCreateStockTransferDraft({
      fromWarehouseId: Number(fromWarehouseId),
      toWarehouseId: Number(toWarehouseId),
      items: parsedItems,
    });

    if (!check.valid) {
      setError(check.error || 'Please verify all transfer fields.');
      return;
    }

    if (dispatchImmediately && !allowNegativeStock) {
      for (const it of parsedItems) {
        const avail = getAvailableInSource(String(it.productId));
        if (it.requestedQuantity > avail) {
          const prod = products.find((p) => p.id === it.productId);
          setError(
            `Insufficient available stock in source warehouse for '${prod?.name || 'Product'}' (available: ${avail}, requested: ${it.requestedQuantity}). Save as Draft or reduce quantity.`
          );
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      await onCreateTransfer({
        fromWarehouseId: Number(fromWarehouseId),
        toWarehouseId: Number(toWarehouseId),
        carrierName: carrierName.trim() || undefined,
        trackingNumber: trackingNumber.trim() || undefined,
        estimatedArrival: estimatedArrival.trim() || undefined,
        notes: notes.trim() || undefined,
        items: parsedItems,
        dispatchImmediately,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to create stock transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Create Two-Stage Stock Transfer"
      subtitle="Draft multi-item inter-warehouse transfer manifest with optional immediate dispatch."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <AlertBanner tone="error" onDismiss={() => setError(null)}>
            {error}
          </AlertBanner>
        )}

        {activeWarehouses.length < 2 && (
          <AlertBanner tone="warning">
            At least two active warehouses are required to create an inter-warehouse stock transfer.
          </AlertBanner>
        )}

        {/* Source & Destination Warehouses */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Source Warehouse (Origin) *
            </label>
            <Select
              value={fromWarehouseId}
              onChange={(e) => {
                setFromWarehouseId(e.target.value);
                setError(null);
              }}
              required
            >
              <option value="">Select source warehouse...</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Destination Warehouse (Receiving) *
            </label>
            <Select
              value={toWarehouseId}
              onChange={(e) => {
                setToWarehouseId(e.target.value);
                setError(null);
              }}
              required
            >
              <option value="">Select destination warehouse...</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id} disabled={String(w.id) === fromWarehouseId}>
                  {w.name} ({w.code})
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Line Items Table */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Transfer Line Items ({items.length})
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Select products and specify quantities to transfer from origin warehouse
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={handleAddLine}
              disabled={items.length >= activeProducts.length}
            >
              Add Item
            </Button>
          </div>

          <div className="space-y-2.5">
            {items.map((item, idx) => {
              const available = getAvailableInSource(item.productId);
              const reqQty = Number(item.requestedQuantity) || 0;
              const isOverAvailable = !allowNegativeStock && reqQty > available;

              return (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12 sm:items-center dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="sm:col-span-6">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500 sm:hidden">
                      Product
                    </label>
                    <Select
                      value={item.productId}
                      onChange={(e) => handleLineChange(idx, 'productId', e.target.value)}
                      required
                    >
                      <option value="">Select product...</option>
                      {activeProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="sm:col-span-2 text-xs">
                    <span className="text-[11px] text-slate-400 block">Source Avail.</span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        isOverAvailable
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {available} units
                    </span>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500 sm:hidden">
                      Quantity
                    </label>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      value={item.requestedQuantity}
                      onChange={(e) => handleLineChange(idx, 'requestedQuantity', e.target.value)}
                      placeholder="Qty"
                      required
                    />
                  </div>

                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(idx)}
                      disabled={items.length <= 1}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-rose-950/40"
                      title="Remove line item"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {isOverAvailable && (
                    <div className="sm:col-span-12 flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Requested quantity ({reqQty}) exceeds available unreserved stock ({available}) in source warehouse. Dispatch will require stock replenishment first.
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Logistics & Carrier Details */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Carrier / Logistics Partner
            </label>
            <Input
              value={carrierName}
              onChange={(e) => setCarrierName(e.target.value)}
              placeholder="e.g. BlueDart, Delhivery, Internal Fleet"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tracking / Waybill Number
            </label>
            <Input
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              placeholder="e.g. TRK-9823411"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Estimated Arrival Date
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
            Transfer Reason / Manifest Notes
          </label>
          <Textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Reason for stock transfer or special handling instructions..."
          />
        </div>

        <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <input
            type="checkbox"
            checked={dispatchImmediately}
            onChange={(e) => setDispatchImmediately(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          <span>
            Dispatch transfer immediately after creation (atomically deducts stock from source warehouse and marks as In Transit)
          </span>
        </label>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={activeWarehouses.length < 2 || activeProducts.length === 0}
            leftIcon={<ArrowLeftRight className="h-4 w-4" />}
          >
            {dispatchImmediately ? 'Create & Dispatch Transfer' : 'Save Draft Transfer'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
