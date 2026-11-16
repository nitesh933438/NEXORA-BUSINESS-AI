import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Building,
  CheckCircle2,
  Package,
  Warehouse,
} from 'lucide-react';
import {
  ProductRecord,
  validateStockTransferClientPayload,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Select, Textarea } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface StockTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: ProductRecord[];
  warehouses: WarehouseRecord[];
  warehouseStock: WarehouseStockRecord[];
  initialProduct?: ProductRecord | null;
  allowNegativeStock?: boolean;
  onTransfer: (payload: {
    productId: number;
    fromWarehouseId: number;
    toWarehouseId: number;
    quantity: number;
    reason: string;
  }) => Promise<void>;
}

export const StockTransferModal: React.FC<StockTransferModalProps> = ({
  isOpen,
  onClose,
  products,
  warehouses,
  warehouseStock,
  initialProduct,
  allowNegativeStock = false,
  onTransfer,
}) => {
  const [productId, setProductId] = useState<string>('');
  const [fromWarehouseId, setFromWarehouseId] = useState<string>('');
  const [toWarehouseId, setToWarehouseId] = useState<string>('');
  const [quantity, setQuantity] = useState<string>('5');
  const [reason, setReason] = useState<string>('Inter-warehouse inventory rebalancing');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeWarehouses = warehouses.filter((w) => w.status === 'active');

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      return;
    }

    if (initialProduct) {
      setProductId(String(initialProduct.id));
    } else if (products.length > 0) {
      const firstActiveProduct = products.find((p) => !p.isArchived) || products[0];
      setProductId(String(firstActiveProduct.id));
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
    setQuantity('5');
    setReason('Inter-warehouse inventory rebalancing');
    setError(null);
  }, [isOpen, initialProduct, products, warehouses]);

  if (!isOpen) return null;

  const selectedProduct = products.find((p) => String(p.id) === productId) || null;
  const fromWarehouse = warehouses.find((w) => String(w.id) === fromWarehouseId) || null;
  const toWarehouse = warehouses.find((w) => String(w.id) === toWarehouseId) || null;

  // Resolve current source warehouse stock
  const sourceStockRecord = warehouseStock.find(
    (ws) =>
      Number(ws.productId) === Number(productId) &&
      Number(ws.warehouseId) === Number(fromWarehouseId)
  );
  const sourceAvailable = sourceStockRecord
    ? Math.max(0, (Number(sourceStockRecord.quantity) || 0) - (Number(sourceStockRecord.reservedQuantity) || 0))
    : 0;

  // Resolve current dest warehouse stock
  const destStockRecord = warehouseStock.find(
    (ws) =>
      Number(ws.productId) === Number(productId) &&
      Number(ws.warehouseId) === Number(toWarehouseId)
  );
  const destAvailable = destStockRecord
    ? Math.max(0, (Number(destStockRecord.quantity) || 0) - (Number(destStockRecord.reservedQuantity) || 0))
    : 0;

  const qtyNum = Number(quantity);
  const safeQtyPreview = Number.isFinite(qtyNum) && qtyNum > 0 ? Math.floor(qtyNum) : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const payload = {
      productId: Number(productId),
      fromWarehouseId: Number(fromWarehouseId),
      toWarehouseId: Number(toWarehouseId),
      quantity: Number(quantity),
      reason: reason.trim(),
    };

    const validation = validateStockTransferClientPayload(
      payload,
      sourceAvailable,
      allowNegativeStock
    );
    if (!validation.valid) {
      setError(validation.error || 'Please correct transfer parameters.');
      return;
    }

    setSubmitting(true);
    try {
      await onTransfer(payload);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to complete warehouse stock transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Transfer Stock Between Warehouses"
      subtitle="Atomically transfer physical product inventory from one warehouse location to another"
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        {activeWarehouses.length < 2 && (
          <AlertBanner tone="warning">
            At least two active warehouses are required to perform an inter-warehouse transfer. Create or reactivate a second warehouse first.
          </AlertBanner>
        )}

        {/* Product Selection */}
        <div>
          <label htmlFor="transfer-product" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Product to Transfer <span className="text-rose-500">*</span>
          </label>
          <Select
            id="transfer-product"
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            required
            className="mt-1"
          >
            {products
              .filter((p) => !p.isArchived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name}
                </option>
              ))}
          </Select>
        </div>

        {/* Source and Destination Warehouses */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="transfer-from" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Source Warehouse (Debit) <span className="text-rose-500">*</span>
            </label>
            <Select
              id="transfer-from"
              value={fromWarehouseId}
              onChange={(e) => setFromWarehouseId(e.target.value)}
              required
              className="mt-1"
            >
              <option value="" disabled>Select Source</option>
              {activeWarehouses.map((wh) => (
                <option key={wh.id} value={wh.id}>
                  {wh.name} ({wh.code})
                </option>
              ))}
            </Select>
            <p className="mt-1 text-[11px] text-slate-500">
              Available in Source:{' '}
              <strong className={sourceAvailable <= 0 ? 'text-rose-600' : 'text-emerald-600'}>
                {sourceAvailable} units
              </strong>
            </p>
          </div>

          <div>
            <label htmlFor="transfer-to" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Destination Warehouse (Credit) <span className="text-rose-500">*</span>
            </label>
            <Select
              id="transfer-to"
              value={toWarehouseId}
              onChange={(e) => setToWarehouseId(e.target.value)}
              required
              className="mt-1"
            >
              <option value="" disabled>Select Destination</option>
              {activeWarehouses.map((wh) => (
                <option key={wh.id} value={wh.id} disabled={String(wh.id) === fromWarehouseId}>
                  {wh.name} ({wh.code}) {String(wh.id) === fromWarehouseId ? '(Source)' : ''}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-[11px] text-slate-500">
              Current in Dest: <strong>{destAvailable} units</strong>
            </p>
          </div>
        </div>

        {/* Transfer Quantity */}
        <div>
          <label htmlFor="transfer-qty" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Transfer Quantity (Units) <span className="text-rose-500">*</span>
          </label>
          <Input
            id="transfer-qty"
            type="number"
            min="1"
            max={allowNegativeStock ? undefined : sourceAvailable || 1}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            required
            className="mt-1"
          />
        </div>

        {/* Reason */}
        <div>
          <label htmlFor="transfer-reason" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Transfer Reason / Authorization Note <span className="text-rose-500">*</span>
          </label>
          <Input
            id="transfer-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. West zone retail distribution restock order"
            required
            className="mt-1"
          />
        </div>

        {/* Impact Summary */}
        {fromWarehouse && toWarehouse && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60">
            <p className="font-semibold text-slate-700 dark:text-slate-300">Transfer Impact:</p>
            <div className="mt-1 flex items-center justify-between text-slate-600 dark:text-slate-400">
              <span>
                {fromWarehouse.code}: {sourceAvailable} →{' '}
                <strong className="text-rose-600">{Math.max(0, sourceAvailable - safeQtyPreview)} units</strong>
              </span>
              <ArrowLeftRight className="h-3.5 w-3.5 text-slate-400" />
              <span>
                {toWarehouse.code}: {destAvailable} →{' '}
                <strong className="text-emerald-600">{destAvailable + safeQtyPreview} units</strong>
              </span>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={activeWarehouses.length < 2 || (!allowNegativeStock && sourceAvailable < safeQtyPreview)}
            leftIcon={<ArrowLeftRight className="h-4 w-4" />}
          >
            Execute Transfer
          </Button>
        </div>
      </form>
    </Modal>
  );
};
