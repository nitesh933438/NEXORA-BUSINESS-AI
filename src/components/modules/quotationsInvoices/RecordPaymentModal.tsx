import React from 'react';
import { CreditCard } from 'lucide-react';
import { validatePaymentPayload } from '../../../lib/quotationsInvoicesModule.ts';
import {
  AlertBanner,
  Button,
  Input,
  Modal,
  Select,
  Textarea,
} from '../../ui/index.ts';

export interface RecordPaymentModalProps {
  invoice: any | null;
  balanceDue: number;
  amount: string;
  onChangeAmount: (val: string) => void;
  method: string;
  onChangeMethod: (val: string) => void;
  referenceNumber: string;
  onChangeReferenceNumber: (val: string) => void;
  notes: string;
  onChangeNotes: (val: string) => void;
  submitting: boolean;
  serverError: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  formatCurrency: (val: number | string) => string;
}

export const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({
  invoice,
  balanceDue,
  amount,
  onChangeAmount,
  method,
  onChangeMethod,
  referenceNumber,
  onChangeReferenceNumber,
  notes,
  onChangeNotes,
  submitting,
  serverError,
  onClose,
  onSubmit,
  formatCurrency,
}) => {
  if (!invoice) return null;

  const check = validatePaymentPayload({
    amount,
    balanceDue,
    invoiceStatus: invoice.status,
  });

  const handleSetRatio = (ratio: number) => {
    const val = Math.max(0.01, Math.round(balanceDue * ratio * 100) / 100);
    onChangeAmount(val.toFixed(2));
  };

  return (
    <Modal
      isOpen={Boolean(invoice)}
      onClose={onClose}
      size="md"
      icon={<CreditCard className="w-5 h-5" />}
      title="Record Invoice Payment"
      subtitle={`${invoice.invoiceNumber} — ${invoice.clientName}`}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="record-invoice-payment-form"
            variant="primary"
            loading={submitting}
            disabled={submitting || !check.valid}
          >
            Confirm Payment
          </Button>
        </>
      }
    >
      <form id="record-invoice-payment-form" onSubmit={onSubmit} className="space-y-4">
        {serverError && (
          <AlertBanner tone="error" title="Payment Rejected">
            {serverError}
          </AlertBanner>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 grid grid-cols-3 gap-3 text-xs">
          <div>
            <div className="text-slate-500 dark:text-slate-400">Invoice Total</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">
              {formatCurrency(invoice.totalAmount)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Paid So Far</div>
            <div className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
              {formatCurrency(invoice.amountPaid || 0)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Balance Due</div>
            <div className="font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
              {formatCurrency(balanceDue)}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Quick Amount Fill
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSetRatio(0.5)}
              >
                50% Partial
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSetRatio(1)}
              >
                Full Balance
              </Button>
            </div>
          </div>

          <Input
            label="Payment Amount"
            type="number"
            step="0.01"
            min="0.01"
            required
            mono
            autoFocus
            value={amount}
            onChange={(e) => onChangeAmount(e.target.value)}
            error={!check.valid && amount !== '' ? check.error : null}
          />
        </div>

        <Select
          label="Payment Method"
          value={method}
          onChange={(e) => onChangeMethod(e.target.value)}
        >
          <option value="Bank Transfer / NEFT">Bank Transfer / NEFT / ACH</option>
          <option value="UPI / Instant Transfer">UPI / Instant Transfer</option>
          <option value="Corporate Card">Corporate Credit / Debit Card</option>
          <option value="Wire Transfer">International Wire Transfer</option>
          <option value="Cheque">Cheque / Demand Draft</option>
          <option value="Cash">Cash</option>
        </Select>

        <Input
          label="Transaction Reference Number"
          mono
          value={referenceNumber}
          onChange={(e) => onChangeReferenceNumber(e.target.value)}
          placeholder="e.g. TXN-849201 or UTR reference"
        />

        <Textarea
          label="Settlement Notes"
          rows={2}
          value={notes}
          onChange={(e) => onChangeNotes(e.target.value)}
          placeholder="Optional reconciliation or receipt reference note..."
        />
      </form>
    </Modal>
  );
};
