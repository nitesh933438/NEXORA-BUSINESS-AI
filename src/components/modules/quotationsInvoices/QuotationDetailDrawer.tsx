import React from 'react';
import {
  ArrowRightLeft,
  Calendar,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  History,
  Printer,
  ShoppingCart,
  UserCheck,
} from 'lucide-react';
import {
  extractDocumentCreatorEmail,
  filterDocumentAuditLogs,
  getQuotationAllowedStatusTransitions,
  getQuotationDisplayStatus,
  QuotationsInvoicesPermissions,
} from '../../../lib/quotationsInvoicesModule.ts';
import { AlertBanner, Button, Drawer, StatusBadge } from '../../ui/index.ts';
import {
  formatCommercialDate,
  formatCommercialTimestamp,
  formatQuotationStatusLabel,
  getQuotationStatusTone,
} from './CommercialBadges.tsx';

export interface QuotationDetailDrawerProps {
  quotation: any | null;
  quotationItems: any[];
  orders: any[];
  invoices: any[];
  auditLogs: any[];
  todayIso: string;
  permissions: QuotationsInvoicesPermissions;
  onClose: () => void;
  onPrintPreview: (quotation: any) => void;
  onDownloadHtml: (quotation: any) => void;
  onRequestStatusChange: (
    quotation: any,
    nextStatus: 'draft' | 'sent' | 'accepted' | 'rejected'
  ) => void;
  onRequestConvert: (quotation: any, targetType: 'order' | 'invoice') => void;
  onOpenCustomerInCrm: (customerId: number) => void;
  onNavigateToSalesOrders: () => void;
  onOpenLinkedInvoice: (invoiceId: number) => void;
  formatCurrency: (val: number | string) => string;
}

const STATUS_BUTTON_LABELS: Record<
  'draft' | 'sent' | 'accepted' | 'rejected',
  { label: string; variant: 'primary' | 'secondary' | 'outline' | 'danger' }
> = {
  draft: { label: 'Reopen as Draft', variant: 'outline' },
  sent: { label: 'Mark as Sent', variant: 'secondary' },
  accepted: { label: 'Mark Accepted', variant: 'primary' },
  rejected: { label: 'Mark Rejected', variant: 'danger' },
};

