import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Send,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { getTodayIsoDate, requestCrmCustomerFocus } from '../../lib/crmModule.ts';
import {
  buildInvoicesCsv,
  buildQuotationsCsv,
  CommercialDateRangeFilter,
  CommercialTabId,
  computeCommercialDraftTotals,
  computeInvoiceFinancialState,
  computeQuotationsInvoicesOverview,
  extractDocumentCreatorEmail,
  filterAndSortInvoices,
  filterAndSortPayments,
  filterAndSortQuotations,
  getQuotationDisplayStatus,
  InvoiceSortKey,
  InvoiceTabStatusFilter,
  PaymentSortKey,
  QuotationSortKey,
  QuotationTabStatusFilter,
  resolveQuotationsInvoicesPermissions,
  validateCommercialDraft,
  validatePaymentPayload,
} from '../../lib/quotationsInvoicesModule.ts';
import { computePaginationState } from '../../lib/uiComponents.ts';
import { ModuleId } from '../../types/nexora.ts';
import {
  downloadCommercialDocumentFile,
  PrintableCommercialDocument,
  printCommercialDocumentPdf,
} from '../../utils/pdfDocument.ts';
import {
  AlertBanner,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  Modal,
  SearchInput,
  Select,
  SkeletonLoader,
  StatusBadge,
  TableContainer,
  TablePagination,
  Tabs,
  ToastNotification,
} from '../ui/index.ts';
import {
  buildPrintableInvoiceDoc,
  buildPrintableQuotationDoc,
  formatCommercialDate,
  formatCommercialTimestamp,
  formatInvoiceStatusLabel,
  formatQuotationStatusLabel,
  getInvoiceStatusTone,
  getQuotationStatusTone,
} from './quotationsInvoices/CommercialBadges.tsx';
import {
  BuilderLineRow,
  CommercialBuilderModal,
} from './quotationsInvoices/CommercialBuilderModal.tsx';
import { InvoiceDetailDrawer } from './quotationsInvoices/InvoiceDetailDrawer.tsx';
import { QuotationDetailDrawer } from './quotationsInvoices/QuotationDetailDrawer.tsx';
import { RecordPaymentModal } from './quotationsInvoices/RecordPaymentModal.tsx';

const PAGE_SIZE = 10;

interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  execute: () => Promise<void>;
}

