import React from 'react';
import {
  AlertTriangle,
  Calendar,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  History,
  Printer,
  ShoppingCart,
  UserCheck,
} from 'lucide-react';
import {
  computeInvoiceFinancialState,
  extractDocumentCreatorEmail,
  filterDocumentAuditLogs,
  getInvoiceAllowedStatusUpdates,
  QuotationsInvoicesPermissions,
} from '../../../lib/quotationsInvoicesModule.ts';
import { AlertBanner, Button, Drawer, StatusBadge } from '../../ui/index.ts';
import {
  formatCommercialDate,
  formatCommercialTimestamp,
  formatInvoiceStatusLabel,
  getInvoiceStatusTone,
} from './CommercialBadges.tsx';

export interface InvoiceDetailDrawerProps {
  invoice: any | null;
  invoiceItems: any[];
  payments: any[];
  orders: any[];
  quotations: any[];
  auditLogs: any[];
  todayIso: string;
  permissions: QuotationsInvoicesPermissions;
  onClose: () => void;
  onPrintPreview: (invoice: any) => void;
  onDownloadHtml: (invoice: any) => void;
  onOpenPaymentModal: (invoice: any) => void;
  onRequestStatusChange: (
    invoice: any,
    nextStatus: 'issued' | 'sent' | 'overdue' | 'cancelled'
  ) => void;
  onOpenCustomerInCrm: (customerId: number) => void;
  onNavigateToSalesOrders: () => void;
  onOpenLinkedQuotation: (quotationId: number) => void;
  formatCurrency: (val: number | string) => string;
}

const INVOICE_STATUS_ACTION_META: Record<
  'issued' | 'sent' | 'overdue' | 'cancelled',
  { label: string; variant: 'primary' | 'secondary' | 'outline' | 'danger' }
> = {
  issued: { label: 'Issue Invoice', variant: 'primary' },
  sent: { label: 'Mark as Sent', variant: 'secondary' },
  overdue: { label: 'Mark Overdue', variant: 'outline' },
  cancelled: { label: 'Cancel / Void Invoice', variant: 'danger' },
};

