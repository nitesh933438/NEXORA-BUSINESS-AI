import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Lock,
  SlidersHorizontal,
  Unlock,
} from 'lucide-react';
import {
  evaluateStockAdjustmentConfirmation,
  ProductRecord,
  validateStockAdjustmentClientPayload,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Select } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface StockAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  warehouseStock?: WarehouseStockRecord[];
  initialProduct?: ProductRecord | null;
  allowNegativeStock?: boolean;
  onSave: (
    productId: number,
    payload: {
      type: string;
      quantity?: number;
      newStockQuantity?: number;
      quantityDelta?: number;
      warehouseId?: number | null;
      reason: string;
      referenceNote?: string;
    }
  ) => Promise<void>;
}

export const StockAdjustmentModal: React.FC<StockAdjustmentModalProps> = ({
  isOpen,
  onClose,
  products,
  warehouses,
  warehouseStock = [],
  initialProduct,
  allowNegativeStock = false,
  onSave,
}) => {
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [movementType, setMovementType] = useState<
    'in' | 'out' | 'adjustment' | 'reserve' | 'release_reserve'
  >('in');
  const [quantity, setQuantity] = useState<string>('5');
  const [targetStock, setTargetStock] = useState<string>('');
  const [warehouseId, setWarehouseId] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [referenceNote, setReferenceNote] = useState<string>('');
  const [confirmStep, setConfirmStep] = useState(false);
  const [confirmReasons, setConfirmReasons] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProduct = products.find((p) => String(p.id) === selectedProductId) || null;
  const activeWarehouses = warehouses.filter((w) => w.status === 'active');

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setConfirmStep(false);
      setConfirmReasons([]);
      return;
    }

    if (initialProduct) {
      setSelectedProductId(String(initialProduct.id));
      setTargetStock(String(initialProduct.stockQuantity));
    } else if (products.length > 0) {
      const firstActiveProd = products.find((p) => !p.isArchived) || products[0];
      setSelectedProductId(String(firstActiveProd.id));
      setTargetStock(String(firstActiveProd.stockQuantity));
    }
    setMovementType('in');
    setQuantity('5');
    setReason('');
    setReferenceNote('');
    setConfirmStep(false);
    setConfirmReasons([]);
    setError(null);

    const activeWhs = warehouses.filter((w) => w.status === 'active');
    const defaultWh = activeWhs.find((w) => w.isDefault);
    setWarehouseId(defaultWh ? String(defaultWh.id) : activeWhs[0] ? String(activeWhs[0].id) : '');
  }, [isOpen, initialProduct, products, warehouses]);

  useEffect(() => {
    if (isOpen && selectedProduct) {
      setTargetStock(String(selectedProduct.stockQuantity));
      setConfirmStep(false);
    }
  }, [isOpen, selectedProductId, selectedProduct]);

  if (!isOpen) return null;

  const currentStock = selectedProduct ? Number(selectedProduct.stockQuantity) || 0 : 0;
  const currentReserved = selectedProduct ? Number(selectedProduct.reservedQuantity) || 0 : 0;
  const currentAvailable = currentStock - currentReserved;

  // Resolve location-level balances for warehouse-scoped reserve / release_reserve / stock out
  let locationOnHand = currentStock;
  let locationReserved = currentReserved;
  if (selectedProduct) {
    const productWhRows = warehouseStock.filter((ws) => Number(ws.productId) === selectedProduct.id);
    if (warehouseId) {
      const selectedWhIdNum = Number(warehouseId);
      const whRow = productWhRows.find((ws) => Number(ws.warehouseId) === selectedWhIdNum);
      locationOnHand = whRow ? Number(whRow.quantity) || 0 : 0;
      locationReserved = whRow ? Number(whRow.reservedQuantity) || 0 : 0;
    } else {
      const allocatedQty = productWhRows.reduce((sum, ws) => sum + (Number(ws.quantity) || 0), 0);
      const allocatedRes = productWhRows.reduce((sum, ws) => sum + (Number(ws.reservedQuantity) || 0), 0);
      locationOnHand = currentStock - allocatedQty;
      locationReserved = currentReserved - allocatedRes;
    }
  }
  const locationAvailable = locationOnHand - locationReserved;

  // Calculate live preview
  let projectedStock = currentStock;
  let projectedReserved = currentReserved;
  const rawQtyNum = Number(quantity);
  const qtyNum = Number.isFinite(rawQtyNum) ? rawQtyNum : 0;

  if (movementType === 'in') {
    projectedStock = currentStock + qtyNum;
  } else if (movementType === 'out') {
    projectedStock = currentStock - qtyNum;
  } else if (movementType === 'reserve') {
    projectedReserved = currentReserved + qtyNum;
  } else if (movementType === 'release_reserve') {
    projectedReserved = Math.max(0, currentReserved - qtyNum);
  } else if (movementType === 'adjustment') {
    const targetNum = Number(targetStock);
    projectedStock = Number.isFinite(targetNum) ? targetNum : currentStock;
  }

  const projectedAvailable = projectedStock - projectedReserved;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (!selectedProduct) {
      setError('Select a product to adjust.');
      return;
    }

    const payload: any = {
      type: movementType,
      reason: reason.trim(),
      referenceNote: referenceNote.trim() || undefined,
      warehouseId: warehouseId ? Number(warehouseId) : null,
    };

    if (movementType === 'adjustment') {
      payload.newStockQuantity = Number(targetStock);
    } else {
      payload.quantity = Number(quantity);
      payload.quantityDelta = movementType === 'out' ? -Number(quantity) : Number(quantity);
    }

    const validationStock =
      movementType === 'adjustment'
        ? currentStock
        : warehouseId || movementType === 'reserve' || movementType === 'release_reserve'
        ? locationOnHand
        : currentStock;
    const validationReserved =
      movementType === 'adjustment'
        ? currentReserved
        : warehouseId || movementType === 'reserve' || movementType === 'release_reserve'
        ? locationReserved
        : currentReserved;

    const validation = validateStockAdjustmentClientPayload(
      payload,
      validationStock,
      validationReserved,
      allowNegativeStock
    );
    if (!validation.valid) {
      setError(validation.error || 'Please correct stock adjustment inputs.');
      setConfirmStep(false);
      return;
    }

    // Require explicit two-step confirmation for critical adjustments (out, adjustment override, >=50 units, or <=0 resulting available)
    if (!confirmStep) {
      const check = evaluateStockAdjustmentConfirmation({
        type: movementType,
        currentStock,
        projectedStock,
        projectedAvailable,
        quantityDelta: projectedStock - currentStock,
      });
      if (check.requiresConfirmation) {
        setConfirmReasons(check.summary);
        setConfirmStep(true);
        return;
      }
    }

    setSubmitting(true);
    try {
      await onSave(selectedProduct.id, payload);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to adjust product stock.');
      setConfirmStep(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Record Stock Movement / Adjustment"
      subtitle="Safely adjust stock levels, record receipts, or reserve inventory with audit tracking"
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        {/* Product Selection */}
        <div>
          <label htmlFor="adj-product" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Target Product SKU <span className="text-rose-500">*</span>
          </label>
          <Select
            id="adj-product"
            value={selectedProductId}
            onChange={(e) => {
              setSelectedProductId(e.target.value);
              setConfirmStep(false);
            }}
            required
            className="mt-1"
          >
            {products
              .filter((p) => !p.isArchived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name} (Stock: {p.stockQuantity})
                </option>
              ))}
          </Select>
        </div>

        {/* Current Balances Callout */}
        {selectedProduct && (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-mono tabular-nums dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-sans text-slate-500 dark:text-slate-400">Total On Hand:</span>{' '}
                <strong className="text-slate-900 dark:text-white">{currentStock} units</strong>
              </div>
              <div>
                <span className="font-sans text-slate-500 dark:text-slate-400">Total Reserved:</span>{' '}
                <strong className="text-amber-600 dark:text-amber-400">{currentReserved} units</strong>
              </div>
              <div>
                <span className="font-sans text-slate-500 dark:text-slate-400">Total Available:</span>{' '}
                <strong
                  className={
                    currentAvailable <= 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }
                >
                  {currentAvailable} units
                </strong>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-800">
              <span className="font-sans font-medium text-slate-600 dark:text-slate-300">
                {warehouseId
                  ? `Selected Warehouse (${activeWarehouses.find((w) => String(w.id) === warehouseId)?.code || 'WH'}):`
                  : 'Central / Unallocated Balance:'}
              </span>
              <span className="text-slate-600 dark:text-slate-300">
                On Hand: <strong>{locationOnHand}</strong> · Reserved:{' '}
                <strong className="text-amber-600 dark:text-amber-400">{locationReserved}</strong> · Available:{' '}
                <strong className={locationAvailable <= 0 ? 'text-rose-600' : 'text-emerald-600'}>
                  {locationAvailable}
                </strong>
              </span>
            </div>
          </div>
        )}

        {/* Movement Type Selector */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Movement Type <span className="text-rose-500">*</span>
          </label>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                setMovementType('in');
                setConfirmStep(false);
              }}
              className={`min-h-[44px] flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs font-medium transition cursor-pointer ${
                movementType === 'in'
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-200'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <ArrowDownRight className="h-4 w-4 text-emerald-600 shrink-0" />
              <div>
                <p className="font-semibold">Stock In (+)</p>
                <p className="text-[10px] text-slate-500">Receipt / Purchase</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setMovementType('out');
                setConfirmStep(false);
              }}
              className={`min-h-[44px] flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs font-medium transition cursor-pointer ${
                movementType === 'out'
                  ? 'border-rose-500 bg-rose-50 text-rose-900 dark:border-rose-500 dark:bg-rose-950/50 dark:text-rose-200'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <ArrowUpRight className="h-4 w-4 text-rose-600 shrink-0" />
              <div>
                <p className="font-semibold">Stock Out (-)</p>
                <p className="text-[10px] text-slate-500">Damage / Shrinkage</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setMovementType('adjustment');
                setConfirmStep(false);
              }}
              className={`min-h-[44px] flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs font-medium transition cursor-pointer ${
                movementType === 'adjustment'
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-900 dark:border-indigo-500 dark:bg-indigo-950/50 dark:text-indigo-200'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 text-indigo-600 shrink-0" />
              <div>
                <p className="font-semibold">Set Target</p>
                <p className="text-[10px] text-slate-500">Count / Reconcile</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setMovementType('reserve');
                setConfirmStep(false);
              }}
              className={`min-h-[44px] flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs font-medium transition cursor-pointer ${
                movementType === 'reserve'
                  ? 'border-amber-500 bg-amber-50 text-amber-900 dark:border-amber-500 dark:bg-amber-950/50 dark:text-amber-200'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <Lock className="h-4 w-4 text-amber-600 shrink-0" />
              <div>
                <p className="font-semibold">Reserve</p>
                <p className="text-[10px] text-slate-500">Hold for Orders</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setMovementType('release_reserve');
                setConfirmStep(false);
              }}
              className={`min-h-[44px] flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs font-medium transition cursor-pointer ${
                movementType === 'release_reserve'
                  ? 'border-sky-500 bg-sky-50 text-sky-900 dark:border-sky-500 dark:bg-sky-950/50 dark:text-sky-200'
                  : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
              }`}
            >
              <Unlock className="h-4 w-4 text-sky-600 shrink-0" />
              <div>
                <p className="font-semibold">Release</p>
                <p className="text-[10px] text-slate-500">Free held stock</p>
              </div>
            </button>
          </div>
        </div>

        {/* Quantity or Target Count */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {movementType === 'adjustment' ? (
            <div>
              <label htmlFor="adj-target" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                New Reconciled Stock Quantity <span className="text-rose-500">*</span>
              </label>
              <Input
                id="adj-target"
                type="number"
                min={allowNegativeStock ? undefined : '0'}
                value={targetStock}
                onChange={(e) => {
                  setTargetStock(e.target.value);
                  setConfirmStep(false);
                }}
                placeholder="0"
                required
                className="mt-1 font-mono tabular-nums"
              />
            </div>
          ) : (
            <div>
              <label htmlFor="adj-qty" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Units Quantity <span className="text-rose-500">*</span>
              </label>
              <Input
                id="adj-qty"
                type="number"
                min="1"
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  setConfirmStep(false);
                }}
                placeholder="10"
                required
                className="mt-1 font-mono tabular-nums"
              />
            </div>
          )}

          <div>
            <label htmlFor="adj-wh" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Warehouse Location
            </label>
            <Select
              id="adj-wh"
              value={warehouseId}
              onChange={(e) => {
                setWarehouseId(e.target.value);
                setConfirmStep(false);
              }}
              className="mt-1"
            >
              <option value="">Central / Unallocated</option>
              {activeWarehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name} ({wh.code}) {wh.isDefault ? '· Default' : ''}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Mandatory Reason */}
        <div>
          <label htmlFor="adj-reason" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Mandatory Movement Reason <span className="text-rose-500">*</span>
          </label>
          <Input
            id="adj-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Physical inventory cycle count reconciliation"
            required
            className="mt-1"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Required for immutable ledger audit compliance (minimum 3 characters).
          </p>
        </div>

        {/* Optional Reference */}
        <div>
          <label htmlFor="adj-ref" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Reference Document / Notes (Optional)
          </label>
          <Input
            id="adj-ref"
            value={referenceNote}
            onChange={(e) => setReferenceNote(e.target.value)}
            placeholder="e.g. Audit Ticket #1042 or Delivery Slip"
            className="mt-1"
          />
        </div>

        {/* Live Impact Preview */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60">
          <p className="font-semibold text-slate-700 dark:text-slate-300">
            Previous vs Resulting Stock Projection:
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span>
              <span className="font-sans text-slate-500">On Hand:</span>{' '}
              <span className="font-bold text-slate-900 dark:text-white">
                {currentStock} → {projectedStock} units
              </span>
            </span>
            <span>
              <span className="font-sans text-slate-500">Available:</span>{' '}
              <span
                className={`font-bold ${
                  projectedAvailable < 0
                    ? 'text-rose-600'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {currentAvailable} → {projectedAvailable} units
              </span>
            </span>
            <span>
              <span className="font-sans text-slate-500">Reserved:</span>{' '}
              <span className="font-bold text-amber-600 dark:text-amber-400">
                {currentReserved} → {projectedReserved} units
              </span>
            </span>
          </div>
        </div>

        {/* Confirmation Banner for Critical Stock Adjustments */}
        {confirmStep && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs dark:border-amber-800 dark:bg-amber-950/40">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  Confirm Critical Stock Adjustment
                </p>
                <ul className="space-y-0.5 text-amber-800 dark:text-amber-300">
                  {confirmReasons.map((msg, idx) => (
                    <li key={idx}>• {msg}</li>
                  ))}
                </ul>
                <p className="text-[11px] text-amber-700 dark:text-amber-400">
                  This movement is recorded permanently in the inventory audit ledger.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          {confirmStep ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmStep(false)}
                disabled={submitting}
              >
                Back to Edit
              </Button>
              <Button type="submit" variant="danger" loading={submitting}>
                Confirm & Execute Movement
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={submitting}>
                Confirm Stock Movement
              </Button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
};