export const QuotationDetailDrawer: React.FC<QuotationDetailDrawerProps> = ({
  quotation: qt,
  quotationItems,
  orders,
  invoices,
  auditLogs,
  todayIso,
  permissions,
  onClose,
  onPrintPreview,
  onDownloadHtml,
  onRequestStatusChange,
  onRequestConvert,
  onOpenCustomerInCrm,
  onNavigateToSalesOrders,
  onOpenLinkedInvoice,
  formatCurrency,
}) => {
  if (!qt) return null;

  const state = getQuotationDisplayStatus(qt, todayIso);
  const items = quotationItems.filter((item) => Number(item.quotationId) === Number(qt.id));
  const creatorEmail = extractDocumentCreatorEmail('quotation', Number(qt.id), auditLogs);
  const logs = filterDocumentAuditLogs('quotation', Number(qt.id), auditLogs);
  const allowedTransitions = getQuotationAllowedStatusTransitions(qt);
  const linkedOrder = state.convertedOrderId
    ? orders.find((o) => Number(o.id) === state.convertedOrderId)
    : null;
  const linkedInvoice = state.convertedInvoiceId
    ? invoices.find((i) => Number(i.id) === state.convertedInvoiceId)
    : null;

  const canConvertToOrder =
    permissions.canCreate &&
    permissions.canEdit &&
    permissions.canCreateSalesOrder &&
    state.rawStatus !== 'rejected' &&
    state.convertedOrderId === null;
  const canConvertToInvoice =
    permissions.canCreate &&
    permissions.canEdit &&
    state.rawStatus !== 'rejected' &&
    state.convertedInvoiceId === null;

  return (
    <Drawer
      isOpen={Boolean(qt)}
      onClose={onClose}
      size="xl"
      ariaLabel={`Quotation ${qt.quotationNumber || `#${qt.id}`} details`}
      eyebrow="Quotation 360° Record"
      title={qt.quotationNumber || `Quotation #${qt.id}`}
      badge={
        <StatusBadge tone={getQuotationStatusTone(state.displayStatus)}>
          {formatQuotationStatusLabel(state.displayStatus)}
        </StatusBadge>
      }
      headerActions={
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={() => onPrintPreview(qt)}
          >
            Preview / Print
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={() => onDownloadHtml(qt)}
          >
            Export HTML
          </Button>
        </div>
      }
    >
      {state.isExpired && (
        <AlertBanner tone="warning" title="Quotation Validity Expired">
          Valid-until date ({qt.validUntil}) has passed. Reopen or update status, or create a revised quotation with updated terms.
        </AlertBanner>
      )}

      {state.rawStatus === 'rejected' && (
        <AlertBanner tone="error" title="Quotation Rejected">
          Rejected quotations cannot be converted into Sales Orders or Invoices unless reopened.
        </AlertBanner>
      )}

      {/* Top Metadata & Customer Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Customer Account
            </span>
            {qt.customerId && permissions.canViewCrm && (
              <button
                type="button"
                onClick={() => onOpenCustomerInCrm(Number(qt.customerId))}
                className="inline-flex items-center gap-1 text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Open in CRM
              </button>
            )}
          </div>
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            {qt.clientName || qt.customerName || 'Customer'}
          </div>
          {(qt.clientEmail || qt.customerEmail) && (
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {qt.clientEmail || qt.customerEmail}
            </div>
          )}
          {(qt.clientAddress || qt.customerAddress) && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {qt.clientAddress || qt.customerAddress}
            </div>
          )}
          {(qt.clientTaxId || qt.customerTaxId) && (
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Tax / GST ID: {qt.clientTaxId || qt.customerTaxId}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2 text-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quotation Metadata
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Created Date</span>
            <span className="font-mono tabular-nums text-slate-900 dark:text-white">
              {formatCommercialDate(qt.createdAt)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" /> Valid Until
            </span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                state.isExpired
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {qt.validUntil || '—'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Created By</span>
            <span className="font-mono text-slate-700 dark:text-slate-300 truncate max-w-[200px]">
              {creatorEmail || 'Workspace record'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500 dark:text-slate-400">Grand Total</span>
            <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
              {formatCurrency(qt.totalAmount || 0)}
            </span>
          </div>
        </div>
      </div>

      {/* Linked Converted Targets */}
      {(state.convertedOrderId || state.convertedInvoiceId) && (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-2.5">
          <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            Linked Downstream Records
          </div>
          <div className="flex flex-wrap gap-2.5">
            {state.convertedOrderId && (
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
                {linkedOrder?.orderNumber || `Sales Order #${state.convertedOrderId}`}
              </Button>
            )}
            {state.convertedInvoiceId && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<FileCheck2 className="w-3.5 h-3.5" />}
                rightIcon={<ExternalLink className="w-3 h-3" />}
                onClick={() => onOpenLinkedInvoice(state.convertedInvoiceId!)}
              >
                {linkedInvoice?.invoiceNumber || `Invoice #${state.convertedInvoiceId}`}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Line Items Breakdown */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Itemized Pricing &amp; Tax Breakdown ({items.length})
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
                      Summary quotation record ({formatCurrency(qt.totalAmount || 0)}).
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex justify-end">
          <div className="w-full sm:w-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatCurrency(qt.subtotalAmount ?? qt.totalAmount ?? 0)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Total Discount</span>
              <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                -{formatCurrency(qt.discountAmount ?? 0)}
              </span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>GST / Tax ({Number(qt.taxRate || 0).toFixed(2)}%)</span>
              <span className="font-mono tabular-nums">{formatCurrency(qt.taxAmount ?? 0)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatCurrency(qt.totalAmount || 0)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Notes */}
      {qt.notes && (
        <div className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Notes &amp; Commercial Terms
          </h4>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
            {qt.notes}
          </div>
        </div>
      )}

      {/* Actions */}
      {permissions.canEdit && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-white dark:bg-slate-900">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quotation Workflow Actions
          </h4>
          <div className="flex flex-wrap gap-2">
            {permissions.canEdit &&
              allowedTransitions.map((nextStatus) => {
                const cfg = STATUS_BUTTON_LABELS[nextStatus];
                return (
                  <Button
                    key={nextStatus}
                    variant={cfg.variant}
                    size="sm"
                    onClick={() => onRequestStatusChange(qt, nextStatus)}
                  >
                    {cfg.label}
                  </Button>
                );
              })}

            {canConvertToOrder && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<ArrowRightLeft className="w-3.5 h-3.5" />}
                onClick={() => onRequestConvert(qt, 'order')}
              >
                Convert to Sales Order
              </Button>
            )}

            {canConvertToInvoice && (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<FileText className="w-3.5 h-3.5" />}
                onClick={() => onRequestConvert(qt, 'invoice')}
              >
                Convert to Invoice
              </Button>
            )}

            {state.isConverted && (
              <span className="text-xs text-slate-500 dark:text-slate-400 self-center">
                Conversion recorded — duplicate conversion is blocked.
              </span>
            )}
          </div>
        </div>
      )}

      {/* Activity Timeline */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <History className="w-3.5 h-3.5" /> Audit Activity ({logs.length})
        </h4>
        {logs.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
            No recent audit log entries in the active bundle window for this quotation.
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