function downloadCsvBlob(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const QuotationsInvoicesModuleView: React.FC = () => {
  const {
    bundle,
    activeOrg,
    effectiveRole,
    userProfile,
    loading,
    error,
    refreshWorkspace,
    setActiveModule,
    apiRequest,
    formatCurrency,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<CommercialTabId>('overview');

  // Quotations filter & pagination state
  const [quoteSearch, setQuoteSearch] = useState('');
  const [quoteStatusFilter, setQuoteStatusFilter] = useState<QuotationTabStatusFilter>('all');
  const [quoteCustomerFilter, setQuoteCustomerFilter] = useState('all');
  const [quoteDateRange, setQuoteDateRange] = useState<CommercialDateRangeFilter>('all');
  const [quoteSortKey, setQuoteSortKey] = useState<QuotationSortKey>('newest');
  const [quotePage, setQuotePage] = useState(1);

  // Invoices filter & pagination state
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<InvoiceTabStatusFilter>('all');
  const [invoiceCustomerFilter, setInvoiceCustomerFilter] = useState('all');
  const [invoiceDateRange, setInvoiceDateRange] = useState<CommercialDateRangeFilter>('all');
  const [invoiceSortKey, setInvoiceSortKey] = useState<InvoiceSortKey>('newest');
  const [invoicePage, setInvoicePage] = useState(1);

  // Payments filter & pagination state
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('all');
  const [paymentDateRange, setPaymentDateRange] = useState<CommercialDateRangeFilter>('all');
  const [paymentSortKey, setPaymentSortKey] = useState<PaymentSortKey>('newest');
  const [paymentPage, setPaymentPage] = useState(1);

  // Builder modal state
  const [builderMode, setBuilderMode] = useState<'quotation' | 'invoice' | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [clientTaxId, setClientTaxId] = useState('');
  const [dueDateOrValidUntil, setDueDateOrValidUntil] = useState('');
  const [initialStatus, setInitialStatus] = useState('sent');
  const [docNotes, setDocNotes] = useState('');
  const [lines, setLines] = useState<BuilderLineRow[]>([]);
  const [builderError, setBuilderError] = useState<string | null>(null);

  // Detail drawers
  const [detailQuotationId, setDetailQuotationId] = useState<number | null>(null);
  const [detailInvoiceId, setDetailInvoiceId] = useState<number | null>(null);

  // Payment modal state
  const [paymentModalInvoice, setPaymentModalInvoice] = useState<any | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Bank Transfer / NEFT');
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);

  // Print preview modal
  const [previewDoc, setPreviewDoc] = useState<PrintableCommercialDocument | null>(null);

  // Confirm dialog & submission state
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(
    null
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const permissions = useMemo(
    () =>
      resolveQuotationsInvoicesPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );

  const timeZone = activeOrg?.timezone || 'UTC';
  const todayIso = useMemo(() => getTodayIsoDate(Date.now(), timeZone), [timeZone]);

  const quotations = useMemo(
    () => (Array.isArray(bundle?.quotations) ? bundle.quotations : []),
    [bundle?.quotations]
  );
  const quotationItems = useMemo(
    () => (Array.isArray(bundle?.quotationItems) ? bundle.quotationItems : []),
    [bundle?.quotationItems]
  );
  const invoices = useMemo(
    () => (Array.isArray(bundle?.invoices) ? bundle.invoices : []),
    [bundle?.invoices]
  );
  const invoiceItems = useMemo(
    () => (Array.isArray(bundle?.invoiceItems) ? bundle.invoiceItems : []),
    [bundle?.invoiceItems]
  );
  const payments = useMemo(
    () => (Array.isArray(bundle?.payments) ? bundle.payments : []),
    [bundle?.payments]
  );
  const customers = useMemo(
    () =>
      (Array.isArray(bundle?.customers) ? bundle.customers : []).filter((c: any) => !c?.isArchived),
    [bundle?.customers]
  );
  const products = useMemo(
    () => (Array.isArray(bundle?.products) ? bundle.products : []),
    [bundle?.products]
  );
  const orders = useMemo(
    () => (Array.isArray(bundle?.orders) ? bundle.orders : []),
    [bundle?.orders]
  );
  const orderItems = useMemo(
    () => (Array.isArray(bundle?.orderItems) ? bundle.orderItems : []),
    [bundle?.orderItems]
  );
  const auditLogs = useMemo(
    () => (Array.isArray(bundle?.auditLogs) ? bundle.auditLogs : []),
    [bundle?.auditLogs]
  );

  const overview = useMemo(
    () => computeQuotationsInvoicesOverview(quotations, invoices, payments, Date.now(), timeZone),
    [quotations, invoices, payments, timeZone]
  );

  const orderLookup = useMemo(() => {
    const map = new Map<number, any>();
    orders.forEach((o: any) => o?.id && map.set(Number(o.id), o));
    return map;
  }, [orders]);

  const quotationLookup = useMemo(() => {
    const map = new Map<number, any>();
    quotations.forEach((q: any) => q?.id && map.set(Number(q.id), q));
    return map;
  }, [quotations]);

  const invoiceLookup = useMemo(() => {
    const map = new Map<number, any>();
    invoices.forEach((i: any) => i?.id && map.set(Number(i.id), i));
    return map;
  }, [invoices]);

  const filteredQuotations = useMemo(
    () =>
      filterAndSortQuotations({
        quotations,
        quotationItems,
        searchQuery: quoteSearch,
        statusFilter: quoteStatusFilter,
        customerIdFilter: quoteCustomerFilter,
        dateRange: quoteDateRange,
        sortKey: quoteSortKey,
        todayIso,
        timeZone,
      }),
    [
      quotations,
      quotationItems,
      quoteSearch,
      quoteStatusFilter,
      quoteCustomerFilter,
      quoteDateRange,
      quoteSortKey,
      todayIso,
      timeZone,
    ]
  );

  const filteredInvoices = useMemo(
    () =>
      filterAndSortInvoices({
        invoices,
        invoiceItems,
        orders,
        quotations,
        searchQuery: invoiceSearch,
        statusFilter: invoiceStatusFilter,
        customerIdFilter: invoiceCustomerFilter,
        dateRange: invoiceDateRange,
        sortKey: invoiceSortKey,
        todayIso,
        timeZone,
      }),
    [
      invoices,
      invoiceItems,
      orders,
      quotations,
      invoiceSearch,
      invoiceStatusFilter,
      invoiceCustomerFilter,
      invoiceDateRange,
      invoiceSortKey,
      todayIso,
      timeZone,
    ]
  );

  const filteredPayments = useMemo(
    () =>
      filterAndSortPayments({
        payments,
        invoices,
        searchQuery: paymentSearch,
        methodFilter: paymentMethodFilter,
        dateRange: paymentDateRange,
        sortKey: paymentSortKey,
        todayIso,
        timeZone,
      }),
    [
      payments,
      invoices,
      paymentSearch,
      paymentMethodFilter,
      paymentDateRange,
      paymentSortKey,
      todayIso,
      timeZone,
    ]
  );

  const uniquePaymentMethods = useMemo(() => {
    const set = new Set<string>();
    payments.forEach((p: any) => {
      if (p?.method) set.add(String(p.method));
    });
    return Array.from(set).sort();
  }, [payments]);

  const quotePagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredQuotations.length,
        currentPage: quotePage,
        pageSize: PAGE_SIZE,
      }),
    [filteredQuotations.length, quotePage]
  );
  const pagedQuotations = useMemo(
    () => filteredQuotations.slice(quotePagination.startIndex, quotePagination.endIndex),
    [filteredQuotations, quotePagination.startIndex, quotePagination.endIndex]
  );

  const invoicePagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredInvoices.length,
        currentPage: invoicePage,
        pageSize: PAGE_SIZE,
      }),
    [filteredInvoices.length, invoicePage]
  );
  const pagedInvoices = useMemo(
    () => filteredInvoices.slice(invoicePagination.startIndex, invoicePagination.endIndex),
    [filteredInvoices, invoicePagination.startIndex, invoicePagination.endIndex]
  );

  const paymentPagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredPayments.length,
        currentPage: paymentPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredPayments.length, paymentPage]
  );
  const pagedPayments = useMemo(
    () => filteredPayments.slice(paymentPagination.startIndex, paymentPagination.endIndex),
    [filteredPayments, paymentPagination.startIndex, paymentPagination.endIndex]
  );

  const activeQuotation = useMemo(
    () =>
      detailQuotationId !== null ? quotationLookup.get(detailQuotationId) || null : null,
    [detailQuotationId, quotationLookup]
  );

  const activeInvoice = useMemo(
    () => (detailInvoiceId !== null ? invoiceLookup.get(detailInvoiceId) || null : null),
    [detailInvoiceId, invoiceLookup]
  );

  const defaultTaxRate = Number(activeOrg?.defaultTaxRate || 18);

  const draftTotals = useMemo(
    () => computeCommercialDraftTotals(lines, defaultTaxRate),
    [lines, defaultTaxRate]
  );

  const draftValidation = useMemo(() => {
    if (!builderMode) return { valid: true, errors: [] };
    return validateCommercialDraft({
      mode: builderMode,
      clientName,
      dueDateOrValidUntil,
      lines,
    });
  }, [builderMode, clientName, dueDateOrValidUntil, lines]);

  const navigateModule = (modId: ModuleId) => {
    if (typeof setActiveModule === 'function') {
      setActiveModule(modId);
    }
  };

  const handleRefresh = () => {
    if (typeof refreshWorkspace === 'function') {
      refreshWorkspace();
    }
  };

  const handleOpenCustomerInCrm = (customerId: number) => {
    if (!permissions.canViewCrm) return;
    requestCrmCustomerFocus(customerId);
    navigateModule('crm');
  };

  const openBuilder = (mode: 'quotation' | 'invoice') => {
    if (!permissions.canCreate) return;
    const firstCust = customers[0];
    const firstProd = products[0];
    setBuilderMode(mode);
    setSelectedCustomerId(firstCust ? String(firstCust.id) : '');
    setSelectedOrderId('');
    setClientName(firstCust ? firstCust.name || '' : '');
    setClientEmail(firstCust ? firstCust.email || '' : '');
    setClientAddress(firstCust ? firstCust.address || '' : '');
    setClientTaxId(firstCust ? firstCust.taxId || '' : '');
    setDueDateOrValidUntil(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
    setInitialStatus(mode === 'quotation' ? 'sent' : 'issued');
    setDocNotes(
      mode === 'quotation'
        ? 'Quotation valid for 14 days from issue date.'
        : 'Payment due within 14 days via Bank Transfer / Wire.'
    );
    setLines([
      {
        productId: firstProd ? String(firstProd.id) : '',
        sku: firstProd ? firstProd.sku || '' : 'ITEM-01',
        description: firstProd ? firstProd.name || '' : 'Professional Services & Deliverables',
        quantity: 1,
        unitPrice: firstProd ? String(firstProd.unitPrice || '0.00') : '1500.00',
        discountAmount: '0',
        taxRate: String(activeOrg?.defaultTaxRate || '18'),
      },
    ]);
    setBuilderError(null);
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

  const handlePickOrder = (ordId: string) => {
    setSelectedOrderId(ordId);
    if (!ordId) return;
    const ord = orders.find((o: any) => String(o.id) === ordId);
    if (!ord) return;
    if (ord.customerId) {
      handlePickCustomer(String(ord.customerId));
    } else {
      setClientName(ord.customerName || '');
    }
    const items = orderItems.filter((oi: any) => Number(oi.orderId) === Number(ord.id));
    if (items.length > 0) {
      setLines(
        items.map((oi: any) => ({
          productId: oi.productId ? String(oi.productId) : '',
          sku: oi.sku || '',
          description: oi.productName || 'Order Line Item',
          quantity: Math.max(1, Number(oi.quantity || 1)),
          unitPrice: String(oi.unitPrice || '0.00'),
          discountAmount: String(oi.discountAmount || '0'),
          taxRate: String(oi.taxRate ?? activeOrg?.defaultTaxRate ?? '18'),
        }))
      );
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
          unitPrice: String(prod.unitPrice || '0.00'),
        };
      })
    );
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!builderMode || submitting || !draftValidation.valid) return;
    setSubmitting(true);
    setBuilderError(null);
    setActionError(null);

    try {
      const formattedItems = lines.map((l) => ({
        productId: l.productId ? Number(l.productId) : null,
        sku: l.sku,
        description: l.description.trim(),
        productName: l.description.trim(),
        quantity: Math.floor(Number(l.quantity)),
        unitPrice: Number(l.unitPrice),
        discountAmount: Number(l.discountAmount || 0),
        taxRate: Number(l.taxRate || 0),
      }));

      if (builderMode === 'quotation') {
        const res = await apiRequest('/quotations', {
          method: 'POST',
          body: {
            customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
            customerName: clientName.trim(),
            customerEmail: clientEmail.trim(),
            customerAddress: clientAddress.trim(),
            customerTaxId: clientTaxId.trim(),
            validUntil: dueDateOrValidUntil,
            status: ['draft', 'sent'].includes(initialStatus) ? initialStatus : 'sent',
            notes: docNotes.trim(),
            taxRate: defaultTaxRate,
            items: formattedItems,
          },
        });
        setToast({
          tone: 'success',
          message: `Created Quotation ${res.quotation?.quotationNumber || ''} (${formatCurrency(
            res.quotation?.totalAmount || draftTotals.total
          )}).`,
        });
        setActiveTab('quotations');
        if (res.quotation?.id) {
          setDetailQuotationId(Number(res.quotation.id));
        }
      } else {
        const res = await apiRequest('/invoices', {
          method: 'POST',
          body: {
            customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
            orderId: selectedOrderId ? Number(selectedOrderId) : null,
            clientName: clientName.trim(),
            clientEmail: clientEmail.trim(),
            clientAddress: clientAddress.trim(),
            clientTaxId: clientTaxId.trim(),
            dueDate: dueDateOrValidUntil,
            status: ['draft', 'issued', 'sent'].includes(initialStatus) ? initialStatus : 'issued',
            notes: docNotes.trim(),
            taxRate: defaultTaxRate,
            items: formattedItems,
          },
        });
        setToast({
          tone: 'success',
          message: `Issued Invoice ${res.invoice?.invoiceNumber || ''} (${formatCurrency(
            res.invoice?.totalAmount || draftTotals.total
          )}).`,
        });
        setActiveTab('invoices');
        if (res.invoice?.id) {
          setDetailInvoiceId(Number(res.invoice.id));
        }
      }

      setBuilderMode(null);
    } catch (err: any) {
      setBuilderError(err?.message || 'Failed to save commercial document.');
    } finally {
      setSubmitting(false);
    }
  };

  const requestQuotationStatusUpdate = (
    qt: any,
    nextStatus: 'draft' | 'sent' | 'accepted' | 'rejected'
  ) => {
    if (!permissions.canEdit) return;
    setPendingConfirm({
      title: `Update Quotation Status`,
      description: `Change Quotation ${qt.quotationNumber} status to ${nextStatus.toUpperCase()}?`,
      confirmLabel: `Mark ${formatQuotationStatusLabel(nextStatus)}`,
      danger: nextStatus === 'rejected',
      execute: async () => {
        await apiRequest(`/quotations/${qt.id}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        setToast({
          tone: 'success',
          message: `Quotation ${qt.quotationNumber} updated to ${formatQuotationStatusLabel(
            nextStatus
          )}.`,
        });
      },
    });
  };

  const requestQuotationConversion = (qt: any, targetType: 'order' | 'invoice') => {
    if (!permissions.canCreate || !permissions.canEdit) return;
    if (targetType === 'order' && !permissions.canCreateSalesOrder) return;
    const isOrder = targetType === 'order';
    setPendingConfirm({
      title: isOrder ? 'Convert Quotation to Sales Order' : 'Convert Quotation to Invoice',
      description: isOrder
        ? `Convert Quotation ${qt.quotationNumber} into a confirmed Sales Order? Note: if warehouse-tracked stock is enabled, order fulfillment requires an organization without unallocated mandatory warehouse selection.`
        : `Convert Quotation ${qt.quotationNumber} into an issued tax invoice?`,
      confirmLabel: isOrder ? 'Convert to Sales Order' : 'Create Invoice',
      danger: false,
      execute: async () => {
        const res = await apiRequest(`/quotations/${qt.id}/convert`, {
          method: 'POST',
          body: { targetType },
        });
        if (isOrder) {
          setToast({
            tone: 'success',
            message: `Converted ${qt.quotationNumber} to Sales Order ${
              res.created?.order?.orderNumber || ''
            }.`,
          });
        } else {
          const createdInvId = Number(res.created?.invoice?.id || res.invoice?.id || 0);
          setToast({
            tone: 'success',
            message: `Converted ${qt.quotationNumber} to Invoice ${
              res.created?.invoice?.invoiceNumber || ''
            }.`,
          });
          setDetailQuotationId(null);
          setActiveTab('invoices');
          if (createdInvId > 0) {
            setDetailInvoiceId(createdInvId);
          }
        }
      },
    });
  };

  const requestInvoiceStatusUpdate = (
    inv: any,
    nextStatus: 'issued' | 'sent' | 'overdue' | 'cancelled'
  ) => {
    if (!permissions.canEdit) return;
    const isCancel = nextStatus === 'cancelled';
    setPendingConfirm({
      title: isCancel ? 'Cancel / Void Invoice' : 'Update Invoice Status',
      description: isCancel
        ? `Are you sure you want to cancel Invoice ${inv.invoiceNumber}? Cancelled invoices set balance due to zero and cannot accept payments.`
        : `Update Invoice ${inv.invoiceNumber} status to ${formatInvoiceStatusLabel(nextStatus)}?`,
      confirmLabel: isCancel ? 'Void Invoice' : `Confirm ${formatInvoiceStatusLabel(nextStatus)}`,
      danger: isCancel,
      execute: async () => {
        await apiRequest(`/invoices/${inv.id}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        setToast({
          tone: 'success',
          message: `Invoice ${inv.invoiceNumber} status updated to ${formatInvoiceStatusLabel(
            nextStatus
          )}.`,
        });
      },
    });
  };

  const openPaymentModal = (inv: any) => {
    const fin = computeInvoiceFinancialState(inv, todayIso);
    setPaymentModalInvoice(inv);
    setPaymentAmount(Math.max(0, fin.balanceDue).toFixed(2));
    setPaymentMethod('Bank Transfer / NEFT');
    setPaymentRef(`TXN-${Date.now().toString().slice(-6)}`);
    setPaymentNotes('');
    setPaymentError(null);
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalInvoice || submitting) return;
    const fin = computeInvoiceFinancialState(paymentModalInvoice, todayIso);
    const check = validatePaymentPayload({
      amount: paymentAmount,
      balanceDue: fin.balanceDue,
      invoiceStatus: paymentModalInvoice.status,
    });
    if (!check.valid) {
      setPaymentError(check.error);
      return;
    }

    setSubmitting(true);
    setPaymentError(null);
    setActionError(null);
    try {
      const res = await apiRequest(`/invoices/${paymentModalInvoice.id}/payments`, {
        method: 'POST',
        body: {
          amount: check.parsedAmount,
          method: paymentMethod,
          referenceNumber: paymentRef.trim(),
          notes: paymentNotes.trim(),
        },
      });
      setToast({
        tone: 'success',
        message: `Recorded ${formatCurrency(check.parsedAmount)} for Invoice ${
          res.invoice?.invoiceNumber || paymentModalInvoice.invoiceNumber
        }.`,
      });
      setPaymentModalInvoice(null);
    } catch (err: any) {
      setPaymentError(err?.message || 'Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmExecute = async () => {
    if (!pendingConfirm || submitting) return;
    setSubmitting(true);
    setActionError(null);
    try {
      await pendingConfirm.execute();
      setPendingConfirm(null);
    } catch (err: any) {
      setActionError(err?.message || 'Operation could not be completed.');
      setPendingConfirm(null);
    } finally {
      setSubmitting(false);
    }
  };

  const openPrintableQuotation = (qt: any) =>
    buildPrintableQuotationDoc({
      quotation: qt,
      quotationItems,
      organization: activeOrg,
      todayIso,
      formatCurrency,
    });

  const openPrintableInvoice = (inv: any) =>
    buildPrintableInvoiceDoc({
      invoice: inv,
      invoiceItems,
      payments,
      orders,
      quotations,
      organization: activeOrg,
      todayIso,
      formatCurrency,
    });

  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <SkeletonLoader rows={5} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Quotations & Invoices"
        message={error}
        onRetry={handleRefresh}
      />
    );
  }

  if (!permissions.canView) {
    return (
      <ErrorState
        title="Access Restricted"
        message="Your current workspace role does not include view permissions for Quotations & Invoices."
      />
    );
  }

  const jumpToQuotations = (status: QuotationTabStatusFilter) => {
    setQuoteStatusFilter(status);
    setQuotePage(1);
    setActiveTab('quotations');
  };

  const jumpToInvoices = (status: InvoiceTabStatusFilter) => {
    setInvoiceStatusFilter(status);
    setInvoicePage(1);
    setActiveTab('invoices');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
            Quotations &amp; Invoices
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Manage itemized customer estimates, convert approved quotes into orders or tax invoices, track receivables, and issue printable A4 billing documents.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={handleRefresh}
            className="whitespace-nowrap shrink-0"
          >
            Sync
          </Button>
          {permissions.canCreate && (
            <>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => openBuilder('quotation')}
                className="whitespace-nowrap shrink-0"
              >
                New Quotation
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="w-4 h-4" />}
                onClick={() => openBuilder('invoice')}
                className="whitespace-nowrap shrink-0"
              >
                Create Invoice
              </Button>
            </>
          )}
        </div>
      </div>

      {actionError && (
        <AlertBanner
          tone="error"
          title="Commercial Action Failed"
          onDismiss={() => setActionError(null)}
        >
          {actionError}
        </AlertBanner>
      )}

      {/* Primary Section Tabs */}
      <Tabs<CommercialTabId>
        activeTab={activeTab}
        onChange={(tabId) => setActiveTab(tabId)}
        ariaLabel="Quotations and Invoices workspace sections"
        tabs={[
          {
            id: 'overview',
            label: 'Overview',
            icon: <Landmark className="w-4 h-4" />,
          },
          {
            id: 'quotations',
            label: 'Quotations',
            icon: <FileText className="w-4 h-4" />,
            badge: quotations.length,
          },
          {
            id: 'invoices',
            label: 'Invoices',
            icon: <FileCheck2 className="w-4 h-4" />,
            badge: invoices.length,
          },
          {
            id: 'payments',
            label: 'Payments & Receivables',
            icon: <CreditCard className="w-4 h-4" />,
            badge: payments.length,
          },
        ]}
      />

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* 12 Real-Data KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Quotations"
              value={overview.totalQuotations}
              subtext={`${overview.convertedQuotations} converted to downstream records`}
              icon={<FileText className="w-4 h-4 text-violet-500" />}
              onClick={() => jumpToQuotations('all')}
            />
            <KpiCard
              label="Draft Quotations"
              value={overview.draftQuotations}
              subtext="Pending customer dispatch"
              icon={<Clock className="w-4 h-4 text-slate-500" />}
              onClick={() => jumpToQuotations('draft')}
            />
            <KpiCard
              label="Sent Quotations"
              value={overview.sentQuotations}
              subtext="Awaiting client decision"
              icon={<Send className="w-4 h-4 text-sky-500" />}
              onClick={() => jumpToQuotations('sent')}
            />
            <KpiCard
              label="Accepted Quotations"
              value={overview.acceptedQuotations}
              subtext="Ready for order or invoice conversion"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-500" />}
              onClick={() => jumpToQuotations('accepted')}
            />
            <KpiCard
              label="Rejected / Expired Quotes"
              value={overview.rejectedOrExpiredQuotations}
              subtext={`${overview.rejectedQuotations} rejected · ${overview.expiredQuotations} expired`}
              icon={<XCircle className="w-4 h-4 text-rose-500" />}
              onClick={() =>
                jumpToQuotations(overview.expiredQuotations > 0 ? 'expired' : 'rejected')
              }
            />
            <KpiCard
              label="Total Invoices"
              value={overview.totalInvoices}
              subtext={`${overview.cancelledInvoices} cancelled`}
              icon={<Receipt className="w-4 h-4 text-violet-500" />}
              onClick={() => jumpToInvoices('all')}
            />
            <KpiCard
              label="Paid Invoices"
              value={overview.paidInvoices}
              subtext="Settled in full"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-500" />}
              onClick={() => jumpToInvoices('paid')}
            />
            <KpiCard
              label="Unpaid Invoices"
              value={overview.unpaidInvoices}
              subtext={`${overview.partiallyPaidInvoices} partially settled`}
              icon={<Wallet className="w-4 h-4 text-amber-500" />}
              onClick={() => jumpToInvoices('unpaid')}
            />
            <KpiCard
              label="Overdue Invoices"
              value={overview.overdueInvoices}
              subtext="Past due date with balance remaining"
              icon={<AlertTriangle className="w-4 h-4 text-red-500" />}
              onClick={() => jumpToInvoices('overdue')}
            />
            <KpiCard
              label="Total Invoiced Amount"
              value={formatCurrency(overview.totalInvoicedAmount)}
              subtext="Excludes cancelled invoices"
              icon={<FileSpreadsheet className="w-4 h-4 text-slate-500" />}
              onClick={() => jumpToInvoices('all')}
            />
            <KpiCard
              label="Total Collected Amount"
              value={formatCurrency(overview.totalCollectedAmount)}
              subtext={`${overview.totalPaymentsCount} recorded payment receipts`}
              icon={<Banknote className="w-4 h-4 text-emerald-500" />}
              onClick={() => setActiveTab('payments')}
            />
            <KpiCard
              label="Outstanding Amount"
              value={formatCurrency(overview.outstandingAmount)}
              subtext={`${overview.collectionRatePct.toFixed(1)}% collection rate`}
              icon={<CreditCard className="w-4 h-4 text-amber-500" />}
              onClick={() => jumpToInvoices('unpaid')}
            />
          </div>

          {/* Collection Summary + Recent Commercial Activity */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <Card className="xl:col-span-5 space-y-5">
              <CardHeader
                title="Receivables &amp; Collection Health"
                subtitle="Calculated strictly from active workspace invoices and payments"
                actions={
                  overview.overdueInvoices > 0 ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => jumpToInvoices('overdue')}
                    >
                      Review Overdue ({overview.overdueInvoices})
                    </Button>
                  ) : undefined
                }
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    Collection Progress
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {overview.collectionRatePct.toFixed(1)}%
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-violet-600 transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, overview.collectionRatePct))}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>Collected: {formatCurrency(overview.totalCollectedAmount)}</span>
                  <span>Remaining: {formatCurrency(overview.outstandingAmount)}</span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 flex items-center justify-between text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Open Quotation Pipeline</div>
                  <div className="font-mono font-bold tabular-nums text-sm text-slate-900 dark:text-white mt-0.5">
                    {formatCurrency(overview.openQuotationPipelineValue)}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                  onClick={() => jumpToQuotations('all')}
                >
                  View Quotes
                </Button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Receipts by Payment Method
                </div>
                {overview.paymentMethodBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No invoice payment transactions recorded yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {overview.paymentMethodBreakdown.slice(0, 5).map((m) => (
                      <div
                        key={m.method}
                        className="flex items-center justify-between text-xs py-1.5 border-b border-slate-200/70 dark:border-slate-800/70 last:border-b-0"
                      >
                        <span className="text-slate-700 dark:text-slate-300 truncate pr-2">
                          {m.method}{' '}
                          <span className="text-slate-400 font-mono">({m.count})</span>
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatCurrency(m.totalAmount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>

            <Card className="xl:col-span-7 space-y-4">
              <CardHeader
                title="Recent Quotation, Invoice &amp; Payment Activity"
                subtitle="Latest commercial events across quotations, billing, and settlements"
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveTab('payments')}
                  >
                    Payments Ledger
                  </Button>
                }
              />

              {overview.recentActivities.length === 0 ? (
                <EmptyState
                  title="No commercial activity yet"
                  description="Create a customer quotation or issue a commercial invoice to begin tracking estimates and receivables."
                  action={
                    permissions.canCreate ? (
                      <Button variant="primary" size="sm" onClick={() => openBuilder('quotation')}>
                        Create First Quotation
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {overview.recentActivities.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => {
                        if (act.kind === 'quotation') {
                          setDetailQuotationId(act.entityId);
                        } else {
                          setDetailInvoiceId(act.entityId);
                        }
                      }}
                      className="w-full py-3 px-2 -mx-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/40 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                          {act.kind === 'quotation' ? (
                            <FileText className="w-4 h-4" />
                          ) : act.kind === 'payment' ? (
                            <CreditCard className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <FileCheck2 className="w-4 h-4 text-violet-500" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {act.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {act.subtitle} · {formatCommercialTimestamp(act.timestamp)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <StatusBadge
                          tone={
                            act.kind === 'quotation'
                              ? getQuotationStatusTone(act.status)
                              : act.kind === 'payment'
                              ? 'success'
                              : getInvoiceStatusTone(act.status)
                          }
                        >
                          {act.kind === 'quotation'
                            ? formatQuotationStatusLabel(act.status)
                            : act.kind === 'payment'
                            ? 'Settled'
                            : formatInvoiceStatusLabel(act.status)}
                        </StatusBadge>
                        <span className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white min-w-[78px] text-right">
                          {formatCurrency(act.amount)}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* QUOTATIONS TAB */}
      {activeTab === 'quotations' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <SearchInput
                  label="Search Quotations"
                  placeholder="Quote #, customer, email, or item..."
                  value={quoteSearch}
                  onChange={(e) => {
                    setQuoteSearch(e.target.value);
                    setQuotePage(1);
                  }}
                  onClear={() => {
                    setQuoteSearch('');
                    setQuotePage(1);
                  }}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Status"
                  value={quoteStatusFilter}
                  onChange={(e) => {
                    setQuoteStatusFilter(e.target.value as QuotationTabStatusFilter);
                    setQuotePage(1);
                  }}
                >
                  <option value="all">All Statuses</option>
                  <option value="draft">Draft</option>
                  <option value="sent">Sent</option>
                  <option value="accepted">Accepted</option>
                  <option value="converted">Converted</option>
                  <option value="expired">Expired</option>
                  <option value="rejected">Rejected</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Customer"
                  value={quoteCustomerFilter}
                  onChange={(e) => {
                    setQuoteCustomerFilter(e.target.value);
                    setQuotePage(1);
                  }}
                >
                  <option value="all">All Customers</option>
                  {customers.map((c: any) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Created Range"
                  value={quoteDateRange}
                  onChange={(e) => {
                    setQuoteDateRange(e.target.value as CommercialDateRangeFilter);
                    setQuotePage(1);
                  }}
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="90d">Last 90 Days</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Sort By"
                  value={quoteSortKey}
                  onChange={(e) => {
                    setQuoteSortKey(e.target.value as QuotationSortKey);
                    setQuotePage(1);
                  }}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="valid_until_asc">Valid Until (Soonest)</option>
                  <option value="total_desc">Highest Amount</option>
                  <option value="total_asc">Lowest Amount</option>
                  <option value="customer">Customer A–Z</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Showing {filteredQuotations.length} of {quotations.length} quotations
              </div>
              <div className="flex items-center gap-2">
                {(quoteSearch ||
                  quoteStatusFilter !== 'all' ||
                  quoteCustomerFilter !== 'all' ||
                  quoteDateRange !== 'all') && (
                  <Button
                    variant="ghost"
                    size="sm"
                    leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setQuoteSearch('');
                      setQuoteStatusFilter('all');
                      setQuoteCustomerFilter('all');
                      setQuoteDateRange('all');
                      setQuoteSortKey('newest');
                      setQuotePage(1);
                    }}
                  >
                    Reset Filters
                  </Button>
                )}
                {filteredQuotations.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                    onClick={() => {
                      const csv = buildQuotationsCsv(filteredQuotations, auditLogs, todayIso);
                      downloadCsvBlob(`nexora-quotations-${todayIso}.csv`, csv);
                    }}
                  >
                    Export CSV
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {filteredQuotations.length === 0 ? (
            <EmptyState
              title="No quotations match the current filters"
              description="Try clearing search filters or create a new customer quotation."
              action={
                permissions.canCreate ? (
                  <Button variant="primary" size="sm" onClick={() => openBuilder('quotation')}>
                    New Quotation
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden lg:block">
                <TableContainer>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                        <th className="py-3 px-4">Quotation #</th>
                        <th className="py-3 px-4">Customer</th>
                        <th className="py-3 px-4">Created</th>
                        <th className="py-3 px-4">Valid Until</th>
                        <th className="py-3 px-4 text-right">Total</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Created By</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {pagedQuotations.map((qt: any) => {
                        const state = getQuotationDisplayStatus(qt, todayIso);
                        const creator = extractDocumentCreatorEmail(
                          'quotation',
                          Number(qt.id),
                          auditLogs
                        );
                        return (
                          <tr
                            key={qt.id}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-3 px-4 font-mono font-semibold text-violet-600 dark:text-violet-400">
                              <button
                                type="button"
                                onClick={() => setDetailQuotationId(Number(qt.id))}
                                className="hover:underline cursor-pointer text-left"
                              >
                                {qt.quotationNumber}
                              </button>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {qt.clientName || qt.customerName}
                              </div>
                              {(qt.clientEmail || qt.customerEmail) && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {qt.clientEmail || qt.customerEmail}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {formatCommercialDate(qt.createdAt)}
                            </td>
                            <td
                              className={`py-3 px-4 font-mono tabular-nums ${
                                state.isExpired
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {qt.validUntil || '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                              {formatCurrency(qt.totalAmount || 0)}
                            </td>
                            <td className="py-3 px-4">
                              <StatusBadge tone={getQuotationStatusTone(state.displayStatus)}>
                                {formatQuotationStatusLabel(state.displayStatus)}
                              </StatusBadge>
                            </td>
                            <td className="py-3 px-4 text-[11px] font-mono text-slate-500 dark:text-slate-400 max-w-[160px] truncate">
                              {creator || '—'}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  leftIcon={<Eye className="w-3.5 h-3.5" />}
                                  onClick={() => setDetailQuotationId(Number(qt.id))}
                                >
                                  Inspect
                                </Button>
                                <Button
                                  variant="icon"
                                  size="sm"
                                  aria-label={`Preview ${qt.quotationNumber}`}
                                  onClick={() => setPreviewDoc(openPrintableQuotation(qt))}
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <TablePagination
                    totalItems={filteredQuotations.length}
                    currentPage={quotePagination.currentPage}
                    pageSize={PAGE_SIZE}
                    onPageChange={setQuotePage}
                  />
                </TableContainer>
              </div>

              {/* Mobile / Tablet Cards */}
              <div className="lg:hidden space-y-3">
                {pagedQuotations.map((qt: any) => {
                  const state = getQuotationDisplayStatus(qt, todayIso);
                  return (
                    <Card key={qt.id} className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-violet-600 dark:text-violet-400">
                            {qt.quotationNumber}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                            {qt.clientName || qt.customerName}
                          </div>
                        </div>
                        <StatusBadge tone={getQuotationStatusTone(state.displayStatus)}>
                          {formatQuotationStatusLabel(state.displayStatus)}
                        </StatusBadge>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Valid Until</span>
                          <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                            {qt.validUntil || '—'}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 dark:text-slate-400 block">Total</span>
                          <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatCurrency(qt.totalAmount || 0)}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          fullWidth
                          onClick={() => setDetailQuotationId(Number(qt.id))}
                        >
                          Open Quotation 360°
                        </Button>
                      </div>
                    </Card>
                  );
                })}
                <Card padded={false}>
                  <TablePagination
                    totalItems={filteredQuotations.length}
                    currentPage={quotePagination.currentPage}
                    pageSize={PAGE_SIZE}
                    onPageChange={setQuotePage}
                  />
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* INVOICES TAB */}
      {activeTab === 'invoices' && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <SearchInput
                  label="Search Invoices"
                  placeholder="Invoice #, customer, order #, quote #, or item..."
                  value={invoiceSearch}
                  onChange={(e) => {
                    setInvoiceSearch(e.target.value);
                    setInvoicePage(1);
                  }}
                  onClear={() => {
                    setInvoiceSearch('');
                    setInvoicePage(1);
                  }}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Status / Payment"
                  value={invoiceStatusFilter}
                  onChange={(e) => {
                    setInvoiceStatusFilter(e.target.value as InvoiceTabStatusFilter);
                    setInvoicePage(1);
                  }}
                >
                  <option value="all">All Invoices</option>
                  <option value="unpaid">Unpaid / Open</option>
                  <option value="partially_paid">Partially Paid</option>
                  <option value="paid">Paid</option>
                  <option value="overdue">Overdue</option>
                  <option value="draft">Draft</option>
                  <option value="issued">Issued</option>
                  <option value="sent">Sent</option>
                  <option value="cancelled">Cancelled</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Customer"
                  value={invoiceCustomerFilter}
                  onChange={(e) => {
                    setInvoiceCustomerFilter(e.target.value);
                    setInvoicePage(1);
                  }}
                >
                  <option value="all">All Customers</option>
                  {customers.map((c: any) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Issued Range"
                  value={invoiceDateRange}
                  onChange={(e) => {
                    setInvoiceDateRange(e.target.value as CommercialDateRangeFilter);
                    setInvoicePage(1);
                  }}
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="90d">Last 90 Days</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Sort By"
                  value={invoiceSortKey}
                  onChange={(e) => {
                    setInvoiceSortKey(e.target.value as InvoiceSortKey);
                    setInvoicePage(1);
                  }}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="due_date_asc">Due Date (Earliest)</option>
                  <option value="balance_desc">Highest Balance Due</option>
                  <option value="total_desc">Highest Invoice Total</option>
                  <option value="customer">Customer A–Z</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Showing {filteredInvoices.length} of {invoices.length} invoices
              </div>
              <div className="flex items-center gap-2">
                {(invoiceSearch ||
                  invoiceStatusFilter !== 'all' ||
                  invoiceCustomerFilter !== 'all' ||
                  invoiceDateRange !== 'all') && (
                  <Button
                    variant="ghost"
                    size="sm"
                    leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                    onClick={() => {
                      setInvoiceSearch('');
                      setInvoiceStatusFilter('all');
                      setInvoiceCustomerFilter('all');
                      setInvoiceDateRange('all');
                      setInvoiceSortKey('newest');
                      setInvoicePage(1);
                    }}
                  >
                    Reset Filters
                  </Button>
                )}
                {filteredInvoices.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                    onClick={() => {
                      const csv = buildInvoicesCsv(
                        filteredInvoices,
                        orders,
                        quotations,
                        todayIso
                      );
                      downloadCsvBlob(`nexora-invoices-${todayIso}.csv`, csv);
                    }}
                  >
                    Export CSV
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {filteredInvoices.length === 0 ? (
            <EmptyState
              title="No invoices match the current filters"
              description="Adjust your invoice filters or create a commercial invoice."
              action={
                permissions.canCreate ? (
                  <Button variant="primary" size="sm" onClick={() => openBuilder('invoice')}>
                    Create Invoice
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden lg:block">
                <TableContainer>
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                        <th className="py-3 px-4">Invoice #</th>
                        <th className="py-3 px-4">Customer</th>
                        <th className="py-3 px-4">Linked SO / Quote</th>
                        <th className="py-3 px-4">Issue / Due Date</th>
                        <th className="py-3 px-4 text-right">Total</th>
                        <th className="py-3 px-4 text-right">Paid</th>
                        <th className="py-3 px-4 text-right">Balance Due</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {pagedInvoices.map((inv: any) => {
                        const fin = computeInvoiceFinancialState(inv, todayIso);
                        const linkedOrder = inv.orderId
                          ? orderLookup.get(Number(inv.orderId))
                          : null;
                        const linkedQuote = inv.quotationId
                          ? quotationLookup.get(Number(inv.quotationId))
                          : null;
                        return (
                          <tr
                            key={inv.id}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-3 px-4 font-mono font-semibold text-violet-600 dark:text-violet-400">
                              <button
                                type="button"
                                onClick={() => setDetailInvoiceId(Number(inv.id))}
                                className="hover:underline cursor-pointer text-left"
                              >
                                {inv.invoiceNumber}
                              </button>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {inv.clientName}
                              </div>
                              {inv.clientEmail && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {inv.clientEmail}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                              {linkedOrder ? (
                                <div>SO: {linkedOrder.orderNumber}</div>
                              ) : inv.orderId ? (
                                <div>SO #{inv.orderId}</div>
                              ) : null}
                              {linkedQuote ? (
                                <div>QT: {linkedQuote.quotationNumber}</div>
                              ) : inv.quotationId ? (
                                <div>QT #{inv.quotationId}</div>
                              ) : null}
                              {!inv.orderId && !inv.quotationId && (
                                <span className="text-slate-400">Direct</span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-[11px]">
                              <div className="text-slate-500 dark:text-slate-400">
                                {formatCommercialDate(inv.createdAt)}
                              </div>
                              <div
                                className={
                                  fin.isOverdue
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : 'text-slate-700 dark:text-slate-200'
                                }
                              >
                                Due {inv.dueDate || '—'}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                              {formatCurrency(fin.totalAmount)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                              {formatCurrency(fin.amountPaid)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
                              {formatCurrency(fin.balanceDue)}
                            </td>
                            <td className="py-3 px-4">
                              <StatusBadge
                                tone={getInvoiceStatusTone(
                                  fin.isCancelled ? 'cancelled' : fin.paymentStatus
                                )}
                              >
                                {formatInvoiceStatusLabel(
                                  fin.isCancelled ? 'cancelled' : fin.paymentStatus
                                )}
                              </StatusBadge>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {permissions.canEdit &&
                                  !fin.isCancelled &&
                                  !fin.isPaid &&
                                  fin.balanceDue > 0 && (
                                    <Button
                                      variant="primary"
                                      size="sm"
                                      onClick={() => openPaymentModal(inv)}
                                    >
                                      Pay
                                    </Button>
                                  )}
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  leftIcon={<Eye className="w-3.5 h-3.5" />}
                                  onClick={() => setDetailInvoiceId(Number(inv.id))}
                                >
                                  Inspect
                                </Button>
                                <Button
                                  variant="icon"
                                  size="sm"
                                  aria-label={`Preview ${inv.invoiceNumber}`}
                                  onClick={() => setPreviewDoc(openPrintableInvoice(inv))}
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <TablePagination
                    totalItems={filteredInvoices.length}
                    currentPage={invoicePagination.currentPage}
                    pageSize={PAGE_SIZE}
                    onPageChange={setInvoicePage}
                  />
                </TableContainer>
              </div>

              {/* Mobile / Tablet Cards */}
              <div className="lg:hidden space-y-3">
                {pagedInvoices.map((inv: any) => {
                  const fin = computeInvoiceFinancialState(inv, todayIso);
                  return (
                    <Card key={inv.id} className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-violet-600 dark:text-violet-400">
                            {inv.invoiceNumber}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                            {inv.clientName}
                          </div>
                        </div>
                        <StatusBadge
                          tone={getInvoiceStatusTone(
                            fin.isCancelled ? 'cancelled' : fin.paymentStatus
                          )}
                        >
                          {formatInvoiceStatusLabel(
                            fin.isCancelled ? 'cancelled' : fin.paymentStatus
                          )}
                        </StatusBadge>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Due</span>
                          <span
                            className={`font-mono tabular-nums ${
                              fin.isOverdue
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {inv.dueDate || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Total</span>
                          <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                            {formatCurrency(fin.totalAmount)}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 dark:text-slate-400 block">Balance</span>
                          <span className="font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
                            {formatCurrency(fin.balanceDue)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          fullWidth
                          onClick={() => setDetailInvoiceId(Number(inv.id))}
                        >
                          Inspect 360°
                        </Button>
                        {permissions.canEdit &&
                          !fin.isCancelled &&
                          !fin.isPaid &&
                          fin.balanceDue > 0 && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => openPaymentModal(inv)}
                            >
                              Record Payment
                            </Button>
                          )}
                      </div>
                    </Card>
                  );
                })}
                <Card padded={false}>
                  <TablePagination
                    totalItems={filteredInvoices.length}
                    currentPage={invoicePagination.currentPage}
                    pageSize={PAGE_SIZE}
                    onPageChange={setInvoicePage}
                  />
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* PAYMENTS & RECEIVABLES TAB */}
      {activeTab === 'payments' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <KpiCard
              label="Total Collected Revenue"
              value={formatCurrency(overview.totalCollectedAmount)}
              subtext={`${payments.length} verified receipts`}
              icon={<Banknote className="w-4 h-4 text-emerald-500" />}
            />
            <KpiCard
              label="Outstanding Receivables"
              value={formatCurrency(overview.outstandingAmount)}
              subtext={`${overview.unpaidInvoices} open invoices`}
              icon={<Wallet className="w-4 h-4 text-amber-500" />}
              onClick={() => jumpToInvoices('unpaid')}
            />
            <KpiCard
              label="Collection Efficiency"
              value={`${overview.collectionRatePct.toFixed(1)}%`}
              subtext="Collected / Total invoiced"
              icon={<CheckCircle2 className="w-4 h-4 text-violet-500" />}
            />
          </div>

          <Card className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <SearchInput
                  label="Search Payments"
                  placeholder="Reference #, invoice #, customer, or method..."
                  value={paymentSearch}
                  onChange={(e) => {
                    setPaymentSearch(e.target.value);
                    setPaymentPage(1);
                  }}
                  onClear={() => {
                    setPaymentSearch('');
                    setPaymentPage(1);
                  }}
                />
              </div>
              <div className="md:col-span-3">
                <Select
                  label="Payment Method"
                  value={paymentMethodFilter}
                  onChange={(e) => {
                    setPaymentMethodFilter(e.target.value);
                    setPaymentPage(1);
                  }}
                >
                  <option value="all">All Methods</option>
                  {uniquePaymentMethods.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Date Range"
                  value={paymentDateRange}
                  onChange={(e) => {
                    setPaymentDateRange(e.target.value as CommercialDateRangeFilter);
                    setPaymentPage(1);
                  }}
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="90d">Last 90 Days</option>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Sort By"
                  value={paymentSortKey}
                  onChange={(e) => {
                    setPaymentSortKey(e.target.value as PaymentSortKey);
                    setPaymentPage(1);
                  }}
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="amount_desc">Highest Amount</option>
                  <option value="amount_asc">Lowest Amount</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Showing {filteredPayments.length} of {payments.length} payment receipts
              </div>
              {(paymentSearch ||
                paymentMethodFilter !== 'all' ||
                paymentDateRange !== 'all') && (
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                  onClick={() => {
                    setPaymentSearch('');
                    setPaymentMethodFilter('all');
                    setPaymentDateRange('all');
                    setPaymentSortKey('newest');
                    setPaymentPage(1);
                  }}
                >
                  Reset Filters
                </Button>
              )}
            </div>
          </Card>

          {filteredPayments.length === 0 ? (
            <EmptyState
              title="No payment transactions found"
              description="Record a payment against an open invoice to log customer settlements here."
              action={
                <Button variant="secondary" size="sm" onClick={() => jumpToInvoices('unpaid')}>
                  View Open Invoices
                </Button>
              }
            />
          ) : (
            <TableContainer>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                    <th className="py-3 px-4">Paid At</th>
                    <th className="py-3 px-4">Invoice #</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Reference #</th>
                    <th className="py-3 px-4 text-right">Amount Received</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {pagedPayments.map((p: any) => {
                    const inv = invoiceLookup.get(Number(p.invoiceId));
                    return (
                      <tr
                        key={p.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-slate-400" />
                            {formatCommercialTimestamp(p.paidAt || p.createdAt)}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-violet-600 dark:text-violet-400">
                          {inv ? (
                            <button
                              type="button"
                              onClick={() => setDetailInvoiceId(Number(inv.id))}
                              className="hover:underline cursor-pointer"
                            >
                              {inv.invoiceNumber}
                            </button>
                          ) : (
                            `Invoice #${p.invoiceId}`
                          )}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                          {inv?.clientName || 'Customer'}
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{p.method}</td>
                        <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400">
                          {p.referenceNumber || '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                          +{formatCurrency(p.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <TablePagination
                totalItems={filteredPayments.length}
                currentPage={paymentPagination.currentPage}
                pageSize={PAGE_SIZE}
                onPageChange={setPaymentPage}
              />
            </TableContainer>
          )}
        </div>
      )}

      {/* Builder Modal (Create Quotation / Create Invoice) */}
      <CommercialBuilderModal
        mode={builderMode}
        onClose={() => !submitting && setBuilderMode(null)}
        onSubmit={handleSaveDocument}
        customers={customers}
        orders={orders}
        products={products}
        selectedCustomerId={selectedCustomerId}
        onSelectCustomer={handlePickCustomer}
        selectedOrderId={selectedOrderId}
        onSelectOrder={handlePickOrder}
        clientName={clientName}
        onChangeClientName={setClientName}
        clientEmail={clientEmail}
        onChangeClientEmail={setClientEmail}
        clientAddress={clientAddress}
        onChangeClientAddress={setClientAddress}
        clientTaxId={clientTaxId}
        onChangeClientTaxId={setClientTaxId}
        dueDateOrValidUntil={dueDateOrValidUntil}
        onChangeDueDateOrValidUntil={setDueDateOrValidUntil}
        initialStatus={initialStatus}
        onChangeInitialStatus={setInitialStatus}
        docNotes={docNotes}
        onChangeDocNotes={setDocNotes}
        lines={lines}
        onPickProduct={handlePickProduct}
        onUpdateLine={(index, patch) =>
          setLines((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
        }
        onAddLine={() =>
          setLines((prev) => [
            ...prev,
            {
              productId: '',
              sku: `ITEM-0${prev.length + 1}`,
              description: '',
              quantity: 1,
              unitPrice: '0.00',
              discountAmount: '0',
              taxRate: String(activeOrg?.defaultTaxRate || '18'),
            },
          ])
        }
        onRemoveLine={(index) =>
          setLines((prev) => prev.filter((_, i) => i !== index))
        }
        draftTotals={draftTotals}
        validationErrors={draftValidation.errors}
        submitting={submitting}
        serverError={builderError}
        formatCurrency={formatCurrency}
      />

      {/* Quotation 360 Drawer */}
      <QuotationDetailDrawer
        quotation={activeQuotation}
        quotationItems={quotationItems}
        orders={orders}
        invoices={invoices}
        auditLogs={auditLogs}
        todayIso={todayIso}
        permissions={permissions}
        onClose={() => setDetailQuotationId(null)}
        onPrintPreview={(qt) => setPreviewDoc(openPrintableQuotation(qt))}
        onDownloadHtml={(qt) => {
          downloadCommercialDocumentFile(openPrintableQuotation(qt));
          setToast({ tone: 'info', message: `Downloaded ${qt.quotationNumber}.html` });
        }}
        onRequestStatusChange={requestQuotationStatusUpdate}
        onRequestConvert={requestQuotationConversion}
        onOpenCustomerInCrm={handleOpenCustomerInCrm}
        onNavigateToSalesOrders={() => {
          setDetailQuotationId(null);
          navigateModule('sales-orders');
        }}
        onOpenLinkedInvoice={(invoiceId) => {
          setDetailQuotationId(null);
          setActiveTab('invoices');
          setDetailInvoiceId(invoiceId);
        }}
        formatCurrency={formatCurrency}
      />

      {/* Invoice 360 Drawer */}
      <InvoiceDetailDrawer
        invoice={activeInvoice}
        invoiceItems={invoiceItems}
        payments={payments}
        orders={orders}
        quotations={quotations}
        auditLogs={auditLogs}
        todayIso={todayIso}
        permissions={permissions}
        onClose={() => setDetailInvoiceId(null)}
        onPrintPreview={(inv) => setPreviewDoc(openPrintableInvoice(inv))}
        onDownloadHtml={(inv) => {
          downloadCommercialDocumentFile(openPrintableInvoice(inv));
          setToast({ tone: 'info', message: `Downloaded ${inv.invoiceNumber}.html` });
        }}
        onOpenPaymentModal={openPaymentModal}
        onRequestStatusChange={requestInvoiceStatusUpdate}
        onOpenCustomerInCrm={handleOpenCustomerInCrm}
        onNavigateToSalesOrders={() => {
          setDetailInvoiceId(null);
          navigateModule('sales-orders');
        }}
        onOpenLinkedQuotation={(quotationId) => {
          setDetailInvoiceId(null);
          setActiveTab('quotations');
          setDetailQuotationId(quotationId);
        }}
        formatCurrency={formatCurrency}
      />

      {/* Record Payment Modal */}
      <RecordPaymentModal
        invoice={paymentModalInvoice}
        balanceDue={
          paymentModalInvoice
            ? computeInvoiceFinancialState(paymentModalInvoice, todayIso).balanceDue
            : 0
        }
        amount={paymentAmount}
        onChangeAmount={setPaymentAmount}
        method={paymentMethod}
        onChangeMethod={setPaymentMethod}
        referenceNumber={paymentRef}
        onChangeReferenceNumber={setPaymentRef}
        notes={paymentNotes}
        onChangeNotes={setPaymentNotes}
        submitting={submitting}
        serverError={paymentError}
        onClose={() => !submitting && setPaymentModalInvoice(null)}
        onSubmit={handleRecordPayment}
        formatCurrency={formatCurrency}
      />

      {/* Printable Preview Modal */}
      <Modal
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        size="xl"
        icon={<Printer className="w-5 h-5" />}
        title={previewDoc ? `${previewDoc.type} ${previewDoc.documentNumber}` : 'Print Preview'}
        subtitle="A4 print-ready commercial billing preview"
        footer={
          previewDoc ? (
            <>
              <Button variant="ghost" onClick={() => setPreviewDoc(null)}>
                Close
              </Button>
              <Button
                variant="outline"
                leftIcon={<Download className="w-4 h-4" />}
                onClick={() => {
                  downloadCommercialDocumentFile(previewDoc);
                  setToast({
                    tone: 'info',
                    message: `Downloaded ${previewDoc.documentNumber}.html`,
                  });
                }}
              >
                Download HTML
              </Button>
              <Button
                variant="primary"
                leftIcon={<Printer className="w-4 h-4" />}
                onClick={() => printCommercialDocumentPdf(previewDoc)}
              >
                Print / Save PDF
              </Button>
            </>
          ) : undefined
        }
      >
        {previewDoc && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Issuing Organization
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                  {previewDoc.organization?.name || 'Workspace Organization'}
                </div>
                <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                  Tax ID: {previewDoc.organization?.taxId || '—'} ·{' '}
                  {previewDoc.organization?.currency || 'USD'}
                </div>
              </div>
              <div className="sm:text-right">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Billed / Quoted To
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                  {previewDoc.clientName}
                </div>
                {previewDoc.clientEmail && (
                  <div className="text-slate-600 dark:text-slate-300">{previewDoc.clientEmail}</div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="nx-table-container overflow-x-auto w-full">
                <table className="w-full text-left border-collapse min-w-[440px]">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3.5">Description</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Unit Price</th>
                    <th className="py-2.5 px-3.5 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {previewDoc.items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-3.5 font-medium text-slate-900 dark:text-white">
                        {item.description || item.productName}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {item.quantity}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatCurrency(item.unitPrice)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                        {formatCurrency(item.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            <div className="flex justify-end">
              <div className="w-full sm:w-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-1.5">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(previewDoc.subtotalAmount)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">
                    -{formatCurrency(previewDoc.discountAmount)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Tax / GST</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(previewDoc.taxAmount)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 font-bold text-slate-900 dark:text-white text-sm">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(previewDoc.totalAmount)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirm Dialog */}
      <ConfirmDialog
        isOpen={Boolean(pendingConfirm)}
        onClose={() => !submitting && setPendingConfirm(null)}
        onConfirm={handleConfirmExecute}
        title={pendingConfirm?.title || ''}
        description={pendingConfirm?.description || ''}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        danger={pendingConfirm?.danger}
        loading={submitting}
      />

      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
};
