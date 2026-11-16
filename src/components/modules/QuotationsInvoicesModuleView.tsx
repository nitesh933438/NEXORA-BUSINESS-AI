import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  downloadCommercialDocumentFile,
  PrintableCommercialDocument,
  printCommercialDocumentPdf,
} from '../../utils/pdfDocument.ts';

interface CommercialDraftLine {
  productId: string;
  sku: string;
  description: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
}

export const QuotationsInvoicesModuleView: React.FC = () => {
  const { bundle, activeOrg, effectiveRole, userProfile, apiRequest, formatCurrency } = useWorkspace();

  const [activeTab, setActiveTab] = useState<'invoices' | 'quotations'>('invoices');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Builder Modal (shared for Quotation or Invoice)
  const [builderMode, setBuilderMode] = useState<'invoice' | 'quotation' | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [clientTaxId, setClientTaxId] = useState('');
  const [dueDateOrValidUntil, setDueDateOrValidUntil] = useState('');
  const [docNotes, setDocNotes] = useState('');
  const [lines, setLines] = useState<CommercialDraftLine[]>([]);

  // Payment Recording Modal
  const [paymentModalInvoice, setPaymentModalInvoice] = useState<any | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Bank Transfer / NEFT');
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');

  // Document Preview Modal
  const [previewDoc, setPreviewDoc] = useState<PrintableCommercialDocument | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const isSuperAdmin = Boolean(userProfile?.isSuperAdmin);
  const permissionsList = Array.isArray(bundle?.permissions) ? bundle.permissions : [];
  const modulePerm = useMemo(() => {
    if (isSuperAdmin || effectiveRole === 'owner' || effectiveRole === 'admin') {
      return { canCreate: true, canEdit: true };
    }
    if (!permissionsList.length) {
      return { canCreate: ['manager'].includes(effectiveRole), canEdit: ['manager'].includes(effectiveRole) };
    }
    const row = permissionsList.find((p: any) => p && typeof p === 'object' && p.role === effectiveRole && p.moduleKey === 'quotations-invoices');
    if (!row) {
      return { canCreate: false, canEdit: false };
    }
    return {
      canCreate: row.canCreate === true || effectiveRole === 'manager',
      canEdit: row.canEdit === true || effectiveRole === 'manager',
    };
  }, [permissionsList, effectiveRole, isSuperAdmin]);

  const canCreate = modulePerm.canCreate;
  const canEdit = modulePerm.canEdit;

  const invoices = bundle?.invoices || [];
  const invoiceItems = bundle?.invoiceItems || [];
  const quotations = bundle?.quotations || [];
  const quotationItems = bundle?.quotationItems || [];
  const payments = bundle?.payments || [];
  const customers = (bundle?.customers || []).filter((c: any) => !c.isArchived);
  const products = bundle?.products || [];
  const orders = bundle?.orders || [];

  const financialStats = useMemo(() => {
    const validInvoices = invoices.filter((i: any) => i.status !== 'cancelled');
    const totalInvoiced = validInvoices.reduce(
      (sum: number, i: any) => sum + Number(i.totalAmount || 0),
      0
    );
    const totalCollected = validInvoices.reduce(
      (sum: number, i: any) =>
        sum + Number(i.amountPaid ?? (i.status === 'paid' ? i.totalAmount : 0)),
      0
    );
    const totalOutstanding = validInvoices.reduce(
      (sum: number, i: any) =>
        sum +
        Number(
          i.balanceDue !== undefined && i.balanceDue !== null
            ? i.balanceDue
            : i.status === 'paid'
            ? 0
            : i.totalAmount || 0
        ),
      0
    );
    const openQuotationsTotal = quotations
      .filter((q: any) => ['draft', 'sent', 'accepted'].includes(q.status))
      .reduce((sum: number, q: any) => sum + Number(q.totalAmount || 0), 0);

    return {
      totalInvoiced,
      totalCollected,
      totalOutstanding,
      openQuotationsTotal,
    };
  }, [invoices, quotations]);

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv: any) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (inv.invoiceNumber || '').toLowerCase().includes(q) ||
        (inv.clientName || '').toLowerCase().includes(q) ||
        (inv.status || '').toLowerCase().includes(q)
      );
    });
  }, [invoices, searchQuery, statusFilter]);

  const filteredQuotations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return quotations.filter((qt: any) => {
      if (statusFilter !== 'all' && qt.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (qt.quotationNumber || '').toLowerCase().includes(q) ||
        (qt.clientName || qt.customerName || '').toLowerCase().includes(q) ||
        (qt.status || '').toLowerCase().includes(q)
      );
    });
  }, [quotations, searchQuery, statusFilter]);

  const draftTotals = useMemo(() => {
    let subtotal = 0;
    let discount = 0;
    let tax = 0;
    lines.forEach((l) => {
      const qty = Math.max(1, Number(l.quantity || 1));
      const price = Math.max(0, Number(l.unitPrice || 0));
      const disc = Math.max(0, Number(l.discountAmount || 0));
      const rate = Math.max(0, Number(l.taxRate || 0));
      const gross = qty * price;
      const net = Math.max(0, gross - disc);
      subtotal += gross;
      discount += Math.min(gross, disc);
      tax += (net * rate) / 100;
    });
    return {
      subtotal,
      discount,
      tax,
      total: subtotal - discount + tax,
    };
  }, [lines]);

  const openBuilder = (mode: 'invoice' | 'quotation') => {
    const firstCust = customers[0];
    const firstProd = products[0];
    setBuilderMode(mode);
    setSelectedCustomerId(firstCust ? String(firstCust.id) : '');
    setSelectedOrderId('');
    setClientName(firstCust ? firstCust.name : '');
    setClientEmail(firstCust ? firstCust.email || '' : '');
    setClientAddress(firstCust ? firstCust.address || '' : '');
    setClientTaxId(firstCust ? firstCust.taxId || '' : '');
    setDueDateOrValidUntil(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
    setDocNotes('Payment due within 14 days via Bank Transfer / Wire.');
    setLines([
      {
        productId: firstProd ? String(firstProd.id) : '',
        sku: firstProd ? firstProd.sku : 'ITEM-01',
        description: firstProd ? firstProd.name : 'Enterprise Implementation & Licensing',
        quantity: 1,
        unitPrice: firstProd ? String(firstProd.unitPrice) : '1500.00',
        discountAmount: '0',
        taxRate: String(activeOrg?.defaultTaxRate || '18'),
      },
    ]);
    setFeedbackError(null);
  };

  const handlePickCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    const found = customers.find((c: any) => String(c.id) === custId);
    if (found) {
      setClientName(found.name || '');
      setClientEmail(found.email || '');
      setClientAddress(found.address || '');
      setClientTaxId(found.taxId || '');
    }
  };

  const handlePickProduct = (index: number, prodId: string) => {
    const prod = products.find((p: any) => String(p.id) === prodId);
    setLines((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        if (!prod) return { ...row, productId: '' };
        return {
          ...row,
          productId: String(prod.id),
          sku: prod.sku || '',
          description: prod.name || '',
          unitPrice: String(prod.unitPrice || '0'),
        };
      })
    );
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!builderMode) return;
    setSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const formattedItems = lines.map((l) => ({
        productId: l.productId ? Number(l.productId) : null,
        sku: l.sku,
        description: l.description,
        productName: l.description,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        discountAmount: Number(l.discountAmount || 0),
        taxRate: Number(l.taxRate || 0),
      }));

      if (builderMode === 'quotation') {
        const res = await apiRequest('/quotations', {
          method: 'POST',
          body: {
            customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
            customerName: clientName,
            customerEmail: clientEmail,
            customerAddress: clientAddress,
            customerTaxId: clientTaxId,
            validUntil: dueDateOrValidUntil,
            status: 'sent',
            notes: docNotes,
            taxRate: Number(activeOrg?.defaultTaxRate || 18),
            items: formattedItems,
          },
        });
        setFeedbackSuccess(
          `Created Quotation ${res.quotation?.quotationNumber} (${formatCurrency(
            res.quotation?.totalAmount
          )}).`
        );
      } else {
        const res = await apiRequest('/invoices', {
          method: 'POST',
          body: {
            customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
            orderId: selectedOrderId ? Number(selectedOrderId) : null,
            clientName,
            clientEmail,
            clientAddress,
            clientTaxId,
            dueDate: dueDateOrValidUntil,
            status: 'issued',
            notes: docNotes,
            taxRate: Number(activeOrg?.defaultTaxRate || 18),
            items: formattedItems,
          },
        });
        setFeedbackSuccess(
          `Issued Invoice ${res.invoice?.invoiceNumber} (${formatCurrency(
            res.invoice?.totalAmount
          )}).`
        );
      }
      setBuilderMode(null);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to save commercial document.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConvertQuotation = async (quotationId: number, targetType: 'order' | 'invoice') => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const res = await apiRequest(`/quotations/${quotationId}/convert`, {
        method: 'POST',
        body: { targetType },
      });
      setFeedbackSuccess(
        targetType === 'order'
          ? `Converted quotation into Sales Order ${res.created?.order?.orderNumber}.`
          : `Converted quotation into Invoice ${res.created?.invoice?.invoiceNumber}.`
      );
      if (targetType === 'invoice') {
        setActiveTab('invoices');
      }
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to convert quotation.');
    }
  };

  const handleQuotationStatus = async (quotationId: number, status: string) => {
    setFeedbackError(null);
    try {
      await apiRequest(`/quotations/${quotationId}/status`, {
        method: 'PATCH',
        body: { status },
      });
      setFeedbackSuccess(`Updated quotation status to ${status.toUpperCase()}.`);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to update quotation status.');
    }
  };

  const openPaymentModal = (inv: any) => {
    const remaining =
      inv.balanceDue !== undefined && inv.balanceDue !== null
        ? Number(inv.balanceDue)
        : Number(inv.totalAmount || 0) - Number(inv.amountPaid || 0);
    setPaymentModalInvoice(inv);
    setPaymentAmount(Math.max(0, remaining).toFixed(2));
    setPaymentMethod('Bank Transfer / NEFT');
    setPaymentRef(`TXN-${Date.now().toString().slice(-6)}`);
    setPaymentNotes('Verified customer payment receipt');
    setFeedbackError(null);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalInvoice) return;
    setSubmitting(true);
    setFeedbackError(null);
    try {
      const res = await apiRequest(`/invoices/${paymentModalInvoice.id}/payments`, {
        method: 'POST',
        body: {
          amount: Number(paymentAmount),
          method: paymentMethod,
          referenceNumber: paymentRef,
          notes: paymentNotes,
        },
      });
      setFeedbackSuccess(
        `Recorded payment of ${formatCurrency(paymentAmount)} for Invoice ${
          res.invoice?.invoiceNumber
        } (Status: ${res.invoice?.status?.toUpperCase()}).`
      );
      setPaymentModalInvoice(null);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const buildPrintableInvoice = (inv: any): PrintableCommercialDocument => {
    const items = invoiceItems.filter((item: any) => item.invoiceId === inv.id);
    const invPayments = payments.filter((p: any) => p.invoiceId === inv.id);
    return {
      type: 'INVOICE',
      documentNumber: inv.invoiceNumber,
      status: inv.status,
      issueDate: new Date(inv.createdAt || Date.now()).toISOString().slice(0, 10),
      dueDateOrValidUntil: inv.dueDate || '—',
      organization: activeOrg,
      clientName: inv.clientName,
      clientEmail: inv.clientEmail,
      clientAddress: inv.clientAddress,
      clientTaxId: inv.clientTaxId,
      subtotalAmount: inv.subtotalAmount ?? inv.totalAmount,
      discountAmount: inv.discountAmount ?? 0,
      taxRate: inv.taxRate ?? activeOrg?.defaultTaxRate ?? 0,
      taxAmount: inv.taxAmount ?? 0,
      totalAmount: inv.totalAmount,
      amountPaid: inv.amountPaid ?? (inv.status === 'paid' ? inv.totalAmount : 0),
      balanceDue:
        inv.balanceDue ?? (inv.status === 'paid' ? 0 : Number(inv.totalAmount || 0)),
      notes: inv.notes,
      items:
        items.length > 0
          ? items
          : [
              {
                sku: 'INV-LINE',
                description: `Commercial Invoice Services (${inv.invoiceNumber})`,
                quantity: 1,
                unitPrice: inv.totalAmount,
                discountAmount: 0,
                taxRate: 0,
                taxAmount: 0,
                lineTotal: inv.totalAmount,
              },
            ],
      payments: invPayments,
      formatCurrency,
    };
  };

  const buildPrintableQuotation = (qt: any): PrintableCommercialDocument => {
    const items = quotationItems.filter((item: any) => item.quotationId === qt.id);
    return {
      type: 'QUOTATION',
      documentNumber: qt.quotationNumber,
      status: qt.status,
      issueDate: new Date(qt.createdAt || Date.now()).toISOString().slice(0, 10),
      dueDateOrValidUntil: qt.validUntil || '—',
      organization: activeOrg,
      clientName: qt.clientName || qt.customerName,
      clientEmail: qt.clientEmail || qt.customerEmail,
      clientAddress: qt.clientAddress || qt.customerAddress,
      clientTaxId: qt.clientTaxId || qt.customerTaxId,
      subtotalAmount: qt.subtotalAmount ?? qt.totalAmount,
      discountAmount: qt.discountAmount ?? 0,
      taxRate: qt.taxRate ?? activeOrg?.defaultTaxRate ?? 0,
      taxAmount: qt.taxAmount ?? 0,
      totalAmount: qt.totalAmount,
      notes: qt.notes,
      items:
        items.length > 0
          ? items
          : [
              {
                sku: 'QT-LINE',
                description: `Commercial Quotation (${qt.quotationNumber})`,
                quantity: 1,
                unitPrice: qt.totalAmount,
                discountAmount: 0,
                taxRate: 0,
                taxAmount: 0,
                lineTotal: qt.totalAmount,
              },
            ],
      formatCurrency,
    };
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 mb-1">
            <span>Module 07 · Quotations, GST Invoicing &amp; Receivables</span>
            <span>·</span>
            <span>Server-Verified Tax Engine</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Quotations, Invoices &amp; Payment Settlement Engine
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Create itemized estimates, convert accepted quotations into orders or invoices, record partial/full payments, and export print-ready PDFs.
          </p>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => openBuilder('quotation')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Quotation
            </button>
            <button
              onClick={() => openBuilder('invoice')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create Tax Invoice
            </button>
          </div>
        )}
      </div>

      {feedbackError && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between">
          <span>{feedbackError}</span>
          <button onClick={() => setFeedbackError(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            {feedbackSuccess}
          </span>
          <button onClick={() => setFeedbackSuccess(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Total Billed (Active Invoices)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {formatCurrency(financialStats.totalInvoiced)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {invoices.length} organization-scoped invoices
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Settled / Collected Revenue</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {formatCurrency(financialStats.totalCollected)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {payments.length} verified payment transactions
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Outstanding Balance Due</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            {formatCurrency(financialStats.totalOutstanding)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Includes issued &amp; partially paid receivables
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Active Quotations Pipeline</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 mt-1">
            {formatCurrency(financialStats.openQuotationsTotal)}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {quotations.length} total estimates generated
          </div>
        </div>
      </div>

      {/* Mode Switcher & Search */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setActiveTab('invoices');
              setStatusFilter('all');
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              activeTab === 'invoices'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Invoices &amp; Receivables ({invoices.length})
          </button>
          <button
            onClick={() => {
              setActiveTab('quotations');
              setStatusFilter('all');
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              activeTab === 'quotations'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            Quotations &amp; Estimates ({quotations.length})
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search document #, client name..."
            className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white w-64"
          />
        </div>
      </div>

      {/* INVOICES VIEW */}
      {activeTab === 'invoices' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 overflow-hidden">
          {filteredInvoices.length === 0 ? (
            <div className="p-12 text-center">
              <Receipt className="w-8 h-8 text-indigo-500 mx-auto mb-3 opacity-80" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                No Invoices Issued Yet
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                Create a multi-line tax invoice or convert an existing sales order or quotation.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Invoice #</th>
                    <th className="py-3 px-4">Client &amp; Due Date</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Total Billed</th>
                    <th className="py-3 px-4 text-right">Paid</th>
                    <th className="py-3 px-4 text-right">Balance Due</th>
                    <th className="py-3 px-4 text-right">Actions &amp; PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                  {filteredInvoices.map((inv: any) => {
                    const paid = Number(
                      inv.amountPaid ?? (inv.status === 'paid' ? inv.totalAmount : 0)
                    );
                    const balance = Number(
                      inv.balanceDue ??
                        (inv.status === 'paid' ? 0 : Number(inv.totalAmount || 0) - paid)
                    );
                    return (
                      <tr
                        key={inv.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                          {inv.invoiceNumber}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {inv.clientName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">
                            Due: {inv.dueDate}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded font-mono uppercase text-[11px] ${
                              inv.status === 'paid'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : inv.status === 'partially_paid'
                                ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                                : inv.status === 'overdue' || inv.status === 'cancelled'
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {inv.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatCurrency(inv.totalAmount)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(paid)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {formatCurrency(balance)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canEdit && balance > 0 && inv.status !== 'cancelled' && (
                              <button
                                onClick={() => openPaymentModal(inv)}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                              >
                                <CreditCard className="w-3 h-3" />
                                Record Payment
                              </button>
                            )}
                            <button
                              onClick={() => setPreviewDoc(buildPrintableInvoice(inv))}
                              title="Preview & Print PDF"
                              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              PDF
                            </button>
                            <button
                              onClick={() =>
                                printCommercialDocumentPdf(buildPrintableInvoice(inv))
                              }
                              title="Print / Save as PDF"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* QUOTATIONS VIEW */
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 overflow-hidden">
          {filteredQuotations.length === 0 ? (
            <div className="p-12 text-center">
              <FileCheck2 className="w-8 h-8 text-indigo-500 mx-auto mb-3 opacity-80" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                No Quotations Found
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                Create a professional multi-line quotation with GST/Tax breakdown and convert accepted estimates into orders or invoices.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-mono uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Quotation #</th>
                    <th className="py-3 px-4">Customer &amp; Validity</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Subtotal / Tax</th>
                    <th className="py-3 px-4 text-right">Total Estimate</th>
                    <th className="py-3 px-4 text-right">Convert &amp; PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                  {filteredQuotations.map((qt: any) => (
                    <tr
                      key={qt.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                        {qt.quotationNumber}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {qt.clientName || qt.customerName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          Valid Until: {qt.validUntil}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-flex px-2 py-0.5 rounded font-mono uppercase text-[11px] bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                          {qt.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[11px] text-slate-500">
                        Sub: {formatCurrency(qt.subtotalAmount)}
                        <br />
                        Tax: {formatCurrency(qt.taxAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {formatCurrency(qt.totalAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canEdit && qt.status !== 'converted' && (
                            <>
                              {qt.status !== 'accepted' && (
                                <button
                                  onClick={() => handleQuotationStatus(qt.id, 'accepted')}
                                  className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11px] font-mono cursor-pointer"
                                >
                                  Accept
                                </button>
                              )}
                              <button
                                onClick={() => handleConvertQuotation(qt.id, 'order')}
                                className="px-2.5 py-1 rounded-md bg-slate-900 dark:bg-slate-800 text-white inline-flex items-center gap-1 text-[11px] cursor-pointer"
                              >
                                <ArrowRightLeft className="w-3 h-3" />
                                To Order
                              </button>
                              <button
                                onClick={() => handleConvertQuotation(qt.id, 'invoice')}
                                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white inline-flex items-center gap-1 text-[11px] cursor-pointer"
                              >
                                <FileText className="w-3 h-3" />
                                To Invoice
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => setPreviewDoc(buildPrintableQuotation(qt))}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Quotation / Invoice Multi-Line Builder Modal */}
      {builderMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 mb-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {builderMode === 'quotation'
                    ? 'Create Multi-Item Commercial Quotation'
                    : 'Issue Multi-Item Tax Invoice'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All taxes, discounts, and line totals are computed and validated on the server.
                </p>
              </div>
              <button onClick={() => setBuilderMode(null)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDocument} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Select CRM Customer
                  </label>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => handlePickCustomer(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="">-- Custom Client --</option>
                    {customers.map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.company || c.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Client / Company Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {builderMode === 'quotation' ? 'Valid Until Date *' : 'Payment Due Date *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={dueDateOrValidUntil}
                    onChange={(e) => setDueDateOrValidUntil(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Client Email
                  </label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Client GST / Tax ID
                  </label>
                  <input
                    type="text"
                    value={clientTaxId}
                    onChange={(e) => setClientTaxId(e.target.value)}
                    placeholder="27AABCU9603R1ZM"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Billing Address
                  </label>
                  <input
                    type="text"
                    value={clientAddress}
                    onChange={(e) => setClientAddress(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-mono uppercase tracking-wider text-slate-500">
                    Itemized Line Items
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setLines((prev) => [
                        ...prev,
                        {
                          productId: '',
                          sku: '',
                          description: '',
                          quantity: 1,
                          unitPrice: '0',
                          discountAmount: '0',
                          taxRate: String(activeOrg?.defaultTaxRate || '18'),
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Line Item
                  </button>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase text-slate-500">
                        <th className="p-2.5">Catalog SKU</th>
                        <th className="p-2.5">Description *</th>
                        <th className="p-2.5 w-20">Qty *</th>
                        <th className="p-2.5 w-28">Unit Price *</th>
                        <th className="p-2.5 w-24">Discount</th>
                        <th className="p-2.5 w-20">GST %</th>
                        <th className="p-2.5 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {lines.map((line, index) => (
                        <tr key={index}>
                          <td className="p-2">
                            <select
                              value={line.productId}
                              onChange={(e) => handlePickProduct(index, e.target.value)}
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            >
                              <option value="">Custom Item</option>
                              {products.map((p: any) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              required
                              value={line.description}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === index ? { ...r, description: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min="1"
                              required
                              value={line.quantity}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === index ? { ...r, quantity: Number(e.target.value) } : r
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              required
                              value={line.unitPrice}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === index ? { ...r, unitPrice: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.discountAmount}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === index ? { ...r, discountAmount: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.01"
                              value={line.taxRate}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === index ? { ...r, taxRate: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                            />
                          </td>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                lines.length > 1 &&
                                setLines((prev) => prev.filter((_, i) => i !== index))
                              }
                              className="text-slate-400 hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Terms &amp; Notes
                  </label>
                  <textarea
                    rows={3}
                    value={docNotes}
                    onChange={(e) => setDocNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal:</span>
                    <span className="font-mono">{formatCurrency(draftTotals.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Total Discount:</span>
                    <span className="font-mono">-{formatCurrency(draftTotals.discount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>GST / Tax:</span>
                    <span className="font-mono">{formatCurrency(draftTotals.tax)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                    <span>Grand Total:</span>
                    <span className="font-mono">{formatCurrency(draftTotals.total)}</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBuilderMode(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                >
                  {submitting
                    ? 'Saving...'
                    : builderMode === 'quotation'
                    ? 'Save Quotation'
                    : 'Issue Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {paymentModalInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3 mb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Record Payment — {paymentModalInvoice.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  Client: {paymentModalInvoice.clientName}
                </p>
              </div>
              <button onClick={() => setPaymentModalInvoice(null)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Amount *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="Bank Transfer / NEFT">Bank Transfer / NEFT / RTGS</option>
                  <option value="Wire / ACH">Wire / ACH</option>
                  <option value="UPI / Instant Pay">UPI / Instant Pay</option>
                  <option value="Corporate Card">Corporate Card</option>
                  <option value="Cheque / Demand Draft">Cheque / Demand Draft</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Transaction Reference #
                </label>
                <input
                  type="text"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setPaymentModalInvoice(null)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                >
                  {submitting ? 'Recording...' : 'Confirm Payment Settlement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable PDF Document Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[92vh] overflow-y-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-widest text-indigo-500">
                  Print-Friendly Commercial PDF Layout
                </span>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white font-mono">
                  {previewDoc.type} {previewDoc.documentNumber}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => downloadCommercialDocumentFile(previewDoc)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Document
                </button>
                <button
                  onClick={() => printCommercialDocumentPdf(previewDoc)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save as PDF
                </button>
                <button
                  onClick={() => setPreviewDoc(null)}
                  className="p-2 rounded-lg text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Clean In-App Preview Sheet */}
            <div className="rounded-xl border border-slate-200 bg-white text-slate-900 p-8 space-y-6">
              <div className="flex justify-between items-start border-b-2 border-slate-900 pb-5">
                <div>
                  <span className="inline-block bg-slate-900 text-white text-[10px] font-mono uppercase tracking-widest px-2.5 py-1 rounded mb-2">
                    NEXORA BUSINESS AI
                  </span>
                  <h2 className="text-xl font-bold text-slate-900">
                    {previewDoc.organization?.name}
                  </h2>
                  <p className="text-xs text-slate-600">
                    {previewDoc.organization?.businessAddress ||
                      'Registered Corporate Headquarters'}
                  </p>
                  <p className="text-xs font-mono text-slate-600 mt-0.5">
                    GST / Tax ID: {previewDoc.organization?.taxId || 'TAX-REG-VERIFIED'}
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-extrabold text-indigo-600">{previewDoc.type}</div>
                  <div className="font-mono text-sm font-semibold mt-0.5">
                    {previewDoc.documentNumber}
                  </div>
                  <span className="inline-block mt-1.5 px-2.5 py-0.5 rounded text-[11px] font-mono uppercase bg-slate-100 border border-slate-300">
                    {previewDoc.status}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-mono uppercase text-slate-500 mb-1">
                    Billed / Quoted To
                  </div>
                  <div className="font-bold text-sm text-slate-900">{previewDoc.clientName}</div>
                  {previewDoc.clientEmail && (
                    <div className="text-slate-600">{previewDoc.clientEmail}</div>
                  )}
                  {previewDoc.clientAddress && (
                    <div className="text-slate-600">{previewDoc.clientAddress}</div>
                  )}
                  {previewDoc.clientTaxId && (
                    <div className="font-mono text-slate-700 mt-1">
                      GST / Tax ID: {previewDoc.clientTaxId}
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Issue Date:</span>
                    <span className="font-mono">{previewDoc.issueDate}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      {previewDoc.type === 'INVOICE' ? 'Due Date:' : 'Valid Until:'}
                    </span>
                    <span className="font-mono font-semibold">
                      {previewDoc.dueDateOrValidUntil}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Currency:</span>
                    <span className="font-mono">{previewDoc.organization?.currency || 'USD'}</span>
                  </div>
                </div>
              </div>

              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-white text-[10px] font-mono uppercase">
                    <th className="p-2.5">#</th>
                    <th className="p-2.5">Item &amp; SKU</th>
                    <th className="p-2.5 text-right">Qty</th>
                    <th className="p-2.5 text-right">Unit Price</th>
                    <th className="p-2.5 text-right">Discount</th>
                    <th className="p-2.5 text-right">GST / Tax</th>
                    <th className="p-2.5 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {previewDoc.items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="p-2.5 font-mono">{idx + 1}</td>
                      <td className="p-2.5">
                        <div className="font-semibold text-slate-900">
                          {it.description || it.productName}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          SKU: {it.sku || '—'}
                        </div>
                      </td>
                      <td className="p-2.5 text-right font-mono">{it.quantity}</td>
                      <td className="p-2.5 text-right font-mono">
                        {formatCurrency(it.unitPrice)}
                      </td>
                      <td className="p-2.5 text-right font-mono">
                        {formatCurrency(it.discountAmount || 0)}
                      </td>
                      <td className="p-2.5 text-right font-mono">
                        {formatCurrency(it.taxAmount || 0)} ({Number(it.taxRate || 0).toFixed(1)}%)
                      </td>
                      <td className="p-2.5 text-right font-mono font-bold">
                        {formatCurrency(it.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-end">
                <div className="w-72 p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span>Subtotal:</span>
                    <span className="font-mono">{formatCurrency(previewDoc.subtotalAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Discount:</span>
                    <span className="font-mono">-{formatCurrency(previewDoc.discountAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>GST / Tax:</span>
                    <span className="font-mono">{formatCurrency(previewDoc.taxAmount)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-300 font-bold text-sm">
                    <span>Grand Total:</span>
                    <span className="font-mono">{formatCurrency(previewDoc.totalAmount)}</span>
                  </div>
                  {previewDoc.type === 'INVOICE' && (
                    <>
                      <div className="flex justify-between text-emerald-700">
                        <span>Amount Paid:</span>
                        <span className="font-mono">
                          {formatCurrency(previewDoc.amountPaid || 0)}
                        </span>
                      </div>
                      <div className="flex justify-between font-bold text-indigo-700">
                        <span>Balance Due:</span>
                        <span className="font-mono">
                          {formatCurrency(previewDoc.balanceDue ?? previewDoc.totalAmount)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
