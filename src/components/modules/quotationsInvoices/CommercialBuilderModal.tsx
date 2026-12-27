import React from 'react';
import { FileCheck2, FileText, Plus, Trash2 } from 'lucide-react';
import {
  CommercialDraftLineInput,
  CommercialDraftTotals,
} from '../../../lib/quotationsInvoicesModule.ts';
import {
  AlertBanner,
  Button,
  Input,
  Modal,
  Select,
  Textarea,
} from '../../ui/index.ts';

export interface BuilderLineRow extends CommercialDraftLineInput {
  productId: string;
  sku: string;
  description: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
}

export interface CommercialBuilderModalProps {
  mode: 'quotation' | 'invoice' | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  customers: any[];
  orders: any[];
  products: any[];
  selectedCustomerId: string;
  onSelectCustomer: (customerId: string) => void;
  selectedOrderId: string;
  onSelectOrder: (orderId: string) => void;
  clientName: string;
  onChangeClientName: (val: string) => void;
  clientEmail: string;
  onChangeClientEmail: (val: string) => void;
  clientAddress: string;
  onChangeClientAddress: (val: string) => void;
  clientTaxId: string;
  onChangeClientTaxId: (val: string) => void;
  dueDateOrValidUntil: string;
  onChangeDueDateOrValidUntil: (val: string) => void;
  initialStatus: string;
  onChangeInitialStatus: (val: string) => void;
  docNotes: string;
  onChangeDocNotes: (val: string) => void;
  lines: BuilderLineRow[];
  onPickProduct: (index: number, productId: string) => void;
  onUpdateLine: (index: number, patch: Partial<BuilderLineRow>) => void;
  onAddLine: () => void;
  onRemoveLine: (index: number) => void;
  draftTotals: CommercialDraftTotals;
  validationErrors: string[];
  submitting: boolean;
  serverError: string | null;
  formatCurrency: (val: number | string) => string;
}