export const InvoiceDetailDrawer: React.FC<InvoiceDetailDrawerProps> = ({
  invoice: inv,
  invoiceItems,
  payments,
  orders,
  quotations,
  auditLogs,
  todayIso,
  permissions,
  onClose,
  onPrintPreview,
  onDownloadHtml,
  onOpenPaymentModal,
  onRequestStatusChange,
  onOpenCustomerInCrm,
  onNavigateToSalesOrders,
  onOpenLinkedQuotation,
  formatCurrency,
}) => {
  if (!inv) return null;

  const fin = computeInvoiceFinancialState(inv, todayIso);
  const items = invoiceItems.filter((item) => Number(item.invoiceId) === Number(inv.id));
  const invPayments = payments
    .filter((p) => Number(p.invoiceId) === Number(inv.id))
    .sort(
      (a, b) =>
        (new Date(b.paidAt || b.createdAt || 0).getTime() || 0) -
        (new Date(a.paidAt || a.createdAt || 0).getTime() || 0)
    );
  const creatorEmail = extractDocumentCreatorEmail('invoice', Number(inv.id), auditLogs);
  const logs = filterDocumentAuditLogs('invoice', Number(inv.id), auditLogs);
  const allowedStatusUpdates = getInvoiceAllowedStatusUpdates(inv, todayIso);
  const linkedOrder = inv.orderId
    ? orders.find((o) => Number(o.id) === Number(inv.orderId))
    : null;
  const linkedQuote = inv.quotationId
    ? quotations.find((q) => Number(q.id) === Number(inv.quotationId))
    : null;

  return (
    <Drawer
      isOpen={Boolean(inv)}
      onClose={onClose}
      size="xl"
      ariaLabel={`Invoice ${inv.invoiceNumber || `#${inv.id}`} details`}
      eyebrow="Invoice 360° & Receivables"
      title={inv.invoiceNumber || `Invoice #${inv.id}`}
      badge={
        <div className="flex items-center gap-1.5">
          <StatusBadge
            tone={getInvoiceStatusTone(fin.isCancelled ? 'cancelled' : fin.paymentStatus)}
          >
            {formatInvoiceStatusLabel(fin.isCancelled ? 'cancelled' : fin.paymentStatus)}
          </StatusBadge>
          {fin.rawStatus !== fin.paymentStatus && !fin.isCancelled && (
            <StatusBadge tone={getInvoiceStatusTone(fin.rawStatus)}>
              {formatInvoiceStatusLabel(fin.rawStatus)}
            </StatusBadge>
          )}
        </div>
      }
      headerActions={
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={() => onPrintPreview(inv)}
          >
            Preview / Print
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={() => onDownloadHtml(inv)}
          >
            Export HTML
          </Button>
        </div>
      }
    >
      {fin.isOverdue && (
        <AlertBanner tone="error" title="Invoice Overdue">
          <span className="inline-flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Balance due {formatCurrency(fin.balanceDue)} is past the due date ({inv.dueDate})
            {fin.overdueDays > 0 ? ` by ${fin.overdueDays} day${fin.overdueDays === 1 ? '' : 's'}` : ''}.
          </span>
        </AlertBanner>
      )}

      {fin.isCancelled && (
        <AlertBanner tone="warning" title="Voided / Cancelled Invoice">
          This invoice has been cancelled and excluded from active receivables and new payment receipts.
        </AlertBanner>
      )}

      {/* Top Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Billed Customer
            </span>
            {inv.customerId && permissions.canViewCrm && (
              <button
                type="button"
                onClick={() => onOpenCustomerInCrm(Number(inv.customerId))}
                className="inline-flex items-center gap-1 text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Open in CRM
              </button>
            )}
          </div>
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            {inv.clientName || 'Customer'}
          </div>
          {inv.clientEmail && (
            <div className="text-xs text-slate-600 dark:text-slate-300">{inv.clientEmail}</div>
          )}
          {inv.clientAddress && (
            <div className="text-xs text-slate-500 dark:text-slate-400">{inv.clientAddress}</div>
          )}
          {inv.clientTaxId && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Tax / GST ID: {inv.clientTaxId}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2 text-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Billing &amp; Settlement Telemetry
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Issue Date</span>
            <span className="font-mono tabular-nums text-slate-900 dark:text-white">
              {formatCommercialDate(inv.createdAt)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" /> Due Date
            </span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                fin.isOverdue
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {inv.dueDate || '—'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Issued By</span>
            <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[200px]">
              {creatorEmail || 'Workspace record'}
            </span>
          </div>
          <div className="flex justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">Balance Due</span>
            <span className="font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
              {formatCurrency(fin.balanceDue)}
            </span>
          </div>
        </div>
      </div>

      {/* Linked References */}
      {(inv.orderId || inv.quotationId) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 p-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Source Commercial References
          </div>
          <div className="flex flex-wrap gap-2">
            {inv.orderId && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<ShoppingCart className="w-3.5 h-3.5" />}
                rightIcon={
                  permissions.canViewSalesOrders ? (
                    <ExternalLink className="w-3 h-3" />
                  ) : undefined
                }
                disabled={!permissions.canViewSalesOrders}
                onClick={onNavigateToSalesOrders}
              >
                {linkedOrder?.orderNumber || `Sales Order #${inv.orderId}`}
              </Button>
            )}
            {inv.quotationId && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<FileText className="w-3.5 h-3.5" />}
                rightIcon={<ExternalLink className="w-3 h-3" />}
                onClick={() => onOpenLinkedQuotation(Number(inv.quotationId))}
              >
                {linkedQuote?.quotationNumber || `Quotation #${inv.quotationId}`}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Line Items Breakdown */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Line Items ({items.length})
        </h4>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-3.5">Description &amp; SKU</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Unit Price</th>
                  <th className="py-2.5 px-3 text-right">Discount</th>
                  <th className="py-2.5 px-3 text-right">Tax</th>
                  <th className="py-2.5 px-3.5 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {items.length > 0 ? (
                  items.map((item, idx) => (
                    <tr key={item.id || idx}>
                      <td className="py-2.5 px-3.5">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {item.description || `Item #${idx + 1}`}
                        </div>
                        {item.sku && (
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            SKU: {item.sku}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {item.quantity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatCurrency(item.unitPrice || 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-600 dark:text-amber-400">
                        {formatCurrency(item.discountAmount || 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {Number(item.taxRate || 0).toFixed(1)}% ({formatCurrency(item.taxAmount || 0)})
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                        {formatCurrency(item.lineTotal || 0)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-4 px-3.5 text-center text-slate-500 dark:text-slate-400"
                    >
                      Summary invoice record ({formatCurrency(fin.totalAmount)}).
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex justify-end">
          <div className="w-full sm:w-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatCurrency(inv.subtotalAmount ?? fin.totalAmount)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Discounts</span>
              <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                -{formatCurrency(inv.discountAmount ?? 0)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>GST / Tax ({Number(inv.taxRate || 0).toFixed(2)}%)</span>
              <span className="font-mono tabular-nums">{formatCurrency(inv.taxAmount ?? 0)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatCurrency(fin.totalAmount)}</span>
            </div>
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>Amount Received</span>
              <span className="font-mono tabular-nums">{formatCurrency(fin.amountPaid)}</span>
            </div>
            <div className="flex justify-between font-bold text-amber-600 dark:text-amber-400">
              <span>Outstanding Balance</span>
              <span className="font-mono tabular-nums">{formatCurrency(fin.balanceDue)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Payment Ledger for this Invoice */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Payment History ({invPayments.length})
          </h4>
          {permissions.canEdit && !fin.isCancelled && !fin.isPaid && fin.balanceDue > 0 && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<CreditCard className="w-3.5 h-3.5" />}
              onClick={() => onOpenPaymentModal(inv)}
            >
              Record Payment
            </Button>
          )}
        </div>
        {invPayments.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
            No payments recorded yet for this invoice.
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
            {invPayments.map((p) => (
              <div
                key={p.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {p.method || 'Payment'}
                    {p.referenceNumber && (
                      <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        Ref: {p.referenceNumber}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Recorded {formatCommercialTimestamp(p.paidAt || p.createdAt)}
                    {p.notes ? ` · ${p.notes}` : ''}
                  </div>
                </div>
                <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                  +{formatCurrency(p.amount)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Notes */}
      {inv.notes && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Invoice Terms &amp; Notes
          </h4>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
            {inv.notes}
          </div>
        </div>
      )}

      {/* Status Actions */}
      {permissions.canEdit && allowedStatusUpdates.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-white dark:bg-slate-900">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Invoice Status Controls
          </h4>
          <div className="flex flex-wrap gap-2">
            {allowedStatusUpdates.map((nextStatus) => {
              const meta = INVOICE_STATUS_ACTION_META[nextStatus];
              return (
                <Button
                  key={nextStatus}
                  variant={meta.variant}
                  size="sm"
                  onClick={() => onRequestStatusChange(inv, nextStatus)}
                >
                  {meta.label}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {/* Audit Log Activity */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <History className="w-3.5 h-3.5" /> Audit Activity ({logs.length})
        </h4>
        {logs.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
            No recent audit log entries in the active bundle window for this invoice.
          </div>
        ) : (
          <div className="space-y-2">
            {logs.map((log) => (
              <div
                key={log.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3 flex items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {log.action.replace(/_/g, ' ')}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    By {log.actorEmail}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                  {formatCommercialTimestamp(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Drawer>
  );
};
