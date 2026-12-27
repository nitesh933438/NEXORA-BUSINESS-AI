import { Organization } from '../../../types/nexora.ts';
import { BadgeTone } from '../../../lib/uiComponents.ts';
import {
  computeInvoiceFinancialState,
  getQuotationDisplayStatus,
} from '../../../lib/quotationsInvoicesModule.ts';
import { PrintableCommercialDocument } from '../../../utils/pdfDocument.ts';

export function formatCommercialTimestamp(value: unknown): string {
  if (!value) return '—';
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCommercialDate(value: unknown): string {
  if (!value) return '—';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toISOString().slice(0, 10);
}

export function getQuotationStatusTone(displayStatus: string): BadgeTone {
  const s = String(displayStatus || '').toLowerCase();
  if (s === 'accepted' || s === 'converted') return 'success';
  if (s === 'sent') return 'info';
  if (s === 'expired') return 'warning';
  if (s === 'rejected') return 'error';
  return 'neutral';
}

export function formatQuotationStatusLabel(displayStatus: string): string {
  const s = String(displayStatus || '').toLowerCase();
  if (s === 'draft') return 'Draft';
  if (s === 'sent') return 'Sent';
  if (s === 'accepted') return 'Accepted';
  if (s === 'rejected') return 'Rejected';
  if (s === 'converted') return 'Converted';
  if (s === 'expired') return 'Expired';
  return s ? s.replace(/_/g, ' ') : 'Draft';
}

export function getInvoiceStatusTone(status: string): BadgeTone {
  const s = String(status || '').toLowerCase();
  if (s === 'paid') return 'success';
  if (s === 'partially_paid' || s === 'issued') return 'warning';
  if (s === 'sent') return 'info';
  if (s === 'overdue' || s === 'cancelled') return 'error';
  return 'neutral';
}

export function formatInvoiceStatusLabel(status: string): string {
  const s = String(status || '').toLowerCase();
  if (s === 'paid') return 'Paid';
  if (s === 'partially_paid') return 'Partially Paid';
  if (s === 'unpaid') return 'Unpaid';
  if (s === 'overdue') return 'Overdue';
  if (s === 'issued') return 'Issued';
  if (s === 'sent') return 'Sent';
  if (s === 'draft') return 'Draft';
  if (s === 'cancelled') return 'Cancelled';
  return s ? s.replace(/_/g, ' ') : 'Issued';
}

export function buildPrintableQuotationDoc(params: {
  quotation: any;
  quotationItems: any[];
  organization: Organization | null;
  todayIso: string;
  formatCurrency: (v: number | string) => string;
}): PrintableCommercialDocument {
  const { quotation: qt, quotationItems, organization, todayIso, formatCurrency } = params;
  const items = quotationItems.filter((item) => Number(item.quotationId) === Number(qt.id));
  const state = getQuotationDisplayStatus(qt, todayIso);

  return {
    type: 'QUOTATION',
    documentNumber: qt.quotationNumber || `QTN-${qt.id}`,
    status: state.displayStatus,
    issueDate: formatCommercialDate(qt.createdAt || todayIso),
    dueDateOrValidUntil: qt.validUntil || '—',
    organization,
    clientName: qt.clientName || qt.customerName || 'Customer',
    clientEmail: qt.clientEmail || qt.customerEmail || null,
    clientAddress: qt.clientAddress || qt.customerAddress || null,
    clientTaxId: qt.clientTaxId || qt.customerTaxId || null,
    subtotalAmount: qt.subtotalAmount ?? qt.totalAmount ?? 0,
    discountAmount: qt.discountAmount ?? 0,
    taxRate: qt.taxRate ?? organization?.defaultTaxRate ?? 0,
    taxAmount: qt.taxAmount ?? 0,
    totalAmount: qt.totalAmount ?? 0,
    notes: qt.notes || null,
    items:
      items.length > 0
        ? items
        : [
            {
              sku: 'QT-LINE',
              description: `Commercial Quotation (${qt.quotationNumber || `#${qt.id}`})`,
              quantity: 1,
              unitPrice: qt.totalAmount ?? 0,
              discountAmount: 0,
              taxRate: qt.taxRate ?? 0,
              taxAmount: qt.taxAmount ?? 0,
              lineTotal: qt.totalAmount ?? 0,
            },
          ],
    formatCurrency,
  };
}

export function buildPrintableInvoiceDoc(params: {
  invoice: any;
  invoiceItems: any[];
  payments: any[];
  orders: any[];
  quotations: any[];
  organization: Organization | null;
  todayIso: string;
  formatCurrency: (v: number | string) => string;
}): PrintableCommercialDocument {
  const {
    invoice: inv,
    invoiceItems,
    payments,
    orders,
    quotations,
    organization,
    todayIso,
    formatCurrency,
  } = params;
  const items = invoiceItems.filter((item) => Number(item.invoiceId) === Number(inv.id));
  const invPayments = payments.filter((p) => Number(p.invoiceId) === Number(inv.id));
  const fin = computeInvoiceFinancialState(inv, todayIso);
  const linkedOrder = inv.orderId
    ? orders.find((o) => Number(o.id) === Number(inv.orderId))
    : null;
  const linkedQuote = inv.quotationId
    ? quotations.find((q) => Number(q.id) === Number(inv.quotationId))
    : null;

  return {
    type: 'INVOICE',
    documentNumber: inv.invoiceNumber || `INV-${inv.id}`,
    status: fin.rawStatus,
    paymentStatusLabel: fin.isCancelled ? 'cancelled' : fin.paymentStatus,
    issueDate: formatCommercialDate(inv.createdAt || todayIso),
    dueDateOrValidUntil: inv.dueDate || '—',
    organization,
    clientName: inv.clientName || 'Customer',
    clientEmail: inv.clientEmail || null,
    clientAddress: inv.clientAddress || null,
    clientTaxId: inv.clientTaxId || null,
    linkedOrderNumber: linkedOrder?.orderNumber || (inv.orderId ? `Order #${inv.orderId}` : null),
    linkedQuotationNumber:
      linkedQuote?.quotationNumber || (inv.quotationId ? `Quote #${inv.quotationId}` : null),
    subtotalAmount: inv.subtotalAmount ?? inv.totalAmount ?? 0,
    discountAmount: inv.discountAmount ?? 0,
    taxRate: inv.taxRate ?? organization?.defaultTaxRate ?? 0,
    taxAmount: inv.taxAmount ?? 0,
    totalAmount: fin.totalAmount,
    amountPaid: fin.amountPaid,
    balanceDue: fin.balanceDue,
    notes: inv.notes || null,
    items:
      items.length > 0
        ? items
        : [
            {
              sku: 'INV-LINE',
              description: `Commercial Invoice (${inv.invoiceNumber || `#${inv.id}`})`,
              quantity: 1,
              unitPrice: fin.totalAmount,
              discountAmount: 0,
              taxRate: inv.taxRate ?? 0,
              taxAmount: inv.taxAmount ?? 0,
              lineTotal: fin.totalAmount,
            },
          ],
    payments: invPayments,
    formatCurrency,
  };
}
