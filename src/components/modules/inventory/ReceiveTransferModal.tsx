import React, { useEffect, useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { StockTransferRecord } from '../../../lib/inventoryModule.ts';
import { Modal } from '../../ui/Modal.tsx';
import { Button } from '../../ui/Button.tsx';
import { Input, Textarea } from '../../ui/FormControls.tsx';
import { AlertBanner } from '../../ui/Feedback.tsx';

interface ReceiveTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  transfer: StockTransferRecord | null;
  onConfirmReceive: (
    transferId: number,
    payload: {
      discrepancyReason?: string;
      items: Array<{
        itemId: number;
        productId: number;
        receivedQuantity: number;
        damagedQuantity: number;
      }>;
    }
  ) => Promise<void>;
}

interface ReceiveLineInput {
  receivedQuantity: string;
  damagedQuantity: string;
}

export const ReceiveTransferModal: React.FC<ReceiveTransferModalProps> = ({
  isOpen,
  onClose,
  transfer,
  onConfirmReceive,
}) => {
  const [lineInputs, setLineInputs] = useState<Record<number, ReceiveLineInput>>({});
  const [discrepancyReason, setDiscrepancyReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !transfer) {
      setError(null);
      return;
    }

    const nextInputs: Record<number, ReceiveLineInput> = {};
    for (const item of transfer.items || []) {
      const remaining = Math.max(
        0,
        item.dispatchedQuantity - (item.receivedQuantity + item.damagedQuantity)
      );
      nextInputs[item.id] = {
        receivedQuantity: String(remaining),
        damagedQuantity: '0',
      };
    }
    setLineInputs(nextInputs);
    setDiscrepancyReason(transfer.discrepancyReason || '');
    setError(null);
  }, [isOpen, transfer]);

  if (!isOpen || !transfer) return null;

  const hasAnyDamaged = (transfer.items || []).some((it) => {
    const dmg = Number(lineInputs[it.id]?.damagedQuantity || 0);
    return dmg > 0;
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const itemsPayload: Array<{
      itemId: number;
      productId: number;
      receivedQuantity: number;
      damagedQuantity: number;
    }> = [];

    let totalActioned = 0;

    for (const item of transfer.items || []) {
      const remaining = Math.max(
        0,
        item.dispatchedQuantity - (item.receivedQuantity + item.damagedQuantity)
      );
      const input = lineInputs[item.id] || { receivedQuantity: '0', damagedQuantity: '0' };
      const recQty = Number(input.receivedQuantity);
      const dmgQty = Number(input.damagedQuantity);

      if (!Number.isInteger(recQty) || recQty < 0 || !Number.isInteger(dmgQty) || dmgQty < 0) {
        setError(`Received and damaged quantities for '${item.productName}' must be non-negative integers.`);
        return;
      }

      if (recQty + dmgQty > remaining) {
        setError(
          `For '${item.productName}', received (${recQty}) + damaged (${dmgQty}) cannot exceed remaining in-transit quantity (${remaining}).`
        );
        return;
      }

      totalActioned += recQty + dmgQty;

      itemsPayload.push({
        itemId: item.id,
        productId: item.productId,
        receivedQuantity: recQty,
        damagedQuantity: dmgQty,
      });
    }

    if (totalActioned === 0) {
      setError('Please enter at least 1 received or damaged unit to record a receipt.');
      return;
    }

    if (hasAnyDamaged && discrepancyReason.trim().length < 3) {
      setError('Please provide a discrepancy reason (at least 3 characters) when reporting damaged or missing units.');
      return;
    }

    setSubmitting(true);
    try {
      await onConfirmReceive(transfer.id, {
        discrepancyReason: discrepancyReason.trim() || undefined,
        items: itemsPayload,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to receive stock transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Receive Stock Transfer ${transfer.transferNumber}`}
      subtitle={`Record good units into ${transfer.toWarehouse?.name || `Warehouse #${transfer.toWarehouseId}`} and log any transit damage or shrinkage.`}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <AlertBanner tone="error" onDismiss={() => setError(null)}>
            {error}
          </AlertBanner>
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="mb-2.5 flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              In-Transit Line Items Verification
            </h4>
            <span className="text-[11px] text-slate-500">
              Partial receipts automatically keep remaining units in transit
            </span>
          </div>

          <div className="space-y-2.5">
            {(transfer.items || []).map((item) => {
              const alreadyAccounted = item.receivedQuantity + item.damagedQuantity;
              const remaining = Math.max(0, item.dispatchedQuantity - alreadyAccounted);
              const input = lineInputs[item.id] || {
                receivedQuantity: String(remaining),
                damagedQuantity: '0',
              };

              return (
                <div
                  key={item.id}
                  className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-12 sm:items-center dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="sm:col-span-4">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {item.productName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {item.sku || 'No SKU'} · Dispatched: {item.dispatchedQuantity}
                    </div>
                    {alreadyAccounted > 0 && (
                      <div className="text-[11px] text-indigo-600 dark:text-indigo-400">
                        Previously received: {item.receivedQuantity} (damaged: {item.damagedQuantity})
                      </div>
                    )}
                  </div>

                  <div className="sm:col-span-2 text-xs">
                    <span className="block text-[11px] text-slate-400">Remaining</span>
                    <span className="font-mono font-bold tabular-nums text-slate-800 dark:text-slate-200">
                      {remaining} units
                    </span>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      Good Received Qty
                    </label>
                    <Input
                      type="number"
                      min={0}
                      max={remaining}
                      step={1}
                      disabled={remaining === 0}
                      value={input.receivedQuantity}
                      onChange={(e) =>
                        setLineInputs((prev) => ({
                          ...prev,
                          [item.id]: {
                            ...input,
                            receivedQuantity: e.target.value,
                          },
                        }))
                      }
                      required
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      Damaged / Lost Qty
                    </label>
                    <Input
                      type="number"
                      min={0}
                      max={remaining}
                      step={1}
                      disabled={remaining === 0}
                      value={input.damagedQuantity}
                      onChange={(e) =>
                        setLineInputs((prev) => ({
                          ...prev,
                          [item.id]: {
                            ...input,
                            damagedQuantity: e.target.value,
                          },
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

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Discrepancy / Inspection Notes {hasAnyDamaged ? '*' : '(Optional)'}
          </label>
          <Textarea
            rows={2}
            value={discrepancyReason}
            onChange={(e) => setDiscrepancyReason(e.target.value)}
            placeholder="Describe any damaged packaging, missing units, or receiving remarks..."
            required={hasAnyDamaged}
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
            leftIcon={<PackageCheck className="h-4 w-4" />}
          >
            Confirm Receipt & Update Destination Stock
          </Button>
        </div>
      </form>
    </Modal>
  );
};