export const CommercialBuilderModal: React.FC<CommercialBuilderModalProps> = ({
  mode,
  onClose,
  onSubmit,
  customers,
  orders,
  products,
  selectedCustomerId,
  onSelectCustomer,
  selectedOrderId,
  onSelectOrder,
  clientName,
  onChangeClientName,
  clientEmail,
  onChangeClientEmail,
  clientAddress,
  onChangeClientAddress,
  clientTaxId,
  onChangeClientTaxId,
  dueDateOrValidUntil,
  onChangeDueDateOrValidUntil,
  initialStatus,
  onChangeInitialStatus,
  docNotes,
  onChangeDocNotes,
  lines,
  onPickProduct,
  onUpdateLine,
  onAddLine,
  onRemoveLine,
  draftTotals,
  validationErrors,
  submitting,
  serverError,
  formatCurrency,
}) => {
  if (!mode) return null;

  const isQuotation = mode === 'quotation';
  const eligibleOrders = orders.filter((o) => String(o?.status || '').toLowerCase() !== 'cancelled');

  return (
    <Modal
      isOpen={Boolean(mode)}
      onClose={onClose}
      size="xl"
      icon={
        isQuotation ? (
          <FileText className="w-5 h-5" />
        ) : (
          <FileCheck2 className="w-5 h-5" />
        )
      }
      title={isQuotation ? 'Create Quotation' : 'Issue Commercial Invoice'}
      subtitle={
        isQuotation
          ? 'Build an itemized customer quote with discounts, tax calculation, and validity date.'
          : 'Create an itemized tax invoice linked to a CRM customer or Sales Order.'
      }
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="commercial-doc-builder-form"
            variant="primary"
            loading={submitting}
            disabled={submitting || validationErrors.length > 0}
          >
            {isQuotation ? 'Save Quotation' : 'Create Invoice'}
          </Button>
        </>
      }
    >
      <form id="commercial-doc-builder-form" onSubmit={onSubmit} className="space-y-5">
        {serverError && (
          <AlertBanner tone="error" title="Submission Failed">
            {serverError}
          </AlertBanner>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Select
            label="CRM Customer"
            value={selectedCustomerId}
            onChange={(e) => onSelectCustomer(e.target.value)}
          >
            <option value="">Custom Client / Manual Entry</option>
            {customers.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name} {c.company ? `(${c.company})` : ''}
              </option>
            ))}
          </Select>

          {!isQuotation ? (
            <Select
              label="Import From Sales Order (Optional)"
              value={selectedOrderId}
              onChange={(e) => onSelectOrder(e.target.value)}
            >
              <option value="">Standalone Invoice (No Sales Order)</option>
              {eligibleOrders.map((o) => (
                <option key={o.id} value={String(o.id)}>
                  {o.orderNumber} — {o.customerName} ({formatCurrency(o.totalAmount)})
                </option>
              ))}
            </Select>
          ) : (
            <Select
              label="Initial Quotation Status"
              value={initialStatus}
              onChange={(e) => onChangeInitialStatus(e.target.value)}
            >
              <option value="draft">Draft (Internal Review)</option>
              <option value="sent">Sent to Customer</option>
            </Select>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label="Client / Company Name"
            required
            value={clientName}
            onChange={(e) => onChangeClientName(e.target.value)}
            placeholder="e.g. Acme Industrial Corp"
          />
          <Input
            label="Client Email"
            type="email"
            value={clientEmail}
            onChange={(e) => onChangeClientEmail(e.target.value)}
            placeholder="billing@company.com"
          />
          <Input
            label="Billing Address"
            value={clientAddress}
            onChange={(e) => onChangeClientAddress(e.target.value)}
            placeholder="Street, City, State / ZIP"
          />
          <Input
            label="Customer Tax / GST ID"
            mono
            value={clientTaxId}
            onChange={(e) => onChangeClientTaxId(e.target.value)}
            placeholder="Optional Tax / VAT / GST ID"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label={isQuotation ? 'Valid Until Date' : 'Payment Due Date'}
            type="date"
            required
            mono
            value={dueDateOrValidUntil}
            onChange={(e) => onChangeDueDateOrValidUntil(e.target.value)}
          />
          {!isQuotation && (
            <Select
              label="Initial Invoice Status"
              value={initialStatus}
              onChange={(e) => onChangeInitialStatus(e.target.value)}
            >
              <option value="issued">Issued (Awaiting Payment)</option>
              <option value="sent">Sent to Customer</option>
              <option value="draft">Draft</option>
            </Select>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Line Items &amp; Tax Breakdown
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Pick a catalog product or enter a custom service item. Totals are verified server-side.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              onClick={onAddLine}
            >
              Add Item
            </Button>
          </div>

          <div className="space-y-3">
            {lines.map((line, idx) => {
              const computed = draftTotals.items[idx];
              return (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-5">
                      <Select
                        label="Catalog Product"
                        value={line.productId}
                        onChange={(e) => onPickProduct(idx, e.target.value)}
                      >
                        <option value="">Custom Service / Manual Item</option>
                        {products.map((p) => (
                          <option key={p.id} value={String(p.id)}>
                            {p.sku} — {p.name} ({formatCurrency(p.unitPrice)})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="sm:col-span-4">
                      <Input
                        label="Description"
                        required
                        value={line.description}
                        onChange={(e) => onUpdateLine(idx, { description: e.target.value })}
                        placeholder="Item or service description"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Input
                        label="SKU"
                        mono
                        value={line.sku}
                        onChange={(e) => onUpdateLine(idx, { sku: e.target.value })}
                        placeholder="SKU"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-2">
                      <Input
                        label="Qty"
                        type="number"
                        min={1}
                        step={1}
                        required
                        mono
                        value={line.quantity}
                        onChange={(e) =>
                          onUpdateLine(idx, {
                            quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                          })
                        }
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Input
                        label="Unit Price"
                        type="number"
                        step="0.01"
                        min={0}
                        required
                        mono
                        value={line.unitPrice}
                        onChange={(e) => onUpdateLine(idx, { unitPrice: e.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        label="Discount"
                        type="number"
                        step="0.01"
                        min={0}
                        mono
                        value={line.discountAmount}
                        onChange={(e) => onUpdateLine(idx, { discountAmount: e.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        label="Tax %"
                        type="number"
                        step="0.01"
                        min={0}
                        max={100}
                        mono
                        value={line.taxRate}
                        onChange={(e) => onUpdateLine(idx, { taxRate: e.target.value })}
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-3 flex items-center justify-between gap-2 pb-1">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Line Total
                        </div>
                        <div className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white truncate">
                          {formatCurrency(computed?.lineTotal || 0)}
                        </div>
                      </div>
                      {lines.length > 1 && (
                        <Button
                          type="button"
                          variant="icon"
                          size="sm"
                          aria-label={`Remove line item ${idx + 1}`}
                          onClick={() => onRemoveLine(idx)}
                          className="text-red-600 dark:text-red-400 hover:bg-red-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
          <div className="sm:col-span-7">
            <Textarea
              label="Commercial Notes &amp; Payment Terms"
              rows={3}
              value={docNotes}
              onChange={(e) => onChangeDocNotes(e.target.value)}
              placeholder="Delivery timeline, bank transfer instructions, or validity terms..."
            />
          </div>
          <div className="sm:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 space-y-2 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatCurrency(draftTotals.subtotal)}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Discounts</span>
              <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                -{formatCurrency(draftTotals.discount)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Tax / GST</span>
              <span className="font-mono tabular-nums">{formatCurrency(draftTotals.tax)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums text-violet-600 dark:text-violet-400">
                {formatCurrency(draftTotals.total)}
              </span>
            </div>
          </div>
        </div>

        {validationErrors.length > 0 && (
          <AlertBanner tone="warning" title="Please review before saving">
            <ul className="list-disc pl-4 space-y-0.5">
              {validationErrors.slice(0, 4).map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
          </AlertBanner>
        )}
      </form>
    </Modal>
  );
};
